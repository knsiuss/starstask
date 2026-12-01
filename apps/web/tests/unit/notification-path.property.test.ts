import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  buildReminderPayload,
  isSafeNotificationPath,
} from "@/lib/push/payload";

// Property tests for push notification routing. The guarded fix aligned the
// paths the SQL triggers emit with the paths the app can open, and the service
// worker repeats the same check because a payload is untrusted input by the
// time it reaches the browser.

const INTERNAL_ORIGIN = "https://starstask.test";

const hostilePathArb = fc.oneof(
  fc.string(),
  fc.constantFrom(
    "",
    " ",
    "//evil.test",
    "///evil.test",
    "/\\evil.test",
    "\\/evil.test",
    "https://evil.test/assignments",
    "http://evil.test",
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    "/app?next=//evil.test",
    "/app/../evil",
    "/assignments/not-a-uuid",
    "/assignments/",
  ),
  fc.webUrl(),
  fc.string({ minLength: 100, maxLength: 500 }).map((value) => `/${value}`),
);

/** A path is internal when resolving it against the app keeps the origin. */
function staysOnOrigin(value: string): boolean {
  try {
    return new URL(value, INTERNAL_ORIGIN).origin === INTERNAL_ORIGIN;
  } catch {
    return false;
  }
}

/** Slugs the notification triggers emit: lowercase words joined by dashes. */
const classSlugArb = fc
  .array(fc.constantFrom("advanced", "web", "kelas", "a1", "semester-2"), {
    minLength: 1,
    maxLength: 3,
  })
  .map((words) => words.join("-"));

const publishedPathArb = fc.oneof(
  fc
    .tuple(classSlugArb, fc.constantFrom("", "/attendance", "/manage"))
    .map(([slug, tail]) => `/classes/${slug}${tail}`),
  fc.constantFrom(
    "/app",
    "/app/actions",
    "/my-assignments",
    "/dashboard/review",
    "/sessions",
    "/attendance",
    "/notifications",
    "/settings/calendar",
  ),
  fc.uuid().map((id) => `/assignments/${id}`),
  fc.uuid().map((id) => `/leave-requests/${id}`),
);

function payloadFor(input: {
  assignmentId: string;
  courseName: string;
  deadline: string;
  reminderType: "24h" | "3h";
  nowMs: number;
}) {
  return buildReminderPayload({ ...input, timezone: "Asia/Jakarta" });
}

describe("notification path invariants", () => {
  // b21fd0d: a notification click may only open an internal page.
  it("never accepts a path that would leave the app's origin", () => {
    fc.assert(
      fc.property(hostilePathArb, (value) => {
        if (isSafeNotificationPath(value)) {
          expect(value.startsWith("/")).toBe(true);
          expect(value.startsWith("//")).toBe(false);
          expect(value).not.toContain("\\");
          expect(staysOnOrigin(value)).toBe(true);
        }
      }),
    );
  });

  it("rejects anything that is not a rooted internal path", () => {
    fc.assert(
      fc.property(fc.string(), (value) => {
        const rooted =
          value.startsWith("/") &&
          !value.startsWith("//") &&
          !value.includes("\\");

        if (!rooted) {
          expect(isSafeNotificationPath(value)).toBe(false);
        }
      }),
    );
  });

  it("accepts every path the triggers publish, so no reminder is skipped", () => {
    fc.assert(
      fc.property(publishedPathArb, (value) => {
        expect(staysOnOrigin(value)).toBe(true);
        expect(isSafeNotificationPath(value)).toBe(true);
      }),
    );
  });

  it("accepts every path the payload builder emits for a valid assignment", () => {
    fc.assert(
      fc.property(
        fc.uuid(),
        fc.string({ maxLength: 80 }),
        fc.date({
          min: new Date("2020-01-01"),
          max: new Date("2035-01-01"),
          noInvalidDate: true,
        }),
        fc.integer({ min: 0, max: 4_000_000_000_000 }),
        (assignmentId, courseName, deadline, nowMs) => {
          const payload = payloadFor({
            assignmentId,
            courseName,
            deadline: deadline.toISOString(),
            reminderType: "24h",
            nowMs,
          });

          expect(payload).not.toBeNull();
          expect(isSafeNotificationPath(payload?.url ?? "")).toBe(true);
        },
      ),
    );
  });

  it("refuses to build a payload it cannot trust", () => {
    fc.assert(
      fc.property(
        fc.oneof(fc.string(), fc.constantFrom("", " ", "1", "null")),
        fc.string(),
        (assignmentId, deadline) => {
          expect(
            payloadFor({
              assignmentId,
              courseName: "Course",
              deadline,
              reminderType: "3h",
              nowMs: 0,
            }),
          ).toBeNull();
        },
      ),
    );
  });

  // cdf681a and b21fd0d: the payload carries routing data, not identity.
  it("keeps the routing id out of the copy and never promises under an hour", () => {
    fc.assert(
      fc.property(
        fc.uuid(),
        fc.string({ maxLength: 200 }),
        fc.date({
          min: new Date("2020-01-01"),
          max: new Date("2035-01-01"),
          noInvalidDate: true,
        }),
        fc.integer({ min: 0, max: 4_000_000_000_000 }),
        fc.constantFrom("24h", "3h"),
        (assignmentId, courseName, deadline, nowMs, reminderType) => {
          const payload = payloadFor({
            assignmentId,
            courseName,
            deadline: deadline.toISOString(),
            reminderType: reminderType as "24h" | "3h",
            nowMs,
          });

          expect(Object.keys(payload ?? {}).sort()).toEqual([
            "badge",
            "body",
            "icon",
            "tag",
            "timestamp",
            "title",
            "url",
          ]);
          expect(payload?.tag).toContain(assignmentId);
          expect(payload?.body).not.toContain(assignmentId);
          expect(payload?.title).not.toContain(assignmentId);
          expect(payload?.body.length ?? 0).toBeLessThanOrEqual(200);

          // The last match is the real one: the course name is interpolated
          // before the sentence that states the remaining hours.
          const stated = [
            ...(payload?.body ?? "").matchAll(/due in ([\d]+) hour/g),
          ].at(-1);

          expect(Number(stated?.[1] ?? "0")).toBeGreaterThanOrEqual(1);
        },
      ),
    );
  });
});
