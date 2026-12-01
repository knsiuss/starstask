import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { hasEnv } from "./support/harness";
import {
  buildAuthzWorld,
  createInvitation,
  destroyAuthzWorld,
  expectDenied,
  type AuthzWorld,
} from "./support/authz-world";

/**
 * Role matrix for `accept_class_invitation` and `decide_class_verification`.
 */
describe.skipIf(!hasEnv)("invitation and verification authorization", () => {
  let world: AuthzWorld;

  beforeAll(async () => {
    world = await buildAuthzWorld();
  });

  afterAll(async () => {
    if (world) {
      await destroyAuthzWorld(world);
    }
  });

  describe("accept_class_invitation", () => {
    it("refuses an anonymous caller even with a valid token", async () => {
      const { token } = await createInvitation(world.classAdmin, world.classA);

      const { error } = await world.anon.rpc("accept_class_invitation", {
        p_token: token,
      });

      expectDenied(error);
    });

    it("lets an invited user join once and treats replay as idempotent", async () => {
      const { token, invitationId } = await createInvitation(
        world.classAdmin,
        world.classA,
      );

      const first = await world.invitee.client.rpc("accept_class_invitation", {
        p_token: token,
      });
      expect(first.error).toBeNull();
      expect(first.data).toBe(world.classA);

      const second = await world.invitee.client.rpc("accept_class_invitation", {
        p_token: token,
      });
      expect(second.error).toBeNull();
      expect(second.data).toBe(world.classA);

      const { data: invitation } = await world.classAdmin.client
        .from("class_invitations")
        .select("used_count")
        .eq("id", invitationId)
        .single();

      expect(invitation?.used_count).toBe(1);

      const { data: membership } = await world.invitee.client
        .from("class_members")
        .select("joined_via")
        .eq("class_id", world.classA)
        .eq("user_id", world.invitee.id)
        .single();

      expect(membership?.joined_via).toBe("invitation");
    });

    it("refuses an invitation restricted to another email", async () => {
      // verificationStudent has not joined class A yet; an existing member is
      // returned early by the idempotent path before the email check runs.
      const { token } = await createInvitation(world.classAdmin, world.classA, {
        emailRestriction: world.outsider.email,
      });

      const { error } = await world.verificationStudent.client.rpc(
        "accept_class_invitation",
        { p_token: token },
      );

      expectDenied(error);
    });

    it("refuses a revoked invitation", async () => {
      const { token, invitationId } = await createInvitation(
        world.classAdmin,
        world.classA,
      );

      const { error: revokeError } = await world.classAdmin.client.rpc(
        "revoke_class_invitation",
        { p_invitation_id: invitationId },
      );
      expect(revokeError).toBeNull();

      const { error } = await world.outsider.client.rpc(
        "accept_class_invitation",
        { p_token: token },
      );

      expectDenied(error, "22023");
    });
  });

  describe("decide_class_verification", () => {
    let requestId = "";

    it("lets any authenticated student open a verification request", async () => {
      const { data, error } = await world.verificationStudent.client.rpc(
        "begin_class_verification",
        {
          p_class_id: world.classA,
          p_statement: "I maintain records for this class.",
        },
      );

      expect(error).toBeNull();
      expect(typeof data).toBe("string");
      requestId = data as string;
    });

    it("refuses every non-platform-admin actor", async () => {
      const { error: evidenceError } =
        await world.verificationStudent.client.rpc(
          "add_class_verification_evidence",
          {
            p_request_id: requestId,
            p_storage_path: `${world.verificationStudent.id}/${requestId}/proof.pdf`,
            p_original_filename: "proof.pdf",
            p_mime_type: "application/pdf",
            p_file_size: 1024,
          },
        );
      expect(evidenceError).toBeNull();

      const { error: submitError } = await world.verificationStudent.client.rpc(
        "submit_class_verification",
        { p_request_id: requestId },
      );
      expect(submitError).toBeNull();

      for (const actor of [
        world.anon,
        world.outsider.client,
        world.plainMember.client,
        world.classAdmin.client,
        world.otherClassAdmin.client,
      ]) {
        const { error } = await actor.rpc("decide_class_verification", {
          p_request_id: requestId,
          p_decision: "approve",
        });
        expectDenied(error);
      }
    });

    it("refuses to review your own request", async () => {
      const { data: ownRequest } = await world.platformAdmin.client.rpc(
        "begin_class_verification",
        {
          p_class_id: world.classB,
          p_statement: "A platform admin's own request.",
        },
      );

      const { error: evidenceError } = await world.platformAdmin.client.rpc(
        "add_class_verification_evidence",
        {
          p_request_id: ownRequest,
          p_storage_path: `${world.platformAdmin.id}/${ownRequest}/proof.pdf`,
          p_original_filename: "proof.pdf",
          p_mime_type: "application/pdf",
          p_file_size: 1024,
        },
      );
      expect(evidenceError).toBeNull();

      const { error: submitError } = await world.platformAdmin.client.rpc(
        "submit_class_verification",
        { p_request_id: ownRequest },
      );
      expect(submitError).toBeNull();

      const { error } = await world.platformAdmin.client.rpc(
        "decide_class_verification",
        { p_request_id: ownRequest, p_decision: "approve" },
      );

      expectDenied(error);
    });

    it("lets a platform admin request a revision and then approve", async () => {
      const { data: revisionStatus, error: revisionError } =
        await world.platformAdmin.client.rpc("decide_class_verification", {
          p_request_id: requestId,
          p_decision: "request_revision",
          p_note: "Please add an appointment letter.",
        });

      expect(revisionError).toBeNull();
      expect(revisionStatus).toBe("needs_revision");

      const { data: approvedStatus, error: approveError } =
        await world.platformAdmin.client.rpc("decide_class_verification", {
          p_request_id: requestId,
          p_decision: "approve",
        });

      expect(approveError).toBeNull();
      expect(approvedStatus).toBe("verified");

      const { data: membership } = await world.classAdmin.client
        .from("class_members")
        .select("joined_via")
        .eq("class_id", world.classA)
        .eq("user_id", world.verificationStudent.id)
        .single();

      expect(membership?.joined_via).toBe("admin_assignment");

      // assigned_by is deliberately not granted to authenticated clients, so
      // the service role is the only way to verify who granted the access.
      const { data: adminRow } = await world.admin
        .from("class_admins")
        .select("assigned_by")
        .eq("class_id", world.classA)
        .eq("user_id", world.verificationStudent.id)
        .single();

      expect(adminRow?.assigned_by).toBe(world.platformAdmin.id);
    });
  });
});
