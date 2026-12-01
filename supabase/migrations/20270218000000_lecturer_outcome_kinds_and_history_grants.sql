-- The lecturer-outcome feature was dead twice over.
--
-- 1. `record_leave_lecturer_outcome` enqueues a notification whose kind is
--    built as `'leave_request_lecturer_' || p_outcome`
--    (20261104200000_lecturer_outcomes.sql:185), but
--    `notification_events_kind_allowed` never listed those three kinds and
--    `enqueue_notification_event` has no exception handler. The insert raised
--    23514, the transaction rolled back, and the decision was silently undone:
--    every outcome (approved, rejected, awaiting) left the request `forwarded`.
--    The older kind names were already there, so this is the newer naming that
--    was never added.
-- 2. `leave_request_history` had table SELECT revoked and only a fixed column
--    list re-granted (20261029002500_leave_grants.sql:87). The transition
--    columns added later by 20261104200000 were never granted, and because
--    there is no table-level grant Postgres denies the whole query rather than
--    the two columns, so `listLeaveHistory` could not select them and no
--    surface could show a transition.
ALTER TABLE public.notification_events
DROP CONSTRAINT notification_events_kind_allowed;


ALTER TABLE public.notification_events
ADD CONSTRAINT notification_events_kind_allowed CHECK (
  kind = ANY (
    ARRAY[
      'class_application_approved',
      'class_application_rejected',
      'class_admin_assigned',
      'class_invitation',
      'assignment_approved',
      'assignment_rejected',
      'submission_received',
      'moderation_required',
      'session_updated',
      'session_cancelled',
      'session_rsvp',
      'leave_request_submitted',
      'leave_request_revision_requested',
      'leave_request_forwarded',
      'leave_request_approved',
      'leave_request_rejected',
      'leave_request_cancelled',
      'verification_submitted',
      'verification_approved',
      'verification_rejected',
      'verification_revision_requested',
      'class_admin_revoked',
      'class_assignment_published',
      'assignment_report_reviewed',
      'assignment_created',
      'dm_message',
      'membership_role_updated',
      'class_ketua_recalled',
      'attendance_at_risk',
      'teaching_behind_pace',
      'leave_request_lecturer_approved',
      'leave_request_lecturer_rejected',
      'leave_request_lecturer_awaiting'
    ]
  )
);


GRANT
SELECT
  (previous_status, next_status) ON public.leave_request_history TO authenticated;
