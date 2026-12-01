import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { ATTENDANCE_MEETING_CELL_STATUSES } from "@starstask/contracts";

import { toAttendanceCellStatus } from "@/lib/attendance/meeting-types";
import { buildAttendanceRecap } from "@/lib/attendance/recap";

import {
  dedupeCells,
  FIXED_NOW,
  makeMeeting,
  makeRosterMember,
  requireStudent,
  scenarioArb,
} from "./fixtures/attendance-recap-fixtures";

// Structural properties of the semester recap matrix: the sheet the lecturer
// reads and every export is built from.

let nowSpy: ReturnType<typeof vi.spyOn>;

beforeAll(() => {
  nowSpy = vi.spyOn(Date, "now").mockReturnValue(FIXED_NOW);
});

afterAll(() => {
  nowSpy.mockRestore();
});

describe("attendance recap matrix", () => {
  it("returns one column per meeting and one cell per column for every student", () => {
    fc.assert(
      fc.property(scenarioArb, (scenario) => {
        const recap = buildAttendanceRecap(scenario);
        const sessionIds = recap.meetings.map((meeting) => meeting.sessionId);

        expect(new Set(sessionIds).size).toBe(sessionIds.length);

        for (const student of recap.students) {
          expect(Object.keys(student.cells).sort()).toEqual(
            [...sessionIds].sort(),
          );
        }
      }),
    );
  });

  it("orders meetings by meeting number, then by start time", () => {
    fc.assert(
      fc.property(scenarioArb, (scenario) => {
        const { meetings } = buildAttendanceRecap(scenario);

        for (let index = 1; index < meetings.length; index += 1) {
          const previous = meetings[index - 1];
          const current = meetings[index];

          if (!previous || !current) {
            continue;
          }

          const ordered =
            previous.meetingNumber < current.meetingNumber ||
            (previous.meetingNumber === current.meetingNumber &&
              Date.parse(previous.startsAt) <= Date.parse(current.startsAt));

          expect(ordered).toBe(true);
        }
      }),
    );
  });

  it("counts every applicable cell exactly once and nothing else", () => {
    const uniqueCellScenario = scenarioArb.map((scenario) => ({
      ...scenario,
      cells: dedupeCells(scenario.cells),
    }));

    fc.assert(
      fc.property(uniqueCellScenario, (scenario) => {
        const { meetings, students } = buildAttendanceRecap(scenario);
        const openedById = new Map(
          meetings.map((meeting) => [meeting.sessionId, meeting.opened]),
        );

        for (const student of students) {
          // `not_applicable` marks a member who joined after the meeting, so it
          // belongs in neither the numerator nor the denominator.
          const applicable = scenario.cells.filter(
            (cell) =>
              cell.userId === student.userId &&
              cell.eligible &&
              cell.status !== "not_applicable" &&
              openedById.get(cell.sessionId) === true,
          ).length;
          const totals = student.totals;
          const counted =
            totals.present +
            totals.late +
            totals.excused +
            totals.sick +
            totals.absent +
            totals.notRecorded;

          expect(counted).toBe(applicable);
        }
      }),
    );
  });

  it("keeps the recap totals consistent with the shared attendance policy", () => {
    fc.assert(
      fc.property(scenarioArb, (scenario) => {
        for (const student of buildAttendanceRecap(scenario).students) {
          const { attended, eligible, percentage } = student.totals;

          expect(attended).toBe(student.totals.present + student.totals.late);
          expect(eligible).toBe(
            attended + student.totals.absent + student.totals.notRecorded,
          );
          expect(percentage === null).toBe(eligible === 0);

          if (percentage !== null) {
            expect(percentage).toBeGreaterThanOrEqual(0);
            expect(percentage).toBeLessThanOrEqual(100);
            expect(percentage).toBe(
              Math.round((attended / eligible) * 1_000) / 10,
            );
          }
        }
      }),
    );
  });

  it("never renders an unrecognised stored status as attendance", () => {
    const garbageArb = fc.oneof(
      fc.string(),
      fc.constantFrom("", " ", "\t", "PRESENT", "Present", "hadir", "✓"),
    );

    fc.assert(
      fc.property(garbageArb, (status) => {
        const student = requireStudent(
          buildAttendanceRecap({
            meetings: [
              makeMeeting({
                sessionId: "session-0",
                meetingNumber: 1,
                startsAt: new Date(FIXED_NOW - 3_600_000).toISOString(),
                opened: true,
                finalizedAt: null,
              }),
            ],
            roster: [makeRosterMember(0)],
            cells: [
              {
                sessionId: "session-0",
                userId: "user-0",
                eligible: true,
                status,
              },
            ],
          }),
        );
        const rendered = student.cells["session-0"];
        const known = (
          ATTENDANCE_MEETING_CELL_STATUSES as readonly string[]
        ).includes(status);

        if (!known) {
          expect(["not_recorded", "absent"]).toContain(rendered);
        }

        // The meeting is not finalized, so the grace window cannot relabel the
        // cell: whatever is stored narrows straight through the status guard.
        expect(toAttendanceCellStatus(status)).toBe(rendered);
      }),
    );
  });
});
