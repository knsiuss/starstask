import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { hasEnv } from "./support/harness";
import {
  buildTenantWorld,
  destroyTenantWorld,
  type TenantWorld,
} from "./support/tenant-world";

/**
 * One authority question, two storage models.
 *
 * `class_admins` is the legacy model that `is_class_admin()` and
 * `can_manage_class()` read; `class_admin_assignments` is the newer one the
 * class admin screen writes, with permission codes and a `revoked_at`.
 *
 * Granting through the screen used to write only the newer model, so the grant
 * did nothing on every legacy-gated surface; and revoking an assignment left a
 * legacy row behind, so revocation did not revoke. Both directions are asserted
 * through `revoke_class_admin`, which itself requires `can_manage_class`.
 */
describe.skipIf(!hasEnv)("class admin models agree", () => {
  let world: TenantWorld;

  beforeAll(async () => {
    world = await buildTenantWorld();
  });

  afterAll(async () => {
    if (world) {
      await destroyTenantWorld(world);
    }
  });

  async function grantAssignment(userId: string) {
    const { data, error } = await world.admin
      .from("class_admin_assignments")
      .insert({
        class_id: world.a.keys.classId,
        university_id: world.a.keys.universityId,
        user_id: userId,
        granted_by: world.a.owner.id,
      })
      .select("id")
      .single();

    if (error || !data) {
      throw new Error(`Could not grant: ${error?.message}`);
    }

    return data.id as string;
  }

  /** Probes authority with a call that only a class manager may make. */
  function probe(client: TenantWorld["a"]["member"]["client"]) {
    return client.rpc("revoke_class_admin", {
      p_class_id: world.a.keys.classId,
      p_user_id: world.platform.id,
    });
  }

  it("makes a granted admin an admin for the legacy checks too", async () => {
    const assignmentId = await grantAssignment(world.a.member.id);

    const { error } = await probe(world.a.member.client);

    expect(error?.code).not.toBe("42501");

    await world.admin
      .from("class_admin_assignments")
      .delete()
      .eq("id", assignmentId);
  });

  it("stops treating a revoked admin as an admin", async () => {
    // The class must keep one active assignment, so give the owner one first.
    await grantAssignment(world.a.owner.id);

    const existing = await world.admin
      .from("class_admin_assignments")
      .select("id")
      .eq("class_id", world.a.keys.classId)
      .eq("user_id", world.a.ketua.id)
      .is("revoked_at", null)
      .maybeSingle();

    if (existing.error || !existing.data) {
      throw new Error(
        `The representative has no active assignment: ${existing.error?.message}`,
      );
    }

    expect((await probe(world.a.ketua.client)).error?.code).not.toBe("42501");

    const { error: revokeError } = await world.admin
      .from("class_admin_assignments")
      .update({ revoked_at: new Date().toISOString() })
      .eq("id", existing.data.id);

    expect(revokeError).toBeNull();

    const after = await probe(world.a.ketua.client);

    expect(after.error?.code).toBe("42501");
  });
});
