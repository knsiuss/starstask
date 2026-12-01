"use client";

import * as React from "react";

import { startVisibilityPoll } from "@/components/live/visibility-poll";

type UseVisibilityPollOptions = {
  intervalMs: number;
  /** Called on the interval and whenever the tab becomes visible again. */
  tick: () => Promise<void> | void;
  /** Set false to stop polling (e.g. the panel is finished and cannot change). */
  enabled?: boolean;
};

/**
 * Polls `tick` only while the tab is visible, plus once when it comes back.
 *
 * The latest `tick` is kept in a ref so an inline callback does not tear down and
 * rebuild the interval on every render.
 */
export function useVisibilityPoll({
  intervalMs,
  tick,
  enabled = true,
}: UseVisibilityPollOptions): void {
  const tickRef = React.useRef(tick);

  React.useEffect(() => {
    tickRef.current = tick;
  }, [tick]);

  React.useEffect(() => {
    if (!enabled) {
      return;
    }

    const poll = startVisibilityPoll({
      intervalMs,
      tick: () => tickRef.current(),
      isHidden: () => document.visibilityState === "hidden",
    });

    const onVisible = () => poll.refreshNow();

    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);

    return () => {
      poll.stop();
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [enabled, intervalMs]);
}
