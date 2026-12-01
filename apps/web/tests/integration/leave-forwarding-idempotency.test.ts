import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { hasEnv } from "./support/harness";
import {
  buildAuthzWorld,
  createSubmittedLeaveRequest,
  destroyAuthzWorld,
  type AuthzWorld,
} from "./support/authz-world";

/**
 * `complete_leave_forwarding` and its idempotency key.
 *
 * Two rules, both broken at some point:
 *   - a replay scoped to the same class returns the original record and writes
 *     nothing new;
 *   - a key that belongs to another class is refused, because the global lookup
 *     handed a foreign admin that class's reference and request count.
 */
describe.skipIf(!hasEnv)("leave forwarding idempotency", () => {
  let world: AuthzWorld;

  beforeAll(async () => {
    world = await buildAuthzWorld();
  });

  afterAll(async () => {
    if (world) {
      await destroyAuthzWorld(world);
    }
  });

  function forwardingArgs(
    classId: string,
    requestIds: string[],
    idempotencyKey: string,
  ) {
    return {
      p_class_id: classId,
      p_request_ids: requestIds,
      p_recipient_name: "Dr. Example",
      p_recipient_email: "lecturer@example.test",
      p_report_reference: "IDEMPOTENCY-TEST",
      p_report_format: "summary",
      p_idempotency_key: idempotencyKey,
    };
  }

  it("returns the original record when the same class repeats the key", async () => {
    const requestId = await createSubmittedLeaveRequest(
      world.plainMember,
      world.classA,
    );
    const key = crypto.randomUUID();
    const args = forwardingArgs(world.classA, [requestId], key);

    const first = await world.classAdmin.client.rpc(
      "complete_leave_forwarding",
      args,
    );
    const replay = await world.classAdmin.client.rpc(
      "complete_leave_forwarding",
      args,
    );

    expect(first.error).toBeNull();
    expect(replay.error).toBeNull();

    const firstRow = Array.isArray(first.data) ? first.data[0] : null;
    const replayRow = Array.isArray(replay.data) ? replay.data[0] : null;

    expect(replayRow?.id).toBe(firstRow?.id);
    expect(replayRow?.reference).toBe(firstRow?.reference);
    expect(replayRow?.request_count).toBe(1);

    const { data: forwardings } = await world.admin
      .from("leave_request_forwardings")
      .select("id, request_count")
      .eq("idempotency_key", key);

    expect(forwardings).toEqual([{ id: firstRow?.id, request_count: 1 }]);

    const { data: items } = await world.admin
      .from("leave_request_forwarding_items")
      .select("request_id")
      .eq("forwarding_id", firstRow?.id ?? "");

    expect(items).toEqual([{ request_id: requestId }]);

    // One package means one audit row, not one per attempt.
    const { data: history } = await world.admin
      .from("leave_request_history")
      .select("action")
      .eq("request_id", requestId)
      .eq("action", "forwarded");

    expect(history).toEqual([{ action: "forwarded" }]);

    const { data: request } = await world.admin
      .from("leave_requests")
      .select("status")
      .eq("id", requestId)
      .single();

    expect(request?.status).toBe("forwarded");
  });

  it("refuses a key that belongs to another class and leaks nothing", async () => {
    const requestId = await createSubmittedLeaveRequest(
      world.plainMember,
      world.classA,
    );
    const key = crypto.randomUUID();

    const owner = await world.classAdmin.client.rpc(
      "complete_leave_forwarding",
      forwardingArgs(world.classA, [requestId], key),
    );

    expect(owner.error).toBeNull();

    const ownerRow = Array.isArray(owner.data) ? owner.data[0] : null;

    expect(ownerRow?.reference).toEqual(expect.any(String));

    const foreign = await world.otherClassAdmin.client.rpc(
      "complete_leave_forwarding",
      forwardingArgs(world.classB, [requestId], key),
    );

    // Before 20270217000000 this returned the class A record and no error.
    expect(foreign.error?.code).toBe("SS015");
    expect(foreign.error?.message).toContain(
      "idempotency key belongs to another class",
    );
    expect(foreign.data).toBeNull();

    const { data: classBRows } = await world.admin
      .from("leave_request_forwardings")
      .select("id")
      .eq("class_id", world.classB);

    expect(classBRows).toEqual([]);

    const { data: keyRows } = await world.admin
      .from("leave_request_forwardings")
      .select("class_id, request_count")
      .eq("idempotency_key", key);

    // The key still resolves to one package, in the class that created it.
    expect(keyRows).toEqual([{ class_id: world.classA, request_count: 1 }]);
  });

  it("still refuses a request that another class has already forwarded", async () => {
    const requestId = await createSubmittedLeaveRequest(
      world.plainMember,
      world.classA,
    );

    const forward = await world.classAdmin.client.rpc(
      "complete_leave_forwarding",
      forwardingArgs(world.classA, [requestId], crypto.randomUUID()),
    );

    expect(forward.error).toBeNull();

    const foreign = await world.otherClassAdmin.client.rpc(
      "complete_leave_forwarding",
      forwardingArgs(world.classB, [requestId], crypto.randomUUID()),
    );

    // The caller does manage class B, so authorization passes and the eligibility
    // check is what refuses: the request belongs to class A and is already
    // forwarded, so it can never be pulled into a class B package.
    expect(foreign.error?.code).toBe("SS013");
    expect(foreign.data).toBeNull();

    const { data: classBRows } = await world.admin
      .from("leave_request_forwardings")
      .select("id")
      .eq("class_id", world.classB);

    expect(classBRows).toEqual([]);
  });
});
