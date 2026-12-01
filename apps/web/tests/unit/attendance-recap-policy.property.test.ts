import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { AttendanceRecapCell } from "@/lib/attendance/recap";
import { buildAttendanceRecap } from "@/lib/attendance/recap";

import {
  FIXED_NOW,
  makeMeeting,
  makeRosterMember,
  NR_GRACE_MS,
  requireStudent,
  scenarioArb,
  type Scenario,
} from "./fixtures/attendance-recap-fixtures";

// Policy properties: which meetings and which students belong on the sheet.
// These are the rules 57b4851 and 3918be6 restored, stated as invariants.

let nowSpy: ReturnType<typeof vi.spyOn>;

beforeAll(() => {
  nowSpy = vi.spyOn(Date, "now").mockReturnValue(FIXED_NOW);
});

afterAll(() => {
  nowSpy.mockRestore();
});

describe("attendance recap policy", () => {
  // 57b4851: a meeting that was never opened was not held for attendance, so it
  // must not enter any total or lower any percentage.
  it("never lets a meeting whose attendance was never opened change a total", () => {
    fc.assert(
      fc.property(scenarioArb, (scenario) => {
        const before = buildAttendanceRecap(scenario);
        const unopened = makeMeeting({
          sessionId: "session-never-opened",
          meetingNumber: 99,
          startsAt: new Date(FIXED_NOW).toISOString(),
          opened: false,
          finalizedAt: null,
        });
        // Give the unopened meeting a recorded cell for every student the
        // sheet already shows: without cells the missing open would be
        // invisible, and new members would change the subject scoping instead.
        const after = buildAttendanceRecap({
          ...scenario,
          meetings: [...scenario.meetings, unopened],
          cells: [
            ...scenario.cells,
            ...before.students.map((student): AttendanceRecapCell => ({
              sessionId: unopened.sessionId,
              userId: student.userId,
              eligible: true,
              status: "absent",
            })),
          ],
        });

        expect(after.students.map((student) => student.userId)).toEqual(
          before.students.map((student) => student.userId),
        );

        after.students.forEach((student, index) => {
          expect(student.totals).toEqual(before.students[index]?.totals);
          expect(student.cells["session-never-opened"]).toBe("not_applicable");
        });
      }),
    );
  });

  // 57b4851 (tightening 3474e29): the grace window is one hour, and it changes
  // the label on a cell, never the denominator.
  it("counts NR as absent only once the finalized meeting is past the one hour grace window", () => {
    const withinGraceArb = fc.integer({ min: 0, max: NR_GRACE_MS });
    const pastGraceArb = fc.integer({
      min: NR_GRACE_MS + 1,
      max: 400 * 24 * 3_600_000,
    });

    const scenario = (finalizedAgoMs: number | null): Scenario => ({
      meetings: [
        makeMeeting({
          sessionId: "session-0",
          meetingNumber: 1,
          startsAt: new Date(FIXED_NOW - 2 * 3_600_000).toISOString(),
          opened: true,
          finalizedAt:
            finalizedAgoMs === null
              ? null
              : new Date(FIXED_NOW - finalizedAgoMs).toISOString(),
        }),
      ],
      roster: [makeRosterMember(0)],
      cells: [
        {
          sessionId: "session-0",
          userId: "user-0",
          eligible: true,
          status: "not_recorded",
        },
      ],
    });

    fc.assert(
      fc.property(
        fc.oneof(withinGraceArb, pastGraceArb, fc.constant(null)),
        (finalizedAgoMs) => {
          const student = requireStudent(
            buildAttendanceRecap(scenario(finalizedAgoMs)),
          );
          const overdue =
            finalizedAgoMs !== null && finalizedAgoMs > NR_GRACE_MS;

          expect(student.cells["session-0"]).toBe(
            overdue ? "absent" : "not_recorded",
          );
          expect(student.totals[overdue ? "absent" : "notRecorded"]).toBe(1);
          expect(student.totals[overdue ? "notRecorded" : "absent"]).toBe(0);
          expect(student.totals.eligible).toBe(1);
        },
      ),
    );
  });

  // 3918be6: the class roster is wider than the subject, so a member with no
  // cell at all for this subject must not get an all-blank row.
  it("keeps only subject members on the sheet when the class roster is wider", () => {
    fc.assert(
      fc.property(scenarioArb, (scenario) => {
        const { students } = buildAttendanceRecap(scenario);
        const enrolled = new Set(scenario.cells.map((cell) => cell.userId));
        const expected = scenario.roster
          .filter(
            (member) =>
              scenario.cells.length === 0 || enrolled.has(member.userId),
          )
          .map((member) => member.userId)
          .sort();

        expect(students.map((student) => student.userId).sort()).toEqual(
          expected,
        );

        if (scenario.cells.length === 0) {
          return;
        }

        // An all-not-applicable row reads as 0% and drags the average down.
        for (const student of students) {
          expect(enrolled.has(student.userId)).toBe(true);
        }
      }),
    );
  });
});
