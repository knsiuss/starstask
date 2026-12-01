import "server-only";

import { sendPushSafely } from "@/lib/push/batch";
import {
  sendNativeSafely,
  type NativePushSender,
  type NativePushTarget,
} from "@/lib/push/fcm-sender";
import type { ReminderPayload } from "@/lib/push/payload";
import {
  MAX_DELIVERY_ATTEMPTS,
  nextAttemptAt,
} from "@/lib/push/reminder-schedule";
import type { PushSender, PushSendOutcome } from "@/lib/push/sender";
import type { ReminderStore, StoredSubscription } from "@/lib/push/store";
import type { PushDeliveryClaim } from "@/types/database";

export type ClaimStatus = "sent" | "retried" | "failed" | "skipped";

export type ClaimDeliveryContext = {
  store: ReminderStore;
  sender: PushSender;
  nativeSender?: NativePushSender;
  nowMs: number;
  nowIso: string;
  subscriptionsByUser: Map<string, StoredSubscription[]>;
  nativeByUser: Map<string, NativePushTarget[]>;
};

/**
 * Sends one already-validated reminder to every device of its user and records
 * the delivery result. Extracted from the scheduler so the concurrency change
 * there stays readable and this part can be tested on its own.
 */
export async function deliverClaim(
  claim: PushDeliveryClaim,
  payload: ReminderPayload,
  context: ClaimDeliveryContext,
): Promise<ClaimStatus> {
  const targets = context.subscriptionsByUser.get(claim.user_id) ?? [];
  const nativeTargets = context.nativeByUser.get(claim.user_id) ?? [];

  if (targets.length === 0 && nativeTargets.length === 0) {
    await context.store.completeDelivery(
      claim.id,
      "skipped",
      "no_device",
      null,
    );

    return "skipped";
  }

  const outcomes = await sendToDevices(
    context,
    targets,
    nativeTargets,
    payload,
  );

  return recordOutcome(context.store, claim, outcomes, context.nowMs);
}

/** Records a delivery that was skipped before any send was attempted. */
export async function skipClaim(
  claim: PushDeliveryClaim,
  reason: string,
  store: ReminderStore,
): Promise<ClaimStatus> {
  await store.completeDelivery(claim.id, "skipped", reason, null);

  return "skipped";
}

/** Fans out one payload to every device of the claim's user. */
async function sendToDevices(
  context: ClaimDeliveryContext,
  targets: StoredSubscription[],
  nativeTargets: NativePushTarget[],
  payload: ReminderPayload,
): Promise<PushSendOutcome[]> {
  const outcomes = await Promise.all(
    targets.map(async (target) => {
      const outcome = await sendPushSafely(context.sender, target, payload);

      if (outcome.ok) {
        await context.store.markSubscriptionSuccess(target.id, context.nowIso);
      } else if (outcome.disableSubscription) {
        await context.store.disableSubscription(target.id, context.nowIso);
      }

      return outcome;
    }),
  );

  const nativeSender = context.nativeSender;

  if (!nativeSender) {
    return outcomes;
  }

  const nativeOutcomes = await Promise.all(
    nativeTargets.map(async (target) => {
      const outcome = await sendNativeSafely(nativeSender, target, payload);

      if (outcome.ok) {
        await context.store.markNativeTokenSuccess?.(target.id, context.nowIso);
      } else if (outcome.disableSubscription) {
        await context.store.disableNativeToken?.(target.id, context.nowIso);
      }

      return outcome;
    }),
  );

  return [...outcomes, ...nativeOutcomes];
}

async function recordOutcome(
  store: ReminderStore,
  claim: PushDeliveryClaim,
  outcomes: PushSendOutcome[],
  nowMs: number,
): Promise<ClaimStatus> {
  if (outcomes.some((outcome) => outcome.ok)) {
    await store.completeDelivery(claim.id, "sent", null, null);

    return "sent";
  }

  const failure = outcomes.find(
    (outcome): outcome is Extract<PushSendOutcome, { ok: false }> =>
      !outcome.ok,
  );
  const category = failure?.category ?? "transient";
  const canRetry =
    outcomes.some((outcome) => !outcome.ok && outcome.retryable) &&
    claim.attempt_count < MAX_DELIVERY_ATTEMPTS;

  if (canRetry) {
    await store.completeDelivery(
      claim.id,
      "pending",
      category,
      nextAttemptAt(claim.attempt_count, nowMs),
    );

    return "retried";
  }

  await store.completeDelivery(claim.id, "failed", category, null);

  return "failed";
}
