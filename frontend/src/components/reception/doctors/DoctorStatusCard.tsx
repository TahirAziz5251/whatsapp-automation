"use client";

import React from "react";
import { AlertTriangle, CheckCircle2, Clock, Coffee, LockKeyhole, Moon } from "lucide-react";
import { DoctorCardItem } from "./DoctorsTypes";

interface DoctorStatusCardProps {
  doctor: DoctorCardItem;
  showBranchChip?: boolean;
  selectedForMatrix?: boolean;
  onSelectForMatrix?: (doctorId: string) => void;
  onOpenLateModal: (doctor: DoctorCardItem) => void;
  onOpenBreakModal: (doctor: DoctorCardItem) => void;
}

function getDoctorInitial(name: string): string {
  const cleaned = name.replace(/^dr\.?\s*/i, "").trim();
  return (cleaned[0] || name[0] || "D").toUpperCase();
}

export default function DoctorStatusCard({
  doctor,
  showBranchChip,
  selectedForMatrix,
  onSelectForMatrix,
  onOpenLateModal,
  onOpenBreakModal,
}: DoctorStatusCardProps) {
  const statusStyles = (() => {
    switch (doctor.duty_status) {
      case "IN_CONSULTATION":
        return {
          avatarBg: "bg-gt-primary-50 text-gt-primary",
          dot: "bg-gt-progress",
          pillBg: "bg-gt-progress-bg text-gt-progress",
          icon: <LockKeyhole className="w-3.5 h-3.5" />,
        };
      case "BREAK":
        return {
          avatarBg: "bg-gt-warn-bg text-gt-warn",
          dot: "bg-gt-badge-amber",
          pillBg: "bg-gt-warn-bg text-gt-warn",
          icon: <Clock className="w-3.5 h-3.5" />,
        };
      case "LATE":
        return {
          avatarBg: "bg-gt-danger-bg text-gt-danger",
          dot: "bg-gt-danger",
          pillBg: "bg-gt-danger-bg text-gt-danger",
          icon: <AlertTriangle className="w-3.5 h-3.5" />,
        };
      case "OFF_TODAY":
        return {
          avatarBg: "bg-gt-surface-low text-gt-muted",
          dot: "bg-gt-muted",
          pillBg: "bg-gt-surface-low text-gt-muted border border-gt-line",
          icon: <Moon className="w-3.5 h-3.5" />,
        };
      default:
        return {
          avatarBg: "bg-gt-success-bg text-gt-success",
          dot: "bg-gt-success",
          pillBg: "bg-gt-success-bg text-gt-success",
          icon: <CheckCircle2 className="w-3.5 h-3.5" />,
        };
    }
  })();

  const weeklySummary =
    doctor.weekly_days.length > 0
      ? `${doctor.weekly_days.map((d) => d.day_short).join(", ")} • ${doctor.weekly_days[0].window}`
      : "No active schedule";

  const nextAvailabilityText = doctor.next_free_slot
    ? doctor.next_free_slot
    : doctor.is_on_break
    ? "Paused on break"
    : doctor.next_scheduled_day && doctor.next_scheduled_slot
    ? `${doctor.next_scheduled_day} ${doctor.next_scheduled_slot}`
    : doctor.scheduled_today
    ? "No free slots today"
    : "Off today";

  return (
    <div
      className={`bg-gt-surface rounded-xl p-4 sm:p-5 shadow-sm border flex flex-col justify-between transition-all hover:shadow-md ${
        selectedForMatrix ? "border-gt-primary ring-1 ring-gt-primary/25" : "border-gt-line/70"
      }`}
    >
      <div>
        {/* Card Header: Rounded-xl Avatar + Name/Specialty/Room + Top-Right Status Pill */}
        <div className="flex items-start justify-between gap-2.5 mb-4">
          <button
            type="button"
            onClick={() => onSelectForMatrix?.(doctor.id)}
            title="Filter weekly availability matrix by this doctor"
            className="flex items-center gap-3 text-left min-w-0 group"
          >
            <div
              className={`relative w-12 h-12 rounded-xl ${statusStyles.avatarBg} flex items-center justify-center font-bold text-[16px] shrink-0`}
            >
              {getDoctorInitial(doctor.name)}
              <span
                className={`absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full ${statusStyles.dot} ring-2 ring-gt-surface`}
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <h2 className="text-[16px] font-bold text-gt-ink truncate group-hover:text-gt-primary transition-colors">
                  {doctor.name}
                </h2>
                {showBranchChip && (
                  <span
                    className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-gt-surface-low text-gt-ink border border-gt-line shrink-0"
                    style={{ borderLeftColor: doctor.branch_color, borderLeftWidth: 3 }}
                  >
                    {doctor.branch_code}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 text-[12px] text-gt-muted mt-0.5 truncate">
                <span className="truncate">{doctor.specialty}</span>
                {doctor.room_number && (
                  <>
                    <span>•</span>
                    <span className="font-semibold text-gt-ink shrink-0">{doctor.room_number}</span>
                  </>
                )}
              </div>
            </div>
          </button>

          <span
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11.5px] font-semibold shrink-0 ${statusStyles.pillBg}`}
          >
            {statusStyles.icon}
            <span>{doctor.duty_label}</span>
          </span>
        </div>

        {/* Metrics Gray Box matching uploaded Doctor&Availability code.html L58-73 */}
        <div className="grid grid-cols-2 gap-3 p-3 rounded-lg bg-gt-surface-low mb-3.5">
          <div className="flex flex-col">
            <div className="flex items-baseline gap-1">
              <span className="text-[32px] leading-none font-bold text-gt-ink tabular-nums">
                {doctor.booked_today}
              </span>
              <span className="text-[12px] text-gt-muted">booked</span>
            </div>
            <span className="text-[10.5px] font-bold uppercase tracking-wider text-gt-muted mt-1.5">
              Today&apos;s load
            </span>
          </div>

          <div className="flex flex-col">
            <div className="flex items-baseline gap-1">
              <span className="text-[32px] leading-none font-bold text-gt-primary tabular-nums">
                {doctor.free_remaining}
              </span>
              <span className="text-[12px] text-gt-muted">free</span>
            </div>
            <span className="text-[10.5px] font-bold uppercase tracking-wider text-gt-muted mt-1.5">
              Remaining
            </span>
          </div>
        </div>

        {/* Next available slot + KB Fee/Schedule row */}
        <div className="space-y-1.5 px-1 mb-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] text-gt-muted">Next available slot:</span>
            <span className="text-[13px] font-semibold text-gt-primary bg-gt-primary-50 px-2 py-0.5 rounded-md tabular-nums">
              {nextAvailabilityText}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 text-[11px] text-gt-muted">
            <span className="truncate" title={weeklySummary}>
              {doctor.scheduled_today ? `Today: ${doctor.schedule_window}` : weeklySummary}
            </span>
            <span className="tabular-nums font-medium shrink-0">
              PKR {doctor.fee_pkr.toLocaleString()}
              {doctor.kb_grounded && (
                <span
                  title={`Verified in Knowledge Base: ${(doctor.kb_matched_docs || []).map((d) => d.title).join(", ")}`}
                  className="ml-1.5 px-1.5 py-0.5 rounded bg-gt-primary-50 text-gt-primary text-[10px] font-semibold"
                >
                  KB
                </span>
              )}
            </span>
          </div>
          {doctor.is_late && doctor.duty_status !== "LATE" && (
            <div className="text-[11px] font-semibold text-gt-danger bg-gt-danger-bg px-2 py-1 rounded-md">
              Flagged late +{doctor.late_minutes}m{doctor.late_reason ? `: ${doctor.late_reason}` : ""}
            </div>
          )}
        </div>
      </div>

      {/* Action Buttons matching uploaded Doctor&Availability code.html L82-91 */}
      <div className="grid grid-cols-2 gap-2 pt-1">
        <button
          type="button"
          onClick={() => onOpenLateModal(doctor)}
          className={`h-10 px-3 rounded-lg text-[13px] font-semibold transition-colors flex items-center justify-center gap-1.5 ${
            doctor.is_late
              ? "bg-gt-danger-bg text-gt-danger hover:bg-gt-danger-bg/80 border border-gt-danger/30"
              : "bg-gt-surface-low hover:bg-gt-surface border border-gt-line/60 text-gt-ink"
          }`}
        >
          <Clock className={`w-4 h-4 shrink-0 ${doctor.is_late ? "text-gt-danger" : "text-gt-muted"}`} />
          <span>{doctor.is_late ? `Late +${doctor.late_minutes}m` : "Mark late"}</span>
        </button>

        <button
          type="button"
          onClick={() => onOpenBreakModal(doctor)}
          className={`h-10 px-3 rounded-lg text-[13px] font-semibold transition-colors flex items-center justify-center gap-1.5 ${
            doctor.is_on_break
              ? "bg-gt-warn-bg text-gt-warn hover:bg-gt-warn-bg/80 border border-gt-warn/30"
              : "bg-gt-surface-low hover:bg-gt-surface border border-gt-line/60 text-gt-ink"
          }`}
        >
          <Coffee className={`w-4 h-4 shrink-0 ${doctor.is_on_break ? "text-gt-warn" : "text-gt-muted"}`} />
          <span>{doctor.is_on_break ? "End break" : "Request break"}</span>
        </button>
      </div>
    </div>
  );
}
