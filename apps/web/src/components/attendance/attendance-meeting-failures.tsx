import type {
  AttendanceMeetingFailure,
  AttendanceMeetingFailureOutcome,
} from "@/lib/attendance/meeting-types";
import { formatSessionTime } from "@starstask/shared";

const TIME_ZONE = "Asia/Jakarta";
const MAX_LISTED = 25;

const FAILURE_LABELS: Record<AttendanceMeetingFailureOutcome, string> = {
  name_mismatch: "Name did not match the profile",
  nim_mismatch: "NIM did not match the profile",
  identity_missing: "Profile is missing a name or NIM",
  outside_radius: "Outside the allowed radius",
  imprecise: "GPS accuracy was insufficient",
  closed: "Arrived after attendance closed",
  not_open: "Tried before attendance opened",
  not_available: "Not eligible for this meeting",
};

/**
 * Failed check-in attempts, newest first.
 *
 * Only the outcome, distance, accuracy, and time are stored — never the typed
 * name and NIM — so the list cannot leak an identity attempt.
 */
export function AttendanceMeetingFailures({
  failures,
}: {
  failures: AttendanceMeetingFailure[];
}) {
  return (
    <div className="mt-8">
      <h3 className="text-sm font-semibold">Failed verification attempts</h3>
      <p className="text-muted-foreground mt-1 text-xs leading-relaxed">
        The server stores the outcome, measured distance, and GPS accuracy only.
        The typed name and NIM are never stored.
      </p>
      {failures.length === 0 ? (
        <p className="text-muted-foreground mt-3 text-xs">
          No failed attempts recorded.
        </p>
      ) : (
        <ul className="border-border divide-border mt-3 divide-y rounded-xl border text-xs">
          {failures.slice(0, MAX_LISTED).map((failure, index) => (
            <li
              key={`${failure.userId}-${failure.createdAt}-${index}`}
              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
            >
              <span className="font-medium">{failure.displayName}</span>
              <span className="text-muted-foreground">
                {FAILURE_LABELS[failure.outcome]}
                {failure.distanceM !== null
                  ? ` · ${Math.round(failure.distanceM)} m away`
                  : ""}
                {failure.accuracyM !== null
                  ? ` · ±${Math.round(failure.accuracyM)} m`
                  : ""}
                {" · "}
                {formatSessionTime(failure.createdAt, TIME_ZONE)}
              </span>
            </li>
          ))}
        </ul>
      )}
      {failures.length > MAX_LISTED ? (
        <p className="text-muted-foreground mt-2 text-xs">
          Showing the {MAX_LISTED} most recent attempts ·{" "}
          {failures.length - MAX_LISTED} older attempts are not listed.
        </p>
      ) : null}
    </div>
  );
}
