import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { hasEnv } from "./support/harness";
import {
  buildTenantWorld,
  destroyTenantWorld,
  type TenantWorld,
} from "./support/tenant-world";

/**
 * Class roles, direct messages, and the notification inbox.
 *
 * The representative bootstrap is exercised here on purpose: the first student
 * to join a class receives the class admin row, so a suite that wants a plain
 * member has to join a second one. Pinning that behaviour keeps every other
 * negative test honest about which account holds which role.
 */
describe.skipIf(!hasEnv)("class roles and messaging boundaries", () => {
  let world: TenantWorld;

  beforeAll(async () => {
    world = await buildTenantWorld();
  });

  afterAll(async () => {
    if (world) {
      await destroyTenantWorld(world);
    }
  });

  it("grants the representative role to the first joiner only", async () => {
    const admins = await world.admin
      .from("class_admins")
      .select("user_id")
      .eq("class_id", world.a.keys.classId);

    const adminIds = (admins.data ?? []).map((row) => row.user_id);

    expect(adminIds).toContain(world.a.owner.id);
    expect(adminIds).toContain(world.a.ketua.id);
    expect(adminIds).not.toContain(world.a.member.id);

    const ketua = await world.admin
      .from("class_ketua_assignments")
      .select("user_id, source")
      .eq("class_id", world.a.keys.classId);

    expect(ketua.data).toEqual([
      { user_id: world.a.ketua.id, source: "auto_first_join" },
    ]);
  });

  it("keeps direct messages inside the conversation", async () => {
    const participant = await world.a.member.client
      .from("dm_messages")
      .select("id, body")
      .eq("id", world.a.keys.directMessageId);

    expect(participant.error).toBeNull();
    expect(participant.data).toEqual([
      {
        id: world.a.keys.directMessageId,
        body: "A direct message used to verify tenant isolation.",
      },
    ]);

    const outsider = await world.b.member.client
      .from("dm_messages")
      .select("id")
      .eq("id", world.a.keys.directMessageId);

    expect(outsider.data).toEqual([]);

    const spoof = await world.b.member.client.from("dm_messages").insert({
      conversation_id: world.a.keys.conversationId,
      sender_id: world.b.member.id,
      body: "A message injected into another conversation.",
    });

    expect(spoof.error?.code).toBe("42501");

    const ownParticipantRows = await world.b.member.client
      .from("dm_participants")
      .select("conversation_id")
      .eq("conversation_id", world.a.keys.conversationId);

    expect(ownParticipantRows.data).toEqual([]);
  });

  it("keeps the notification inbox private to its owner", async () => {
    const own = await world.a.member.client
      .from("notification_events")
      .select("id, kind")
      .eq("id", world.a.keys.notificationEventId);

    expect(own.data).toEqual([
      { id: world.a.keys.notificationEventId, kind: "assignment_approved" },
    ]);

    const classmate = await world.a.ketua.client
      .from("notification_events")
      .select("id")
      .eq("id", world.a.keys.notificationEventId);

    expect(classmate.data).toEqual([]);

    const crossTenant = await world.b.member.client
      .from("notification_events")
      .select("id")
      .eq("id", world.a.keys.notificationEventId);

    expect(crossTenant.data).toEqual([]);

    const marked = await world.b.ketua.client.rpc(
      "mark_notification_events_read",
      { p_ids: [world.a.keys.notificationEventId] },
    );

    expect(marked.error).toBeNull();
    expect(marked.data).toBe(0);
  });

  it("does not let a plain member read another tenant's class list", async () => {
    const listed = await world.a.member.client.rpc("list_platform_classes", {
      p_search: null,
      p_status: "active",
      p_limit: 20,
      p_offset: 0,
    });

    expect(listed.error?.code).toBe("42501");

    const directory = await world.a.member.client.rpc("list_platform_users", {
      p_search: null,
      p_role: "all",
      p_onboarding: "all",
      p_limit: 20,
      p_offset: 0,
    });

    expect(directory.error?.code).toBe("42501");
  });
});
