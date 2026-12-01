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
 * The notification inbox.
 *
 * The service role stands in for the SECURITY DEFINER functions that normally
 * enqueue an event, because the point of these tests is what the reader may see:
 * their own events, their own read marker, and nothing that belongs to somebody
 * else.
 */
describe.skipIf(!hasEnv)("notification inbox boundaries", () => {
  let admin: SupabaseClient;
  let anon: SupabaseClient;
  let userA: TestUser;
  let userB: TestUser;
  let universityId = "";
  let ownEventId = "";
  let otherEventId = "";

  const ownPayload = {
    title: "Own notification",
    body: "Visible only to its owner.",
    url: "/notifications",
  };
  const otherPayload = {
    title: "Other notification",
    body: "Belongs to a different account.",
    url: "/assignments",
  };

  beforeAll(async () => {
    admin = serviceClient();
    anon = anonymousClient();
    userA = await createTestUser(admin, "inbox-a");
    userB = await createTestUser(admin, "inbox-b");
    universityId = await seedUniversity(admin, "inbox");
    await seedMemberships(admin, universityId, [userA, userB]);

    const { data: own, error: ownError } = await admin
      .from("notification_events")
      .insert({
        user_id: userA.id,
        kind: "assignment_approved",
        dedupe_key: `inbox-${suffix}-own`,
        payload: ownPayload,
        university_id: universityId,
      })
      .select("id")
      .single();

    if (ownError || !own) {
      throw new Error(`Could not enqueue own event: ${ownError?.message}`);
    }

    ownEventId = own.id;

    const { data: other, error: otherError } = await admin
      .from("notification_events")
      .insert({
        user_id: userB.id,
        kind: "assignment_approved",
        dedupe_key: `inbox-${suffix}-other`,
        payload: otherPayload,
        university_id: universityId,
      })
      .select("id")
      .single();

    if (otherError || !other) {
      throw new Error(`Could not enqueue other event: ${otherError?.message}`);
    }

    otherEventId = other.id;
  });

  afterAll(async () => {
    await deleteTenantFixtures(admin, {
      courseNames: [],
      universityIds: [universityId],
      users: [userA, userB],
    });
  });

  it("shows the caller their own events with a read marker", async () => {
    const { data, error } = await userA.client
      .from("notification_events")
      .select("id, kind, payload, read_at")
      .eq("id", ownEventId);

    expect(error).toBeNull();
    expect(data).toEqual([
      {
        id: ownEventId,
        kind: "assignment_approved",
        payload: ownPayload,
        read_at: null,
      },
    ]);
  });

  it("hides another user's events", async () => {
    const { data, error } = await userA.client
      .from("notification_events")
      .select("id")
      .eq("id", otherEventId);

    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it("denies the inbox to anonymous visitors", async () => {
    const { data, error } = await anon.from("notification_events").select("id");

    expect(error?.code).toBe("42501");
    expect(data).toBeNull();
  });

  it("does not let a client enqueue an event", async () => {
    const { error } = await userA.client.rpc("enqueue_notification_event", {
      p_user_id: userA.id,
      p_kind: "assignment_approved",
      p_dedupe_key: `inbox-${suffix}-forged`,
      p_payload: ownPayload,
    });

    expect(error).not.toBeNull();
  });

  it("does not let a client write the read marker directly", async () => {
    const { error } = await userA.client
      .from("notification_events")
      .update({ read_at: new Date().toISOString() })
      .eq("id", ownEventId);

    expect(error).not.toBeNull();
  });

  it("ignores another user's ids when marking read", async () => {
    const { data, error } = await userA.client.rpc(
      "mark_notification_events_read",
      { p_ids: [otherEventId] },
    );

    expect(error).toBeNull();
    expect(data).toBe(0);

    const { data: otherRow } = await admin
      .from("notification_events")
      .select("read_at")
      .eq("id", otherEventId)
      .single();

    expect(otherRow?.read_at).toBeNull();
  });

  it("marks the caller's own event read by id", async () => {
    const { data, error } = await userA.client.rpc(
      "mark_notification_events_read",
      { p_ids: [ownEventId] },
    );

    expect(error).toBeNull();
    expect(data).toBe(1);

    const { data: ownRow } = await userA.client
      .from("notification_events")
      .select("read_at")
      .eq("id", ownEventId)
      .single();

    expect(ownRow?.read_at).not.toBeNull();
  });

  it("marks every unread event read when no ids are given", async () => {
    const { error: enqueueError } = await admin
      .from("notification_events")
      .insert({
        user_id: userA.id,
        kind: "class_admin_assigned",
        dedupe_key: `inbox-${suffix}-bulk`,
        payload: ownPayload,
        university_id: universityId,
      });

    expect(enqueueError).toBeNull();

    const { data, error } = await userA.client.rpc(
      "mark_notification_events_read",
    );

    expect(error).toBeNull();
    expect(data).toBe(1);
  });

  it("rejects anonymous read marking", async () => {
    const { error } = await anon.rpc("mark_notification_events_read");

    expect(error).not.toBeNull();
  });
});
