import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { describeCheckInFailure } from "@/lib/attendance/check-in-errors";
import { countUnresolved, isUnresolved } from "@/lib/offline/checkin-outbox";
import type {
  CheckinOutboxEntry,
  CheckinOutboxStatus,
} from "@/lib/offline/types";
import { decodeCursor, encodeCursor } from "@/lib/db/cursor";
import {
  formatInTimeZone,
  formatTimeWindow,
  resolveTimeZone,
  weekdayName,
  WEEKDAY_NAMES,
} from "@/lib/utils/timezone";

// Property tests for the small pure helpers whose edge cases shipped as bugs:
// keyset cursors, device-timezone fallbacks, the outbox badge predicate, and
// the check-in rejection copy.

const OUTBOX_STATUSES: readonly CheckinOutboxStatus[] = [
  "pending_sync",
  "syncing",
  "sent",
  "failed",
];

function makeEntry(status: CheckinOutboxStatus): CheckinOutboxEntry {
  return {
    id: "6f1a4d3e-0000-4000-8000-000000000000",
    userId: "user-1",
    kind: "attendance-meeting",
    endpoint: "/api/attendance/meetings/[id]/checkin",
    sessionId: "session-1",
    body: { latitude: 0, longitude: 0, accuracy: 10 },
    capturedAt: 0,
    status,
    attempts: 0,
    lastError: null,
    createdAt: 0,
  };
}

/** Stable error codes the check-in API documents. */
const CHECK_IN_ERROR_CODES = [
  "checkin_too_far",
  "checkin_not_open",
  "checkin_closed",
  "checkin_imprecise",
  "checkin_stale_position",
  "checkin_unavailable",
  "checkin_not_scheduled",
  "checkin_name_mismatch",
  "checkin_nim_mismatch",
  "checkin_identity_missing",
  "forbidden",
  "geolocation_permission_denied",
  "geolocation_unavailable",
  "geolocation_timeout",
  "geolocation_unsupported",
  "geolocation_insecure",
] as const;

describe("keyset cursor invariants", () => {
  // d7eb90f: a newest-first feed is paged by timestamp, so a decoded cursor is
  // always a timestamp the database can compare.
  it("only ever hands back a parseable timestamp, or nothing", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.string(),
          fc.date({ noInvalidDate: true }).map((date) => date.toISOString()),
        ),
        (value) => {
          const decoded = decodeCursor(value);

          if (decoded === null) {
            return;
          }

          expect(Number.isFinite(Date.parse(decoded))).toBe(true);
          expect(decoded.length).toBeGreaterThan(0);
        },
      ),
    );
  });

  it("treats every absent cursor as the first page", () => {
    for (const empty of [null, undefined, "", " ", "\t", "not-a-date"]) {
      expect(decodeCursor(empty)).toBeNull();
    }
  });

  it("round-trips a real timestamp without shifting it", () => {
    fc.assert(
      fc.property(fc.date({ noInvalidDate: true }), (date) => {
        const iso = date.toISOString();
        const decoded = decodeCursor(encodeCursor(iso));

        expect(decoded).not.toBeNull();
        expect(Date.parse(decoded ?? "")).toBe(Date.parse(iso));
      }),
    );
  });
});

describe("device timezone invariants", () => {
  // 57b4851 and fad2819: the app shows device-local times, and a missing or
  // corrupt stored zone must never make a formatter throw.
  it("resolves any stored zone into one Intl accepts", () => {
    fc.assert(
      fc.property(fc.string(), (zone) => {
        const resolved = resolveTimeZone(zone);

        expect(
          () => new Intl.DateTimeFormat("en-GB", { timeZone: resolved }),
        ).not.toThrow();
        expect(resolved.length).toBeGreaterThan(0);
      }),
    );
  });

  it("formats any instant in any stored zone without throwing", () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.string(),
          fc.date({ noInvalidDate: true }).map((date) => date.toISOString()),
        ),
        fc.string(),
        (iso, zone) => {
          const formatted = formatInTimeZone(iso, zone);

          expect(formatted.length).toBeGreaterThan(0);

          if (!Number.isFinite(Date.parse(iso))) {
            // An unusable instant degrades to a placeholder, not to a guess.
            expect(formatted).not.toContain("(");

            return;
          }

          expect(formatted).toContain(`(${resolveTimeZone(zone)})`);
        },
      ),
    );
  });

  it("never names a day outside the ISO weekday range differently", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 7 }), (weekday) => {
        expect(weekdayName(weekday)).toBe(WEEKDAY_NAMES[weekday - 1]);
      }),
    );

    fc.assert(
      fc.property(
        fc
          .integer({ min: -1000, max: 1000 })
          .filter((weekday) => weekday < 1 || weekday > 7),
        (weekday) => {
          expect(weekdayName(weekday).length).toBeGreaterThan(0);
        },
      ),
    );
  });

  it("keeps a clock window readable even when the input has seconds", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("08:00:00", "08:00", "23:59:59", "", "  "),
        fc.constantFrom("09:30:00", "09:30", "00:00"),
        (start, end) => {
          const window = formatTimeWindow(start, end);

          expect(window.length).toBeLessThanOrEqual(13);
          expect(window).toContain(end.slice(0, 5));
        },
      ),
    );
  });
});

describe("offline outbox invariants", () => {
  // 57b4851: one predicate decides what the badge and the cards count, and an
  // in-flight record is unresolved so a crashed tap is never invisible.
  it("counts every entry that still needs the server, and only those", () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(...OUTBOX_STATUSES), { maxLength: 12 }),
        (statuses) => {
          const entries = statuses.map(makeEntry);
          const expected = statuses.filter(
            (status) => status === "pending_sync" || status === "syncing",
          ).length;

          expect(countUnresolved(entries)).toBe(expected);
          expect(countUnresolved(entries)).toBeLessThanOrEqual(entries.length);

          for (const entry of entries) {
            expect(isUnresolved(entry)).toBe(
              entry.status === "pending_sync" || entry.status === "syncing",
            );
          }
        },
      ),
    );
  });

  it("never counts a delivered or terminally failed entry", () => {
    for (const status of ["sent", "failed"] as const) {
      expect(isUnresolved(makeEntry(status))).toBe(false);
    }

    expect(isUnresolved(makeEntry("syncing"))).toBe(true);
    expect(isUnresolved(makeEntry("pending_sync"))).toBe(true);
  });
});

describe("check-in rejection copy invariants", () => {
  // df35276: a rejection tells the student what to do next, never that it
  // worked, and the too-far copy never discloses the radius or the distance.
  it("never turns a rejection into a success for any documented code", () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...CHECK_IN_ERROR_CODES),
        fc.option(fc.string(), { nil: undefined }),
        (code, fallback) => {
          const copy = describeCheckInFailure(code, fallback);

          expect(copy.length).toBeGreaterThan(0);
          expect(copy.toLowerCase()).not.toContain("success");
          expect(copy.toLowerCase()).not.toContain("you are checked in");
        },
      ),
    );
  });

  it("keeps the too-far message free of the radius and the measured distance", () => {
    const copy = describeCheckInFailure("checkin_too_far", undefined);

    expect(copy).not.toMatch(/[\d]/);
    expect(copy.toLowerCase()).not.toContain("metre");
    expect(copy.toLowerCase()).not.toContain("meter");

    fc.assert(
      fc.property(fc.string(), (fallback) => {
        expect(describeCheckInFailure("checkin_too_far", fallback)).toBe(copy);
      }),
    );
  });

  it("falls back to the server message only when the code is unknown", () => {
    fc.assert(
      fc.property(
        fc
          .string()
          .filter(
            (code) =>
              !(CHECK_IN_ERROR_CODES as readonly string[]).includes(code),
          ),
        fc.option(fc.string({ minLength: 1 }), { nil: undefined }),
        (code, fallback) => {
          const copy = describeCheckInFailure(code, fallback);

          expect(copy.length).toBeGreaterThan(0);
          expect(copy).toBe(
            fallback ?? "Could not check you in. Please try again.",
          );
        },
      ),
    );
  });
});
