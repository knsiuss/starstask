import fc from "fast-check";
import { describe, expect, it } from "vitest";

import type { SupabaseClient } from "@supabase/supabase-js";

import { filterRosterByCourseAccess } from "@/lib/db/course-access";
import type { Database } from "@/types/database";

// Property tests for the retake-student filter. dfaad55 and 91bea16 guard it:
// a member enrolled in selected courses only appears in the attendance sheets
// and exports of the courses they actually take, and a failed lookup must not
// fall back to the whole roster.

type QueryRow = { user_id: string };

type ScopeTables = {
  /** Members whose `course_scope` is `selected`. */
  restricted: string[];
  /** Members enrolled in the subject being exported. */
  enrolled: string[];
  /** Simulate a database error instead of returning rows. */
  fail?: boolean;
};

/**
 * Minimal stand-in for the two queries the filter issues. The cast is confined
 * to this test and only replaces the query builder the function never inspects
 * beyond `.select().eq().eq()`.
 */
function makeClient(tables: ScopeTables): SupabaseClient<Database> {
  const from = (table: string) => {
    const rows: QueryRow[] = (
      table === "class_members" ? tables.restricted : tables.enrolled
    ).map((user_id) => ({ user_id }));

    const result = tables.fail
      ? { data: null, error: { code: "08006" } }
      : { data: rows, error: null };

    const chain = {
      select: () => chain,
      eq: () => chain,
      then: (
        onFulfilled?: (value: typeof result) => unknown,
        onRejected?: (reason: unknown) => unknown,
      ) => Promise.resolve(result).then(onFulfilled, onRejected),
    };

    return chain;
  };

  return { from } as unknown as SupabaseClient<Database>;
}

const memberArb = fc.record({
  userId: fc.constantFrom("user-a", "user-b", "user-c", "user-d", "user-e"),
  fullName: fc.string({ maxLength: 12 }),
});

const uidArb = fc.constantFrom(
  "user-a",
  "user-b",
  "user-c",
  "user-d",
  "user-e",
  "user-z",
);

describe("course scope invariants", () => {
  it("drops exactly the selected-scope members not enrolled in the subject", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(memberArb, { maxLength: 8 }),
        fc.array(uidArb, { maxLength: 6 }),
        fc.array(uidArb, { maxLength: 6 }),
        async (roster, restricted, enrolled) => {
          const reached = await filterRosterByCourseAccess(
            "class-1",
            "subject-1",
            roster,
            makeClient({ restricted, enrolled }),
          );
          const restrictedIds = new Set(restricted);
          const enrolledIds = new Set(enrolled);
          const expected = roster.filter(
            (member) =>
              !restrictedIds.has(member.userId) ||
              enrolledIds.has(member.userId),
          );

          expect(reached).toEqual(expected);
        },
      ),
    );
  });

  it("never removes a member who takes every course in the class", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(memberArb, { maxLength: 8 }),
        fc.array(uidArb, { maxLength: 4 }),
        async (roster, restricted) => {
          const outOfScope = new Set(restricted);
          const members = roster.filter(
            (member) => !outOfScope.has(member.userId),
          );
          const reached = await filterRosterByCourseAccess(
            "class-1",
            "subject-1",
            members,
            makeClient({ restricted, enrolled: [] }),
          );

          expect(reached).toEqual(members);
        },
      ),
    );
  });

  it("returns the roster untouched when nothing is scoped", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(memberArb, { maxLength: 8 }),
        async (roster) => {
          const reached = await filterRosterByCourseAccess(
            "class-1",
            "subject-1",
            roster,
            makeClient({ restricted: [], enrolled: [] }),
          );

          expect(reached).toEqual(roster);
        },
      ),
    );
  });

  // Failing open here would leak one course's roster into another course's
  // export, so an unreadable scope must abort the request.
  it("fails closed when the scope cannot be read", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(memberArb, { minLength: 1, maxLength: 6 }),
        async (roster) => {
          await expect(
            filterRosterByCourseAccess(
              "class-1",
              "subject-1",
              roster,
              makeClient({ restricted: [], enrolled: [], fail: true }),
            ),
          ).rejects.toThrow(/course scope|course access/i);
        },
      ),
    );
  });
});
