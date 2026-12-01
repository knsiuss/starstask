import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  ATTENDANCE_MEETING_PHASES,
  type AttendanceMeetingCellStatus,
} from "@starstask/contracts";

import { mapAttendanceStatusToSyncStatus } from "@/lib/attendance-sync/roster";
import { isCountedAttendanceSession } from "@/lib/attendance/counted-session";
import {
  calculateAttendanceEligibility,
  DEFAULT_ATTENDANCE_THRESHOLD,
} from "@/lib/attendance/eligibility";
import {
  filterAttendanceMeetings,
  paginateAttendanceHistory,
} from "@/lib/attendance/meeting-history";
import type { AttendanceMeetingListItem } from "@/lib/attendance/meeting-types";
import { resolveAttendanceRetentionDays } from "@/lib/attendance/retention";
import { sheetPercentage, sheetTotals } from "@/lib/attendance/sheet-codes";

// Property tests for the attendance rules that several surfaces share. Each
// invariant cites the fix that restored it.

type MeetingPhase = AttendanceMeetingListItem["phase"];

function makeMeeting(
  index: number,
  subjectId: string,
  phase: MeetingPhase,
): AttendanceMeetingListItem {
  return {
    sessionId: `session-${index}`,
    subjectId,
    subjectName: "Subject",
    subjectCode: null,
    meetingNumber: index + 1,
    meetingDate: null,
    title: `Meeting ${index + 1}`,
    location: null,
    startsAt: "2026-09-01T08:00:00.000Z",
    endsAt: "2026-09-01T09:00:00.000Z",
    opensAt: null,
    closesAt: null,
    openedAt: null,
    closedAt: null,
    finalizedAt: null,
    radiusM: 100,
    lateAfterMinutes: 15,
    phase,
    counts: {
      expected: 0,
      present: 0,
      late: 0,
      excused: 0,
      sick: 0,
      absent: 0,
      notRecorded: 0,
      failed: 0,
    },
  };
}

describe("attendance counting invariants", () => {
  // 57b4851: a meeting that was never opened must not enter a student's totals.
  it("counts a numbered meeting only once attendance was opened, and always counts a legacy session", () => {
    fc.assert(
      fc.property(
        fc.option(fc.integer({ min: 1, max: 16 }), { nil: null }),
        fc.option(fc.string(), { nil: null }),
        (meetingNumber, openedAt) => {
          const session = {
            meeting_number: meetingNumber,
            attendance_opened_at: openedAt,
          };
          const expected = meetingNumber === null || openedAt !== null;

          expect(isCountedAttendanceSession(session)).toBe(expected);
        },
      ),
    );
  });

  // 57b4851: eligibility is decided by the ratio against the threshold, never
  // by the raw absence count, and an empty semester is never a failure.
  it("never claims eligibility that the attendance ratio does not support", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -5, max: 400 }),
        fc.integer({ min: -5, max: 200 }),
        fc.double({ min: 0.01, max: 1, noNaN: true }),
        (attended, totalMeetings, threshold) => {
          const result = calculateAttendanceEligibility(
            attended,
            totalMeetings,
            threshold,
          );

          if (totalMeetings <= 0) {
            expect(result.isEligible).toBe(true);
            expect(result.percentage).toBe(0);
            expect(result.attendedCount).toBe(0);

            return;
          }

          expect(result.attendedCount).toBeGreaterThanOrEqual(0);
          expect(result.attendedCount).toBeLessThanOrEqual(totalMeetings);
          expect(result.percentage).toBeGreaterThanOrEqual(0);
          expect(result.percentage).toBeLessThanOrEqual(100);
          expect(result.isEligible).toBe(
            result.attendedCount / totalMeetings >= threshold,
          );
          expect(result.remainingAllowedAbsences).toBeGreaterThanOrEqual(0);
        },
      ),
    );
  });

  // Same fix: more attendance can never reduce the outcome.
  it("is monotonic in attended meetings", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 60 }),
        fc.integer({ min: 0, max: 60 }),
        (totalMeetings, attended) => {
          const lower = calculateAttendanceEligibility(
            attended,
            totalMeetings,
            DEFAULT_ATTENDANCE_THRESHOLD,
          );
          const higher = calculateAttendanceEligibility(
            attended + 1,
            totalMeetings,
            DEFAULT_ATTENDANCE_THRESHOLD,
          );

          expect(higher.percentage).toBeGreaterThanOrEqual(lower.percentage);
          expect(higher.attendedCount).toBeGreaterThanOrEqual(
            lower.attendedCount,
          );
          expect(higher.remainingAllowedAbsences).toBeGreaterThanOrEqual(
            lower.remainingAllowedAbsences,
          );

          if (lower.isEligible) {
            expect(higher.isEligible).toBe(true);
          }
        },
      ),
    );
  });

  // 57b4851: an unrecorded meeting is not an absence on the sheet.
  it("counts only recorded statuses, so NR never becomes absent", () => {
    // `sheetTotals` whitelists the five recorded statuses, so a value named
    // after an Object.prototype member is ignored like any other unknown value
    // instead of being counted against the prototype. Random strings almost
    // never produce those names, so they are generated explicitly.
    const cellArb = fc.dictionary(
      fc.string({ minLength: 1, maxLength: 8 }),
      fc.oneof(
        fc.constantFrom(
          "present",
          "excused",
          "sick",
          "absent",
          "late",
          "not_recorded",
          "not_applicable",
        ),
        fc.constantFrom(...Object.getOwnPropertyNames(Object.prototype)),
        fc.string(),
      ),
      { maxKeys: 12 },
    );

    fc.assert(
      fc.property(cellArb, (cells) => {
        // A stored status is a text column, so an unknown value is reachable.
        const totals = sheetTotals(
          cells as Record<string, AttendanceMeetingCellStatus>,
        );
        const recorded = Object.values(cells).filter((status) =>
          ["present", "excused", "sick", "absent", "late"].includes(status),
        ).length;
        const sum =
          totals.present +
          totals.excused +
          totals.sick +
          totals.absent +
          totals.late;

        expect(sum).toBe(recorded);

        for (const [status, count] of Object.entries(totals)) {
          expect(count).toBeLessThanOrEqual(recorded);
          expect(count).toBe(
            Object.values(cells).filter((cell) => cell === status).length,
          );
        }
      }),
    );
  });

  it("shows no percentage before the first meeting and stays within 0-100", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -100, max: 2_000 }),
        fc.integer({ min: -100, max: 2_000 }),
        (present, totalMeetings) => {
          const percentage = sheetPercentage(present, totalMeetings);

          if (totalMeetings === 0) {
            expect(percentage).toBeNull();

            return;
          }

          expect(percentage).not.toBeNull();
          expect(Number.isFinite(percentage ?? Number.NaN)).toBe(true);

          if (present >= 0 && present <= totalMeetings) {
            expect(percentage).toBeGreaterThanOrEqual(0);
            expect(percentage).toBeLessThanOrEqual(100);
          }
        },
      ),
    );
  });

  // The history table keeps the requested page in the URL, so a stale or
  // hand-edited number must still render rows instead of an empty table.
  it("never returns a retention window outside the configured bounds", () => {
    fc.assert(
      fc.property(
        fc.dictionary(
          fc.constant("ATTENDANCE_RETENTION_DAYS"),
          fc.oneof(
            fc.string(),
            fc.integer().map(String),
            fc.constantFrom(
              "1",
              "30",
              "3650",
              "3651",
              "0",
              "-7",
              " 90 ",
              "1.5",
            ),
          ),
        ),
        (env) => {
          const days = resolveAttendanceRetentionDays(env);

          expect(Number.isInteger(days)).toBe(true);
          expect(days).toBeGreaterThanOrEqual(1);
          expect(days).toBeLessThanOrEqual(3650);
        },
      ),
    );
  });

  // 57b4851: an unrecorded meeting is alpa for SIAKAD, never hadir.
  it("maps only present and late to hadir", () => {
    fc.assert(
      fc.property(fc.string(), (status) => {
        const mapped = mapAttendanceStatusToSyncStatus(status);

        expect(["hadir", "izin", "sakit", "alpa"]).toContain(mapped);

        if (status !== "present" && status !== "late") {
          expect(mapped).not.toBe("hadir");
        }
      }),
    );
  });
});
