import fc from "fast-check";

import { ATTENDANCE_MEETING_PHASES } from "@starstask/contracts";

import type { AttendanceMeetingListItem } from "@/lib/attendance/meeting-types";

// Shared generator for the attendance history property tests.

export type MeetingPhase = AttendanceMeetingListItem["phase"];

export const phaseArb: fc.Arbitrary<MeetingPhase> = fc.constantFrom(
  ...ATTENDANCE_MEETING_PHASES,
);

/** A listed meeting with only the fields the history table filters on. */
export function makeListMeeting(
  index: number,
  subjectId: string,
  phase: MeetingPhase,
): AttendanceMeetingListItem {
  return {
    sessionId: `session-${index}`,
    subjectId,
    subjectName: "Basis Data",
    subjectCode: null,
    meetingNumber: index + 1,
    meetingDate: null,
    title: `Pertemuan ${index + 1}`,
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
