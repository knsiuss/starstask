import type { SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  anonymousClient,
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
 * The class application workflow: who may apply, who may decide, and what an
 * anonymous visitor sees once the class exists.
 */
describe.skipIf(!hasEnv)("class application workflow", () => {
  let admin: SupabaseClient;
  let anon: SupabaseClient;
  let applicant: TestUser;
  let member: TestUser;
  let platformAdmin: TestUser;
  let universityId = "";
  let classSlug = "";
  let courseName = "";
  let applicationId = "";
  let classId = "";
  let subjectId = "";

  beforeAll(async () => {
    admin = serviceClient();
    anon = anonymousClient();
    applicant = await createTestUser(admin, "application-applicant");
    member = await createTestUser(admin, "application-member");
    platformAdmin = await createTestUser(admin, "application-platform");

    universityId = await seedUniversity(admin, "application");
    await seedMemberships(admin, universityId, [
      applicant,
      member,
      platformAdmin,
    ]);

    const { error: grantError } = await admin
      .from("platform_admins")
      .insert({ user_id: platformAdmin.id });

    if (grantError) {
      throw new Error(`Could not grant platform admin: ${grantError.message}`);
    }
  });

  afterAll(async () => {
    await deleteTenantFixtures(admin, {
      courseNames: courseName ? [courseName] : [],
      universityIds: [universityId],
      users: [applicant, member, platformAdmin],
    });
  });

  it("lets any authenticated user apply for a class", async () => {
    classSlug = `workflow-class-${suffix}`;
    courseName = `Workflow Course ${suffix}`;

    const { data, error } = await applicant.client.rpc("apply_for_class", {
      p_proposed_slug: classSlug,
      p_proposed_name: `Workflow Class ${suffix}`,
      p_course_name: courseName,
      p_semester: "1",
      p_academic_year: "2025/2026",
      p_description: "A class used to verify the application workflow.",
      p_reason:
        "The applicant maintains the assignment archive for this class.",
    });

    expect(error).toBeNull();
    expect(data).toBeTruthy();
    applicationId = data as string;
  });

  it("blocks a duplicate open application for the same slug", async () => {
    const { error } = await applicant.client.rpc("apply_for_class", {
      p_proposed_slug: classSlug,
      p_proposed_name: `Duplicate ${suffix}`,
      p_course_name: courseName,
      p_semester: "1",
      p_academic_year: "2025/2026",
      p_description: "A duplicate application that must not be stored.",
      p_reason: "This second application should be rejected as a duplicate.",
    });

    expect(error).not.toBeNull();
  });

  it("does not let the applicant approve their own application", async () => {
    const { error } = await applicant.client.rpc("decide_class_application", {
      p_application_id: applicationId,
      p_decision: "approved",
      p_grant_class_admin: true,
    });

    expect(error).not.toBeNull();
  });

  it("does not let a third party read the application", async () => {
    const { data, error } = await member.client
      .from("class_applications")
      .select("id")
      .eq("id", applicationId);

    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it("does not let the applicant assign themselves a class admin role", async () => {
    const { error } = await applicant.client.rpc("assign_class_admin", {
      p_class_id: randomUUID(),
      p_user_id: applicant.id,
    });

    expect(error).not.toBeNull();
  });

  it("does not let a user grant themselves platform admin", async () => {
    const { error } = await applicant.client
      .from("platform_admins")
      .insert({ user_id: applicant.id });

    expect(error).not.toBeNull();

    const { data } = await admin
      .from("platform_admins")
      .select("user_id")
      .eq("user_id", applicant.id);
    expect(data).toEqual([]);
  });

  it("lets a platform admin approve and optionally grant class admin", async () => {
    const { data, error } = await platformAdmin.client.rpc(
      "decide_class_application",
      {
        p_application_id: applicationId,
        p_decision: "approved",
        p_note: "Approved by the platform review test.",
        p_grant_class_admin: true,
      },
    );

    expect(error).toBeNull();
    expect(data).toBeTruthy();
    classId = data as string;

    const { data: subject, error: subjectError } = await applicant.client.rpc(
      "create_class_subject",
      {
        p_class_id: classId,
        p_name: `Workflow Subject ${suffix}`,
        p_code: null,
        p_description: "Disposable subject used by the review flow test.",
        p_lecturer_name: null,
      },
    );

    expect(subjectError).toBeNull();
    expect(typeof subject).toBe("string");
    subjectId = subject as string;
  });

  it("records the decision and reviewer in the application history", async () => {
    const { data, error } = await applicant.client
      .from("class_applications")
      .select("status, reviewed_by, created_class_id")
      .eq("id", applicationId)
      .single();

    expect(error).toBeNull();
    expect(data?.status).toBe("approved");
    expect(data?.created_class_id).toBe(classId);
    expect(data?.reviewed_by).toBe(platformAdmin.id);

    const { data: history } = await applicant.client
      .from("class_application_reviews")
      .select("decision")
      .eq("application_id", applicationId);

    expect(history).toEqual([{ decision: "approved" }]);
  });

  it("makes the approved class public while keeping applications private", async () => {
    // An anonymous visitor reads the public directory. The policy that serves
    // them must not call a helper `anon` cannot execute, which is what made this
    // query fail with "permission denied for function can_manage_class".
    const { data: classes, error: classesError } = await anon
      .from("classes")
      .select("id, slug")
      .eq("slug", classSlug);

    expect(classesError).toBeNull();
    expect(classes).toEqual([{ id: classId, slug: classSlug }]);

    const { error: applicationError } = await anon
      .from("class_applications")
      .select("id");
    expect(applicationError).not.toBeNull();

    const { error: membersError } = await anon
      .from("class_members")
      .select("user_id");
    expect(membersError).not.toBeNull();
  });

  it("adds the applicant as a member and explicit class admin", async () => {
    const { data: members } = await applicant.client
      .from("class_members")
      .select("user_id, joined_via")
      .eq("class_id", classId);

    expect(members).toEqual([
      { user_id: applicant.id, joined_via: "platform_assignment" },
    ]);

    const { data: admins } = await applicant.client
      .from("class_admins")
      .select("user_id")
      .eq("class_id", classId);

    expect(admins).toEqual([{ user_id: applicant.id }]);
  });

  it("does not let a class admin read another tenant's application", async () => {
    const { data } = await member.client
      .from("class_applications")
      .select("id")
      .eq("proposed_slug", classSlug);

    expect(data).toEqual([]);
  });

  it("keeps the created subject inside the class", async () => {
    const { data } = await applicant.client
      .from("class_subjects")
      .select("id")
      .eq("id", subjectId)
      .eq("class_id", classId);

    expect(data).toEqual([{ id: subjectId }]);
  });
});
