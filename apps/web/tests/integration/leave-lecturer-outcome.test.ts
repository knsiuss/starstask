import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { hasEnv } from "./support/harness";
import {
  buildAuthzWorld,
  createSubmittedLeaveRequest,
  destroyAuthzWorld,
  type AuthzWorld,
} from "./support/authz-world";

/**
 * The lecturer-outcome branch of the leave state machine.
 *
 * `20270217000000_leave_blockers_and_due_soon_window.sql` relaxed the two
 * constraints that blocked this branch; both are pinned below, so neither can
 * regress silently.
 *
 * `20270218000000_lecturer_outcome_kinds_and_history_grants.sql` fixed the third
 * blocker: `record_leave_lecturer_outcome` enqueues
 * `'leave_request_lecturer_' || p_outcome`
 * (`20261104200000_lecturer_outcomes.sql:185`), and
 * `notification_events_kind_allowed` listed none of those kinds, so the insert
 * raised 23514 and rolled the whole decision back. The same migration grants the
 * transition columns, which `20261029002500` had left out of the column list.
 *
 * The three transitions below therefore assert the real behaviour, not a known
 * defect. If any of them ever goes red, the feature is broken again.
 */
describe.skipIf(!hasEnv)("leave lecturer outcomes", () => {
  let world: AuthzWorld;

  beforeAll(async () => {
    world = await buildAuthzWorld();
  });

  afterAll(async () => {
    if (world) {
      await destroyAuthzWorld(world);
    }
  });

  async function forwardedRequest(classId: string): Promise<string> {
    const requestId = await createSubmittedLeaveRequest(
      world.plainMember,
      classId,
    );

    const { error } = await world.classAdmin.client.rpc(
      "complete_leave_forwarding",
      {
        p_class_id: classId,
        p_request_ids: [requestId],
        p_recipient_name: "Dr. Example",
        p_recipient_email: "lecturer@example.test",
        p_report_reference: "OUTCOME-TEST",
        p_report_format: "summary",
        p_idempotency_key: crypto.randomUUID(),
      },
    );

    expect(error).toBeNull();

    return requestId;
  }

  function recordOutcome(
    requestId: string,
    outcome: "awaiting" | "approved" | "rejected",
    note: string,
  ) {
    return world.classAdmin.client.rpc("record_leave_lecturer_outcome", {
      p_request_id: requestId,
      p_outcome: outcome,
      p_note: note,
    });
  }

  it("lets a class manager read the audit trail of their own class", async () => {
    const requestId = await forwardedRequest(world.classA);

    // Only the granted columns: `previous_status` / `next_status` are not
    // readable by `authenticated` at all (reported separately), and asking for
    // them makes PostgREST answer `42501 permission denied for table
    // leave_request_history` for the whole query.
    const { data, error } = await world.classAdmin.client
      .from("leave_request_history")
      .select("action, actor_id, note")
      .eq("request_id", requestId)
      .order("created_at", { ascending: true });

    expect(error).toBeNull();
    expect((data ?? []).map((row) => row.action)).toEqual([
      "created",
      "evidence_added",
      "submitted",
      "forwarded",
    ]);

    // The policy is `can_view_leave_request(request_id)`: someone outside the
    // class sees nothing, and it is not an error.
    const { data: outsiderRows, error: outsiderError } =
      await world.outsider.client
        .from("leave_request_history")
        .select("action")
        .eq("request_id", requestId);

    expect(outsiderError).toBeNull();
    expect(outsiderRows).toEqual([]);
  });

  it("accepts a decided request and an awaiting history row at the constraint level", async () => {
    const requestId = await forwardedRequest(world.classA);

    // Before 20270217000000 this update violated
    // `leave_requests_forwarded_at_consistency`: the check was two-way, so
    // setting `forwarded_at` made every later status illegal.
    const { error: decideError } = await world.admin
      .from("leave_requests")
      .update({ status: "approved" })
      .eq("id", requestId);

    expect(decideError).toBeNull();

    const { data: decided } = await world.admin
      .from("leave_requests")
      .select("status, forwarded_at")
      .eq("id", requestId)
      .single();

    expect(decided?.status).toBe("approved");
    expect(decided?.forwarded_at).not.toBeNull();

    // Before the same migration the check list had no `awaiting`, so the history
    // insert inside `record_leave_lecturer_outcome` raised 23514.
    const { error: historyError } = await world.admin
      .from("leave_request_history")
      .insert({
        request_id: requestId,
        action: "awaiting",
        previous_status: "forwarded",
        next_status: "forwarded",
      });

    expect(historyError).toBeNull();
  });

  it("records an awaiting outcome and leaves the request forwarded", async () => {
    const requestId = await forwardedRequest(world.classA);

    const { error } = await recordOutcome(
      requestId,
      "awaiting",
      "Emailed the lecturer, waiting for a reply.",
    );

    expect(error).toBeNull();

    const { data: request } = await world.admin
      .from("leave_requests")
      .select("status, forwarded_at")
      .eq("id", requestId)
      .single();

    expect(request?.status).toBe("forwarded");
    expect(request?.forwarded_at).not.toBeNull();

    const { data: history } = await world.admin
      .from("leave_request_history")
      .select("previous_status, next_status")
      .eq("request_id", requestId)
      .eq("action", "awaiting");

    expect(history).toEqual([
      { previous_status: "forwarded", next_status: "forwarded" },
    ]);
  });

  it("approves a forwarded request and keeps the forwarding timestamp", async () => {
    const requestId = await forwardedRequest(world.classA);

    const { error } = await recordOutcome(requestId, "approved", "Confirmed.");

    expect(error).toBeNull();

    const { data: request } = await world.admin
      .from("leave_requests")
      .select("status, forwarded_at")
      .eq("id", requestId)
      .single();

    expect(request?.status).toBe("approved");
    // `forwarded_at` records that the request was forwarded; a later decision
    // must not erase it.
    expect(request?.forwarded_at).not.toBeNull();

    const { data: history } = await world.admin
      .from("leave_request_history")
      .select("previous_status, next_status, note")
      .eq("request_id", requestId)
      .eq("action", "approved");

    expect(history).toEqual([
      {
        previous_status: "forwarded",
        next_status: "approved",
        note: "Confirmed.",
      },
    ]);
  });

  it("rejects a forwarded request with a note", async () => {
    const requestId = await forwardedRequest(world.classA);

    const { error } = await recordOutcome(
      requestId,
      "rejected",
      "The lecturer declined this absence.",
    );

    expect(error).toBeNull();

    const { data: request } = await world.admin
      .from("leave_requests")
      .select("status")
      .eq("id", requestId)
      .single();

    expect(request?.status).toBe("rejected");

    const { data: outcomes } = await world.admin
      .from("leave_lecturer_outcomes")
      .select("outcome")
      .eq("request_id", requestId);

    expect(outcomes).toEqual([{ outcome: "rejected" }]);
  });

  it("refuses an outcome from someone who does not manage the class", async () => {
    const requestId = await forwardedRequest(world.classA);

    const { error } = await world.outsider.client.rpc(
      "record_leave_lecturer_outcome",
      { p_request_id: requestId, p_outcome: "approved", p_note: "Approved." },
    );

    // Authorization is checked before any write, so this holds regardless of the
    // notification blocker above.
    expect(error?.code).toBe("42501");

    const { data: request } = await world.admin
      .from("leave_requests")
      .select("status")
      .eq("id", requestId)
      .single();

    expect(request?.status).toBe("forwarded");
  });
});
