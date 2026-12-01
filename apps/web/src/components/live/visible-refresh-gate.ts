/**
 * Runs a refresh only when someone can see it.
 *
 * Realtime events arrive whether or not the tab is in front. Rendering the page
 * for a hidden tab costs a full server render and shows the result to nobody, so
 * the gate remembers that something changed and runs exactly one refresh when
 * the tab comes back — a burst of background events still costs one render.
 */
export type VisibleRefreshGate = {
  /** Runs `refresh` now if the tab is visible, otherwise defers one run. */
  request: () => void;
  /** Runs the deferred refresh once the tab is visible again. */
  flushIfVisible: () => void;
};

export function createVisibleRefreshGate({
  isHidden,
  refresh,
}: {
  isHidden: () => boolean;
  refresh: () => void;
}): VisibleRefreshGate {
  let deferred = false;

  return {
    request: () => {
      if (isHidden()) {
        deferred = true;
        return;
      }

      refresh();
    },
    flushIfVisible: () => {
      if (!deferred || isHidden()) {
        return;
      }

      deferred = false;
      refresh();
    },
  };
}
