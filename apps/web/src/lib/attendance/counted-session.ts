/**
 * Which sessions belong in a student's attendance totals.
 *
 * An attendance meeting only counts once the lecturer opened it. A meeting
 * that started and was never opened was not held for attendance purposes:
 * counting it as `unrecorded` lowered the student's percentage, the absensi
 * component of the final grade, and their exam eligibility -- while the
 * lecturer's own sheet excluded it (`buildAttendanceRecap` maps an unopened
 * meeting to `not_applicable`). Both sides now agree.
 *
 * Legacy sessions without a meeting number are not attendance meetings at all
 * (they are checked in through the session flow), so they keep counting on
 * their own terms.
 */
export type CountableAttendanceSession = {
  meeting_number: number | null;
  attendance_opened_at: string | null;
};

export function isCountedAttendanceSession(
  session: CountableAttendanceSession,
): boolean {
  return (
    session.meeting_number === null || session.attendance_opened_at !== null
  );
}
