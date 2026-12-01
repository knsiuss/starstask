import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  anonymousClient,
  createClassAs,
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
 * Anonymous reading of the public directories.
 *
 * A row-level security expression runs with the caller's privileges, so a policy
 * that lists `anon` breaks completely when it calls a helper `anon` may not
 * execute: the visitor gets "permission denied for function" instead of the
 * public rows. These tests pin the anonymous surface: the public class and
 * session directories work, and nothing else does.
 */
describe.skipIf(!hasEnv)("anonymous public directories", () => {
  let admin: ReturnType<typeof serviceClient>;
  let anon: ReturnType<typeof anonymousClient>;
  let platform: TestUser;
  let owner: TestUser;
  let classId = "";
  let slug = "";
  let courseName = "";
  let draftId = "";
  let archivedId = "";
  let publicSessionId = "";
  let classSessionId = "";
  let universityId = "";
  const extraCourseNames: string[] = [];

  beforeAll(async () => {
    admin = serviceClient();
    anon = anonymousClient();
    platform = await createTestUser(admin, "anon-platform");
    owner = await createTestUser(admin, "anon-owner");
    universityId = await seedUniversity(admin, "anon");
    await seedMemberships(admin, universityId, [platform, owner]);

    const { error: grantError } = await admin
      .from("platform_admins")
      .insert({ user_id: platform.id });

    if (grantError) {
      throw new Error(`Could not grant platform admin: ${grantError.message}`);
    }

    const created = await createClassAs(owner, platform, "anon");
    classId = created.classId;
    slug = created.slug;
    courseName = created.courseName;

    const courseId = await readCourseId(admin, classId);

    const draft = await admin
      .from("classes")
      .insert({
        slug: `anon-draft-${suffix}`,
        name: `Anonymous draft ${suffix}`,
        description: "A draft class that anonymous visitors must not see.",
        course_id: courseId,
        course_name: courseName,
        semester: "2",
        academic_year: "2098/2099",
        status: "draft",
        created_by: owner.id,
      })
      .select("id")
      .single();

    if (draft.error || !draft.data) {
      throw new Error(`Could not seed draft class: ${draft.error?.message}`);
    }

    draftId = draft.data.id as string;

    // The manager branch of the policy reads `class_admins`, so the draft needs
    // its membership and admin rows before the owner can see it.
    const draftMember = await admin.from("class_members").insert({
      class_id: draftId,
      user_id: owner.id,
      joined_via: "platform_assignment",
    });

    if (draftMember.error) {
      throw new Error(
        `Could not seed the draft membership: ${draftMember.error.message}`,
      );
    }

    const draftAdmin = await admin.from("class_admins").insert({
      class_id: draftId,
      user_id: owner.id,
      assigned_by: platform.id,
    });

    if (draftAdmin.error) {
      throw new Error(
        `Could not seed the draft admin: ${draftAdmin.error.message}`,
      );
    }

    const archived = await admin
      .from("classes")
      .insert({
        slug: `anon-archived-${suffix}`,
        name: `Anonymous archived ${suffix}`,
        description: "An archived class that anonymous visitors must not see.",
        course_id: courseId,
        course_name: courseName,
        semester: "2",
        academic_year: "2098/2099",
        status: "archived",
        archived_at: new Date().toISOString(),
        created_by: owner.id,
      })
      .select("id")
      .single();

    if (archived.error || !archived.data) {
      throw new Error(
        `Could not seed archived class: ${archived.error?.message}`,
      );
    }

    archivedId = archived.data.id as string;

    const sessions = await admin
      .from("discussion_sessions")
      .insert([
        {
          class_id: classId,
          organizer_id: owner.id,
          title: `Public session ${suffix}`,
          description: "A public discussion session open to all visitors.",
          session_type: "online",
          meeting_url: "https://meet.example.test/public",
          starts_at: "2026-11-02T02:00:00.000Z",
          ends_at: "2026-11-02T03:00:00.000Z",
          visibility: "public",
        },
        {
          class_id: classId,
          organizer_id: owner.id,
          title: `Class session ${suffix}`,
          description: "A session that only class members may discover.",
          session_type: "online",
          meeting_url: "https://meet.example.test/class",
          starts_at: "2026-11-03T02:00:00.000Z",
          ends_at: "2026-11-03T03:00:00.000Z",
          visibility: "class_members",
        },
      ])
      .select("id, visibility");

    if (sessions.error || !sessions.data) {
      throw new Error(`Could not seed sessions: ${sessions.error?.message}`);
    }

    publicSessionId = sessions.data.find((row) => row.visibility === "public")
      ?.id as string;
    classSessionId = sessions.data.find(
      (row) => row.visibility === "class_members",
    )?.id as string;
  });

  afterAll(async () => {
    if (!admin) {
      return;
    }

    for (const course of [courseName, ...extraCourseNames]) {
      await admin.from("classes").delete().eq("course_name", course);
    }

    await deleteTenantFixtures(admin, {
      courseNames: [courseName, ...extraCourseNames],
      universityIds: [universityId],
      users: [owner, platform],
    });
  });

  it("lets an anonymous visitor read an active class", async () => {
    const { data, error } = await anon
      .from("classes")
      .select("id, slug")
      .eq("id", classId);

    expect(error).toBeNull();
    expect(data).toEqual([{ id: classId, slug }]);
  });

  it("hides draft and archived classes from an anonymous visitor", async () => {
    const { data, error } = await anon
      .from("classes")
      .select("id")
      .in("id", [draftId, archivedId]);

    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it("keeps non-public class columns out of the anonymous grant", async () => {
    const { data, error } = await anon
      .from("classes")
      .select("join_policy")
      .eq("id", classId);

    expect(error?.code).toBe("42501");
    expect(data).toBeNull();
  });

  it("keeps applications and memberships closed to anonymous visitors", async () => {
    const applications = await anon.from("class_applications").select("id");
    const members = await anon.from("class_members").select("user_id");

    expect(applications.error?.code).toBe("42501");
    expect(members.error?.code).toBe("42501");
  });

  it("shows public sessions and hides class-only sessions", async () => {
    const { data, error } = await anon
      .from("discussion_sessions")
      .select("id, visibility")
      .in("id", [publicSessionId, classSessionId]);

    expect(error).toBeNull();
    expect(data).toEqual([{ id: publicSessionId, visibility: "public" }]);
  });

  it("still gives a signed-in manager their own draft class", async () => {
    const { data, error } = await owner.client
      .from("classes")
      .select("id, status")
      .eq("id", draftId);

    expect(error).toBeNull();
    expect(data).toEqual([{ id: draftId, status: "draft" }]);
  });
});

async function readCourseId(
  admin: ReturnType<typeof serviceClient>,
  classId: string,
): Promise<string> {
  const { data, error } = await admin
    .from("classes")
    .select("course_id")
    .eq("id", classId)
    .single();

  if (error || !data) {
    throw new Error(`Could not read the class course: ${error?.message}`);
  }

  return data.course_id as string;
}
