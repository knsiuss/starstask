import { describe, expect, it } from "vitest";

import { runSessionReminders } from "@/lib/push/session-scheduler";
import type { ReminderPayload } from "@/lib/push/payload";
import type {
  CandidateSession,
  SessionAudienceEntry,
  SessionReminderInsert,
  SessionReminderStore,
} from "@/lib/push/session-store";
import type {
  PushSender,
  PushSendOutcome,
  PushTarget,
} from "@/lib/push/sender";
import type { StoredSubscription } from "@/lib/push/store";
import type { SessionReminderClaim } from "@/types/database";

/**
 * The reminder pass used to await each claimed reminder in turn, so one slow
 * push endpoint consumed the whole 60s cron window. These tests pin the two
 * properties that make the bounded batch safe: nearly-simultaneous delivery,
 * and one failing claim never stranding the rest of the ledger.
 */
const SESSION_ID = "3f2b6c1e-8a4d-4f6b-9c2e-1d5a7b9c0e3f";
const NOW = new Date("2026-11-04T12:00:00.000Z");
const NOW_MS = NOW.getTime();
const HOUR_MS = 60 * 60 * 1000;
const STARTS_AT = new Date(NOW_MS + 24 * HOUR_MS).toISOString();
const ENDS_AT = new Date(NOW_MS + 26 * HOUR_MS).toISOString();

const OK: PushSendOutcome = { ok: true, statusCode: 201 };
const CLAIM_COUNT = 24;
const CONCURRENCY_LIMIT = 8;

function userIdFor(index: number): string {
  const suffix = String(index).padStart(12, "0");

  return `11111111-1111-4111-8111-${suffix}`;
}

function makeClaim(index: number): SessionReminderClaim {
  return {
    id: `reminder-${index}`,
    user_id: userIdFor(index),
    session_id: SESSION_ID,
    reminder_type: "24h",
    starts_at: STARTS_AT,
    attempt_count: 0,
    session_title: "Midterm review",
    session_status: "scheduled",
    session_time_zone: "Asia/Jakarta",
    session_ends_at: ENDS_AT,
    current_starts_at: STARTS_AT,
    class_name: "Algorithms",
    push_enabled: true,
    reminder_24h: true,
    reminder_3h: true,
    pref_timezone: "Asia/Jakarta",
  };
}

function makeSubscription(index: number): StoredSubscription {
  return {
    id: `device-${index}`,
    userId: userIdFor(index),
    endpoint: `https://push.example.com/send/${index}`,
    p256dh: "B".repeat(20),
    auth: "A".repeat(10),
  };
}

/** Minimal in-memory ledger; `failOn` makes one completion reject. */
function createStore(claims: SessionReminderClaim[], failOn?: string) {
  const completions: { id: string; status: string }[] = [];
  const store: SessionReminderStore = {
    async listCandidateSessions() {
      return [] as CandidateSession[];
    },
    async listAudience() {
      return [] as SessionAudienceEntry[];
    },
    async enqueueReminders(rows: SessionReminderInsert[]) {
      return rows.length;
    },
    async claimReminders() {
      return claims;
    },
    async completeReminder(id, status) {
      if (id === failOn) {
        throw new Error(`ledger write failed for ${id}`);
      }

      completions.push({ id, status });

      return true;
    },
    async loadActiveSubscriptions(idList: string[]) {
      return idList.map((userId) => ({
        ...makeSubscription(Number(userId.slice(-1)) || 0),
        userId,
      }));
    },
    async markSubscriptionSuccess() {
      return undefined;
    },
    async disableSubscription() {
      return undefined;
    },
  };

  return { store, completions };
}

/** A sender that records how many sends overlap and how many ran at once. */
function createCountingSender(delayMs: number) {
  let inFlight = 0;
  let peak = 0;
  let total = 0;

  const sender: PushSender = {
    async send(_target: PushTarget, _payload: ReminderPayload) {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      total += 1;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      inFlight -= 1;

      return OK;
    },
  };

  return {
    sender,
    get peak() {
      return peak;
    },
    get total() {
      return total;
    },
  };
}

describe("session reminder concurrency", () => {
  it("delivers claimed reminders in a bounded parallel batch", async () => {
    const claims = Array.from({ length: CLAIM_COUNT }, (_, index) =>
      makeClaim(index),
    );
    const { store, completions } = createStore(claims);
    const counted = createCountingSender(5);

    const summary = await runSessionReminders({
      store,
      sender: counted.sender,
      now: NOW,
    });

    expect(summary.sent).toBe(CLAIM_COUNT);
    expect(counted.total).toBe(CLAIM_COUNT);
    expect(completions).toHaveLength(CLAIM_COUNT);
    // Sequential delivery would peak at exactly 1.
    expect(counted.peak).toBeGreaterThan(1);
    expect(counted.peak).toBeLessThanOrEqual(CONCURRENCY_LIMIT);
  });

  it("finishes the batch even when one claim cannot be recorded, then reports it", async () => {
    const claims = Array.from({ length: CLAIM_COUNT }, (_, index) =>
      makeClaim(index),
    );
    const { store, completions } = createStore(claims, "reminder-0");
    const counted = createCountingSender(1);

    await expect(
      runSessionReminders({
        store,
        sender: counted.sender,
        now: NOW,
      }),
    ).rejects.toThrow("ledger write failed for reminder-0");

    // Every other claim still reached the ledger: one bad row does not strand it.
    expect(completions).toHaveLength(CLAIM_COUNT - 1);
    expect(completions.map((row) => row.id)).not.toContain("reminder-0");
  });
});
