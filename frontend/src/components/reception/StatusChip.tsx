"use client";

const APT_STATUS_MAP: Record<
  string,
  { label: string; bg: string; text: string; dot: string }
> = {
  IN_CONSULTATION: {
    label: "In consultation",
    bg: "bg-gt-progress-bg",
    text: "text-gt-progress",
    dot: "bg-gt-progress",
  },
  CALLED: {
    label: "Called",
    bg: "bg-gt-info-bg",
    text: "text-gt-info",
    dot: "bg-gt-info",
  },
  CHECKED_IN: {
    label: "Checked in",
    bg: "bg-gt-success-bg",
    text: "text-gt-success",
    dot: "bg-gt-success",
  },
  BOOKED: {
    label: "Booked",
    bg: "bg-gt-warn-bg",
    text: "text-gt-warn",
    dot: "bg-gt-warn",
  },
  CONFIRMED: {
    label: "Confirmed",
    bg: "bg-gt-neutral-bg",
    text: "text-gt-neutral",
    dot: "bg-gt-neutral",
  },
  COMPLETED: {
    label: "Completed",
    bg: "bg-gt-success-bg",
    text: "text-gt-success",
    dot: "bg-gt-success",
  },
  NO_SHOW: {
    label: "No-show",
    bg: "bg-gt-danger-bg",
    text: "text-gt-danger",
    dot: "bg-gt-danger",
  },
  CANCELLED: {
    label: "Cancelled",
    bg: "bg-gt-neutral-bg",
    text: "text-gt-neutral",
    dot: "bg-gt-neutral",
  },
};

export function AppointmentStatusChip({
  status,
  lateMinutes = 0,
}: {
  status: string;
  lateMinutes?: number;
}) {
  if ((status === "BOOKED" || status === "CONFIRMED") && lateMinutes >= 15) {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-gt-danger-bg text-gt-danger text-[11px] font-semibold whitespace-nowrap tabular-nums">
        <span className="w-1.5 h-1.5 rounded-full bg-gt-danger" />
        Late {lateMinutes}m
      </span>
    );
  }
  const style = APT_STATUS_MAP[status] || {
    label: status || "Unknown",
    bg: "bg-gt-neutral-bg",
    text: "text-gt-neutral",
    dot: "bg-gt-neutral",
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full ${style.bg} ${style.text} text-[11px] font-semibold whitespace-nowrap`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${style.dot}`} />
      {style.label}
    </span>
  );
}

const DUTY_MAP: Record<string, { bg: string; text: string }> = {
  AVAILABLE: { bg: "bg-gt-success-bg", text: "text-gt-success" },
  IN_CONSULTATION: { bg: "bg-gt-progress-bg", text: "text-gt-progress" },
  BREAK: { bg: "bg-gt-warn-bg", text: "text-gt-warn" },
  OFF_TODAY: { bg: "bg-gt-neutral-bg", text: "text-gt-neutral" },
};

export function DoctorDutyChip({
  dutyStatus,
  label,
}: {
  dutyStatus: string;
  label: string;
}) {
  const s = DUTY_MAP[dutyStatus] || DUTY_MAP.OFF_TODAY;
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-full ${s.bg} ${s.text} text-[11px] font-semibold shrink-0 max-w-[125px] truncate`}
      title={label}
    >
      {label}
    </span>
  );
}
