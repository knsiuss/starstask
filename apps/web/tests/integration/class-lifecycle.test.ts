import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { hasEnv, suffix } from "./support/harness";
import {
  buildClassWorld,
  destroyClassWorld,
  readClassStatus,
  type ClassWorld,
} from "./support/class-world";

/**
 * The class lifecycle: archiving, restoring, refusing a draft, and the guarded
 * permanent delete.
 */
describe.skipIf(!hasEnv)("class lifecycle", () => {
  let world: ClassWorld;
  const classCode = `TST-${suffix}`;
  let courseId = "";

  beforeAll(async () => {
    world = await buildClassWorld();

    const { data, error } = await world.admin
      .from("classes")
      .select("course_id")
      .eq("id", world.classId)
      .single();

    if (error || !data?.course_id) {
      throw new Error("Could not read the approved class course id");
    }

    courseId = data.course_id as string;

    const { error: codeError } = await world.admin
      .from("classes")
      .update({ class_code: classCode })
      .eq("id", world.classId);

    if (codeError) {
      throw new Error(`Could not set the class code: ${codeError.message}`);
    }
  });

  afterAll(async () => {
    if (world) {
      await destroyClassWorld(world);
    }
  });

  it("does not let a regular member archive a class", async () => {
    const { error } = await world.plainMember.client.rpc("set_class_status", {
      p_class_id: world.classId,
      p_status: "archived",
    });

    expect(error?.code).toBe("42501");
    expect(await readClassStatus(world.admin, world.classId)).toBe("active");
  });

  it("lets a class admin archive and restore without losing history", async () => {
    const { error: archiveError } = await world.applicant.client.rpc(
      "set_class_status",
      { p_class_id: world.classId, p_status: "archived" },
    );

    expect(archiveError).toBeNull();
    expect(await readClassStatus(world.admin, world.classId)).toBe("archived");

    const { data: publicRows } = await world.anon.rpc("list_classes", {
      p_search: classCode,
    });
    expect(
      (publicRows ?? []).map((row: { id: string }) => row.id),
    ).not.toContain(world.classId);

    const { data: archivedRows } = await world.platformAdmin.client.rpc(
      "list_platform_classes",
      { p_search: world.classSlug, p_status: "archived" },
    );
    expect(archivedRows?.[0]?.id).toBe(world.classId);

    const { count: memberCount } = await world.admin
      .from("class_members")
      .select("user_id", { count: "exact", head: true })
      .eq("class_id", world.classId);
    expect(memberCount).toBeGreaterThanOrEqual(2);

    const { data: archiveAudit } = await world.applicant.client
      .from("audit_logs")
      .select("action")
      .eq("class_id", world.classId)
      .eq("action", "class_archived");
    expect(archiveAudit?.length).toBeGreaterThanOrEqual(1);

    const { error: restoreError } = await world.applicant.client.rpc(
      "set_class_status",
      { p_class_id: world.classId, p_status: "active" },
    );

    expect(restoreError).toBeNull();
    expect(await readClassStatus(world.admin, world.classId)).toBe("active");

    const { data: restoreAudit } = await world.applicant.client
      .from("audit_logs")
      .select("action")
      .eq("class_id", world.classId)
      .eq("action", "class_restored");
    expect(restoreAudit?.length).toBeGreaterThanOrEqual(1);

    const { data: restoredRows } = await world.anon.rpc("list_classes", {
      p_search: classCode,
    });
    expect((restoredRows ?? []).map((row: { id: string }) => row.id)).toContain(
      world.classId,
    );
  });

  it("rejects moving an active class back to draft", async () => {
    const { error } = await world.applicant.client.rpc("set_class_status", {
      p_class_id: world.classId,
      p_status: "draft",
    });

    expect(error?.code).toBe("22023");
    expect(await readClassStatus(world.admin, world.classId)).toBe("active");
  });

  it("lets a platform admin archive and restore the class", async () => {
    const { error: archiveError } = await world.platformAdmin.client.rpc(
      "set_class_status",
      { p_class_id: world.classId, p_status: "archived" },
    );
    expect(archiveError).toBeNull();
    expect(await readClassStatus(world.admin, world.classId)).toBe("archived");

    const { error: restoreError } = await world.platformAdmin.client.rpc(
      "set_class_status",
      { p_class_id: world.classId, p_status: "active" },
    );
    expect(restoreError).toBeNull();
    expect(await readClassStatus(world.admin, world.classId)).toBe("active");
  });

  it("refuses to permanently delete a class that has academic history", async () => {
    const { error } = await world.applicant.client.rpc("delete_class", {
      p_class_id: world.classId,
    });

    expect(error?.code).toBe("P0001");

    const { data: dependencies, error: dependencyError } =
      await world.applicant.client.rpc("get_class_dependencies", {
        p_class_id: world.classId,
      });

    expect(dependencyError).toBeNull();
    expect(dependencies?.[0]?.can_delete).toBe(false);

    const { data: stillThere } = await world.admin
      .from("classes")
      .select("id")
      .eq("id", world.classId);
    expect(stillThere).toEqual([{ id: world.classId }]);
  });

  it("does not let a regular member delete a class", async () => {
    const { error } = await world.plainMember.client.rpc("delete_class", {
      p_class_id: world.classId,
    });

    expect(error?.code).toBe("42501");
  });

  it("permanently deletes an empty draft class owned by its manager", async () => {
    const draftSlug = `draft-empty-${suffix}`;
    const { data: draft, error: draftError } = await world.admin
      .from("classes")
      .insert({
        slug: draftSlug,
        name: `Empty draft ${suffix}`,
        description: "An empty draft used to verify permanent deletion.",
        course_id: courseId,
        course_name: world.courseName,
        semester: "2",
        academic_year: "2098/2099",
        status: "draft",
        created_by: world.applicant.id,
      })
      .select("id")
      .single();

    expect(draftError).toBeNull();

    const draftId = draft?.id as string;

    await world.admin.from("class_members").insert({
      class_id: draftId,
      user_id: world.applicant.id,
      joined_via: "platform_assignment",
    });
    await world.admin.from("class_admins").insert({
      class_id: draftId,
      user_id: world.applicant.id,
      assigned_by: world.platformAdmin.id,
    });

    const { data: dependencies } = await world.applicant.client.rpc(
      "get_class_dependencies",
      { p_class_id: draftId },
    );
    expect(dependencies?.[0]?.class_status).toBe("draft");
    expect(dependencies?.[0]?.can_delete).toBe(true);

    const { data: deleted, error: deleteError } =
      await world.applicant.client.rpc("delete_class", { p_class_id: draftId });

    expect(deleteError).toBeNull();
    expect(deleted).toBe(true);

    const { data: rows } = await world.admin
      .from("classes")
      .select("id")
      .eq("id", draftId);
    expect(rows).toEqual([]);

    const { data: audit } = await world.admin
      .from("audit_logs")
      .select("action, entity_id")
      .eq("entity_id", draftId)
      .eq("action", "class_deleted");
    expect(audit?.length).toBe(1);
  });
});
