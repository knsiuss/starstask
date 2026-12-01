import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { hasEnv } from "./support/harness";
import {
  buildTenantWorld,
  destroyTenantWorld,
  type TenantWorld,
} from "./support/tenant-world";

/**
 * Tenant isolation for the class-scoped tables.
 *
 * University A and university B are separate tenants with their own classes and
 * members. A user who belongs to A must not read, insert, update, or delete a
 * row that belongs to B, and a plain class member must not perform a write the
 * class admin alone may perform. Every expectation is a negative one, so a
 * policy that silently widens fails here.
 */
describe.skipIf(!hasEnv)("tenant isolation: class-scoped tables", () => {
  let world: TenantWorld;

  beforeAll(async () => {
    world = await buildTenantWorld();
  });

  afterAll(async () => {
    if (world) {
      await destroyTenantWorld(world);
    }
  });

  it("hides another tenant's members, class, and audit trail", async () => {
    const member = world.a.member;
    const b = world.b.keys;

    const members = await member.client
      .from("class_members")
      .select("user_id")
      .eq("class_id", b.classId);

    expect(members.error).toBeNull();
    expect(members.data).toEqual([]);

    const admins = await member.client
      .from("class_admins")
      .select("user_id")
      .eq("class_id", b.classId);

    expect(admins.data).toEqual([]);

    const audit = await member.client
      .from("audit_logs")
      .select("action")
      .eq("class_id", b.classId);

    expect(audit.error).toBeNull();
    expect(audit.data).toEqual([]);

    // Positive control: the same query inside the caller's own tenant works, so
    // the empty result above is isolation and not a missing grant.
    const ownAudit = await world.a.owner.client
      .from("audit_logs")
      .select("action")
      .eq("class_id", world.a.keys.classId);

    expect(ownAudit.data?.length).toBeGreaterThan(0);
  });

  it("hides another tenant's assignments from reads and moderation", async () => {
    const member = world.a.member;
    const b = world.b.keys;

    const read = await member.client
      .from("assignments")
      .select("id, status")
      .eq("id", b.publishedAssignmentId);

    expect(read.error).toBeNull();
    expect(read.data).toEqual([]);

    const forge = await member.client
      .from("assignments")
      .update({ title: "Hijacked across tenants" })
      .eq("id", b.publishedAssignmentId)
      .select("id");

    expect(forge.data).toEqual([]);

    const remove = await member.client
      .from("assignments")
      .delete()
      .eq("id", b.publishedAssignmentId)
      .select("id");

    expect(remove.data).toEqual([]);

    const stillThere = await world.admin
      .from("assignments")
      .select("title")
      .eq("id", b.publishedAssignmentId)
      .single();

    expect(stillThere.data?.title).not.toBe("Hijacked across tenants");

    const publish = await member.client.rpc("moderate_assignment", {
      p_assignment_id: b.publishedAssignmentId,
      p_action: "unpublish",
      p_reason: "A member of another tenant must not moderate.",
    });

    expect(publish.error?.code).toBe("42501");
  });

  it("refuses an assignment insert aimed at another tenant's class", async () => {
    const member = world.a.member;

    const { error } = await member.client.from("assignments").insert({
      title: "Cross-tenant brief",
      description: "A complete brief that claims another tenant's class.",
      course_id: world.b.keys.courseId,
      user_id: member.id,
      class_id: world.b.keys.classId,
      status: "pending",
    });

    expect(error?.code).toBe("42501");
  });

  it("keeps submission files private to their owner", async () => {
    const owner = world.a.member;
    const other = world.a.ketua;

    const own = await owner.client
      .from("drive_submissions")
      .select("id")
      .eq("id", world.a.keys.driveSubmissionId);

    expect(own.data).toEqual([{ id: world.a.keys.driveSubmissionId }]);

    const foreign = await other.client
      .from("drive_submissions")
      .select("id")
      .eq("id", world.a.keys.driveSubmissionId);

    expect(foreign.data).toEqual([]);

    const crossTenant = await world.b.member.client
      .from("drive_submissions")
      .select("id")
      .eq("id", world.a.keys.driveSubmissionId);

    expect(crossTenant.data).toEqual([]);
  });

  it("does not let a plain class member write class administration rows", async () => {
    const member = world.a.member;
    const keys = world.a.keys;

    const addMember = await member.client.from("class_members").insert({
      class_id: keys.classId,
      user_id: world.b.member.id,
      joined_via: "invitation",
    });

    expect(addMember.error?.code).toBe("42501");

    const addAdmin = await member.client.from("class_admins").insert({
      class_id: keys.classId,
      user_id: member.id,
    });

    expect(addAdmin.error?.code).toBe("42501");

    const archive = await member.client.rpc("set_class_status", {
      p_class_id: keys.classId,
      p_status: "archived",
    });

    expect(archive.error?.code).toBe("42501");

    const rename = await member.client
      .from("classes")
      .update({ name: "Renamed by a member" })
      .eq("id", keys.classId)
      .select("id");

    expect(rename.error?.code).toBe("42501");

    const status = await world.admin
      .from("classes")
      .select("status, name")
      .eq("id", keys.classId)
      .single();

    expect(status.data?.status).toBe("active");
    expect(status.data?.name).not.toBe("Renamed by a member");
  });

  it("does not let a plain class member rewrite the audit trail", async () => {
    const member = world.a.member;

    const insert = await member.client.from("audit_logs").insert({
      action: "forged_action",
      entity_type: "class",
      entity_id: world.a.keys.classId,
      class_id: world.a.keys.classId,
      university_id: world.a.keys.universityId,
    });

    expect(insert.error?.code).toBe("42501");

    const update = await member.client
      .from("audit_logs")
      .update({ action: "forged_action" })
      .eq("class_id", world.a.keys.classId)
      .select("id");

    expect(update.error?.code).toBe("42501");

    const drop = await member.client
      .from("audit_logs")
      .delete()
      .eq("class_id", world.a.keys.classId)
      .select("id");

    expect(drop.error?.code).toBe("42501");
  });
});
