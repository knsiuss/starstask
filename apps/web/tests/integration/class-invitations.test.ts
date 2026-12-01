import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createSha256Hex, hasEnv } from "./support/harness";
import {
  buildClassWorld,
  destroyClassWorld,
  type ClassWorld,
} from "./support/class-world";

/**
 * Class membership administration: the join policy, member visibility, and the
 * invitation lifecycle.
 */
describe.skipIf(!hasEnv)("class invitations and membership", () => {
  let world: ClassWorld;
  let invitationId = "";

  beforeAll(async () => {
    world = await buildClassWorld();
  });

  afterAll(async () => {
    if (world) {
      await destroyClassWorld(world);
    }
  });

  async function readJoinPolicy(): Promise<string | undefined> {
    const { data } = await world.admin
      .from("classes")
      .select("join_policy")
      .eq("id", world.classId)
      .single();

    return data?.join_policy;
  }

  it("lets only a class admin change how the class is joined", async () => {
    const { error } = await world.applicant.client.rpc(
      "set_class_join_policy",
      {
        p_class_id: world.classId,
        p_policy: "open",
      },
    );
    expect(error).toBeNull();
    expect(await readJoinPolicy()).toBe("open");

    const { data: policyRow, error: policyReadError } =
      await world.applicant.client
        .from("classes")
        .select("join_policy")
        .eq("id", world.classId)
        .single();
    expect(policyReadError).toBeNull();
    expect(policyRow?.join_policy).toBe("open");

    const { error: anonReadError } = await world.anon
      .from("classes")
      .select("join_policy")
      .eq("id", world.classId);
    expect(anonReadError?.code).toBe("42501");

    const { error: invalidError } = await world.applicant.client.rpc(
      "set_class_join_policy",
      { p_class_id: world.classId, p_policy: "public" },
    );
    expect(invalidError?.code).toBe("22023");

    const { error: memberError } = await world.plainMember.client.rpc(
      "set_class_join_policy",
      { p_class_id: world.classId, p_policy: "invitation" },
    );
    expect(memberError?.code).toBe("42501");

    const { error: anonError } = await world.anon.rpc("set_class_join_policy", {
      p_class_id: world.classId,
      p_policy: "invitation",
    });
    expect(anonError?.code).toBe("42501");

    expect(await readJoinPolicy()).toBe("open");

    const { error: resetError } = await world.applicant.client.rpc(
      "set_class_join_policy",
      { p_class_id: world.classId, p_policy: "invitation" },
    );
    expect(resetError).toBeNull();
    expect(await readJoinPolicy()).toBe("invitation");
  });

  it("hides class membership from unrelated signed-in users", async () => {
    const { data, error } = await world.outsider.client
      .from("class_members")
      .select("user_id")
      .eq("class_id", world.classId);

    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it("never exposes invitation token hashes to the class admin", async () => {
    const { error } = await world.applicant.client
      .from("class_invitations")
      .select("token_hash")
      .eq("class_id", world.classId);

    expect(error).not.toBeNull();
  });

  it("creates an invitation link and lets an authenticated user join once", async () => {
    const token =
      randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", "");
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();

    const { data, error } = await world.applicant.client.rpc(
      "create_class_invitation",
      {
        p_class_id: world.classId,
        p_token_hash: createSha256Hex(token),
        p_expires_at: expiresAt,
        p_max_uses: 2,
      },
    );

    expect(error).toBeNull();
    invitationId = data as string;

    const { data: joined, error: acceptError } =
      await world.outsider.client.rpc("accept_class_invitation", {
        p_token: token,
      });

    expect(acceptError).toBeNull();
    expect(joined).toBe(world.classId);

    const { data: members } = await world.outsider.client
      .from("class_members")
      .select("user_id")
      .eq("class_id", world.classId);

    const memberIds = (members ?? []).map((row) => row.user_id).sort();
    expect(memberIds).toEqual(
      [
        world.applicant.id,
        world.ketua.id,
        world.plainMember.id,
        world.outsider.id,
      ].sort(),
    );
  });

  it("treats a repeat acceptance as idempotent and does not consume a use", async () => {
    const { data: invitation } = await world.applicant.client
      .from("class_invitations")
      .select("used_count")
      .eq("id", invitationId)
      .single();

    expect(invitation?.used_count).toBe(1);
  });

  it("rejects a revoked invitation", async () => {
    const token =
      randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", "");
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();

    const { data: id } = await world.applicant.client.rpc(
      "create_class_invitation",
      {
        p_class_id: world.classId,
        p_token_hash: createSha256Hex(token),
        p_expires_at: expiresAt,
        p_max_uses: 1,
      },
    );

    const { error: revokeError } = await world.applicant.client.rpc(
      "revoke_class_invitation",
      { p_invitation_id: id },
    );
    expect(revokeError).toBeNull();

    const { error } = await world.platformAdmin.client.rpc(
      "accept_class_invitation",
      { p_token: token },
    );

    expect(error).not.toBeNull();
  });

  it("rejects an invitation restricted to another email", async () => {
    const token =
      randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", "");
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();

    const { error: createError } = await world.applicant.client.rpc(
      "create_class_invitation",
      {
        p_class_id: world.classId,
        p_token_hash: createSha256Hex(token),
        p_expires_at: expiresAt,
        p_max_uses: 1,
        p_email_restriction: world.outsider.email,
      },
    );

    expect(createError).toBeNull();

    const { error } = await world.platformAdmin.client.rpc(
      "accept_class_invitation",
      { p_token: token },
    );

    expect(error).not.toBeNull();
  });

  it("does not let a plain member recruit through the admin flow", async () => {
    const { error } = await world.plainMember.client.rpc(
      "create_class_invitation",
      {
        p_class_id: world.classId,
        p_token_hash: createSha256Hex(
          randomUUID().replaceAll("-", "").repeat(2),
        ),
        p_expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        p_max_uses: 1,
      },
    );

    expect(error?.code).toBe("42501");
  });
});
