import type { AttendanceMeetingCounts } from "@/lib/attendance/meeting-types";

type Tone = "success" | "warning" | "danger";

const TONE_CLASS: Record<Tone, string> = {
  success: "text-success mt-0.5 text-lg font-semibold tabular-nums",
  warning: "text-warning mt-0.5 text-lg font-semibold tabular-nums",
  danger: "text-danger mt-0.5 text-lg font-semibold tabular-nums",
};

/** The six counts the live dashboard and the export both rely on. */
export function AttendanceMeetingStats({
  counts,
}: {
  counts: AttendanceMeetingCounts;
}) {
  return (
    <dl className="border-border mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-3 lg:grid-cols-6">
      <Stat
        label="Registered"
        value={counts.expected}
      />
      <Stat
        label="Present"
        value={counts.present}
        tone="success"
      />
      <Stat
        label="Late"
        value={counts.late}
        tone="warning"
      />
      <Stat
        label="Absent"
        value={counts.absent}
        tone="danger"
      />
      <Stat
        label="Not recorded"
        value={counts.notRecorded}
      />
      <Stat
        label="Failed attempts"
        value={counts.failed}
      />
    </dl>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone?: Tone;
}) {
  return (
    <div className="bg-surface px-4 py-3">
      <dt className="text-muted-foreground text-[11px]">{label}</dt>
      <dd
        className={
          tone ? TONE_CLASS[tone] : "mt-0.5 text-lg font-semibold tabular-nums"
        }
      >
        {value}
      </dd>
    </div>
  );
}
