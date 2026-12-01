import { afterAll, beforeAll, describe, it, expect } from "vitest";

import { hasEnv } from "./support/harness";
import {
  buildAuthzWorld,
  destroyAuthzWorld,
  expectDenied,
  submitAssignment,
  type AuthzWorld,
} from "./support/authz-world";

/**
 * Role matrix for the two functions that publish and hide a class assignment:
 * `review_class_assignment` and `moderate_assignment`.
 */
describe.skipIf(!hasEnv)("assignment review authorization", () => {
  let world: AuthzWorld;

  beforeAll(async () => {
    world = await buildAuthzWorld();
  });

  afterAll(async () => {
    if (world) {
      await destroyAuthzWorld(world);
    }
  });

  describe("review_class_assignment", () => {
    let publishedAssignmentId = "";

    it("refuses anonymous and unrelated callers", async () => {
      publishedAssignmentId = await submitAssignment(
        world.plainMember,
        world.classA,
        world.subjectIdA,
        "Authorization review target",
      );

      const anonymous = await world.anon.rpc("review_class_assignment", {
        p_assignment_id: publishedAssignmentId,
        p_decision: "approved",
      });
      expectDenied(anonymous.error);

      const unrelated = await world.outsider.client.rpc(
        "review_class_assignment",
        { p_assignment_id: publishedAssignmentId, p_decision: "approved" },
      );
      expectDenied(unrelated.error);

      const wrongClass = await world.otherClassAdmin.client.rpc(
        "review_class_assignment",
        { p_assignment_id: publishedAssignmentId, p_decision: "approved" },
      );
      expectDenied(wrongClass.error);

      const author = await world.plainMember.client.rpc(
        "review_class_assignment",
        { p_assignment_id: publishedAssignmentId, p_decision: "approved" },
      );
      expectDenied(author.error);
    });

    it("lets the class admin approve and records the reviewer", async () => {
      const { data, error } = await world.classAdmin.client.rpc(
        "review_class_assignment",
        { p_assignment_id: publishedAssignmentId, p_decision: "approved" },
      );

      expect(error).toBeNull();
      expect(data).toBe("published");

      const { data: row } = await world.classAdmin.client
        .from("assignments")
        .select("status, reviewed_by")
        .eq("id", publishedAssignmentId)
        .single();

      expect(row?.status).toBe("published");
      expect(row?.reviewed_by).toBe(world.classAdmin.id);
    });

    it("refuses to review your own submission", async () => {
      const ownSubmission = await submitAssignment(
        world.classAdmin,
        world.classA,
        world.subjectIdA,
        "Self review authorization target",
      );

      const { error } = await world.classAdmin.client.rpc(
        "review_class_assignment",
        { p_assignment_id: ownSubmission, p_decision: "approved" },
      );

      expectDenied(error);
    });
  });

  describe("moderate_assignment", () => {
    let assignmentId = "";

    it("publishes a class assignment before moderation", async () => {
      assignmentId = await submitAssignment(
        world.plainMember,
        world.classA,
        world.subjectIdA,
        "Moderation target assignment",
      );

      const { error } = await world.classAdmin.client.rpc(
        "review_class_assignment",
        { p_assignment_id: assignmentId, p_decision: "approved" },
      );

      expect(error).toBeNull();
    });

    it("refuses anonymous, unrelated, and class members", async () => {
      const anonymous = await world.anon.rpc("moderate_assignment", {
        p_assignment_id: assignmentId,
        p_action: "unpublish",
        p_reason: "Anonymous moderation must fail.",
      });
      expectDenied(anonymous.error);

      const unrelated = await world.outsider.client.rpc("moderate_assignment", {
        p_assignment_id: assignmentId,
        p_action: "unpublish",
        p_reason: "An outsider must not moderate.",
      });
      expectDenied(unrelated.error);

      // `plainMember` joined after the representative, so this account holds no
      // class admin row. Using the first joiner here would only prove that a
      // class admin cannot moderate a class they administer.
      const plainMember = await world.plainMember.client.rpc(
        "moderate_assignment",
        {
          p_assignment_id: assignmentId,
          p_action: "unpublish",
          p_reason: "A plain member must not moderate.",
        },
      );
      expectDenied(plainMember.error);

      const status = await world.admin
        .from("assignments")
        .select("status")
        .eq("id", assignmentId)
        .single();

      expect(status.data?.status).toBe("published");
    });

    it("lets the class admin unpublish with a reason", async () => {
      const { data, error } = await world.classAdmin.client.rpc(
        "moderate_assignment",
        {
          p_assignment_id: assignmentId,
          p_action: "unpublish",
          p_reason: "Authorization matrix: hide this assignment.",
        },
      );

      expect(error).toBeNull();
      expect(data).toBe("unpublished");
    });

    it("refuses restore to a class admin and allows it to a platform admin", async () => {
      const classAdminRestore = await world.classAdmin.client.rpc(
        "moderate_assignment",
        { p_assignment_id: assignmentId, p_action: "restore" },
      );
      expectDenied(classAdminRestore.error);

      const { data, error } = await world.platformAdmin.client.rpc(
        "moderate_assignment",
        { p_assignment_id: assignmentId, p_action: "restore" },
      );

      expect(error).toBeNull();
      expect(data).toBe("published");
    });
  });
});
