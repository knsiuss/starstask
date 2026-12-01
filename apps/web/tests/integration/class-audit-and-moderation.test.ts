import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { hasEnv, submitClassAssignment } from "./support/harness";
import {
  buildClassWorld,
  destroyClassWorld,
  type ClassWorld,
} from "./support/class-world";

/**
 * The class audit trail and platform moderation.
 *
 * The trail records who reviewed what, so it is readable by the class admin and
 * the platform admins only. A regular member - including a representative who
 * is not an admin of this class - must not see a single row.
 */
describe.skipIf(!hasEnv)("class audit trail and moderation", () => {
  let world: ClassWorld;
  let submissionId = "";

  beforeAll(async () => {
    world = await buildClassWorld();
    submissionId = await submitClassAssignment(
      world.plainMember,
      world.classId,
      world.subjectId,
      "Audit target submission",
    );

    const { error } = await world.applicant.client.rpc(
      "review_class_assignment",
      { p_assignment_id: submissionId, p_decision: "approved" },
    );

    if (error) {
      throw new Error(`Could not approve the fixture: ${error.message}`);
    }
  });

  afterAll(async () => {
    if (world) {
      await destroyClassWorld(world);
    }
  });

  it("lets only the class admin and platform admins read the audit trail", async () => {
    const { data: classAdminRows, error: adminError } =
      await world.applicant.client
        .from("audit_logs")
        .select("action")
        .eq("class_id", world.classId);

    expect(adminError).toBeNull();
    expect(
      classAdminRows?.some((row) => row.action === "assignment_approved"),
    ).toBe(true);

    const { data: plainMemberRows, error: memberError } =
      await world.plainMember.client
        .from("audit_logs")
        .select("action")
        .eq("class_id", world.classId);

    expect(memberError).toBeNull();
    expect(plainMemberRows).toEqual([]);

    const { data: outsiderRows } = await world.outsider.client
      .from("audit_logs")
      .select("action")
      .eq("class_id", world.classId);

    expect(outsiderRows).toEqual([]);

    const { data: platformRows } = await world.platformAdmin.client
      .from("audit_logs")
      .select("action")
      .eq("class_id", world.classId)
      .eq("action", "assignment_approved");

    expect(platformRows?.length).toBeGreaterThanOrEqual(1);
  });

  it("notifies the reporter when a report is reviewed", async () => {
    const { data: reportId, error: reportError } =
      await world.platformAdmin.client.rpc("report_assignment", {
        p_assignment_id: submissionId,
        p_reason: "wrong_details",
        p_note: "The brief lists the wrong submission format.",
      });

    expect(reportError).toBeNull();
    expect(reportId).toBeTruthy();

    const { error: reviewError } = await world.applicant.client.rpc(
      "review_assignment_report",
      {
        p_report_id: reportId,
        p_status: "resolved",
        p_note: "Corrected the format in the brief.",
      },
    );

    expect(reviewError).toBeNull();

    const { data } = await world.admin
      .from("notification_events")
      .select("kind, payload")
      .eq("user_id", world.platformAdmin.id)
      .eq("kind", "assignment_report_reviewed");

    expect(data).toHaveLength(1);
    expect(data?.[0]?.payload).toMatchObject({
      title: "Report resolved",
      url: `/assignments/${submissionId}`,
    });
  });

  it("lets a platform admin moderate a published assignment", async () => {
    const { data, error } = await world.platformAdmin.client.rpc(
      "moderate_assignment",
      {
        p_assignment_id: submissionId,
        p_action: "unpublish",
        p_reason: "Moderation test: content requires review.",
      },
    );

    expect(error).toBeNull();
    expect(data).toBe("unpublished");

    const { data: publicRows, error: publicError } = await world.anon
      .from("assignments")
      .select("id")
      .eq("id", submissionId);

    expect(publicError?.code).toBe("42501");
    expect(publicRows).toBeNull();
  });

  it("does not let a class admin reverse a platform moderation decision", async () => {
    const { error } = await world.applicant.client.rpc("moderate_assignment", {
      p_assignment_id: submissionId,
      p_action: "restore",
    });

    expect(error).not.toBeNull();

    const { data: publicRows, error: publicError } = await world.anon
      .from("assignments")
      .select("id")
      .eq("id", submissionId);

    expect(publicError?.code).toBe("42501");
    expect(publicRows).toBeNull();
  });

  it("does not let a plain member moderate or review the trail", async () => {
    const moderate = await world.plainMember.client.rpc("moderate_assignment", {
      p_assignment_id: submissionId,
      p_action: "restore",
    });

    expect(moderate.error?.code).toBe("42501");

    const trail = await world.plainMember.client
      .from("audit_logs")
      .select("metadata")
      .eq("class_id", world.classId);

    expect(trail.data).toEqual([]);
  });
});
