import { CalendarDays, Clock, MapPin, RefreshCw } from "lucide-react";

import { Badge, type BadgeProps } from "@/components/ui/badge";
import type { AttendanceMeetingDetail } from "@/lib/attendance/meeting-types";
import {
  ATTENDANCE_MEETING_PHASE_LABELS,
  type AttendanceMeetingPhase,
} from "@starstask/contracts";
import {
  formatSessionDate,
  formatSessionTime,
  timeZoneLabel,
} from "@starstask/shared";

const TIME_ZONE = "Asia/Jakarta";

const PHASE_BADGE: Record<AttendanceMeetingPhase, BadgeProps["variant"]> = {
  scheduled: "neutral",
  open: "success",
  closed: "warning",
  finalized: "accent",
};

function summaryTime(value: string | null, fallback: string): string {
  return formatSessionTime(value ?? fallback, TIME_ZONE);
}

/** Title, phase, and the meeting's fixed facts. No controls. */
export function AttendanceMeetingSummary({
  detail,
}: {
  detail: AttendanceMeetingDetail;
}) {
  const isOpen = detail.phase === "open";

  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-xl font-semibold tracking-tight">
          {detail.subjectName} · Pertemuan {detail.meetingNumber}
        </h2>
        <Badge variant={PHASE_BADGE[detail.phase]}>
          {ATTENDANCE_MEETING_PHASE_LABELS[detail.phase]}
        </Badge>
        {isOpen ? (
          <span className="text-muted-foreground inline-flex items-center gap-1 text-[11px]">
            <RefreshCw
              aria-hidden="true"
              className="h-3 w-3"
            />
            Live, refreshes every 20 seconds
          </span>
        ) : null}
      </div>
      <dl className="text-muted-foreground mt-2 grid gap-1 text-xs sm:grid-cols-2">
        <div className="flex items-center gap-1.5">
          <CalendarDays
            aria-hidden="true"
            className="h-3.5 w-3.5"
          />
          <dt className="sr-only">Meeting date</dt>
          <dd>
            {formatSessionDate(detail.startsAt, TIME_ZONE, {
              withWeekday: true,
            })}
          </dd>
        </div>
        <div className="flex items-center gap-1.5">
          <Clock
            aria-hidden="true"
            className="h-3.5 w-3.5"
          />
          <dt className="sr-only">Meeting time</dt>
          <dd>
            {formatSessionTime(detail.startsAt, TIME_ZONE)}–
            {formatSessionTime(detail.endsAt, TIME_ZONE)}{" "}
            {timeZoneLabel(TIME_ZONE)}
          </dd>
        </div>
        <div className="flex items-center gap-1.5">
          <Clock
            aria-hidden="true"
            className="h-3.5 w-3.5"
          />
          <dt className="sr-only">Check-in window</dt>
          <dd>
            Check-in {summaryTime(detail.opensAt, detail.startsAt)}–
            {summaryTime(detail.closesAt, detail.endsAt)} · present until close
          </dd>
        </div>
        <div className="flex items-center gap-1.5">
          <MapPin
            aria-hidden="true"
            className="h-3.5 w-3.5"
          />
          <dt className="sr-only">Location</dt>
          <dd>
            {detail.location ?? "No location name"} · {detail.radiusM} m radius
          </dd>
        </div>
      </dl>
    </div>
  );
}
