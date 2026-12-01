import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  createTestUser,
  deleteTenantFixtures,
  hasEnv,
  seedMemberships,
  seedUniversity,
  serviceClient,
  type TestUser,
} from "./support/harness";

/**
 * Storage policy gates.
 *
 * `avatars` is a public bucket on purpose, so the test asserts the object
 * survives a cross-user delete. `verification-evidence` is private and scopes
 * SELECT to the owner, so a cross-user signed URL must fail.
 */
describe.skipIf(!hasEnv)("negative storage gates", () => {
  let admin: SupabaseClient;
  let userA: TestUser;
  let userB: TestUser;
  let universityId = "";

  beforeAll(async () => {
    admin = serviceClient();
    userA = await createTestUser(admin, "storage-a");
    userB = await createTestUser(admin, "storage-b");
    universityId = await seedUniversity(admin, "storage");
    await seedMemberships(admin, universityId, [userA, userB]);
  });

  afterAll(async () => {
    await deleteTenantFixtures(admin, {
      courseNames: [],
      universityIds: [universityId],
      users: [userA, userB],
    });
  });

  it("denies a cross-user avatar write/delete", async () => {
    const path = `${userB.id}/avatar.png`;
    const { error: uploadError } = await admin.storage
      .from("avatars")
      .upload(path, new Blob(["negative"], { type: "image/png" }), {
        upsert: true,
      });

    if (uploadError) {
      throw new Error(`Could not seed avatar: ${uploadError.message}`);
    }

    await userA.client.storage.from("avatars").remove([path]);

    const { data: remaining } = await admin.storage
      .from("avatars")
      .list(userB.id, { limit: 10 });

    expect(
      (remaining ?? []).some((object) => object.name === "avatar.png"),
    ).toBe(true);

    await admin.storage.from("avatars").remove([path]);
  });

  it("denies signed URLs for another user's private object", async () => {
    const path = `${userB.id}/signed.png`;
    const { error: uploadError } = await admin.storage
      .from("verification-evidence")
      .upload(path, new Blob(["signed"], { type: "image/png" }), {
        upsert: true,
      });

    if (uploadError) {
      throw new Error(`Could not seed evidence: ${uploadError.message}`);
    }

    const { error } = await userA.client.storage
      .from("verification-evidence")
      .createSignedUrl(path, 60);

    expect(error).not.toBeNull();

    await admin.storage.from("verification-evidence").remove([path]);
  });
});
