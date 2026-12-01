import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { hasEnv } from "./support/harness";
import {
  buildTenantWorld,
  destroyTenantWorld,
  type TenantWorld,
} from "./support/tenant-world";

/**
 * Tenant isolation and read scope for leave requests, leave evidence, grades,
 * and normalized attendance.
 *
 * These rows are academic records: a student outside the class must not read
 * them, a student in the same class must not read a classmate's record, and no
 * client write may reach them directly.
 */
describe.skipIf(!hasEnv)("tenant isolation: academic records", () => {
  let world: TenantWorld;

  beforeAll(async () => {
    world = await buildTenantWorld();
  });

  afterAll(async () => {
    if (world) {
      await destroyTenantWorld(world);
    }
  });

  it("scopes leave requests to the student and the class managers", async () => {
    const own = await world.a.member.client
      .from("leave_requests")
      .select("id")
      .eq("id", world.a.keys.leaveRequestId);

    expect(own.data).toEqual([{ id: world.a.keys.leaveRequestId }]);

    const submitter = await world.a.member.client.rpc("create_leave_request", {
      p_class_id: world.b.keys.classId,
      p_leave_start_date: "2026-11-04",
      p_leave_end_date: "2026-11-04",
      p_reason_category: "illness",
      p_explanation: "A request that claims another tenant's class.",
      p_document_issue_date: "2026-11-03",
    });

    const created = Array.isArray(submitter.data) ? submitter.data[0] : null;

    expect(created).toBeNull();
    expect(submitter.error?.code).toBe("42501");

    const foreignMember = await world.b.member.client
      .from("leave_requests")
      .select("id")
      .eq("id", world.a.keys.leaveRequestId);

    expect(foreignMember.data).toEqual([]);

    const foreignAdmin = await world.b.owner.client
      .from("leave_requests")
      .select("id")
      .eq("id", world.a.keys.leaveRequestId);

    expect(foreignAdmin.data).toEqual([]);

    const classAdmin = await world.a.owner.client
      .from("leave_requests")
      .select("id")
      .eq("id", world.a.keys.leaveRequestId);

    expect(classAdmin.data).toEqual([{ id: world.a.keys.leaveRequestId }]);
  });

  it("keeps leave evidence inside the class that owns the request", async () => {
    const owner = await world.a.member.client
      .from("leave_request_evidence")
      .select("id")
      .eq("id", world.a.keys.leaveEvidenceId);

    expect(owner.data).toEqual([{ id: world.a.keys.leaveEvidenceId }]);

    const foreignMember = await world.b.member.client
      .from("leave_request_evidence")
      .select("id")
      .eq("id", world.a.keys.leaveEvidenceId);

    expect(foreignMember.data).toEqual([]);

    const foreignAdmin = await world.b.owner.client
      .from("leave_request_evidence")
      .select("id")
      .eq("id", world.a.keys.leaveEvidenceId);

    expect(foreignAdmin.data).toEqual([]);

    const anonymous = await world.anon
      .from("leave_request_evidence")
      .select("id");

    expect(anonymous.error?.code).toBe("42501");
    expect(anonymous.data).toBeNull();
  });

  it("does not let a plain member decide a leave request", async () => {
    const approve = await world.a.member.client.rpc("review_leave_request", {
      p_request_id: world.a.keys.leaveRequestId,
      p_decision: "approved",
      p_note: "A plain member must not approve a leave request.",
    });

    expect(approve.error?.code).toBe("42501");

    const forward = await world.a.member.client.rpc(
      "complete_leave_forwarding",
      {
        p_class_id: world.a.keys.classId,
        p_request_ids: [world.a.keys.leaveRequestId],
        p_recipient_name: "Dr. Example",
        p_recipient_email: "lecturer@example.test",
        p_report_reference: "ISOLATION-1",
        p_report_format: "summary",
        p_idempotency_key: crypto.randomUUID(),
      },
    );

    expect(forward.error?.code).toBe("42501");

    const status = await world.admin
      .from("leave_requests")
      .select("status")
      .eq("id", world.a.keys.leaveRequestId)
      .single();

    expect(status.data?.status).toBe("submitted");
  });

  it("does not expose attendance records to a classmate or another tenant", async () => {
    const meeting = await world.a.member.client
      .from("attendance_meetings")
      .select("id")
      .eq("id", world.a.keys.attendanceMeetingId);

    expect(meeting.error).toBeNull();
    expect(meeting.data).toEqual([]);

    const record = await world.a.member.client
      .from("attendance_records")
      .select("id")
      .eq("id", world.a.keys.attendanceRecordId);

    expect(record.error).toBeNull();
    expect(record.data).toEqual([]);

    const crossTenant = await world.b.member.client
      .from("attendance_records")
      .select("id")
      .eq("id", world.a.keys.attendanceRecordId);

    expect(crossTenant.data).toEqual([]);

    // Positive control: the row exists and tenant staff still read it.
    const staff = await world.platform.client
      .from("attendance_records")
      .select("id")
      .eq("id", world.a.keys.attendanceRecordId);

    expect(staff.data).toEqual([{ id: world.a.keys.attendanceRecordId }]);
  });

  it("does not expose grade entries to a classmate or another tenant", async () => {
    const classmate = await world.a.member.client
      .from("grade_entries")
      .select("score")
      .eq("id", world.a.keys.gradeEntryId);

    expect(classmate.error).toBeNull();
    expect(classmate.data).toEqual([]);

    const crossTenant = await world.b.member.client
      .from("grade_entries")
      .select("score")
      .eq("id", world.a.keys.gradeEntryId);

    expect(crossTenant.data).toEqual([]);

    const batch = await world.a.member.client
      .from("grade_batches")
      .select("id")
      .eq("id", world.a.keys.gradeBatchId);

    expect(batch.data).toEqual([]);

    // The representative holds `manage_grades`, so the default is shown; the
    // lecturer narrows it by revoking that permission
    // (see academic-record-manager-scope.test.ts).
    const representative = await world.a.ketua.client
      .from("grade_entries")
      .select("score")
      .eq("id", world.a.keys.gradeEntryId);

    expect(representative.data).toEqual([{ score: 87 }]);

    const staff = await world.platform.client
      .from("grade_entries")
      .select("score")
      .eq("id", world.a.keys.gradeEntryId);

    expect(staff.data).toEqual([{ score: 87 }]);
  });

  it("refuses client writes to the academic record tables", async () => {
    const member = world.a.member;
    const keys = world.a.keys;

    const insertRecord = await member.client.from("attendance_records").insert({
      university_id: keys.universityId,
      meeting_id: keys.attendanceMeetingId,
      student_identity_id: null,
      status: "present",
      recorded_by: member.id,
    });

    expect(insertRecord.error?.code).toBe("42501");

    const updateGrade = await member.client
      .from("grade_entries")
      .update({ score: 100 })
      .eq("id", keys.gradeEntryId)
      .select("id");

    expect(updateGrade.error?.code).toBe("42501");

    const deleteEvidence = await member.client
      .from("leave_request_evidence")
      .delete()
      .eq("id", keys.leaveEvidenceId)
      .select("id");

    expect(deleteEvidence.error?.code).toBe("42501");

    const insertLeave = await member.client.from("leave_requests").insert({
      student_id: member.id,
      class_id: keys.classId,
      leave_start_date: "2026-11-05",
      leave_end_date: "2026-11-05",
      reason_category: "illness",
      explanation: "A direct insert must be refused by the table grant.",
      document_issue_date: "2026-11-04",
      status: "submitted",
    });

    expect(insertLeave.error?.code).toBe("42501");

    const score = await world.admin
      .from("grade_entries")
      .select("score")
      .eq("id", keys.gradeEntryId)
      .single();

    expect(score.data?.score).toBe(87);
  });
});
