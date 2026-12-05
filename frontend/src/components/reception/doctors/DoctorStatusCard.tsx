"use client";

import React from "react";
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
  const pillClass = (() => {
    switch (doctor.duty_status) {
      case "IN_CONSULTATION":
        return "bg-gt-progress-bg text-gt-progress";
      case "BREAK":
        return "bg-gt-warn-bg text-gt-warn";
      case "LATE":
        return "bg-gt-danger-bg text-gt-danger";
      case "OFF_TODAY":
        return "bg-gt-surface-low text-gt-muted border border-gt-line";
      default:
        return "bg-gt-success-bg text-gt-success";
    }
  })();

  const weeklySummary =
    doctor.weekly_days.length > 0
      ? `${doctor.weekly_days.map((d) => d.day_short).join(", ")} • ${doctor.weekly_days[0].window}`
      : "No active schedule";

  const nextAvailabilityText = doctor.next_free_slot
    ? `Next free ${doctor.next_free_slot}`
    : doctor.is_on_break
    ? "Paused on break"
    : doctor.next_scheduled_day && doctor.next_scheduled_slot
    ? `Next open ${doctor.next_scheduled_day} ${doctor.next_scheduled_slot}`
    : doctor.scheduled_today
    ? "No free slots today"
    : "Off today";

  return (
    <div
      className={`bg-gt-surface rounded-xl p-6 border shadow-sm flex flex-col justify-between transition-all hover:shadow-md ${
        selectedForMatrix ? "border-gt-primary ring-1 ring-gt-primary/25" : "border-gt-line/80"
      }`}
    >
      <div>
        {/* Top Row: Circular Initial Avatar + Name/Specialty/Room + Status Pill */}
        <div className="flex items-start gap-3.5 mb-4">
          <button
            type="button"
            onClick={() => onSelectForMatrix?.(doctor.id)}
            title="Filter weekly availability matrix for this doctor"
            className="w-12 h-12 rounded-full bg-gt-primary-100 text-gt-primary flex items-center justify-center text-[18px] font-bold shrink-0 hover:opacity-90 transition-opacity"
          >
            {getDoctorInitial(doctor.name)}
          </button>

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <button
                type="button"
                onClick={() => onSelectForMatrix?.(doctor.id)}
                className="text-left text-[16px] font-bold text-gt-ink truncate hover:text-gt-primary transition-colors"
              >
                {doctor.name}
              </button>
              {showBranchChip && (
                <span
                  className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-gt-surface-low text-gt-ink border border-gt-line shrink-0"
                  style={{ borderLeftColor: doctor.branch_color, borderLeftWidth: 3 }}
                >
                  {doctor.branch_code}
                </span>
              )}
            </div>

            <p className="text-[12px] font-medium text-gt-muted mt-0.5 truncate">
              {doctor.specialty} | {doctor.room_number}
              {doctor.qualification ? ` • ${doctor.qualification}` : ""}
            </p>

            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span
                className={`inline-flex items-center px-3 py-0.5 rounded-full text-[12px] font-semibold ${pillClass}`}
              >
                {doctor.duty_label}
              </span>
              {doctor.is_late && doctor.duty_status !== "LATE" && (
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-gt-danger-bg text-gt-danger text-[11.5px] font-semibold">
                  Late +{doctor.late_minutes}m
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Clean Metrics Row (Zero hallucination: live booked & free slots today) */}
        <div className="grid grid-cols-2 gap-4 mb-4 pt-1">
          <div className="flex flex-col">
            <span className="text-[16px] font-bold text-gt-ink tabular-nums">
              {doctor.booked_today} booked
            </span>
            <span className="text-[12px] text-gt-muted">today</span>
          </div>
          <div className="flex flex-col">
            <span className="text-[16px] font-bold text-gt-ink tabular-nums">
              {doctor.free_remaining} free
            </span>
            <span className="text-[12px] text-gt-muted">remaining</span>
          </div>
        </div>

        {/* Next Free Slot + DB Weekly Schedule & Fee */}
        <div className="mb-4 space-y-1">
          <div className="flex items-center justify-between gap-2 text-[12px]">
            <span className="font-semibold text-gt-primary tabular-nums">
              {nextAvailabilityText}
            </span>
            <span className="text-[11px] font-medium text-gt-muted tabular-nums shrink-0">
              PKR {doctor.fee_pkr.toLocaleString()}
            </span>
          </div>
          <p className="text-[11px] text-gt-muted truncate" title={weeklySummary}>
            {doctor.scheduled_today ? `Today: ${doctor.schedule_window}` : weeklySummary}
          </p>
        </div>
      </div>

      {/* Action Buttons: Stitch pill outline buttons */}
      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => onOpenLateModal(doctor)}
          className={`h-9 px-3 rounded-full border text-[12.5px] font-semibold transition-colors flex items-center justify-center ${
            doctor.is_late
              ? "border-gt-danger bg-gt-danger-bg text-gt-danger hover:bg-gt-danger-bg/80"
              : "border-gt-primary text-gt-primary hover:bg-gt-primary-50"
          }`}
        >
          {doctor.is_late ? `Late +${doctor.late_minutes}m` : "Mark late"}
        </button>

        <button
          type="button"
          onClick={() => onOpenBreakModal(doctor)}
          className={`h-9 px-3 rounded-full border text-[12.5px] font-semibold transition-colors flex items-center justify-center ${
            doctor.is_on_break
              ? "border-gt-warn bg-gt-warn-bg text-gt-warn hover:bg-gt-warn-bg/80"
              : "border-gt-primary text-gt-primary hover:bg-gt-primary-50"
          }`}
        >
          {doctor.is_on_break ? "End break" : "Request break"}
        </button>
      </div>
    </div>
  );
}
