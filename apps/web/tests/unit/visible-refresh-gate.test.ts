import { describe, expect, it } from "vitest";

import { createVisibleRefreshGate } from "@/components/live/visible-refresh-gate";

/**
 * The gate sits in front of the dashboard's debounced router.refresh(), so a
 * realtime event for a hidden tab must not render the page.
 */
function wireGate() {
  const tab = { hidden: false };
  let refreshes = 0;

  const gate = createVisibleRefreshGate({
    isHidden: () => tab.hidden,
    refresh: () => {
      refreshes += 1;
    },
  });

  return {
    tab,
    gate,
    refreshes: () => refreshes,
  };
}

describe("createVisibleRefreshGate", () => {
  it("refreshes immediately while the tab is visible", () => {
    const { gate, refreshes } = wireGate();

    gate.request();

    expect(refreshes()).toBe(1);
  });

  it("renders nothing for an event that arrives in the background", () => {
    const { tab, gate, refreshes } = wireGate();

    tab.hidden = true;
    gate.request();
    gate.request();

    expect(refreshes()).toBe(0);

    tab.hidden = false;
    gate.flushIfVisible();

    expect(refreshes()).toBe(1);
  });

  it("collapses a burst of background events into one refresh", () => {
    const { tab, gate, refreshes } = wireGate();

    tab.hidden = true;
    gate.request();
    gate.request();
    gate.request();

    tab.hidden = false;
    gate.flushIfVisible();
    gate.flushIfVisible();

    expect(refreshes()).toBe(1);
  });

  it("does not refresh when the tab comes back with nothing pending", () => {
    const { gate, refreshes } = wireGate();

    gate.flushIfVisible();

    expect(refreshes()).toBe(0);
  });

  it("keeps deferring while the tab is still hidden", () => {
    const { tab, gate, refreshes } = wireGate();

    tab.hidden = true;
    gate.request();
    gate.flushIfVisible();

    expect(refreshes()).toBe(0);

    tab.hidden = false;
    gate.flushIfVisible();

    expect(refreshes()).toBe(1);
  });
});
