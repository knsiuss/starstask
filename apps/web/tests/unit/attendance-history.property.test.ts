import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  filterAttendanceMeetings,
  paginateAttendanceHistory,
} from "@/lib/attendance/meeting-history";

import {
  makeListMeeting,
  phaseArb,
} from "./fixtures/attendance-history-fixtures";

// The history table lives in attendance-history-section.tsx. Its helpers are
// shared pure functions, so the table's paging and filtering rules are proved
// here instead of through the rendered component.

describe("attendance history invariants", () => {
  it("clamps a stale page number into range and never shows an empty table", () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer(), { minLength: 1, maxLength: 40 }),
        fc.integer({ min: -50, max: 50 }),
        fc.integer({ min: 1, max: 25 }),
        (items, requestedPage, pageSize) => {
          const result = paginateAttendanceHistory(
            items,
            requestedPage,
            pageSize,
          );

          expect(result.total).toBe(items.length);
          expect(result.page).toBeGreaterThanOrEqual(1);
          expect(result.page).toBeLessThanOrEqual(result.totalPages);
          expect(result.items.length).toBeGreaterThan(0);
          expect(result.items.length).toBeLessThanOrEqual(pageSize);
        },
      ),
    );
  });

  it("always offers at least one page, even with nothing to show", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 40 }),
        fc.integer({ min: -50, max: 50 }),
        fc.integer({ min: 1, max: 25 }),
        (count, requestedPage, pageSize) => {
          const items = Array.from({ length: count }, (_, index) => index);
          const result = paginateAttendanceHistory(
            items,
            requestedPage,
            pageSize,
          );

          expect(result.totalPages).toBe(
            Math.max(1, Math.ceil(count / pageSize)),
          );
          expect(result.totalPages).toBeGreaterThanOrEqual(1);

          if (count === 0) {
            expect(result.items).toEqual([]);
            expect(result.page).toBe(1);
          }
        },
      ),
    );
  });

  // Page size is a display choice (8 today, 15 in the live table), so the
  // partition must hold for any size.
  it("deals every meeting onto exactly one page", () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.integer({ min: 0, max: 500 }), { maxLength: 40 }),
        fc.integer({ min: 1, max: 30 }),
        (items, pageSize) => {
          const { totalPages } = paginateAttendanceHistory(items, 1, pageSize);
          const seen = Array.from(
            { length: totalPages },
            (_, index) =>
              paginateAttendanceHistory(items, index + 1, pageSize).items,
          ).flat();

          expect(seen).toEqual(items);
          expect(new Set(seen).size).toBe(items.length);
        },
      ),
    );
  });

  it("filters meetings without widening, reordering or inventing rows", () => {
    const meetingArb = fc
      .record({
        index: fc.integer({ min: 0, max: 30 }),
        subjectId: fc.constantFrom("subject-a", "subject-b", "subject-c"),
        phase: phaseArb,
      })
      .map(({ index, subjectId, phase }) =>
        makeListMeeting(index, subjectId, phase),
      );

    fc.assert(
      fc.property(
        fc.array(meetingArb, { maxLength: 12 }),
        fc.option(fc.constantFrom("subject-a", "subject-b"), { nil: null }),
        fc.option(phaseArb, { nil: null }),
        (meetings, subjectId, phase) => {
          const filtered = filterAttendanceMeetings(meetings, {
            subjectId,
            phase,
          });

          for (const meeting of filtered) {
            expect(meetings).toContain(meeting);
          }

          if (!subjectId && !phase) {
            expect(filtered).toEqual(meetings);

            return;
          }

          let cursor = 0;

          for (const meeting of filtered) {
            const found = meetings.indexOf(meeting, cursor);

            expect(found).toBeGreaterThanOrEqual(cursor);
            cursor = found + 1;
          }
        },
      ),
    );
  });
});
