import { createHash, randomUUID } from "node:crypto";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Shared plumbing for the database authorization suites.
 *
 * Every suite talks to a disposable local Supabase project and builds its own
 * tenants, so nothing here may assume a pre-seeded row. The helpers only use
 * public surfaces (auth admin, PostgREST, RPCs); no suite reaches into the
 * database with SQL.
 */
export const url = process.env.SUPABASE_TEST_URL ?? "";
export const anonKey = process.env.SUPABASE_TEST_ANON_KEY ?? "";
export const serviceRoleKey = process.env.SUPABASE_TEST_SERVICE_ROLE_KEY ?? "";

export const hasEnv = Boolean(url && anonKey && serviceRoleKey);
export const suffix = randomUUID().slice(0, 8);

const PASSWORD = `test-${randomUUID()}`;

export type TestUser = {
  id: string;
  email: string;
  client: SupabaseClient;
};

export function serviceClient(): SupabaseClient {
  return createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function anonymousClient(): SupabaseClient {
  return createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export async function createTestUser(
  admin: SupabaseClient,
  label: string,
): Promise<TestUser> {
  const email = `starstask-${suffix}-${label}@example.test`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: `Test ${label}` },
  });

  if (error || !data.user) {
    throw new Error(`Could not create test user ${label}: ${error?.message}`);
  }

  const client = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error: signInError } = await client.auth.signInWithPassword({
    email,
    password: PASSWORD,
  });

  if (signInError) {
    throw new Error(
      `Could not sign in test user ${label}: ${signInError.message}`,
    );
  }

  return { id: data.user.id, email, client };
}

export async function seedUniversity(
  admin: SupabaseClient,
  label: string,
): Promise<string> {
  const { data, error } = await admin
    .from("universities")
    .insert({
      slug: `test-uni-${label}-${suffix}`,
      name: `Test University ${label} ${suffix}`,
      status: "active",
    })
    .select("id")
    .single();

  if (error || !data) {
    throw new Error(`Could not seed university: ${error?.message}`);
  }

  return data.id as string;
}

/**
 * Audit inserts require a tenant, so every test user gets a membership in the
 * disposable university that owns the fixtures.
 */
export async function seedMemberships(
  admin: SupabaseClient,
  universityId: string,
  users: TestUser[],
  role = "student",
): Promise<void> {
  const { error } = await admin.from("university_memberships").insert(
    users.map((user) => ({
      user_id: user.id,
      university_id: universityId,
      role,
      status: "active",
    })),
  );

  if (error) {
    throw new Error(`Could not seed university memberships: ${error.message}`);
  }
}

export async function membershipId(
  admin: SupabaseClient,
  universityId: string,
  userId: string,
): Promise<string> {
  const { data, error } = await admin
    .from("university_memberships")
    .select("id")
    .eq("university_id", universityId)
    .eq("user_id", userId)
    .single();

  if (error || !data) {
    throw new Error(`Could not read membership: ${error?.message}`);
  }

  return data.id as string;
}

/**
 * The class flow the product uses: a student applies, a platform admin approves
 * and grants the class admin row. Building classes this way keeps the fixtures
 * honest about which rows the application can actually create.
 */
export async function createClassAs(
  applicant: TestUser,
  platformAdmin: TestUser,
  label: string,
): Promise<{ classId: string; slug: string; courseName: string }> {
  const slug = `test-class-${label}-${suffix}`;
  const courseName = `Test Course ${label} ${suffix}`;

  const { data: applicationId, error: applyError } = await applicant.client.rpc(
    "apply_for_class",
    {
      p_proposed_slug: slug,
      p_proposed_name: `Test Class ${label} ${suffix}`,
      p_course_name: courseName,
      p_semester: "1",
      p_academic_year: "2025/2026",
      p_description: "A disposable class used to verify authorization.",
      p_reason:
        "The applicant maintains the assignment archive for this class.",
    },
  );

  if (applyError || typeof applicationId !== "string") {
    throw new Error(`Could not apply for class: ${applyError?.message}`);
  }

  const { data: classId, error: decideError } = await platformAdmin.client.rpc(
    "decide_class_application",
    {
      p_application_id: applicationId,
      p_decision: "approved",
      p_grant_class_admin: true,
      p_note: "Approved by the disposable authorization fixture.",
    },
  );

  if (decideError || typeof classId !== "string") {
    throw new Error(`Could not approve class: ${decideError?.message}`);
  }

  return { classId, slug, courseName };
}

export async function createSubject(
  inviter: TestUser,
  classId: string,
  label: string,
): Promise<string> {
  const { data, error } = await inviter.client.rpc("create_class_subject", {
    p_class_id: classId,
    p_name: `Test Subject ${label} ${suffix}`,
    p_code: null,
    p_description: "A disposable subject used to verify authorization.",
    p_lecturer_name: null,
  });

  if (error || typeof data !== "string") {
    throw new Error(`Could not create subject: ${error?.message}`);
  }

  return data;
}

export async function submitClassAssignment(
  author: TestUser,
  classId: string,
  subjectId: string,
  title: string,
): Promise<string> {
  const { data, error } = await author.client.rpc("submit_class_assignment", {
    p_class_id: classId,
    p_title: title,
    p_description: "A complete submission used to verify authorization.",
    p_assignment_type: "individual",
    p_tags: ["authz"],
    p_subject_id: subjectId,
  });

  if (error || typeof data !== "string") {
    throw new Error(`Could not submit assignment: ${error?.message}`);
  }

  return data;
}

export async function joinClass(
  user: TestUser,
  inviter: TestUser,
  classId: string,
): Promise<void> {
  const token =
    randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", "");
  const { error: inviteError } = await inviter.client.rpc(
    "create_class_invitation",
    {
      p_class_id: classId,
      p_token_hash: createSha256Hex(token),
      p_expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
      p_max_uses: 1,
      p_email_restriction: null,
    },
  );

  if (inviteError) {
    throw new Error(`Could not create invitation: ${inviteError.message}`);
  }

  const { error } = await user.client.rpc("accept_class_invitation", {
    p_token: token,
  });

  if (error) {
    throw new Error(`Could not join class: ${error.message}`);
  }
}

export function makeInvitationToken(): string {
  return randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", "");
}

export function createSha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/**
 * Deleting the users first cascades their rows; the class then has no history
 * left, and the course can follow because `classes.course_id` is RESTRICT.
 */
export async function deleteTenantFixtures(
  admin: SupabaseClient,
  options: {
    courseNames: string[];
    universityIds: string[];
    users: TestUser[];
  },
): Promise<void> {
  for (const user of options.users) {
    if (user) {
      await admin.auth.admin.deleteUser(user.id);
    }
  }

  if (options.courseNames.length > 0) {
    await admin.from("classes").delete().in("course_name", options.courseNames);
    await admin.from("courses").delete().in("name", options.courseNames);
  }

  for (const universityId of options.universityIds) {
    await admin
      .from("university_memberships")
      .delete()
      .eq("university_id", universityId);
    await admin.from("universities").delete().eq("id", universityId);
  }
}
