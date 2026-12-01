import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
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
 * Per-user rows: the profile, saved assignments, notification preferences, and
 * the delivery log. Each one is visible to its owner and to nobody else, and the
 * writer functions refuse a caller who does not own the row.
 */
describe.skipIf(!hasEnv)("personal data boundaries", () => {
  let admin: SupabaseClient;
  let userA: TestUser;
  let userB: TestUser;
  let courseId = "";
  let universityId = "";
  let publishedId = "";
  let pendingId = "";

  beforeAll(async () => {
    admin = serviceClient();
    userA = await createTestUser(admin, "personal-a");
    userB = await createTestUser(admin, "personal-b");
    universityId = await seedUniversity(admin, "personal");
    await seedMemberships(admin, universityId, [userA, userB]);

    const { data: course, error: courseError } = await userA.client.rpc(
      "create_or_get_course",
      { p_name: `Personal Course ${suffix}`, p_code: "TST102" },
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
      status: "pending",
    };

    const { data: queued } = await userA.client
      .from("assignments")
      .insert({ ...base, title: "Personal published" })
      .select("id")
      .single();

    const { data: pending } = await userA.client
      .from("assignments")
      .insert({ ...base, title: "Personal pending" })
      .select("id")
      .single();

    if (!queued?.id || !pending?.id) {
      throw new Error("Could not seed the assignment fixtures");
    }

    publishedId = queued.id;
    pendingId = pending.id;

    const { error: publishError } = await admin
      .from("assignments")
      .update({ status: "published", published_at: new Date().toISOString() })
      .eq("id", publishedId);

    if (publishError) {
      throw new Error(`Could not publish the fixture: ${publishError.message}`);
    }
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

  it("provisions a profile automatically for each new auth user", async () => {
    const { data, error } = await admin
      .from("profiles")
      .select("id, display_name")
      .in("id", [userA.id, userB.id]);

    expect(error).toBeNull();
    expect(data).toHaveLength(2);
    expect(data?.find((row) => row.id === userA.id)?.display_name).toContain(
      "a",
    );
  });

  it("is idempotent when profile provisioning runs twice", async () => {
    const { data: before } = await admin
      .from("profiles")
      .select("id")
      .eq("id", userA.id);

    await admin
      .from("profiles")
      .upsert(
        { id: userA.id, display_name: "Still here" },
        { onConflict: "id" },
      );

    const { data: after } = await admin
      .from("profiles")
      .select("id")
      .eq("id", userA.id);

    expect(before).toHaveLength(1);
    expect(after).toHaveLength(1);
  });

  it("prevents a user from editing another user's profile", async () => {
    const { data, error } = await userB.client
      .from("profiles")
      .update({ display_name: "Impersonated" })
      .eq("id", userA.id)
      .select("id");

    expect(error).toBeNull();
    expect(data).toHaveLength(0);
  });

  it("lets a user save a visible assignment but not read another user's saves", async () => {
    const { error } = await userA.client
      .from("saved_assignments")
      .insert({ user_id: userA.id, assignment_id: publishedId });

    expect(error).toBeNull();

    const { data: other } = await userB.client
      .from("saved_assignments")
      .select("assignment_id")
      .eq("assignment_id", publishedId);

    expect(other).toEqual([]);
  });

  it("rejects saving an assignment the user cannot see", async () => {
    const { error } = await userB.client
      .from("saved_assignments")
      .insert({ user_id: userB.id, assignment_id: pendingId });

    expect(error).not.toBeNull();
  });

  it("rejects a save for another user", async () => {
    const { error } = await userB.client
      .from("saved_assignments")
      .insert({ user_id: userA.id, assignment_id: publishedId });

    expect(error).not.toBeNull();
  });

  it("lets a user manage only their own preferences", async () => {
    // Mirrors `updateNotificationPreferences`: the first write inserts, later
    // writes update, so `user_id` never appears in an UPDATE statement.
    const { error: insertError } = await userA.client
      .from("notification_preferences")
      .insert({
        user_id: userA.id,
        push_enabled: true,
        timezone: "Asia/Makassar",
      });

    expect(insertError).toBeNull();

    const { error: updateError } = await userA.client
      .from("notification_preferences")
      .update({ push_enabled: false, timezone: "Asia/Makassar" })
      .eq("user_id", userA.id);

    expect(updateError).toBeNull();

    const { data: own } = await userA.client
      .from("notification_preferences")
      .select("push_enabled, timezone")
      .eq("user_id", userA.id);

    expect(own).toEqual([{ push_enabled: false, timezone: "Asia/Makassar" }]);

    const { data: other } = await userB.client
      .from("notification_preferences")
      .select("push_enabled")
      .eq("user_id", userA.id);

    expect(other).toEqual([]);
  });

  it("refuses to reassign a preference row to another user", async () => {
    const { error } = await userA.client
      .from("notification_preferences")
      .update({ user_id: userB.id })
      .eq("user_id", userA.id);

    expect(error).not.toBeNull();
  });

  it("rejects a preference row for another user", async () => {
    const { error } = await userB.client
      .from("notification_preferences")
      .insert({ user_id: userA.id, push_enabled: true });

    expect(error).not.toBeNull();
  });

  it("lets a user read only their own delivery history", async () => {
    const { data: inserted, error: insertError } = await admin
      .from("notification_deliveries")
      .insert({
        user_id: userA.id,
        assignment_id: publishedId,
        reminder_type: "24h",
        deadline_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        scheduled_for: new Date().toISOString(),
        status: "sent",
      })
      .select("id")
      .single();

    expect(insertError).toBeNull();

    const { data: own } = await userA.client
      .from("notification_deliveries")
      .select("id, status")
      .eq("id", inserted?.id);

    expect(own).toEqual([{ id: inserted?.id, status: "sent" }]);

    const { data: other } = await userB.client
      .from("notification_deliveries")
      .select("id")
      .eq("id", inserted?.id);

    expect(other).toEqual([]);
  });

  it("does not let a client create or mutate a delivery", async () => {
    const { error: insertError } = await userA.client
      .from("notification_deliveries")
      .insert({
        user_id: userA.id,
        assignment_id: publishedId,
        reminder_type: "3h",
        deadline_at: new Date().toISOString(),
        scheduled_for: new Date().toISOString(),
      });

    expect(insertError).not.toBeNull();

    const { error: updateError } = await userA.client
      .from("notification_deliveries")
      .update({ status: "sent" })
      .eq("user_id", userA.id);

    expect(updateError).not.toBeNull();
  });

  it("does not let a client claim or complete deliveries", async () => {
    const { error: claimError } = await userA.client.rpc(
      "claim_notification_deliveries",
      { p_now: new Date().toISOString(), p_limit: 1 },
    );

    expect(claimError).not.toBeNull();

    const { error: completeError } = await userA.client.rpc(
      "complete_notification_delivery",
      { p_id: crypto.randomUUID(), p_status: "sent" },
    );

    expect(completeError).not.toBeNull();
  });
});
