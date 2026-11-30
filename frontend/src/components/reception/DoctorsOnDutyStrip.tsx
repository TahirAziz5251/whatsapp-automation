"use client";

import { DoctorDutyChip } from "@/components/reception/StatusChip";
import type { DashboardSummary } from "@/context/BranchContext";

function doctorInitials(name: string): string {
  const clean = name.replace(/^Dr\.?\s+/i, "").trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "DR";
  if (parts.length === 1) return parts[0][0].toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

const AVATAR_TONES: Record<string, string> = {
  AVAILABLE: "bg-gt-primary-50 text-gt-primary",
  IN_CONSULTATION: "bg-gt-progress-bg text-gt-progress",
  BREAK: "bg-gt-warn-bg text-gt-warn",
  OFF_TODAY: "bg-gt-surface-low text-gt-muted",
};

export default function DoctorsOnDutyStrip({
  doctors,
  selectedDoctorId,
  onSelectDoctor,
  loading,
}: {
  doctors: DashboardSummary["doctors_on_duty"];
  selectedDoctorId: string;
  onSelectDoctor: (doctorId: string) => void;
  loading: boolean;
}) {
  const onDutyCount = doctors.filter((d) => d.duty_status !== "OFF_TODAY").length;
  const activeRooms = Array.from(
    new Set(
      doctors
        .filter((d) => d.duty_status !== "OFF_TODAY" && d.room_number)
        .map((d) => d.room_number as string)
    )
  );

  return (
    <section aria-label="Doctors on duty">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <span className="text-[10.5px] font-bold uppercase tracking-[0.06em] text-gt-muted">
          DOCTORS ON DUTY • {loading ? "LOADING..." : `${onDutyCount} ACTIVE CONSULTANTS`}
        </span>
        <span className="text-[12px] font-medium text-gt-muted tabular-nums">
          {activeRooms.length > 0 ? activeRooms.join(" • ") : `${doctors.length} configured`}
        </span>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-[60px] bg-gt-surface rounded-gt-card border border-gt-line animate-pulse"
            />
          ))}
        </div>
      ) : doctors.length === 0 ? (
        <div className="bg-gt-surface rounded-gt-card border border-gt-line p-4 text-[13px] text-gt-muted">
          No active doctors found in PostgreSQL for this branch.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {doctors.map((d) => {
            const isSelected = selectedDoctorId === d.id;
            const avatarTone = AVATAR_TONES[d.duty_status] || AVATAR_TONES.OFF_TODAY;
            return (
              <button
                key={d.id}
                type="button"
                onClick={() => onSelectDoctor(isSelected ? "ALL" : d.id)}
                className={`text-left bg-gt-surface rounded-gt-card p-3 border transition-all duration-150 flex items-center justify-between gap-2.5 focus:outline-none focus:ring-2 focus:ring-gt-focus ${
                  isSelected
                    ? "border-gt-primary ring-1 ring-gt-primary/30 bg-gt-primary-50/40"
                    : "border-gt-line hover:border-gt-primary/40"
                } ${d.duty_status === "OFF_TODAY" ? "opacity-80" : ""}`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-9 h-9 rounded-gt-input text-[13px] font-semibold flex items-center justify-center shrink-0 ${avatarTone}`}
                  >
                    {doctorInitials(d.name)}
                  </div>
                  <div className="flex flex-col min-w-0">
                    <span className="text-[14px] font-semibold text-gt-ink truncate leading-tight">
                      {d.name}
                    </span>
                    <span className="text-[12px] text-gt-muted truncate leading-tight">
                      {d.specialty}
                      {d.room_number ? ` • ${d.room_number}` : ""}
                      {d.waiting_count > 0 ? ` • ${d.waiting_count} waiting` : ""}
                    </span>
                  </div>
                </div>
                <DoctorDutyChip dutyStatus={d.duty_status} label={d.duty_label} />
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}
