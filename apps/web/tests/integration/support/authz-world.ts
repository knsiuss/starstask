import type { SupabaseClient } from "@supabase/supabase-js";
import { expect } from "vitest";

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
  makeInvitationToken,
  createSha256Hex,
  type TestUser,
} from "./harness";

/**
 * The cast the privileged-function suites share.
 *
 * `ketua` is the first student to join class A and therefore holds the
 * representative (class admin) row the bootstrap hands out; `plainMember` joins
 * second and holds no admin row. Any test that claims to refuse "a class member"
 * has to use `plainMember`, or it is quietly asserting that a class admin is
 * refused something a class admin may do.
 */
export type AuthzWorld = {
  admin: SupabaseClient;
  anon: SupabaseClient;
  platformAdmin: TestUser;
  classAdmin: TestUser;
  otherClassAdmin: TestUser;
  ketua: TestUser;
  plainMember: TestUser;
  outsider: TestUser;
  invitee: TestUser;
  verificationStudent: TestUser;
  classA: string;
  classB: string;
  subjectIdA: string;
  courseNames: string[];
  universityId: string;
};

export type RpcError = { code?: string } | null;

export async function buildAuthzWorld(): Promise<AuthzWorld> {
  const admin = serviceClient();
  const anon = anonymousClient();

  const platformAdmin = await createTestUser(admin, "authz-platform");
  const classAdmin = await createTestUser(admin, "authz-class-admin");
  const otherClassAdmin = await createTestUser(admin, "authz-other-admin");
  const ketua = await createTestUser(admin, "authz-ketua");
  const plainMember = await createTestUser(admin, "authz-member");
  const outsider = await createTestUser(admin, "authz-outsider");
  const invitee = await createTestUser(admin, "authz-invitee");
  const verificationStudent = await createTestUser(admin, "authz-verification");

  const everyone = [
    platformAdmin,
    classAdmin,
    otherClassAdmin,
    ketua,
    plainMember,
    outsider,
    invitee,
    verificationStudent,
  ];

  // The audit triggers require a tenant on every row they write, and
  // `apply_for_class` runs before any class exists, so the cast shares one
  // disposable university.
  const universityId = await seedUniversity(admin, "authz");
  await seedMemberships(admin, universityId, everyone);

  const { error: grantError } = await admin
    .from("platform_admins")
    .insert({ user_id: platformAdmin.id });

  if (grantError) {
    throw new Error(`Could not grant platform admin: ${grantError.message}`);
  }

  const createdA = await createClassAs(classAdmin, platformAdmin, "a");
  const createdB = await createClassAs(otherClassAdmin, platformAdmin, "b");
  const subjectIdA = await createSubject(classAdmin, createdA.classId, "a");

  await joinClass(ketua, classAdmin, createdA.classId);
  await joinClass(plainMember, classAdmin, createdA.classId);

  return {
    admin,
    anon,
    platformAdmin,
    classAdmin,
    otherClassAdmin,
    ketua,
    plainMember,
    outsider,
    invitee,
    verificationStudent,
    classA: createdA.classId,
    classB: createdB.classId,
    subjectIdA,
    courseNames: [createdA.courseName, createdB.courseName],
    universityId,
  };
}

export async function destroyAuthzWorld(world: AuthzWorld): Promise<void> {
  await deleteTenantFixtures(world.admin, {
    courseNames: world.courseNames,
    universityIds: [world.universityId],
    users: [
      world.platformAdmin,
      world.classAdmin,
      world.otherClassAdmin,
      world.ketua,
      world.plainMember,
      world.outsider,
      world.invitee,
      world.verificationStudent,
    ],
  });
}

export async function createInvitation(
  inviter: TestUser,
  classId: string,
  options: { emailRestriction?: string; maxUses?: number } = {},
): Promise<{ token: string; invitationId: string }> {
  const token = makeInvitationToken();
  const { data, error } = await inviter.client.rpc("create_class_invitation", {
    p_class_id: classId,
    p_token_hash: createSha256Hex(token),
    p_expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    p_max_uses: options.maxUses ?? 1,
    p_email_restriction: options.emailRestriction ?? null,
  });

  if (error || typeof data !== "string") {
    throw new Error(`Could not create invitation: ${error?.message}`);
  }

  return { token, invitationId: data };
}

export { submitClassAssignment as submitAssignment } from "./harness";

export async function createSubmittedLeaveRequest(
  student: TestUser,
  classId: string,
): Promise<string> {
  const { data, error } = await student.client.rpc("create_leave_request", {
    p_class_id: classId,
    p_leave_start_date: "2026-11-02",
    p_leave_end_date: "2026-11-03",
    p_reason_category: "illness",
    p_explanation: "A medical appointment requires an excused absence.",
    p_document_issue_date: "2026-11-01",
  });

  const row = Array.isArray(data) ? data[0] : null;

  if (error || !row || typeof row.id !== "string") {
    throw new Error(`Could not create leave request: ${error?.message}`);
  }

  const { error: evidenceError } = await student.client.rpc(
    "add_leave_request_evidence",
    {
      p_request_id: row.id,
      p_storage_path: `${student.id}/${row.id}/surat.pdf`,
      p_original_filename: "surat.pdf",
      p_mime_type: "application/pdf",
      p_file_size: 1024,
    },
  );

  if (evidenceError) {
    throw new Error(`Could not attach evidence: ${evidenceError.message}`);
  }

  const { error: submitError } = await student.client.rpc(
    "submit_leave_request",
    { p_request_id: row.id },
  );

  if (submitError) {
    throw new Error(`Could not submit leave request: ${submitError.message}`);
  }

  return row.id;
}

export function expectDenied(error: RpcError, code = "42501"): void {
  expect(error?.code).toBe(code);
}
