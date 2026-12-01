"use client";

import { Download, Loader2, MapPin, PlayCircle, RotateCcw } from "lucide-react";
import * as React from "react";

import { runAttendanceExport } from "@/components/attendance/async-export-download";
import { AttendanceMeetingFinalizeDialog } from "@/components/attendance/attendance-meeting-finalize-dialog";
import { AttendanceShareLinkButton } from "@/components/attendance/attendance-share-link";
import { AttendanceSyncCodeButton } from "@/components/attendance/attendance-sync-code-button";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import type { AttendanceMeetingPhase } from "@starstask/contracts";

export type MeetingAction = "open" | "close" | "reopen";

type AttendanceMeetingActionsProps = {
  classSlug: string;
  sessionId: string;
  meetingNumber: number;
  phase: AttendanceMeetingPhase;
  pending: MeetingAction | null;
  /**
   * The dashboard owns the request and the authorization re-check. Resolves
   * false when the server refused.
   */
  onRun: (
    action: MeetingAction,
    body?: Record<string, unknown>,
    label?: string,
  ) => Promise<boolean>;
  locationOpen: boolean;
  onToggleLocation: () => void;
};

/**
 * Phase controls for one meeting. Every request is re-authorized server side;
 * this only decides what the manager can click right now.
 */
export function AttendanceMeetingActions({
  classSlug,
  sessionId,
  meetingNumber,
  phase,
  pending,
  onRun,
  locationOpen,
  onToggleLocation,
}: AttendanceMeetingActionsProps) {
  const { toast } = useToast();
  const [isExporting, setIsExporting] = React.useState(false);
  const isOpen = phase === "open";
  const isBusy = pending !== null;

  async function downloadMeetingExport() {
    if (isExporting) return;

    setIsExporting(true);

    try {
      await runAttendanceExport({
        href: `/api/classes/${classSlug}/attendance/exports/meeting/${sessionId}`,
        fallbackFilename: () => `meeting-${meetingNumber}.xlsx`,
        toast,
      });
    } catch (error) {
      toast({
        variant: "error",
        title: error instanceof Error ? error.message : "Export failed",
      });
    } finally {
      setIsExporting(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {phase === "scheduled" ? (
        <Button
          type="button"
          size="sm"
          onClick={() => void onRun("open", undefined, "Attendance opened")}
          disabled={isBusy}
        >
          {pending === "open" ? (
            <Loader2
              aria-hidden="true"
              className="h-4 w-4 animate-spin"
            />
          ) : (
            <PlayCircle
              aria-hidden="true"
              className="h-4 w-4"
            />
          )}
          Open attendance
        </Button>
      ) : null}

      {isOpen ? (
        <>
          <AttendanceMeetingFinalizeDialog
            busy={isBusy}
            onFinalize={(body) =>
              onRun(
                "close",
                { finalize: true, ...body },
                "Attendance finalized",
              )
            }
          />
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() =>
              void onRun("close", { finalize: false }, "Attendance closed")
            }
            disabled={isBusy}
          >
            Close only
          </Button>
        </>
      ) : null}

      {phase !== "open" && phase !== "scheduled" ? (
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => void onRun("reopen", undefined, "Attendance reopened")}
          disabled={isBusy}
        >
          {pending === "reopen" ? (
            <Loader2
              aria-hidden="true"
              className="h-4 w-4 animate-spin"
            />
          ) : (
            <RotateCcw
              aria-hidden="true"
              className="h-4 w-4"
            />
          )}
          Reopen
        </Button>
      ) : null}

      <Button
        type="button"
        size="sm"
        variant="secondary"
        onClick={onToggleLocation}
        aria-expanded={locationOpen}
      >
        <MapPin
          aria-hidden="true"
          className="h-4 w-4"
        />
        Location
      </Button>

      <Button
        type="button"
        size="sm"
        variant="secondary"
        onClick={() => void downloadMeetingExport()}
        disabled={isExporting}
        aria-busy={isExporting}
      >
        {isExporting ? (
          <Loader2
            aria-hidden="true"
            className="h-4 w-4 animate-spin"
          />
        ) : (
          <Download
            aria-hidden="true"
            className="h-4 w-4"
          />
        )}
        Meeting .xlsx
      </Button>

      <AttendanceShareLinkButton
        sessionId={sessionId}
        meetingNumber={meetingNumber}
      />

      <AttendanceSyncCodeButton
        classSlug={classSlug}
        sessionId={sessionId}
        meetingNumber={meetingNumber}
      />
    </div>
  );
}
