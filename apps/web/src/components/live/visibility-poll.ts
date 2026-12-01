/**
 * Foreground-only polling for live panels.
 *
 * Browsers keep timers running in a hidden tab, so an unconditional interval
 * spends the server's time on updates nobody can see. A panel that also listens
 * for `visibilitychange`/`focus` already covers the moment the tab comes back,
 * which makes the hidden ticks pure waste — and a hidden-tab tick can fire at
 * the same instant as the return tick, so two identical requests leave at once.
 *
 * One loop per panel: hidden ticks are skipped, repeated triggers collapse into
 * one request, and a slow response cannot stack a queue of retries.
 */

export type PollScheduler = {
  setInterval: (
    callback: () => void,
    ms: number,
  ) => ReturnType<typeof setInterval>;
  clearInterval: (handle: ReturnType<typeof setInterval>) => void;
};

const browserScheduler: PollScheduler = {
  setInterval: (callback, ms) => globalThis.setInterval(callback, ms),
  clearInterval: (handle) => globalThis.clearInterval(handle),
};

export type VisibilityPollHandle = {
  /** Stops the interval; safe to call twice. */
  stop: () => void;
  /** Runs the tick once, unless the tab is hidden or a tick is still running. */
  refreshNow: () => void;
};

export function startVisibilityPoll({
  intervalMs,
  tick,
  isHidden,
  scheduler = browserScheduler,
}: {
  intervalMs: number;
  tick: () => Promise<void> | void;
  isHidden: () => boolean;
  scheduler?: PollScheduler;
}): VisibilityPollHandle {
  let inFlight = false;
  let stopped = false;

  const run = async () => {
    if (stopped || inFlight || isHidden()) {
      return;
    }

    inFlight = true;

    try {
      await tick();
    } finally {
      inFlight = false;
    }
  };

  const handle = scheduler.setInterval(() => {
    void run();
  }, intervalMs);

  return {
    stop: () => {
      stopped = true;
      scheduler.clearInterval(handle);
    },
    refreshNow: () => {
      void run();
    },
  };
}
