import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { startVisibilityPoll } from "@/components/live/visibility-poll";

/**
 * The loops in these tests are wired exactly like the two shipped call sites:
 * components/messages/messages-shell.tsx (30s) and
 * components/attendance/attendance-meeting-dashboard.tsx (20s).
 */
function wirePoll({
  intervalMs,
  visibility,
  tick,
}: {
  intervalMs: number;
  visibility: { state: "visible" | "hidden" };
  tick: () => Promise<void> | void;
}) {
  const poll = startVisibilityPoll({
    intervalMs,
    tick,
    isHidden: () => visibility.state === "hidden",
  });

  // What useVisibilityPoll attaches: both events fire when a tab comes back.
  const onVisible = () => poll.refreshNow();

  return { poll, onVisible };
}

describe("startVisibilityPoll", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not touch the server while the tab is hidden", async () => {
    const visibility = { state: "hidden" as "visible" | "hidden" };
    let requests = 0;
    const { poll } = wirePoll({
      intervalMs: 20_000,
      visibility,
      tick: () => {
        requests += 1;
      },
    });

    await vi.advanceTimersByTimeAsync(10 * 60_000);

    expect(requests).toBe(0);

    poll.stop();
  });

  it("polls at the interval while the tab is visible", async () => {
    const visibility = { state: "visible" as "visible" | "hidden" };
    let requests = 0;
    const { poll } = wirePoll({
      intervalMs: 20_000,
      visibility,
      tick: () => {
        requests += 1;
      },
    });

    await vi.advanceTimersByTimeAsync(10 * 60_000);

    expect(requests).toBe(30);

    poll.stop();
  });

  it("sends one request when returning, not one per event", async () => {
    const visibility = { state: "hidden" as "visible" | "hidden" };
    let requests = 0;
    const { poll, onVisible } = wirePoll({
      intervalMs: 20_000,
      visibility,
      tick: async () => {
        requests += 1;
        await Promise.resolve();
      },
    });

    // Coming back fires visibilitychange and focus back to back.
    visibility.state = "visible";
    onVisible();
    onVisible();
    onVisible();

    await vi.advanceTimersByTimeAsync(0);

    expect(requests).toBe(1);

    poll.stop();
  });

  it("skips a tick while the previous request is still in flight", async () => {
    const visibility = { state: "visible" as "visible" | "hidden" };
    let requests = 0;
    const gate: { release: (() => void) | null } = { release: null };

    const { poll } = wirePoll({
      intervalMs: 20_000,
      visibility,
      tick: () => {
        requests += 1;

        return new Promise<void>((resolve) => {
          gate.release = resolve;
        });
      },
    });

    await vi.advanceTimersByTimeAsync(20_000);
    expect(requests).toBe(1);

    // Two more intervals pass while the first request hangs.
    await vi.advanceTimersByTimeAsync(40_000);
    expect(requests).toBe(1);

    gate.release?.();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(requests).toBe(2);

    poll.stop();
  });

  it("stops polling after stop()", async () => {
    const visibility = { state: "visible" as "visible" | "hidden" };
    let requests = 0;
    const { poll, onVisible } = wirePoll({
      intervalMs: 20_000,
      visibility,
      tick: () => {
        requests += 1;
      },
    });

    await vi.advanceTimersByTimeAsync(20_000);
    poll.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    onVisible();
    await vi.advanceTimersByTimeAsync(0);

    expect(requests).toBe(1);
  });
});
