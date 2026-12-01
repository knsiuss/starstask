import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import {
  anonymousClient,
  createClassAs,
  createSubject,
  createTestUser,
  deleteTenantFixtures,
  joinClass,
  membershipId,
  seedMemberships,
  seedUniversity,
  serviceClient,
  type TestUser,
} from "./harness";
import { seedTenantRecords, type TenantRecordKeys } from "./tenant-records";

/**
 * Two independent tenants with the sensitive row types seeded in each.
 *
 * The fixtures answer one question: can a user who belongs to university A reach
 * a row that belongs to university B? Every class row is created through the
 * product's own flow (so `class_admins` and `class_members` look the way the
 * application leaves them) and the record rows come from `seedTenantRecords`.
 */
export type TenantKeys = TenantRecordKeys & {
  universityId: string;
  classId: string;
  courseId: string;
  offeringId: string;
  subjectId: string;
  classMemberIds: string[];
};

export type Tenant = {
  /** Created the class and holds the explicit class admin row. */
  owner: TestUser;
  /** First student to join, so the representative bootstrap applies. */
  ketua: TestUser;
  /** Second student to join, so this account is a plain class member. */
  member: TestUser;
  keys: TenantKeys;
};

export type TenantWorld = {
  admin: SupabaseClient;
  anon: SupabaseClient;
  platform: TestUser;
  a: Tenant;
  b: Tenant;
  courseNames: string[];
  universityIds: string[];
};

type SeedInput = {
  admin: SupabaseClient;
  label: "a" | "b";
  platform: TestUser;
};

function requireId(
  result: { data: { id?: unknown } | null; error: { message: string } | null },
  what: string,
): string {
  if (result.error || !result.data?.id) {
    throw new Error(`Could not seed ${what}: ${result.error?.message}`);
  }

  return result.data.id as string;
}

async function seedTenant(input: SeedInput): Promise<{
  tenant: Tenant;
  courseName: string;
}> {
  const { admin, label, platform } = input;

  const owner = await createTestUser(admin, `${label}-owner`);
  const ketua = await createTestUser(admin, `${label}-ketua`);
  const member = await createTestUser(admin, `${label}-member`);
  const universityId = await seedUniversity(admin, label);

  await seedMemberships(admin, universityId, [owner, ketua, member]);

  const { classId, courseName } = await createClassAs(
    owner,
    platform,
    `${label}-${randomUUID().slice(0, 4)}`,
  );

  // A class approved from an application has no tenant of its own; the real
  // flows attach one, and the offering, grade, and attendance tables key on it.
  const attach = await admin
    .from("classes")
    .update({ university_id: universityId })
    .eq("id", classId);

  if (attach.error) {
    throw new Error(
      `Could not attach the class tenant: ${attach.error.message}`,
    );
  }

  const subjectId = await createSubject(owner, classId, `${label}-subject`);

  await joinClass(ketua, owner, classId);
  await joinClass(member, owner, classId);

  const classRow = await admin
    .from("classes")
    .select("course_id")
    .eq("id", classId)
    .single();

  if (classRow.error || !classRow.data) {
    throw new Error(
      `Could not read the class course: ${classRow.error?.message}`,
    );
  }

  const courseId = classRow.data.course_id as string;

  const offeringId = requireId(
    await admin
      .from("course_offerings")
      .insert({
        university_id: universityId,
        class_id: classId,
        course_id: courseId,
        lecturer_name: `Lecturer ${label}`,
        status: "open",
        created_by: owner.id,
      })
      .select("id")
      .single(),
    "offering",
  );

  const identityRows = await admin
    .from("student_identities")
    .insert([
      {
        university_membership_id: await membershipId(
          admin,
          universityId,
          member.id,
        ),
        university_id: universityId,
        student_id: `S-${label}-M-${randomUUID().slice(0, 8)}`,
        status: "active",
        created_by: owner.id,
      },
      {
        university_membership_id: await membershipId(
          admin,
          universityId,
          ketua.id,
        ),
        university_id: universityId,
        student_id: `S-${label}-K-${randomUUID().slice(0, 8)}`,
        status: "active",
        created_by: owner.id,
      },
    ])
    .select("id, university_membership_id");

  if (identityRows.error || !identityRows.data) {
    throw new Error(
      `Could not seed student identities: ${identityRows.error?.message}`,
    );
  }

  const memberMembership = await membershipId(admin, universityId, member.id);
  const memberIdentity = identityRows.data.find(
    (row) => row.university_membership_id === memberMembership,
  );

  if (!memberIdentity) {
    throw new Error("Could not resolve the seeded student identity");
  }

  const records = await seedTenantRecords({
    admin,
    label,
    owner,
    ketua,
    member,
    universityId,
    classId,
    courseId,
    offeringId,
    subjectId,
    memberIdentityId: memberIdentity.id as string,
  });

  const members = await admin
    .from("class_members")
    .select("user_id")
    .eq("class_id", classId);

  return {
    courseName,
    tenant: {
      owner,
      ketua,
      member,
      keys: {
        ...records,
        universityId,
        classId,
        courseId,
        offeringId,
        subjectId,
        classMemberIds: (members.data ?? []).map(
          (row) => row.user_id as string,
        ),
      },
    },
  };
}

export async function buildTenantWorld(): Promise<TenantWorld> {
  const admin = serviceClient();
  const platform = await createTestUser(admin, "platform-isolation");

  const platformUniversity = await seedUniversity(admin, "platform");
  await seedMemberships(admin, platformUniversity, [platform]);

  const { error: grantError } = await admin
    .from("platform_admins")
    .insert({ user_id: platform.id });

  if (grantError) {
    throw new Error(`Could not grant platform admin: ${grantError.message}`);
  }

  const seededA = await seedTenant({ admin, label: "a", platform });
  const seededB = await seedTenant({ admin, label: "b", platform });

  return {
    admin,
    anon: anonymousClient(),
    platform,
    a: seededA.tenant,
    b: seededB.tenant,
    courseNames: [seededA.courseName, seededB.courseName],
    universityIds: [
      seededA.tenant.keys.universityId,
      seededB.tenant.keys.universityId,
      platformUniversity,
    ],
  };
}

export async function destroyTenantWorld(world: TenantWorld): Promise<void> {
  await deleteTenantFixtures(world.admin, {
    courseNames: world.courseNames,
    universityIds: world.universityIds,
    users: [
      world.a.owner,
      world.a.ketua,
      world.a.member,
      world.b.owner,
      world.b.ketua,
      world.b.member,
      world.platform,
    ],
  });
}
