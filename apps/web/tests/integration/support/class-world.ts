import type { SupabaseClient } from "@supabase/supabase-js";

import {
  anonymousClient,
  createClassAs,
  createSubject,
  createTestUser,
  deleteTenantFixtures,
  joinClass,
  seedMemberships,
  seedUniversity,
  serviceClient,
  type TestUser,
} from "./harness";

/**
 * An approved, active class with the roles the class workflows care about.
 *
 * `applicant` applied for the class and holds the explicit class admin row,
 * `ketua` joined first and received the representative row, and `plainMember`
 * joined second so it holds no admin row at all. Tests that mean "a regular
 * member" must use `plainMember`.
 */
export type ClassWorld = {
  admin: SupabaseClient;
  anon: SupabaseClient;
  platformAdmin: TestUser;
  applicant: TestUser;
  ketua: TestUser;
  plainMember: TestUser;
  outsider: TestUser;
  classId: string;
  classSlug: string;
  courseName: string;
  subjectId: string;
  universityId: string;
};

export async function buildClassWorld(): Promise<ClassWorld> {
  const admin = serviceClient();
  const anon = anonymousClient();

  const platformAdmin = await createTestUser(admin, "class-platform");
  const applicant = await createTestUser(admin, "class-applicant");
  const ketua = await createTestUser(admin, "class-ketua");
  const plainMember = await createTestUser(admin, "class-member");
  const outsider = await createTestUser(admin, "class-outsider");

  const universityId = await seedUniversity(admin, "class");
  await seedMemberships(admin, universityId, [
    platformAdmin,
    applicant,
    ketua,
    plainMember,
    outsider,
  ]);

  const { error: grantError } = await admin
    .from("platform_admins")
    .insert({ user_id: platformAdmin.id });

  if (grantError) {
    throw new Error(`Could not grant platform admin: ${grantError.message}`);
  }

  const created = await createClassAs(applicant, platformAdmin, "workflow");
  const subjectId = await createSubject(applicant, created.classId, "workflow");

  await joinClass(ketua, applicant, created.classId);
  await joinClass(plainMember, applicant, created.classId);

  return {
    admin,
    anon,
    platformAdmin,
    applicant,
    ketua,
    plainMember,
    outsider,
    classId: created.classId,
    classSlug: created.slug,
    courseName: created.courseName,
    subjectId,
    universityId,
  };
}

export async function destroyClassWorld(world: ClassWorld): Promise<void> {
  await deleteTenantFixtures(world.admin, {
    courseNames: [world.courseName],
    universityIds: [world.universityId],
    users: [
      world.platformAdmin,
      world.applicant,
      world.ketua,
      world.plainMember,
      world.outsider,
    ],
  });
}

export async function readClassStatus(
  admin: SupabaseClient,
  classId: string,
): Promise<string | null> {
  const { data } = await admin
    .from("classes")
    .select("status")
    .eq("id", classId)
    .single();

  return (data?.status as string | undefined) ?? null;
}
