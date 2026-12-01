import { describe, expect, it } from "vitest";

import { mapWithConcurrency } from "@/lib/utils/map-with-concurrency";

const defer = (): Promise<void> => Promise.resolve();

/** Counts how many workers are inside the awaited section at the same time. */
function createProbe() {
  const state = { inFlight: 0, peak: 0 };

  const wrap = async <R>(work: () => Promise<R>): Promise<R> => {
    state.inFlight += 1;
    state.peak = Math.max(state.peak, state.inFlight);
    await defer();
    state.inFlight -= 1;

    return work();
  };

  return { state, wrap };
}

const ITEMS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

describe("mapWithConcurrency", () => {
  it("returns an empty array for no items", async () => {
    const results = await mapWithConcurrency([], 4, async () => "done");

    expect(results).toEqual([]);
  });

  it("keeps the input order of the results", async () => {
    const results = await mapWithConcurrency(
      [30, 10, 20, 0],
      4,
      async (delay) => {
        await new Promise((resolve) => setTimeout(resolve, delay));

        return delay * 2;
      },
    );

    expect(results).toEqual([
      { status: "fulfilled", value: 60 },
      { status: "fulfilled", value: 20 },
      { status: "fulfilled", value: 40 },
      { status: "fulfilled", value: 0 },
    ]);
  });

  it("never exceeds the concurrency limit", async () => {
    const probe = createProbe();

    await mapWithConcurrency(ITEMS, 4, () => probe.wrap(async () => true));

    expect(probe.state.peak).toBe(4);
  });

  it("attempts every item even when some of them fail", async () => {
    const seen: number[] = [];

    const results = await mapWithConcurrency(ITEMS, 2, async (item) => {
      seen.push(item);
      await defer();

      if (item % 2 === 0) {
        throw new Error(`item ${item} failed`);
      }

      return item;
    });

    expect(seen.sort((a, b) => a - b)).toEqual(ITEMS);
    expect(results[0]).toEqual({ status: "fulfilled", value: 1 });
    expect(results[1]?.status).toBe("rejected");
    expect(results[2]).toEqual({ status: "fulfilled", value: 3 });
    expect(results.at(-2)).toEqual({ status: "fulfilled", value: 9 });
    expect(results.at(-1)?.status).toBe("rejected");
    expect(results.filter((item) => item.status === "rejected")).toHaveLength(
      5,
    );
  });

  it("clamps a non-positive limit to one item at a time", async () => {
    const probe = createProbe();

    await mapWithConcurrency(ITEMS, 0, () => probe.wrap(async () => true));

    expect(probe.state.peak).toBe(1);
  });

  it("runs everything at once when the limit exceeds the item count", async () => {
    const probe = createProbe();

    await mapWithConcurrency([1, 2], 10, () => probe.wrap(async () => true));

    expect(probe.state.peak).toBe(2);
  });
});
