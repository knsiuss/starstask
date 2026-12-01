import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { hasEnv, joinClass } from "./support/harness";
import {
  buildAuthzWorld,
  createSubmittedLeaveRequest,
  destroyAuthzWorld,
  expectDenied,
  type AuthzWorld,
} from "./support/authz-world";

/**
 * Role matrix for `complete_leave_forwarding` and `rsvp_discussion_session`.
 *
 * The leave request belongs to `plainMember`, so "the owner is refused" is a
 * real assertion: forwarding is a class manager action even for the student whose
 * request it is.
 */
describe.skipIf(!hasEnv)("leave forwarding and RSVP authorization", () => {
  let world: AuthzWorld;

  beforeAll(async () => {
    world = await buildAuthzWorld();

    // `invitee` fills the last RSVP seat, so this account has to be a member
    // before the capacity check can tell "full" apart from "not in the class".
    await joinClass(world.invitee, world.classAdmin, world.classA);
  });

  afterAll(async () => {
    if (world) {
      await destroyAuthzWorld(world);
    }
  });

  describe("complete_leave_forwarding", () => {
    let leaveRequestId = "";

    it("refuses anonymous, the owner, unrelated users, and another class admin", async () => {
      leaveRequestId = await createSubmittedLeaveRequest(
        world.plainMember,
        world.classA,
      );

      const forwardingArgs = {
        p_class_id: world.classA,
        p_request_ids: [leaveRequestId],
        p_recipient_name: "Dr. Example",
        p_recipient_email: "lecturer@example.test",
        p_report_reference: "AUTHZ-MATRIX",
        p_report_format: "summary",
        p_idempotency_key: crypto.randomUUID(),
      };

      const anonymous = await world.anon.rpc(
        "complete_leave_forwarding",
        forwardingArgs,
      );
      expectDenied(anonymous.error);

      const owner = await world.plainMember.client.rpc(
        "complete_leave_forwarding",
        forwardingArgs,
      );
      expectDenied(owner.error);

      const unrelated = await world.outsider.client.rpc(
        "complete_leave_forwarding",
        forwardingArgs,
      );
      expectDenied(unrelated.error);

      const wrongClass = await world.otherClassAdmin.client.rpc(
        "complete_leave_forwarding",
        forwardingArgs,
      );
      expectDenied(wrongClass.error);

      const status = await world.admin
        .from("leave_requests")
        .select("status")
        .eq("id", leaveRequestId)
        .single();

      expect(status.data?.status).toBe("submitted");
    });

    it("lets the class admin forward and replays the idempotency key", async () => {
      const args = {
        p_class_id: world.classA,
        p_request_ids: [leaveRequestId],
        p_recipient_name: "Dr. Example",
        p_recipient_email: "lecturer@example.test",
        p_report_reference: "AUTHZ-MATRIX",
        p_report_format: "summary",
        p_idempotency_key: crypto.randomUUID(),
      };

      const first = await world.classAdmin.client.rpc(
        "complete_leave_forwarding",
        args,
      );

      expect(first.error).toBeNull();

      const firstRow = Array.isArray(first.data) ? first.data[0] : null;

      expect(firstRow?.request_count).toBe(1);
      expect(typeof firstRow?.reference).toBe("string");

      const replay = await world.classAdmin.client.rpc(
        "complete_leave_forwarding",
        args,
      );

      expect(replay.error).toBeNull();

      const replayRow = Array.isArray(replay.data) ? replay.data[0] : null;

      expect(replayRow?.id).toBe(firstRow?.id);
      expect(replayRow?.reference).toBe(firstRow?.reference);

      const { data: request } = await world.classAdmin.client
        .from("leave_requests")
        .select("status")
        .eq("id", leaveRequestId)
        .single();

      expect(request?.status).toBe("forwarded");
    });
  });

  describe("rsvp_discussion_session", () => {
    let sessionId = "";

    it("lets the class admin schedule a session", async () => {
      const startsAt = new Date(Date.now() + 2 * 60 * 60 * 1000);
      const endsAt = new Date(Date.now() + 3 * 60 * 60 * 1000);

      const { data, error } = await world.classAdmin.client.rpc(
        "create_discussion_session",
        {
          p_class_id: world.classA,
          p_title: "Authorization matrix session",
          p_description: "A session used to verify RSVP authorization.",
          p_starts_at: startsAt.toISOString(),
          p_ends_at: endsAt.toISOString(),
          p_time_zone: "Asia/Jakarta",
          p_session_type: "online",
          p_meeting_url: "https://meet.example.test/authz",
          p_capacity: 1,
          p_visibility: "class_members",
        },
      );

      expect(error).toBeNull();
      expect(typeof data).toBe("string");
      sessionId = data as string;
    });

    it("refuses anonymous, unrelated, and another class admin", async () => {
      const anonymous = await world.anon.rpc("rsvp_discussion_session", {
        p_session_id: sessionId,
        p_status: "going",
      });
      expectDenied(anonymous.error);

      const unrelated = await world.outsider.client.rpc(
        "rsvp_discussion_session",
        { p_session_id: sessionId, p_status: "going" },
      );
      expectDenied(unrelated.error);

      const wrongClass = await world.otherClassAdmin.client.rpc(
        "rsvp_discussion_session",
        { p_session_id: sessionId, p_status: "going" },
      );
      expectDenied(wrongClass.error);
    });

    it("lets a class member RSVP and enforces capacity", async () => {
      const { data, error } = await world.plainMember.client.rpc(
        "rsvp_discussion_session",
        { p_session_id: sessionId, p_status: "going" },
      );

      expect(error).toBeNull();
      expect(data).toMatchObject({ status: "going", going_count: 1 });

      const full = await world.invitee.client.rpc("rsvp_discussion_session", {
        p_session_id: sessionId,
        p_status: "going",
      });
      expectDenied(full.error, "SS001");
    });

    it("rejects an invalid status", async () => {
      const { error } = await world.plainMember.client.rpc(
        "rsvp_discussion_session",
        { p_session_id: sessionId, p_status: "attending" },
      );

      expectDenied(error, "22023");
    });

    it("refuses a cancelled session", async () => {
      const { error: cancelError } = await world.classAdmin.client.rpc(
        "set_discussion_session_status",
        { p_session_id: sessionId, p_status: "cancelled" },
      );
      expect(cancelError).toBeNull();

      const { error } = await world.plainMember.client.rpc(
        "rsvp_discussion_session",
        { p_session_id: sessionId, p_status: "maybe" },
      );

      expectDenied(error, "SS003");
    });
  });
});
