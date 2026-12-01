import { randomUUID } from "node:crypto";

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
 * Negative RLS gates against a live, disposable stack (storage gates live in
 * `negative-rls-storage.test.ts`).
 *
 * The service role seeds a two-university dataset and never appears in an
 * assertion. Each test is a denial: a caller who should not reach a row must
 * either see nothing or be refused, and a refusal that leaks a row fails here.
 */
describe.skipIf(!hasEnv)("negative RLS gates", () => {
  let admin: SupabaseClient;
  let anon: SupabaseClient;
  let userA: TestUser;
  let userB: TestUser;
  let uniA = "";
  let uniB = "";
  let classA = "";
  let classB = "";
  let courseId = "";
  let courseName = "";

  beforeAll(async () => {
    admin = serviceClient();
    anon = anonymousClient();
    userA = await createTestUser(admin, "neg-a");
    userB = await createTestUser(admin, "neg-b");

    uniA = await seedUniversity(admin, "neg-a");
    uniB = await seedUniversity(admin, "neg-b");
    await seedMemberships(admin, uniA, [userA]);
    await seedMemberships(admin, uniB, [userB]);

    courseName = `Negative Course ${suffix}`;

    const { data: course, error: courseError } = await admin
      .from("courses")
      .insert({ name: courseName, university_id: uniA })
      .select("id")
      .single();

    if (courseError || !course) {
      throw new Error(`Could not seed course: ${courseError?.message}`);
    }

    courseId = course.id as string;

    classA = await seedClass("a", uniA);
    classB = await seedClass("b", uniB);

    await admin.from("class_members").insert({
      class_id: classA,
      user_id: userA.id,
      joined_via: "invitation",
    });

    // userB is a class admin of classB only, and the admin row needs the
    // membership row first.
    await admin.from("class_members").insert({
      class_id: classB,
      user_id: userB.id,
      joined_via: "invitation",
    });
    await admin.from("class_admins").insert({
      class_id: classB,
      user_id: userB.id,
    });
  });

  async function seedClass(
    label: string,
    universityId: string,
  ): Promise<string> {
    const { data, error } = await admin
      .from("classes")
      .insert({
        slug: `negative-class-${label}-${suffix}`,
        name: `Negative Class ${label} ${suffix}`,
        description: "A disposable class used to verify the negative gates.",
        course_id: courseId,
        course_name: courseName,
        semester: "1",
        academic_year: "2025/2026",
        status: "active",
        join_policy: "invitation",
        university_id: universityId,
      })
      .select("id")
      .single();

    if (error || !data) {
      throw new Error(`Could not seed class ${label}: ${error?.message}`);
    }

    return data.id as string;
  }

  afterAll(async () => {
    await deleteTenantFixtures(admin, {
      courseNames: [courseName],
      universityIds: [uniA, uniB],
      users: [userA, userB],
    });
  });

  it("lets anon read the public class directory and nothing else", async () => {
    const directory = await anon.from("classes").select("id").eq("id", classA);

    expect(directory.error).toBeNull();
    expect(directory.data).toEqual([{ id: classA }]);

    // The public grant stops at the public columns.
    const joinPolicy = await anon
      .from("classes")
      .select("join_policy")
      .eq("id", classA);

    expect(joinPolicy.error?.code).toBe("42501");
    expect(joinPolicy.data).toBeNull();

    for (const table of [
      "class_members",
      "class_applications",
      "assignments",
      "audit_logs",
      "leave_requests",
      "notification_events",
      "course_comments",
      "native_push_tokens",
      "assignment_reports",
      "assignment_revisions",
      "class_member_courses",
      "leave_lecturer_outcomes",
    ]) {
      const denied = await anon.from(table).select("*").limit(1);

      expect(denied.error?.code, `anon must be refused on ${table}`).toBe(
        "42501",
      );
      expect(denied.data, `anon must not read rows of ${table}`).toBeNull();
    }
  });

  it("anon cannot EXECUTE privileged RPCs", async () => {
    const { error } = await anon.rpc("review_class_assignment", {
      p_assignment_id: randomUUID(),
      p_decision: "approved",
      p_note: "must be denied",
    });

    expect(error).not.toBeNull();
  });

  it("cross-class / cross-university reads are denied", async () => {
    // Both classes are active, so the public directory shows them to any
    // signed-in user on purpose. The tenant boundary is class content and the
    // membership predicate, not the discovery row.
    const { data: asA } = await userA.client
      .from("classes")
      .select("id")
      .eq("id", classA);
    expect(asA ?? []).toHaveLength(1);

    const { data: memberCheck } = await userA.client.rpc("is_class_member", {
      p_class_id: classB,
    });
    expect(memberCheck).toBe(false);

    const { data: leakedAnnouncements } = await userA.client
      .from("announcements")
      .select("id")
      .eq("class_id", classB);
    expect(leakedAnnouncements ?? []).toHaveLength(0);
  });

  it("cross-university membership reads are owner-only", async () => {
    const { data } = await userA.client
      .from("university_memberships")
      .select("user_id")
      .eq("user_id", userB.id);
    expect(data ?? []).toHaveLength(0);
  });

  it("cross-class writes are denied", async () => {
    const { error } = await userA.client.from("announcements").insert({
      class_id: classB,
      university_id: uniB,
      author: userA.id,
      title: "cross-class write attempt",
      body: "must be denied",
      published_at: new Date().toISOString(),
    });
    expect(error).not.toBeNull();
  });

  it("cross-university writes are denied", async () => {
    const { error } = await userA.client.from("announcements").insert({
      class_id: classA,
      university_id: uniB,
      author: userA.id,
      title: "cross-university write attempt",
      body: "must be denied",
      published_at: new Date().toISOString(),
    });
    expect(error).not.toBeNull();
  });

  it("unauthorized class admin cannot act on another class", async () => {
    const { error } = await userB.client.from("announcements").insert({
      class_id: classA,
      university_id: uniA,
      author: userB.id,
      title: "admin cross-class write attempt",
      body: "must be denied",
      published_at: new Date().toISOString(),
    });
    expect(error).not.toBeNull();
  });

  it("authenticated non-admin cannot create classes", async () => {
    const { error } = await userA.client.from("classes").insert({
      slug: `negative-evil-${suffix}`,
      name: "Negative Evil Class",
      description: "must be denied",
      course_id: courseId,
      course_name: courseName,
      semester: "1",
      academic_year: "2025/2026",
      status: "active",
      join_policy: "invitation",
      university_id: uniA,
    });
    expect(error).not.toBeNull();
  });

  it("audit_logs are append-only for authenticated", async () => {
    const update = await userA.client
      .from("audit_logs")
      .update({ action: "tampered" })
      .eq("id", randomUUID());

    expect(update.error).not.toBeNull();

    const remove = await userA.client
      .from("audit_logs")
      .delete()
      .eq("id", randomUUID());

    expect(remove.error).not.toBeNull();
  });
});
