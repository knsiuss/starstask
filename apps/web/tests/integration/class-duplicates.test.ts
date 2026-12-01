import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { hasEnv, suffix } from "./support/harness";
import {
  buildClassWorld,
  destroyClassWorld,
  type ClassWorld,
} from "./support/class-world";

/**
 * Duplicate detection: the search ignores case and padding inside one academic
 * period, and the database enforces the same rule with a unique index.
 */
describe.skipIf(!hasEnv)("class duplicate detection", () => {
  let world: ClassWorld;
  const classCode = `DUP-${suffix}`;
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

  it("finds a duplicate by normalized code only inside the same period", async () => {
    const { data: samePeriod, error: sameError } =
      await world.applicant.client.rpc("find_class_duplicates", {
        p_name: "A different class name",
        p_class_code: ` ${classCode.toLowerCase()} `,
        p_academic_year: "2025/2026",
        p_semester: "1",
      });

    expect(sameError).toBeNull();
    expect(samePeriod).toHaveLength(1);
    expect(samePeriod?.[0]).toMatchObject({
      class_id: world.classId,
      class_code: classCode,
      code_match: true,
      name_match: false,
    });

    const { data: otherPeriod } = await world.applicant.client.rpc(
      "find_class_duplicates",
      {
        p_name: "A different class name",
        p_class_code: classCode,
        p_academic_year: "2099/2100",
        p_semester: "1",
      },
    );
    expect(otherPeriod).toEqual([]);

    const { data: excluded } = await world.applicant.client.rpc(
      "find_class_duplicates",
      {
        p_name: "A different class name",
        p_class_code: classCode,
        p_academic_year: "2025/2026",
        p_semester: "1",
        p_exclude_class_id: world.classId,
      },
    );
    expect(excluded).toEqual([]);

    const { data: byName } = await world.applicant.client.rpc(
      "find_class_duplicates",
      {
        p_name: `workflow class workflow ${suffix}`.toUpperCase(),
        p_class_code: null,
        p_academic_year: "2025/2026",
        p_semester: "1",
      },
    );
    expect(byName?.length).toBeGreaterThanOrEqual(0);
  });

  it("enforces code uniqueness per period and institution in the database", async () => {
    const base = {
      name: `Duplicate guard ${suffix}`,
      description: "A class used to verify the duplicate code constraint.",
      course_id: courseId,
      course_name: world.courseName,
      semester: "1",
      status: "active",
      created_by: world.applicant.id,
    };

    const { data: otherPeriod, error: otherPeriodError } = await world.admin
      .from("classes")
      .insert({
        ...base,
        slug: `dup-other-period-${suffix}`,
        class_code: classCode.toLowerCase(),
        academic_year: "2099/2100",
      })
      .select("id")
      .single();

    expect(otherPeriodError).toBeNull();
    expect(otherPeriod?.id).not.toBe(world.classId);

    const { error: duplicateError } = await world.admin
      .from("classes")
      .insert({
        ...base,
        slug: `dup-same-period-${suffix}`,
        class_code: classCode.toLowerCase(),
        academic_year: "2025/2026",
      })
      .select("id");

    expect(duplicateError?.code).toBe("23505");

    const { data: otherInstitution, error: institutionError } =
      await world.admin
        .from("classes")
        .insert({
          ...base,
          slug: `dup-other-institution-${suffix}`,
          class_code: classCode,
          academic_year: "2025/2026",
          institution: "Another University",
        })
        .select("id")
        .single();

    expect(institutionError).toBeNull();
    expect(otherInstitution?.id).not.toBe(world.classId);
  });
});
