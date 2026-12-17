import { describe, expect, it } from "vitest";

import { isCountedAttendanceSession } from "@/lib/attendance/counted-session";

/**
 * The student attendance summary and the lecturer's recap must agree on which
 * meetings exist. A meeting the lecturer never opened is not a miss: counting
 * it as unrecorded lowered the student's percentage, the absensi component of
 * the final grade, and their exam eligibility.
 */
describe("isCountedAttendanceSession", () => {
  it("counts a meeting once attendance was opened", () => {
    expect(
      isCountedAttendanceSession({
        meeting_number: 3,
        attendance_opened_at: "2026-11-02T01:00:00.000Z",
      }),
    ).toBe(true);
  });

  it("excludes a meeting that was never opened", () => {
    expect(
      isCountedAttendanceSession({
        meeting_number: 3,
        attendance_opened_at: null,
      }),
    ).toBe(false);
  });

  it("keeps legacy sessions that are not attendance meetings", () => {
    expect(
      isCountedAttendanceSession({
        meeting_number: null,
        attendance_opened_at: null,
      }),
    ).toBe(true);
  });
});
