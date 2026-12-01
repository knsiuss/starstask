import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { hasEnv } from "./support/harness";
import {
  buildClassWorld,
  destroyClassWorld,
  type ClassWorld,
} from "./support/class-world";

/**
 * Platform admin read models: the user directory, the class list, and the
 * overview counters are operator surfaces, so every client role is refused.
 */
describe.skipIf(!hasEnv)("platform admin read models", () => {
  let world: ClassWorld;

  const directoryArgs = {
    p_search: null,
    p_role: "all",
    p_onboarding: "all",
    p_limit: 20,
    p_offset: 0,
  };

  beforeAll(async () => {
    world = await buildClassWorld();
  });

  afterAll(async () => {
    if (world) {
      await destroyClassWorld(world);
    }
  });

  it("refuses the user directory to an ordinary member", async () => {
    const { error } = await world.plainMember.client.rpc(
      "list_platform_users",
      directoryArgs,
    );

    expect(error?.code).toBe("42501");
  });

  it("returns safe profile fields and class counts to an admin", async () => {
    const { data, error } = await world.platformAdmin.client.rpc(
      "list_platform_users",
      directoryArgs,
    );

    expect(error).toBeNull();

    const row = data?.find(
      (item: { id: string }) => item.id === world.applicant.id,
    );

    expect(row).toBeTruthy();
    expect(row).not.toHaveProperty("full_name");
    expect(row).not.toHaveProperty("nim");
    expect(Number(row?.class_count)).toBeGreaterThanOrEqual(1);
    expect(Number(row?.total_count)).toBeGreaterThanOrEqual(3);
  });

  it("lists classes with aggregates for an admin only", async () => {
    const { error: memberError } = await world.plainMember.client.rpc(
      "list_platform_classes",
      { p_search: world.classSlug, p_status: "all", p_limit: 20, p_offset: 0 },
    );

    expect(memberError?.code).toBe("42501");

    const { data, error } = await world.platformAdmin.client.rpc(
      "list_platform_classes",
      {
        p_search: world.classSlug,
        p_status: "active",
        p_limit: 20,
        p_offset: 0,
      },
    );

    expect(error).toBeNull();
    expect(data?.[0]?.slug).toBe(world.classSlug);
    expect(Number(data?.[0]?.member_count)).toBeGreaterThanOrEqual(1);
    expect(Number(data?.[0]?.admin_count)).toBeGreaterThanOrEqual(1);
  });

  it("computes overview counters from real rows", async () => {
    const { error: memberError } = await world.plainMember.client.rpc(
      "get_platform_admin_overview",
    );

    expect(memberError?.code).toBe("42501");

    const { data, error } = await world.platformAdmin.client.rpc(
      "get_platform_admin_overview",
    );

    expect(error).toBeNull();

    const row = data?.[0];

    expect(Number(row?.total_users)).toBeGreaterThanOrEqual(3);
    expect(Number(row?.active_classes)).toBeGreaterThanOrEqual(1);
    expect(Number(row?.pending_verifications)).toBeGreaterThanOrEqual(0);
  });
});
