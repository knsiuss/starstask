import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { hasEnv, submitClassAssignment } from "./support/harness";
import {
  buildClassWorld,
  destroyClassWorld,
  type ClassWorld,
} from "./support/class-world";

/**
 * Submission review: a class submission starts queued, only the review function
 * publishes it, and no direct client write may move the status.
 */
describe.skipIf(!hasEnv)("class submission review", () => {
  let world: ClassWorld;
  let submissionId = "";

  beforeAll(async () => {
    world = await buildClassWorld();
  });

  afterAll(async () => {
    if (world) {
      await destroyClassWorld(world);
    }
  });

  it("submits a class assignment as pending review and keeps it private", async () => {
    submissionId = await submitClassAssignment(
      world.plainMember,
      world.classId,
      world.subjectId,
      "Class submission",
    );

    const { data: anonRows, error: anonError } = await world.anon
      .from("assignments")
      .select("id")
      .eq("id", submissionId);

    expect(anonError?.code).toBe("42501");
    expect(anonRows).toBeNull();

    const { data: adminRows } = await world.applicant.client
      .from("assignments")
      .select("id, status")
      .eq("id", submissionId);

    expect(adminRows).toEqual([{ id: submissionId, status: "pending_review" }]);
  });

  it("does not let a regular member review a submission", async () => {
    const { error } = await world.plainMember.client.rpc(
      "review_class_assignment",
      { p_assignment_id: submissionId, p_decision: "approved", p_reason: null },
    );

    expect(error).not.toBeNull();
  });

  it("does not let a reviewer forge publication with a direct update", async () => {
    // The class admin does not own the row, so the owner-only UPDATE policy
    // filters it: the statement touches nothing and PostgREST reports no error.
    const forged = await world.applicant.client
      .from("assignments")
      .update({ status: "published" })
      .eq("id", submissionId)
      .select("id");

    expect(forged.error).toBeNull();
    expect(forged.data).toEqual([]);

    // The author owns the row, so the status guard raises instead of filtering.
    const authorForge = await world.plainMember.client
      .from("assignments")
      .update({ status: "published" })
      .eq("id", submissionId)
      .select("id");

    expect(authorForge.error?.code).toBe("42501");

    // Either way the decision never moves without `review_class_assignment`.
    const { data: row } = await world.admin
      .from("assignments")
      .select("status, reviewed_by")
      .eq("id", submissionId)
      .single();

    expect(row?.status).toBe("pending_review");
    expect(row?.reviewed_by).toBeNull();
  });

  it("prevents reviewing your own submission", async () => {
    const ownSubmission = await submitClassAssignment(
      world.applicant,
      world.classId,
      world.subjectId,
      "Self review check",
    );

    const { error } = await world.applicant.client.rpc(
      "review_class_assignment",
      { p_assignment_id: ownSubmission, p_decision: "approved" },
    );

    expect(error).not.toBeNull();
  });

  it("publishes an approved submission for signed-in discovery only", async () => {
    const { data, error } = await world.applicant.client.rpc(
      "review_class_assignment",
      { p_assignment_id: submissionId, p_decision: "approved" },
    );

    expect(error).toBeNull();
    expect(data).toBe("published");

    const { data: anonymousRows, error: anonymousError } = await world.anon
      .from("assignments")
      .select("id, status")
      .eq("id", submissionId);

    expect(anonymousError?.code).toBe("42501");
    expect(anonymousRows).toBeNull();

    const { data: signedInRows } = await world.plainMember.client
      .from("assignments")
      .select("id, status")
      .eq("id", submissionId);

    expect(signedInRows).toEqual([{ id: submissionId, status: "published" }]);

    const { data: listed, error: listError } =
      await world.plainMember.client.rpc("list_assignments", {
        p_class_id: world.classId,
      });

    expect(listError).toBeNull();
    expect((listed ?? []).map((row: { id: string }) => row.id)).toContain(
      submissionId,
    );
  });

  it("does not let an unrelated signed-in user read a class submission", async () => {
    const { data, error } = await world.outsider.client
      .from("assignments")
      .select("id")
      .eq("id", submissionId);

    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it("requires a rejection reason and keeps a rejected submission private", async () => {
    const nextSubmission = await submitClassAssignment(
      world.plainMember,
      world.classId,
      world.subjectId,
      "Rejected submission",
    );

    const { error: noReasonError } = await world.applicant.client.rpc(
      "review_class_assignment",
      { p_assignment_id: nextSubmission, p_decision: "rejected" },
    );
    expect(noReasonError).not.toBeNull();

    const { error } = await world.applicant.client.rpc(
      "review_class_assignment",
      {
        p_assignment_id: nextSubmission,
        p_decision: "rejected",
        p_reason: "Remove the private student list before resubmitting.",
      },
    );
    expect(error).toBeNull();

    const { data: rejected } = await world.plainMember.client
      .from("assignments")
      .select("status, rejection_reason")
      .eq("id", nextSubmission)
      .single();

    expect(rejected?.status).toBe("rejected");
    expect(rejected?.rejection_reason).toContain("private student list");

    const { data: publicRows, error: publicError } = await world.anon
      .from("assignments")
      .select("id")
      .eq("id", nextSubmission);

    expect(publicError?.code).toBe("42501");
    expect(publicRows).toBeNull();
  });
});
