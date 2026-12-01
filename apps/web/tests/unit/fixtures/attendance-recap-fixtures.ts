import fc from "fast-check";

import { ATTENDANCE_MEETING_CELL_STATUSES } from "@starstask/contracts";

import type {
  AttendanceMeetingListItem,
  AttendanceRecap,
  AttendanceRecapStudent,
  AttendanceRosterMember,
} from "@/lib/attendance/meeting-types";
import type { AttendanceRecapCell } from "@/lib/attendance/recap";

// Shared generators for the attendance property tests. Not a test file: the
// vitest include pattern only collects `**/*.test.ts`.

/** Every recap property is evaluated against this clock, never the wall clock. */
export const FIXED_NOW = Date.parse("2026-11-30T08:00:00.000Z");

/** Public contract: a finalized meeting's NR row becomes absent after one hour. */
export const NR_GRACE_MS = 60 * 60 * 1000;

export type MeetingSpec = {
  meetingNumber: number;
  offsetMinutes: number;
  opened: boolean;
  finalizedAgoMs: number | null;
};

export type Scenario = {
  meetings: AttendanceMeetingListItem[];
  roster: AttendanceRosterMember[];
  cells: AttendanceRecapCell[];
};

type CellSpec = {
  meetingIndex: number;
  studentIndex: number;
  eligible: boolean;
  status: string;
};

export function makeMeeting(input: {
  sessionId: string;
  meetingNumber: number;
  startsAt: string;
  opened: boolean;
  finalizedAt: string | null;
}): AttendanceMeetingListItem {
  return {
    sessionId: input.sessionId,
    subjectId: "subject-1",
    subjectName: "Basis Data",
    subjectCode: null,
    meetingNumber: input.meetingNumber,
    meetingDate: null,
    title: `Pertemuan ${input.meetingNumber}`,
    location: null,
    startsAt: input.startsAt,
    endsAt: input.startsAt,
    opensAt: input.opened ? input.startsAt : null,
    closesAt: null,
    openedAt: input.opened ? input.startsAt : null,
    closedAt: null,
    finalizedAt: input.finalizedAt,
    radiusM: 100,
    lateAfterMinutes: 15,
    phase: input.opened ? "finalized" : "scheduled",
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

export function makeRosterMember(studentIndex: number): AttendanceRosterMember {
  return {
    userId: `user-${studentIndex}`,
    fullName: `Student ${studentIndex}`,
    nim: `NIM${studentIndex}`,
    displayName: null,
    joinedAt: "2026-08-01T00:00:00.000Z",
  };
}

export function specToMeeting(
  spec: MeetingSpec,
  index: number,
): AttendanceMeetingListItem {
  const startsAt = new Date(
    FIXED_NOW + spec.offsetMinutes * 60_000,
  ).toISOString();

  return makeMeeting({
    sessionId: `session-${index}`,
    meetingNumber: spec.meetingNumber,
    startsAt,
    opened: spec.opened,
    finalizedAt:
      spec.finalizedAgoMs === null
        ? null
        : new Date(FIXED_NOW - spec.finalizedAgoMs).toISOString(),
  });
}

/** These scenarios hold one student, so a missing row is a real failure. */
export function requireStudent(recap: AttendanceRecap): AttendanceRecapStudent {
  const [student] = recap.students;

  if (!student) {
    throw new Error("expected one recap row");
  }

  return student;
}

const meetingSpecArb: fc.Arbitrary<MeetingSpec> = fc.record({
  meetingNumber: fc.integer({ min: 1, max: 14 }),
  offsetMinutes: fc.integer({ min: -500_000, max: 500_000 }),
  opened: fc.boolean(),
  finalizedAgoMs: fc.option(fc.integer({ min: 0, max: 90 * 24 * 3_600_000 }), {
    nil: null,
  }),
});

const knownStatusArb = fc.constantFrom<string>(
  ...ATTENDANCE_MEETING_CELL_STATUSES,
);

export const scenarioArb: fc.Arbitrary<Scenario> = fc
  .record({
    specs: fc.array(meetingSpecArb, { maxLength: 5 }),
    studentCount: fc.integer({ min: 0, max: 4 }),
  })
  .chain(({ specs, studentCount }) => {
    const cellArb: fc.Arbitrary<CellSpec> =
      specs.length === 0 || studentCount === 0
        ? fc.constant({
            meetingIndex: 0,
            studentIndex: 0,
            eligible: false,
            status: "absent",
          })
        : fc.record({
            meetingIndex: fc.integer({ min: 0, max: specs.length - 1 }),
            studentIndex: fc.integer({ min: 0, max: studentCount - 1 }),
            eligible: fc.boolean(),
            status: fc.oneof(knownStatusArb, fc.string()),
          });

    return fc.array(cellArb, { maxLength: 18 }).map((cellSpecs) => {
      const meetings = specs.map(specToMeeting);
      const roster = Array.from({ length: studentCount }, (_, index) =>
        makeRosterMember(index),
      );

      // Cells are only emitted for a real meeting and a real student, so a
      // generated index never invents a row that could not exist.
      const cells = cellSpecs.flatMap((spec): AttendanceRecapCell[] => {
        const meeting = meetings[spec.meetingIndex];
        const member = roster[spec.studentIndex];

        if (!meeting || !member) {
          return [];
        }

        return [
          {
            sessionId: meeting.sessionId,
            userId: member.userId,
            eligible: spec.eligible,
            status: spec.status,
          },
        ];
      });

      return { meetings, roster, cells };
    });
  });

/** Drops repeated (session, student) pairs: one cell per pair, as the DB allows. */
export function dedupeCells(
  cells: readonly AttendanceRecapCell[],
): AttendanceRecapCell[] {
  const byKey = new Map<string, AttendanceRecapCell>();

  for (const cell of cells) {
    byKey.set(`${cell.sessionId}:${cell.userId}`, cell);
  }

  return [...byKey.values()];
}
