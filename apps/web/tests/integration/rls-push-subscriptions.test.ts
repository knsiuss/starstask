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
 * Push subscription boundaries.
 *
 * The endpoint and its keys never reach the browser, a subscription belongs to
 * one account, and the delete helpers scope by owner even when the caller knows
 * the endpoint.
 */
describe.skipIf(!hasEnv)("push notification boundaries", () => {
  let admin: SupabaseClient;
  let anon: SupabaseClient;
  let userA: TestUser;
  let userB: TestUser;
  let universityId = "";
  let subscriptionId = "";

  const endpoint = `https://push.example.test/send/${suffix}`;
  const p256dh = "B".repeat(40);
  const auth = "A".repeat(16);

  beforeAll(async () => {
    admin = serviceClient();
    anon = anonymousClient();
    userA = await createTestUser(admin, "push-a");
    userB = await createTestUser(admin, "push-b");
    universityId = await seedUniversity(admin, "push");
    await seedMemberships(admin, universityId, [userA, userB]);

    const { data, error } = await userA.client.rpc(
      "register_push_subscription",
      {
        p_endpoint: endpoint,
        p_p256dh: p256dh,
        p_auth: auth,
        p_device_label: "Test browser",
      },
    );

    if (error || !data) {
      throw new Error(
        `Could not register test subscription: ${error?.message}`,
      );
    }

    subscriptionId = data;
  });

  afterAll(async () => {
    await deleteTenantFixtures(admin, {
      courseNames: [],
      universityIds: [universityId],
      users: [userA, userB],
    });
  });

  it("registers a device for the caller", async () => {
    const { data, error } = await userA.client
      .from("push_subscriptions")
      .select("id, device_label")
      .eq("id", subscriptionId);

    expect(error).toBeNull();
    expect(data).toEqual([
      { id: subscriptionId, device_label: "Test browser" },
    ]);
  });

  it("lists the caller's devices with the owner filter the settings page uses", async () => {
    // The settings page filters by user_id. A column-level grant that omits
    // user_id makes this fail with 42501 even though RLS would allow the row.
    const { data, error } = await userA.client
      .from("push_subscriptions")
      .select("id, device_label, created_at, last_success_at")
      .eq("user_id", userA.id)
      .is("disabled_at", null);

    expect(error).toBeNull();
    expect(data?.map((row) => row.id)).toContain(subscriptionId);
  });

  it("never exposes the endpoint or key material to the browser", async () => {
    const { error } = await userA.client
      .from("push_subscriptions")
      .select("endpoint")
      .eq("id", subscriptionId);

    expect(error).not.toBeNull();
  });

  it("hides another user's subscription", async () => {
    const { data, error } = await userB.client
      .from("push_subscriptions")
      .select("id")
      .eq("id", subscriptionId);

    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it("refuses to transfer an endpoint to another account", async () => {
    const { data, error } = await userB.client.rpc(
      "register_push_subscription",
      {
        p_endpoint: endpoint,
        p_p256dh: p256dh,
        p_auth: auth,
        p_device_label: "Other browser",
      },
    );

    expect(error).toBeNull();
    expect(data).toBeNull();
  });

  it("rejects an anonymous registration", async () => {
    const { error } = await anon.rpc("register_push_subscription", {
      p_endpoint: `${endpoint}-anon`,
      p_p256dh: p256dh,
      p_auth: auth,
    });

    expect(error).not.toBeNull();
  });

  it("rejects inserting a subscription for another user", async () => {
    const { error } = await userB.client.from("push_subscriptions").insert({
      user_id: userA.id,
      endpoint: `${endpoint}-spoof`,
      p256dh,
      auth,
    });

    expect(error).not.toBeNull();
  });

  it("deletes a subscription by endpoint only for its owner", async () => {
    const ownEndpoint = `${endpoint}-by-endpoint`;
    const { error: registerError } = await userA.client.rpc(
      "register_push_subscription",
      {
        p_endpoint: ownEndpoint,
        p_p256dh: p256dh,
        p_auth: auth,
        p_device_label: "Endpoint test",
      },
    );

    expect(registerError).toBeNull();

    const { data: deletedByOther } = await userB.client.rpc(
      "delete_push_subscription",
      { p_endpoint: ownEndpoint },
    );

    expect(deletedByOther).toBe(false);

    const { data: deletedByOwner, error } = await userA.client.rpc(
      "delete_push_subscription",
      { p_endpoint: ownEndpoint },
    );

    expect(error).toBeNull();
    expect(deletedByOwner).toBe(true);
  });

  it("removes a subscription only for its owner", async () => {
    const { data: deletedByOther } = await userB.client
      .from("push_subscriptions")
      .delete()
      .eq("id", subscriptionId)
      .select("id");

    expect(deletedByOther).toEqual([]);

    const { data: deletedByOwner, error } = await userA.client
      .from("push_subscriptions")
      .delete()
      .eq("id", subscriptionId)
      .select("id");

    expect(error).toBeNull();
    expect(deletedByOwner).toEqual([{ id: subscriptionId }]);
  });
});
