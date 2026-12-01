import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { addDaysToDateKey, toJakartaDateKey } from "@starstask/shared";

import { hasEnv } from "./support/harness";
import {
  buildClassWorld,
  destroyClassWorld,
  type ClassWorld,
} from "./support/class-world";

/**
 * The dashboard's due-soon window against the badge's window.
 *
 * `packages/shared` builds `DUE_SOON_CALENDAR_DAYS + 1` days, so a deadline on
 * Jakarta day +7 is "due soon" in the badge. `get_dashboard_overview` used a
 * 7-day end until 20270217000000, which put that same deadline in neither
 * `dueSoon` nor `pastDeadline`: the counter and the badge disagreed by a day.
 * This pins the two boundary days: +7 is counted, +8 is not.
 */
describe.skipIf(!hasEnv)("dashboard due-soon window", () => {
  let world: ClassWorld;

  beforeAll(async () => {
    world = await buildClassWorld();
  });

  afterAll(async () => {
    if (world) {
      await destroyClassWorld(world);
    }
  });

  /** A published class assignment whose deadline is noon WIB on day +N. */
  async function publishWithDeadline(days: number): Promise<string> {
    const deadlineKey = addDaysToDateKey(toJakartaDateKey(new Date()), days);

    const { data, error } = await world.applicant.client.rpc(
      "submit_class_assignment",
      {
        p_class_id: world.classId,
        p_title: `Deadline day plus ${days}`,
        p_description: "A published assignment used to verify the window.",
        p_deadline: `${deadlineKey}T12:00:00+07:00`,
        p_assignment_type: "individual",
        p_subject_id: world.subjectId,
      },
    );

    if (error || typeof data !== "string") {
      throw new Error(`Could not submit assignment: ${error?.message}`);
    }

    const { data: row } = await world.admin
      .from("assignments")
      .select("status")
      .eq("id", data)
      .single();

    // A class manager's own post may need the explicit publish step; the window
    // only counts `published` rows, so make the state unambiguous.
    if (row?.status !== "published") {
      const { error: publishError } = await world.applicant.client.rpc(
        "publish_class_assignment",
        { p_assignment_id: data },
      );

      if (publishError) {
        throw new Error(
          `Could not publish assignment: ${publishError.message}`,
        );
      }
    }

    const { data: published } = await world.admin
      .from("assignments")
      .select("status")
      .eq("id", data)
      .single();

    if (published?.status !== "published") {
      throw new Error(`Assignment is not published: ${published?.status}`);
    }

    return data;
  }

  async function statsForMember(): Promise<Record<string, number>> {
    const { data, error } = await world.plainMember.client.rpc(
      "get_dashboard_overview",
      { p_user_id: world.plainMember.id },
    );

    if (error || !data) {
      throw new Error(`Could not load the dashboard: ${error?.message}`);
    }

    return (data as { stats: Record<string, number> }).stats;
  }

  it("counts a deadline on day +7 and leaves day +8 to later", async () => {
    await publishWithDeadline(7);

    const withinWindow = await statsForMember();

    expect(withinWindow.dueSoon).toBe(1);
    expect(withinWindow.pastDeadline).toBe(0);

    await publishWithDeadline(8);

    const afterLaterDay = await statsForMember();

    // Day +8 belongs to neither counter on either side of the comparison, so the
    // count must not move.
    expect(afterLaterDay.dueSoon).toBe(1);
    expect(afterLaterDay.pastDeadline).toBe(0);
  });
});
