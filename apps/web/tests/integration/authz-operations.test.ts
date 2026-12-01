import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { hasEnv, suffix } from "./support/harness";
import {
  buildAuthzWorld,
  destroyAuthzWorld,
  expectDenied,
  submitAssignment,
  type AuthzWorld,
} from "./support/authz-world";

/**
 * Operator-only functions: the developer metrics view and the delivery
 * retention purge. Both are service-role surfaces, so every client role must be
 * refused before the happy path is checked.
 */
describe.skipIf(!hasEnv)("operator-only functions", () => {
  let world: AuthzWorld;

  beforeAll(async () => {
    world = await buildAuthzWorld();
  });

  afterAll(async () => {
    if (world) {
      await destroyAuthzWorld(world);
    }
  });

  describe("developer_class_metrics", () => {
    it("refuses anonymous and authenticated callers", async () => {
      const anonymous = await world.anon.rpc("developer_class_metrics", {
        p_limit: 10,
      });
      expectDenied(anonymous.error);

      const authenticated = await world.plainMember.client.rpc(
        "developer_class_metrics",
        { p_limit: 10 },
      );
      expectDenied(authenticated.error);
    });

    it("returns aggregate counts for the service role only", async () => {
      const { data, error } = await world.admin.rpc("developer_class_metrics", {
        p_limit: 500,
      });

      expect(error).toBeNull();
      expect(Array.isArray(data)).toBe(true);

      // The integration client is untyped, so the RPC payload is asserted here.
      const rows = (data ?? []) as { class_id: string; status: string }[];
      const row = rows.find((item) => item.class_id === world.classA);

      if (!row) {
        throw new Error("The created class is missing from the metrics");
      }

      expect(Object.keys(row).sort()).toEqual([
        "academic_year",
        "admin_count",
        "attendance_count",
        "class_code",
        "class_id",
        "invitation_count",
        "last_activity_at",
        "leave_request_count",
        "member_count",
        "name",
        "pending_review_count",
        "published_count",
        "semester",
        "session_count",
        "status",
      ]);
      expect(row.status).toBe("active");
    });
  });

  describe("purge_notification_deliveries", () => {
    it("refuses anonymous and authenticated callers", async () => {
      const anonymous = await world.anon.rpc("purge_notification_deliveries", {
        p_retention_days: 180,
      });
      expectDenied(anonymous.error);

      const authenticated = await world.plainMember.client.rpc(
        "purge_notification_deliveries",
        { p_retention_days: 180 },
      );
      expectDenied(authenticated.error);
    });

    it("deletes terminal rows past retention but keeps pending rows", async () => {
      const assignmentId = await submitAssignment(
        world.classAdmin,
        world.classA,
        world.subjectIdA,
        `Retention ${suffix}`,
      );
      const oldTimestamp = new Date(
        Date.now() - 400 * 24 * 60 * 60 * 1000,
      ).toISOString();

      const { data: inserted, error: insertError } = await world.admin
        .from("notification_deliveries")
        .insert([
          {
            user_id: world.plainMember.id,
            assignment_id: assignmentId,
            reminder_type: "24h",
            deadline_at: oldTimestamp,
            scheduled_for: oldTimestamp,
            status: "sent",
            delivered_at: oldTimestamp,
            updated_at: oldTimestamp,
          },
          {
            user_id: world.plainMember.id,
            assignment_id: assignmentId,
            reminder_type: "3h",
            deadline_at: oldTimestamp,
            scheduled_for: oldTimestamp,
            status: "pending",
            updated_at: oldTimestamp,
          },
        ])
        .select("id, status");

      expect(insertError).toBeNull();
      expect(inserted).toHaveLength(2);

      const sentId = inserted?.find((row) => row.status === "sent")?.id;
      const pendingId = inserted?.find((row) => row.status === "pending")?.id;

      if (!sentId || !pendingId) {
        throw new Error("Could not create the retention fixtures");
      }

      const { error } = await world.admin.rpc("purge_notification_deliveries", {
        p_retention_days: 180,
      });

      expect(error).toBeNull();

      const { data: remaining, error: readError } = await world.admin
        .from("notification_deliveries")
        .select("id, status")
        .in("id", [sentId, pendingId]);

      expect(readError).toBeNull();
      expect(remaining).toEqual([{ id: pendingId, status: "pending" }]);
    });
  });
});
