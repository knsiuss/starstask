"use client";

import { Users } from "lucide-react";
import * as React from "react";

import {
  AttendanceMeetingActions,
  type MeetingAction,
} from "@/components/attendance/attendance-meeting-actions";
import { AttendanceMeetingFailures } from "@/components/attendance/attendance-meeting-failures";
import { AttendanceMeetingLocationForm } from "@/components/attendance/attendance-meeting-location-form";
import { AttendanceMeetingStats } from "@/components/attendance/attendance-meeting-stats";
import { AttendanceMeetingSummary } from "@/components/attendance/attendance-meeting-summary";
import { AttendanceMeetingTable } from "@/components/attendance/attendance-meeting-table";
import { useVisibilityPoll } from "@/components/live/use-visibility-poll";
import { Alert } from "@/components/ui/alert";
import { useToast } from "@/components/ui/toast";
import type { AttendanceMeetingDetail } from "@/lib/attendance/meeting-types";

const POLL_INTERVAL_MS = 20_000;

type AttendanceMeetingDashboardProps = {
  classSlug: string;
  initialDetail: AttendanceMeetingDetail;
  /** Lets a host (e.g. the attendance workspace panel) drop the top margin. */
  className?: string;
};

/**
 * Live manager dashboard for one meeting.
 *
 * The server detail is the only source of truth: every mutation, correction,
 * and poll re-reads it from the meeting endpoint, so the counts, the roster, and
 * the phase can never disagree. Polling runs only while the tab is visible, and
 * an in-flight request blocks the next one, so a slow response cannot stack.
 */
export function AttendanceMeetingDashboard({
  classSlug,
  initialDetail,
  className,
}: AttendanceMeetingDashboardProps) {
  const { toast } = useToast();
  const [detail, setDetail] = React.useState(initialDetail);
  const [pending, setPending] = React.useState<MeetingAction | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [refreshError, setRefreshError] = React.useState<string | null>(null);
  const [isChangingLocation, setIsChangingLocation] = React.useState(false);
  const pendingRef = React.useRef<MeetingAction | null>(null);
  const refreshSeqRef = React.useRef(0);

  // Server re-renders (e.g. after a correction elsewhere on the page) pass
  // fresh props; without this the client state would keep showing stale data.
  const [prevInitialDetail, setPrevInitialDetail] =
    React.useState(initialDetail);

  if (initialDetail !== prevInitialDetail) {
    setPrevInitialDetail(initialDetail);
    setDetail(initialDetail);
  }

  React.useEffect(() => {
    pendingRef.current = pending;
  }, [pending]);

  const refresh = React.useCallback(async () => {
    const seq = (refreshSeqRef.current += 1);

    try {
      const response = await fetch(
        `/api/classes/${classSlug}/attendance/meetings/${detail.sessionId}`,
        { cache: "no-store" },
      );

      if (seq !== refreshSeqRef.current) {
        return;
      }

      if (!response.ok) {
        setRefreshError("Live update failed — showing the last known data.");
        return;
      }

      const body = (await response.json().catch(() => null)) as {
        data?: AttendanceMeetingDetail;
      } | null;

      if (seq !== refreshSeqRef.current) {
        return;
      }

      if (body?.data) {
        setDetail(body.data);
        setRefreshError(null);
      }
    } catch {
      if (seq === refreshSeqRef.current) {
        setRefreshError("Live update failed — showing the last known data.");
      }
    }
  }, [classSlug, detail.sessionId]);

  const shouldPoll = detail.phase === "open" || detail.phase === "scheduled";

  useVisibilityPoll({
    intervalMs: POLL_INTERVAL_MS,
    enabled: shouldPoll,
    tick: () => (pendingRef.current ? undefined : refresh()),
  });

  const run = async (
    action: MeetingAction,
    body?: Record<string, unknown>,
    label?: string,
  ): Promise<boolean> => {
    if (pending) {
      return false;
    }

    setPending(action);
    setError(null);

    try {
      const response = await fetch(
        `/api/classes/${classSlug}/attendance/meetings/${detail.sessionId}/${action}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: body ? JSON.stringify(body) : undefined,
        },
      );

      const payload = (await response.json().catch(() => null)) as {
        data?: { absencesCreated?: number };
        error?: { message?: string };
      } | null;

      if (!response.ok) {
        setError(payload?.error?.message ?? "Could not update attendance.");
        return false;
      }

      const created = payload?.data?.absencesCreated ?? 0;

      toast({
        variant: "success",
        title: label ?? "Attendance updated",
        description:
          action === "close" && body?.finalize
            ? `${created} absence${created === 1 ? "" : "s"} recorded.`
            : undefined,
      });

      // One re-read of the meeting detail already carries the new phase, the
      // counts, and the roster. A second router.refresh() here re-rendered the
      // whole route (session, class, role, roster) to fetch the same rows.
      await refresh();

      return true;
    } catch {
      setError("Network error. Please try again.");
      return false;
    } finally {
      setPending(null);
    }
  };

  return (
    <div className={className ?? "mt-6"}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <AttendanceMeetingSummary detail={detail} />
        <AttendanceMeetingActions
          classSlug={classSlug}
          sessionId={detail.sessionId}
          meetingNumber={detail.meetingNumber}
          phase={detail.phase}
          pending={pending}
          onRun={run}
          locationOpen={isChangingLocation}
          onToggleLocation={() => setIsChangingLocation((current) => !current)}
        />
      </div>

      {isChangingLocation ? (
        <AttendanceMeetingLocationForm
          classSlug={classSlug}
          sessionId={detail.sessionId}
          currentRadiusM={detail.radiusM}
          onDone={() => {
            setIsChangingLocation(false);
            void refresh();
          }}
        />
      ) : null}

      {error ? (
        <Alert
          variant="error"
          className="mt-4"
        >
          <p className="text-xs leading-relaxed">{error}</p>
        </Alert>
      ) : null}

      {refreshError ? (
        <Alert
          variant="warning"
          className="mt-4"
        >
          <p className="text-xs leading-relaxed">{refreshError}</p>
        </Alert>
      ) : null}

      <AttendanceMeetingStats counts={detail.counts} />

      <div className="mt-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold">
            <Users
              aria-hidden="true"
              className="h-4 w-4"
            />
            Master roster
          </h3>
          <p className="text-muted-foreground text-xs">
            Active members, sorted by full name then NIM. Includes students who
            never checked in.
          </p>
        </div>
        <div className="mt-3">
          <AttendanceMeetingTable
            roster={detail.roster}
            classSlug={classSlug}
            sessionId={detail.sessionId}
            onCorrected={() => void refresh()}
          />
        </div>
      </div>

      <AttendanceMeetingFailures failures={detail.failures} />

      <p className="text-muted-foreground mt-6 text-xs leading-relaxed">
        A meeting that is open is never auto-marked absent. Finalizing writes an
        explicit absence only for eligible members without a record. Corrections
        are made on the session page and audited.
      </p>
    </div>
  );
}
