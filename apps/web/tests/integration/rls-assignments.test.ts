import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  anonymousClient,
  createTestUser,
  deleteTenantFixtures,
  hasEnv,
  seedMemberships,
  seedUniversity,
  serviceClient,
  suffix,
  type TestUser,
} from "./support/harness";

/**
 * Ownership boundaries on assignments.
 *
 * Fields are read-only for this suite: only the owner may see or write a row,
 * publishing a public brief needs the publish privilege, and storage keys must
 * stay inside the owner's prefix.
 */
describe.skipIf(!hasEnv)("assignment ownership boundaries", () => {
  let admin: SupabaseClient;
  let anon: SupabaseClient;
  let userA: TestUser;
  let userB: TestUser;
  let courseId = "";
  let universityId = "";
  let publishedId = "";
  let pendingId = "";

  beforeAll(async () => {
    admin = serviceClient();
    anon = anonymousClient();
    userA = await createTestUser(admin, "assign-a");
    userB = await createTestUser(admin, "assign-b");

    // The audit triggers resolve a tenant from the rows they see, so the fixture
    // seeds a disposable university for both users.
    universityId = await seedUniversity(admin, "assign");
    await seedMemberships(admin, universityId, [userA, userB]);

    const { data: course, error: courseError } = await userA.client.rpc(
      "create_or_get_course",
      { p_name: `Assignment Course ${suffix}`, p_code: "TST101" },
    );

    if (courseError || !course) {
      throw new Error(`Could not create test course: ${courseError?.message}`);
    }

    courseId = course.id;

    const base = {
      description:
        "A description long enough for the database check constraint.",
      course_id: courseId,
      user_id: userA.id,
    };

    // A member may only create a queued row (`pending`): the insert policy asks
    // `can_publish_public_assignment ()` before it accepts `published`, which is
    // exactly what the publication test below pins.
    const { data: queued, error: queuedError } = await userA.client
      .from("assignments")
      .insert({ ...base, title: "Published assignment", status: "pending" })
      .select("id")
      .single();

    if (queuedError || !queued) {
      throw new Error(
        `Could not insert queued assignment: ${queuedError?.message}`,
      );
    }

    publishedId = queued.id;

    const { error: publishError } = await admin
      .from("assignments")
      .update({ status: "published", published_at: new Date().toISOString() })
      .eq("id", publishedId);

    if (publishError) {
      throw new Error(`Could not publish the fixture: ${publishError.message}`);
    }

    const { data: pending, error: pendingError } = await userA.client
      .from("assignments")
      .insert({ ...base, title: "Pending assignment", status: "pending" })
      .select("id")
      .single();

    if (pendingError || !pending) {
      throw new Error(
        `Could not insert pending assignment: ${pendingError?.message}`,
      );
    }

    pendingId = pending.id;
  });

  afterAll(async () => {
    await deleteTenantFixtures(admin, {
      courseNames: [],
      universityIds: [universityId],
      users: [userA, userB],
    });

    if (courseId) {
      await admin.from("courses").delete().eq("id", courseId);
    }
  });

  it("refuses to publish a public assignment without the publish privilege", async () => {
    const { error } = await userA.client.from("assignments").insert({
      title: "Straight to the public board",
      description: "A member must queue this brief instead of publishing it.",
      course_id: courseId,
      user_id: userA.id,
      status: "published",
    });

    expect(error?.code).toBe("42501");
  });

  it("denies published assignments to anonymous visitors", async () => {
    const { data, error } = await anon
      .from("assignments")
      .select("id")
      .eq("id", publishedId);

    expect(error?.code).toBe("42501");
    expect(data).toBeNull();
  });

  it("lets signed-in students read published assignments", async () => {
    const { data, error } = await userB.client
      .from("assignments")
      .select("id")
      .eq("id", publishedId);

    expect(error).toBeNull();
    expect(data).toHaveLength(1);
  });

  it("denies pending assignments to anonymous visitors", async () => {
    const { data, error } = await anon
      .from("assignments")
      .select("id")
      .eq("id", pendingId);

    expect(error?.code).toBe("42501");
    expect(data).toBeNull();
  });

  it("lets the owner read their own pending assignment", async () => {
    const { data, error } = await userA.client
      .from("assignments")
      .select("id")
      .eq("id", pendingId);

    expect(error).toBeNull();
    expect(data).toHaveLength(1);
  });

  it("rejects an anonymous insert", async () => {
    const { error } = await anon.from("assignments").insert({
      title: "Anonymous write",
      description: "This must never be stored by an anonymous visitor.",
      course_id: courseId,
      user_id: userA.id,
    });

    expect(error).not.toBeNull();
  });

  it("rejects inserting an assignment for another user", async () => {
    const { error } = await userB.client.from("assignments").insert({
      title: "Spoofed owner",
      description: "This insert claims to belong to a different user.",
      course_id: courseId,
      user_id: userA.id,
    });

    expect(error).not.toBeNull();
  });

  it("rejects updating another user's assignment", async () => {
    const { data, error } = await userB.client
      .from("assignments")
      .update({ title: "Hijacked" })
      .eq("id", publishedId)
      .select("id");

    expect(error).toBeNull();
    expect(data).toHaveLength(0);
  });

  it("rejects deleting another user's assignment", async () => {
    const { data, error } = await userB.client
      .from("assignments")
      .delete()
      .eq("id", publishedId)
      .select("id");

    expect(error).toBeNull();
    expect(data).toHaveLength(0);

    const { data: stillThere } = await admin
      .from("assignments")
      .select("id")
      .eq("id", publishedId);
    expect(stillThere).toHaveLength(1);
  });

  it("lets the owner update their own assignment", async () => {
    const { data, error } = await userA.client
      .from("assignments")
      .update({ title: "Published assignment (edited)" })
      .eq("id", publishedId)
      .select("id");

    expect(error).toBeNull();
    expect(data).toHaveLength(1);
  });

  it("blocks ownership transfer even for the owner", async () => {
    const { error } = await userA.client
      .from("assignments")
      .update({ user_id: userB.id })
      .eq("id", publishedId);

    // The column is not granted for update, so PostgREST rejects the request.
    expect(error).not.toBeNull();

    const { data } = await admin
      .from("assignments")
      .select("user_id")
      .eq("id", publishedId)
      .single();
    expect(data?.user_id).toBe(userA.id);
  });

  it("rejects an attachment record outside the owner's storage prefix", async () => {
    const { error } = await userB.client.from("assignment_attachments").insert({
      assignment_id: publishedId,
      storage_path: `${userA.id}/${publishedId}/stolen.pdf`,
      original_filename: "stolen.pdf",
      mime_type: "application/pdf",
      file_size: 1024,
    });

    expect(error).not.toBeNull();
  });

  it("rejects a storage upload into another user's assignment folder", async () => {
    const { error } = await userB.client.storage
      .from("assignment-attachments")
      .upload(
        `${userA.id}/${publishedId}/intruder.pdf`,
        new Uint8Array([1, 2, 3]),
        {
          contentType: "application/pdf",
          upsert: false,
        },
      );

    expect(error).not.toBeNull();
  });
});
