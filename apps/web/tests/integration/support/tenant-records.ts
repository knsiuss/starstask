import { randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { TestUser } from "./harness";

/**
 * The non-class rows of one tenant: attendance, grades, leave, submissions,
 * notifications, and a direct conversation.
 *
 * The application writes these through RPCs, the export worker, or the push
 * scheduler, so the fixture seeds them with the service role and keeps only the
 * ids the isolation tests need.
 */
export type TenantRecordKeys = {
  attendanceMeetingId: string;
  attendanceRecordId: string;
  gradeBatchId: string;
  gradeEntryId: string;
  leaveRequestId: string;
  leaveEvidenceId: string;
  publishedAssignmentId: string;
  driveSubmissionId: string;
  notificationEventId: string;
  conversationId: string;
  directMessageId: string;
};

export type TenantRecordContext = {
  admin: SupabaseClient;
  label: "a" | "b";
  owner: TestUser;
  ketua: TestUser;
  member: TestUser;
  universityId: string;
  classId: string;
  courseId: string;
  offeringId: string;
  subjectId: string;
  memberIdentityId: string;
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

export async function seedTenantRecords(
  context: TenantRecordContext,
): Promise<TenantRecordKeys> {
  const { admin, label, owner, ketua, member, universityId, classId } = context;

  const meetingId = requireId(
    await admin
      .from("attendance_meetings")
      .insert({
        university_id: universityId,
        offering_id: context.offeringId,
        scheduled_at: "2026-11-02T02:00:00.000Z",
        status: "closed",
        created_by: owner.id,
      })
      .select("id")
      .single(),
    "attendance meeting",
  );

  const attendanceRecordId = requireId(
    await admin
      .from("attendance_records")
      .insert({
        university_id: universityId,
        meeting_id: meetingId,
        student_identity_id: context.memberIdentityId,
        status: "present",
        recorded_by: owner.id,
      })
      .select("id")
      .single(),
    "attendance record",
  );

  const gradeBatchId = requireId(
    await admin
      .from("grade_batches")
      .insert({
        university_id: universityId,
        offering_id: context.offeringId,
        uploaded_by: owner.id,
        source_file_hash: randomUUID().replaceAll("-", "").repeat(2),
        status: "uploaded",
      })
      .select("id")
      .single(),
    "grade batch",
  );

  const gradeEntryId = requireId(
    await admin
      .from("grade_entries")
      .insert({
        university_id: universityId,
        batch_id: gradeBatchId,
        student_identity_id: context.memberIdentityId,
        component: "course",
        score: 87,
        max_score: 100,
        published: false,
      })
      .select("id")
      .single(),
    "grade entry",
  );

  const leaveRequestId = requireId(
    await admin
      .from("leave_requests")
      .insert({
        student_id: member.id,
        class_id: classId,
        leave_start_date: "2026-11-02",
        leave_end_date: "2026-11-03",
        reason_category: "illness",
        explanation: "A medical appointment requires an excused absence.",
        document_issue_date: "2026-11-01",
        status: "submitted",
        submitted_at: new Date().toISOString(),
      })
      .select("id")
      .single(),
    "leave request",
  );

  const leaveEvidenceId = requireId(
    await admin
      .from("leave_request_evidence")
      .insert({
        request_id: leaveRequestId,
        storage_path: `${member.id}/${leaveRequestId}/surat.pdf`,
        original_filename: "surat.pdf",
        mime_type: "application/pdf",
        file_size: 1024,
        uploaded_by: member.id,
      })
      .select("id")
      .single(),
    "leave evidence",
  );

  const publishedAssignmentId = requireId(
    await admin
      .from("assignments")
      .insert({
        title: `Isolation brief ${label}`,
        description: "A complete brief used to verify tenant isolation.",
        course_id: context.courseId,
        user_id: member.id,
        class_id: classId,
        subject_id: context.subjectId,
        status: "published",
        published_at: new Date().toISOString(),
      })
      .select("id")
      .single(),
    "assignment",
  );

  const driveSubmissionId = requireId(
    await admin
      .from("drive_submissions")
      .insert({
        assignment_id: publishedAssignmentId,
        user_id: member.id,
        drive_file_name: "submission.pdf",
        mime_type: "application/pdf",
        file_size: 2048,
        storage_path: `${member.id}/${publishedAssignmentId}/submission.pdf`,
        storage_provider: "supabase",
        source: "google_drive",
      })
      .select("id")
      .single(),
    "drive submission",
  );

  const notificationEventId = requireId(
    await admin
      .from("notification_events")
      .insert({
        user_id: member.id,
        kind: "assignment_approved",
        dedupe_key: `isolation-${label}-${randomUUID()}`,
        payload: { title: "Tenant isolation", url: "/notifications" },
        university_id: universityId,
      })
      .select("id")
      .single(),
    "notification",
  );

  const conversationId = requireId(
    await admin
      .from("dm_conversations")
      .insert({ is_group: false })
      .select("id")
      .single(),
    "conversation",
  );

  const participants = await admin.from("dm_participants").insert([
    { conversation_id: conversationId, user_id: ketua.id },
    { conversation_id: conversationId, user_id: member.id },
  ]);

  if (participants.error) {
    throw new Error(
      `Could not seed participants: ${participants.error.message}`,
    );
  }

  const directMessageId = requireId(
    await admin
      .from("dm_messages")
      .insert({
        conversation_id: conversationId,
        sender_id: ketua.id,
        body: "A direct message used to verify tenant isolation.",
      })
      .select("id")
      .single(),
    "message",
  );

  return {
    attendanceMeetingId: meetingId,
    attendanceRecordId,
    gradeBatchId,
    gradeEntryId,
    leaveRequestId,
    leaveEvidenceId,
    publishedAssignmentId,
    driveSubmissionId,
    notificationEventId,
    conversationId,
    directMessageId,
  };
}
