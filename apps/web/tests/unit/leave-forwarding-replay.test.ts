import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A retried forwarding must replay, not fail.
 *
 * `complete_leave_forwarding` returns the original record for a repeated
 * idempotency key, and the client holds one key across retries of the same
 * attempt (`forward-panel.tsx`). The service therefore has to reach the
 * database on a retry: the requests are already `forwarded` by then, so an
 * eligibility check that runs first rejects the retry and the admin never
 * receives the package they already generated.
 */

type FakeResult = {
  data: unknown;
  error: { code?: string; message?: string } | null;
};

type FakeRow = Record<string, unknown>;

const state = vi.hoisted(() => ({
  classRecord: {
    id: "22222222-2222-4222-8222-222222222222",
    slug: "kelas-contoh",
    name: "Kelas Contoh",
    course_name: "Sistem Operasi",
    semester: "3",
    academic_year: "2026/2027",
    lecturer_name: "Dr. Example",
  },
  /** A forwarding already recorded for the idempotency key, if any. */
  existing: null as FakeRow | null,
  existingItems: [] as { request_id: string }[],
  /** Rows the selection returns; `status` decides eligibility. */
  rows: [] as FakeRow[],
  rpcCalls: [] as { name: string; args: FakeRow }[],
}));

function fromBuilder(table: string) {
  const filters: FakeRow = {};

  const builder = {
    select: () => builder,
    eq(column: string, value: unknown) {
      filters[column] = value;
      return builder;
    },
    maybeSingle: async (): Promise<FakeResult> => {
      const existing = state.existing;
      const matches =
        table === "leave_request_forwardings" &&
        existing !== null &&
        existing.class_id === filters.class_id &&
        existing.idempotency_key === filters.idempotency_key;

      return { data: matches ? existing : null, error: null };
    },
    then(resolve: (value: FakeResult) => unknown) {
      return resolve(
        table === "leave_request_forwarding_items"
          ? { data: state.existingItems, error: null }
          : { data: [], error: null },
      );
    },
  };

  return builder;
}

const supabase = {
  from: fromBuilder,
  rpc: async (name: string, args: FakeRow): Promise<FakeResult> => {
    state.rpcCalls.push({ name, args });

    return {
      data: [
        {
          id: "33333333-3333-4333-8333-333333333333",
          reference: "LF-AAAAAAAAAAAA",
          request_count: Array.isArray(args.p_request_ids)
            ? args.p_request_ids.length
            : 0,
        },
      ],
      error: null,
    };
  },
};

vi.mock("@/lib/auth/session", () => ({
  getSessionUser: async () => ({
    user: { id: "11111111-1111-4111-8111-111111111111" },
    profile: { display_name: "Class Admin" },
  }),
}));

vi.mock("@/lib/db/classes", () => ({
  getClassBySlug: async () => state.classRecord,
  getClassRole: async () => ({ canManage: true }),
}));

vi.mock("@/lib/db/leave", () => ({
  listLeaveReportRowsByIds: async () => state.rows,
  listEvidenceForRequests: async () => new Map(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => supabase,
}));

vi.mock("@/features/leave/evidence-service", () => ({
  downloadEvidenceBytes: async () => null,
}));

vi.mock("@/features/leave/reports/pdf", () => ({
  buildSummaryPdf: async () => new Uint8Array([37, 80, 68, 70]),
  buildCompletePdf: async () => ({
    bytes: new Uint8Array([37, 80, 68, 70]),
    missing: [],
  }),
  reportFilename: (slug: string) => `starstask-absence-${slug}.pdf`,
}));

import { forwardLeaveRequests } from "@/features/leave/forwarding-service";

const REQUEST_A = "44444444-4444-4444-8444-444444444444";
const REQUEST_B = "55555555-5555-4555-8555-555555555555";
const KEY = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function leaveRow(id: string, status: string): FakeRow {
  return {
    id,
    reference: "LR-AAAAAAAAAAAA",
    studentId: "66666666-6666-4666-8666-666666666666",
    studentName: "Ani Wijaya",
    leaveStartDate: "2026-03-02",
    leaveEndDate: "2026-03-03",
    documentIssueDate: null,
    reasonCategory: "illness",
    submittedAt: "2026-03-01T04:00:00.000Z",
    status,
    cancellationNote: null,
  };
}

function forward(
  overrides: Partial<Parameters<typeof forwardLeaveRequests>[0]>,
) {
  return forwardLeaveRequests({
    classSlug: "kelas-contoh",
    requestIds: [REQUEST_A],
    recipientName: "Dr. Example",
    recipientEmail: null,
    reportFormat: "summary",
    idempotencyKey: KEY,
    ...overrides,
  });
}

beforeEach(() => {
  state.rpcCalls = [];
  state.existingItems = [{ request_id: REQUEST_A }];
  state.rows = [leaveRow(REQUEST_A, "forwarded")];
  state.existing = {
    id: "33333333-3333-4333-8333-333333333333",
    reference: "LF-AAAAAAAAAAAA",
    request_count: 1,
    class_id: "22222222-2222-4222-8222-222222222222",
    idempotency_key: KEY,
  };
});

describe("forwardLeaveRequests replay", () => {
  it("returns the recorded package when the same key is retried", async () => {
    const result = await forward({});

    expect(result.forwardingReference).toBe("LF-AAAAAAAAAAAA");
    expect(result.requestCount).toBe(1);
    expect(result.bytes.byteLength).toBeGreaterThan(0);
    // A replay must not record a second package.
    expect(state.rpcCalls).toEqual([]);
  });

  it("refuses a key that belongs to a different selection", async () => {
    await expect(
      forward({ requestIds: [REQUEST_A, REQUEST_B] }),
    ).rejects.toMatchObject({ status: 409, code: "conflict" });
  });

  it("records a new package for a fresh key", async () => {
    state.existing = null;
    state.rows = [leaveRow(REQUEST_A, "submitted")];

    const result = await forward({
      idempotencyKey: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    });

    expect(state.rpcCalls.map((call) => call.name)).toEqual([
      "complete_leave_forwarding",
    ]);
    expect(result.forwardingReference).toBe("LF-AAAAAAAAAAAA");
  });

  it("still refuses a selection that is not awaiting forwarding", async () => {
    state.existing = null;
    state.rows = [leaveRow(REQUEST_A, "approved")];

    await expect(
      forward({ idempotencyKey: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" }),
    ).rejects.toMatchObject({ status: 409, code: "not_eligible" });

    expect(state.rpcCalls).toEqual([]);
  });
});
