import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { hasEnv } from "./support/harness";
import {
  buildTenantWorld,
  destroyTenantWorld,
  type TenantWorld,
} from "./support/tenant-world";

/**
 * Academic reads follow the permission the lecturer grants, and the default is
 * shown.
 *
 * A class representative holds `manage_grades` and `manage_attendance` from the
 * bootstrap, so they can read and enter grades and attendance. The lecturer
 * controls that from the class admin screen by granting or revoking a
 * permission code; revoking `manage_grades` hides the scores and leaves the
 * attendance sheet alone. Tenant staff always read, and a plain classmate never
 * does.
 */
describe.skipIf(!hasEnv)(
  "academic record scope: representative permissions",
  () => {
    let world: TenantWorld;
    let correctionId = "";
    let historyId = "";
    let ketuaAssignmentId = "";

    beforeAll(async () => {
      world = await buildTenantWorld();

      const correction = await world.admin
        .from("attendance_corrections")
        .insert({
          university_id: world.a.keys.universityId,
          record_id: world.a.keys.attendanceRecordId,
          previous_status: "absent",
          new_status: "present",
          reason: "integration scope probe",
          corrected_by: world.platform.id,
        })
        .select("id")
        .single();

      if (correction.error || !correction.data) {
        throw new Error(
          `Could not seed correction: ${correction.error?.message}`,
        );
      }

      correctionId = correction.data.id as string;

      const history = await world.admin
        .from("grade_history")
        .insert({
          university_id: world.a.keys.universityId,
          entry_id: world.a.keys.gradeEntryId,
          old_score: 70,
          new_score: 87,
          changed_by: world.platform.id,
          reason: "integration scope probe",
        })
        .select("id")
        .single();

      if (history.error || !history.data) {
        throw new Error(
          `Could not seed grade history: ${history.error?.message}`,
        );
      }

      historyId = history.data.id as string;

      const assignment = await world.admin
        .from("class_admin_assignments")
        .select("id")
        .eq("class_id", world.a.keys.classId)
        .eq("user_id", world.a.ketua.id)
        .maybeSingle();

      if (assignment.error || !assignment.data) {
        throw new Error(
          `Could not read the representative assignment: ${assignment.error?.message}`,
        );
      }

      ketuaAssignmentId = assignment.data.id as string;
    });

    afterAll(async () => {
      if (world) {
        await destroyTenantWorld(world);
      }
    });

    function allRows() {
      return [
        { table: "grade_batches", id: world.a.keys.gradeBatchId },
        { table: "grade_entries", id: world.a.keys.gradeEntryId },
        { table: "grade_history", id: historyId },
        { table: "attendance_meetings", id: world.a.keys.attendanceMeetingId },
        { table: "attendance_records", id: world.a.keys.attendanceRecordId },
        { table: "attendance_corrections", id: correctionId },
      ];
    }

    it("grants the representative grades and attendance by default", async () => {
      const { data } = await world.admin
        .from("class_admin_permissions")
        .select("permission_code")
        .eq("assignment_id", ketuaAssignmentId);

      const codes = (data ?? []).map((row) => row.permission_code);

      expect(codes).toContain("manage_grades");
      expect(codes).toContain("manage_attendance");
    });

    it("shows the representative their class's grades and attendance", async () => {
      for (const { table, id } of allRows()) {
        const { data, error } = await world.a.ketua.client
          .from(table)
          .select("id")
          .eq("id", id);

        expect(error, `${table} as the class representative`).toBeNull();
        expect(data, `${table} as the class representative`).toEqual([{ id }]);
      }

      const score = await world.a.ketua.client
        .from("grade_entries")
        .select("score")
        .eq("id", world.a.keys.gradeEntryId);

      expect(score.data).toEqual([{ score: 87 }]);
    });

    it("serves the entry counts to the representative", async () => {
      const { data, error } = await world.a.ketua.client.rpc(
        "grade_batch_entry_counts",
        { p_batch_ids: [world.a.keys.gradeBatchId] },
      );

      expect(error).toBeNull();
      expect(data).toEqual([
        { batch_id: world.a.keys.gradeBatchId, total: 1, published: 0 },
      ]);
    });

    it("hides every row from a plain classmate", async () => {
      for (const { table, id } of allRows()) {
        const { data, error } = await world.a.member.client
          .from(table)
          .select("id")
          .eq("id", id);

        expect(error, `${table} as a plain classmate`).toBeNull();
        expect(data, `${table} as a plain classmate`).toEqual([]);
      }
    });

    it("hides them from another tenant's representative", async () => {
      for (const { table, id } of allRows()) {
        const { data, error } = await world.b.ketua.client
          .from(table)
          .select("id")
          .eq("id", id);

        expect(error, `${table} from the other tenant`).toBeNull();
        expect(data, `${table} from the other tenant`).toEqual([]);
      }
    });

    it("keeps staff reading every row", async () => {
      for (const { table, id } of allRows()) {
        const { data, error } = await world.platform.client
          .from(table)
          .select("id")
          .eq("id", id);

        expect(error, `${table} as a platform admin`).toBeNull();
        expect(data, `${table} as a platform admin`).toEqual([{ id }]);
      }
    });

    it("keeps a client write refused even for the representative", async () => {
      const { error } = await world.a.ketua.client
        .from("grade_entries")
        .update({ score: 100 })
        .eq("id", world.a.keys.gradeEntryId);

      expect(error?.code).toBe("42501");
    });

    /*
     * The lecturer switch. Revoking `manage_grades` on the representative's
     * assignment is what the class admin screen does; it must hide the scores and
     * leave attendance readable. This runs last because it mutates the fixture.
     */
    it("hides grades but keeps attendance when the lecturer revokes manage_grades", async () => {
      const { error } = await world.admin
        .from("class_admin_permissions")
        .delete()
        .eq("assignment_id", ketuaAssignmentId)
        .eq("permission_code", "manage_grades");

      expect(error).toBeNull();

      for (const { table, id } of [
        { table: "grade_batches", id: world.a.keys.gradeBatchId },
        { table: "grade_entries", id: world.a.keys.gradeEntryId },
        { table: "grade_history", id: historyId },
      ]) {
        const { data } = await world.a.ketua.client
          .from(table)
          .select("id")
          .eq("id", id);

        expect(data, `${table} after the revocation`).toEqual([]);
      }

      const counts = await world.a.ketua.client.rpc(
        "grade_batch_entry_counts",
        {
          p_batch_ids: [world.a.keys.gradeBatchId],
        },
      );

      expect(counts.data).toEqual([]);

      for (const { table, id } of [
        { table: "attendance_meetings", id: world.a.keys.attendanceMeetingId },
        { table: "attendance_records", id: world.a.keys.attendanceRecordId },
        { table: "attendance_corrections", id: correctionId },
      ]) {
        const { data } = await world.a.ketua.client
          .from(table)
          .select("id")
          .eq("id", id);

        expect(data, `${table} after the revocation`).toEqual([{ id }]);
      }
    });
  },
);
