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

  return (
    <div
      className={`bg-gt-surface rounded-gt-card border p-4 sm:p-5 shadow-xs flex flex-col justify-between transition-all hover:shadow-sm ${
        selectedForMatrix ? "border-gt-primary ring-1 ring-gt-primary/25" : "border-gt-line"
      }`}
    >
      <div>
        {/* Card Header: Avatar + Doctor Info + Status Pill */}
        <div className="flex items-start justify-between gap-2.5 mb-4">
          <button
            type="button"
            onClick={() => onSelectForMatrix?.(doctor.id)}
            className="flex items-center gap-3 text-left min-w-0 group"
            title="Filter weekly availability matrix by this doctor"
          >
            <div
              className={`relative w-11 h-11 rounded-xl ${statusStyles.avatarBg} flex items-center justify-center font-bold text-[16px] shrink-0`}
            >
              {getDoctorInitial(doctor.name)}
              <span
                className={`absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full ${statusStyles.dot} ring-2 ring-gt-surface`}
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <h2 className="text-[15.5px] font-bold text-gt-ink truncate group-hover:text-gt-primary transition-colors">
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
                <span>•</span>
                <span className="font-semibold text-gt-ink shrink-0">{doctor.room_number}</span>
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

        {/* Today's Load & Remaining Free Metrics Grid */}
        <div className="grid grid-cols-2 gap-3 p-3 rounded-lg bg-gt-surface-low mb-3.5 border border-gt-line/60">
          <div className="flex flex-col">
            <div className="flex items-baseline gap-1.5">
              <span className="text-[28px] leading-tight font-bold text-gt-ink tabular-nums">
                {doctor.booked_today}
              </span>
              <span className="text-[12px] text-gt-muted">booked</span>
            </div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-gt-muted mt-0.5">
              Today&apos;s load
            </span>
          </div>

          <div className="flex flex-col">
            <div className="flex items-baseline gap-1.5">
              <span className="text-[28px] leading-tight font-bold text-gt-primary tabular-nums">
                {doctor.free_remaining}
              </span>
              <span className="text-[12px] text-gt-muted">free</span>
            </div>
            <span className="text-[10px] font-bold uppercase tracking-wider text-gt-muted mt-0.5">
              Remaining
            </span>
          </div>
        </div>

        {/* Next Free Slot + Schedule Window */}
        <div className="space-y-1.5 px-0.5 mb-4">
          <div className="flex items-center justify-between gap-2 text-[12px]">
            <span className="text-gt-muted">Next available slot:</span>
            {doctor.next_free_slot ? (
              <span className="font-semibold text-gt-primary bg-gt-primary-50 px-2 py-0.5 rounded-md tabular-nums">
                {doctor.next_free_slot}
              </span>
            ) : (
              <span className="text-[11.5px] font-medium text-gt-muted">
                {doctor.is_on_break
                  ? "Paused on break"
                  : doctor.scheduled_today
                  ? "No slots left today"
                  : "Not scheduled today"}
              </span>
            )}
          </div>
          <div className="flex items-center justify-between gap-2 text-[11px] text-gt-muted">
            <span>{doctor.schedule_window}</span>
            <span className="tabular-nums font-medium">
              PKR {doctor.fee_pkr.toLocaleString()}
            </span>
          </div>
          {doctor.is_late && doctor.duty_status !== "LATE" && (
            <div className="text-[11px] font-medium text-gt-danger bg-gt-danger-bg px-2 py-1 rounded-md">
              Flagged late +{doctor.late_minutes}m{doctor.late_reason ? `: ${doctor.late_reason}` : ""}
            </div>
          )}
        </div>
      </div>

      {/* Action Buttons: Mark late / Request break */}
      <div className="grid grid-cols-2 gap-2 pt-1">
        <button
          type="button"
          onClick={() => onOpenLateModal(doctor)}
          className={`h-10 px-3 rounded-lg text-[13px] font-semibold transition-colors flex items-center justify-center gap-1.5 border ${
            doctor.is_late
              ? "bg-gt-danger-bg/70 hover:bg-gt-danger-bg text-gt-danger border-gt-danger/30"
              : "bg-gt-surface-low hover:bg-gt-surface border-gt-line text-gt-ink"
          }`}
        >
          <Clock className="w-4 h-4 shrink-0" />
          <span>{doctor.is_late ? `Late +${doctor.late_minutes}m` : "Mark late"}</span>
        </button>

        <button
          type="button"
          onClick={() => onOpenBreakModal(doctor)}
          className={`h-10 px-3 rounded-lg text-[13px] font-semibold transition-colors flex items-center justify-center gap-1.5 border ${
            doctor.is_on_break
              ? "bg-gt-warn-bg hover:bg-gt-warn-bg/80 text-gt-warn border-gt-warn/30"
              : "bg-gt-surface-low hover:bg-gt-surface border-gt-line text-gt-ink"
          }`}
        >
          <Coffee className="w-4 h-4 shrink-0" />
          <span>{doctor.is_on_break ? "End break" : "Request break"}</span>
        </button>
      </div>
    </div>
  );
}
