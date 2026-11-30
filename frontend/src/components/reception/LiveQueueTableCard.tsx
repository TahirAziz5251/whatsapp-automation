"use client";

import { useState } from "react";
import Link from "next/link";
import {
  Check,
  Clock,
  ExternalLink,
  MessageCircle,
  Megaphone,
  UserX,
  Eye,
  EyeOff,
  CheckCircle2,
} from "lucide-react";
import { AppointmentStatusChip } from "@/components/reception/StatusChip";

export interface AppointmentRow {
  id: string;
  branch_id?: string | null;
  appointment_number: string;
  queue_token: string;
  patient_name: string;
  customer_phone: string;
  masked_phone: string;
  doctor_id: string;
  doctor_name: string;
  specialty: string;
  room_number?: string | null;
  appointment_date: string;
  slot_time: string;
  status: string;
  visit_type: "BOOKED" | "WALK_IN";
  symptoms?: string | null;
  waited_minutes: number;
  late_minutes: number;
}

export default function LiveQueueTableCard({
  appointments,
  doctors,
  branchCode,
  selectedDoctorId,
  onSelectDoctor,
  searchQuery,
  highlightedIds,
  actionLoading,
  completedCount,
  loading,
  onCheckIn,
  onCallNext,
  onMarkArrived,
  onDefer,
  onMarkNoShow,
}: {
  appointments: AppointmentRow[];
  doctors: Array<{ id: string; name: string; room_number?: string | null }>;
  branchCode?: string;
  selectedDoctorId: string;
  onSelectDoctor: (id: string) => void;
  searchQuery: string;
  highlightedIds: string[];
  actionLoading: string | null;
  completedCount: number;
  loading: boolean;
  onCheckIn: (apt: AppointmentRow) => void;
  onCallNext: (doctorId: string) => void;
  onMarkArrived: (apt: AppointmentRow) => void;
  onDefer: (apt: AppointmentRow) => void;
  onMarkNoShow: (apt: AppointmentRow) => void;
}) {
  const [viewMode, setViewMode] = useState<"ACTIVE" | "COMPLETED" | "ALL">("ACTIVE");
  const [unmaskedIds, setUnmaskedIds] = useState<Record<string, boolean>>({});

  const toggleRevealPhone = (id: string) => {
    setUnmaskedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const rooms = Array.from(
    new Set(doctors.map((d) => d.room_number).filter(Boolean))
  ).join(", ");

  const activeStatuses = new Set(["BOOKED", "CONFIRMED", "CHECKED_IN", "CALLED", "IN_CONSULTATION"]);

  const filtered = appointments.filter((apt) => {
    if (selectedDoctorId !== "ALL" && apt.doctor_id !== selectedDoctorId) {
      return false;
    }
    if (viewMode === "ACTIVE" && !activeStatuses.has(apt.status)) {
      return false;
    }
    if (viewMode === "COMPLETED" && apt.status !== "COMPLETED") {
      return false;
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      const digitsQ = q.replace(/\D/g, "");
      const hayName = (apt.patient_name || "").toLowerCase();
      const hayToken = (apt.queue_token || "").toLowerCase();
      const hayNum = (apt.appointment_number || "").toLowerCase();
      const hayPhone = (apt.customer_phone || "").toLowerCase();
      const hayDoc = (apt.doctor_name || "").toLowerCase();
      return (
        hayName.includes(q) ||
        hayToken.includes(q) ||
        hayNum.includes(q) ||
        hayDoc.includes(q) ||
        hayPhone.includes(q) ||
        (digitsQ.length >= 3 && hayPhone.includes(digitsQ))
      );
    }
    return true;
  });

  return (
    <div className="bg-gt-surface rounded-gt-card border border-gt-line p-4 sm:p-5">
      {/* Header & Doctor Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-2 flex-wrap">
          <h2 className="text-[16px] font-bold text-gt-ink tracking-[-0.01em]">
            Live Queue
          </h2>
          <span className="px-2.5 py-0.5 rounded-full bg-gt-surface-low border border-gt-line text-[11px] font-bold text-gt-muted">
            {branchCode || "OPD"}
            {rooms ? ` • ${rooms}` : ""}
          </span>
        </div>

        {/* Doctor Filter Tabs */}
        <div className="flex items-center gap-1 p-1 bg-gt-surface-low rounded-lg overflow-x-auto text-[12px]">
          <button
            type="button"
            onClick={() => onSelectDoctor("ALL")}
            className={`px-3 py-1 rounded-md whitespace-nowrap transition-colors ${
              selectedDoctorId === "ALL"
                ? "bg-gt-primary text-white font-semibold"
                : "text-gt-ink hover:bg-gt-surface font-medium"
            }`}
          >
            All
          </button>
          {doctors.map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => onSelectDoctor(d.id)}
              className={`px-3 py-1 rounded-md whitespace-nowrap transition-colors ${
                selectedDoctorId === d.id
                  ? "bg-gt-primary text-white font-semibold"
                  : "text-gt-ink hover:bg-gt-surface font-medium"
              }`}
            >
              {d.name}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-gt-surface-low text-gt-muted text-[10.5px] font-bold uppercase tracking-[0.06em]">
              <th className="py-2.5 px-3 rounded-l-lg">Token</th>
              <th className="py-2.5 px-3">Patient</th>
              <th className="py-2.5 px-3">Doctor</th>
              <th className="py-2.5 px-3">Slot</th>
              <th className="py-2.5 px-3">Status</th>
              <th className="py-2.5 px-3 text-right rounded-r-lg">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gt-surface-low text-[14px] text-gt-ink">
            {loading ? (
              [1, 2, 3, 4].map((row) => (
                <tr key={row}>
                  <td colSpan={6} className="py-3 px-3">
                    <div className="h-10 rounded-lg bg-gt-surface-low animate-pulse" />
                  </td>
                </tr>
              ))
            ) : filtered.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-10 px-4 text-center">
                  <p className="text-[14px] font-semibold text-gt-ink">
                    {searchQuery || selectedDoctorId !== "ALL" || viewMode !== "ACTIVE"
                      ? "No matching queue records"
                      : "No active appointments in today's queue"}
                  </p>
                  <p className="text-[12px] text-gt-muted mt-1">
                    {searchQuery || selectedDoctorId !== "ALL"
                      ? "Try clearing the search query or switching to All Doctors."
                      : "New WhatsApp bookings or walk-ins will appear here immediately via Live SSE."}
                  </p>
                </td>
              </tr>
            ) : (
              filtered.map((apt) => {
                const isHighlighted = highlightedIds.includes(apt.id);
                const revealed = Boolean(unmaskedIds[apt.id]);
                const digits = (apt.customer_phone || "").replace(/\D/g, "");
                const busy = actionLoading === apt.id || actionLoading === `call-${apt.doctor_id}`;

                return (
                  <tr
                    key={apt.id}
                    className={`min-h-[64px] transition-colors duration-200 ${
                      isHighlighted
                        ? "bg-gt-primary-50"
                        : "hover:bg-gt-surface-low/60"
                    }`}
                  >
                    {/* Token */}
                    <td className="py-3.5 px-3 align-middle">
                      <span className="font-semibold text-gt-primary tabular-nums whitespace-nowrap">
                        {apt.queue_token}
                      </span>
                    </td>

                    {/* Patient Name + Phone */}
                    <td className="py-3.5 px-3 align-middle">
                      <div className="flex flex-col min-w-0">
                        <span className="font-semibold text-gt-ink truncate">
                          {apt.patient_name}
                        </span>
                        {digits ? (
                          <div className="flex items-center gap-1.5 text-[12px] text-gt-muted tabular-nums">
                            <span>
                              {revealed ? `+${digits}` : apt.masked_phone || `+${digits}`}
                            </span>
                            <button
                              type="button"
                              onClick={() => toggleRevealPhone(apt.id)}
                              className="text-gt-muted hover:text-gt-ink p-0.5 rounded"
                              title={revealed ? "Mask phone" : "Reveal full phone"}
                            >
                              {revealed ? (
                                <EyeOff className="w-3 h-3" />
                              ) : (
                                <Eye className="w-3 h-3" />
                              )}
                            </button>
                            <a
                              href={`https://wa.me/${digits}`}
                              target="_blank"
                              rel="noreferrer"
                              className="text-gt-primary hover:text-gt-primary-deep p-0.5 rounded"
                              title="Open WhatsApp chat"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                            </a>
                          </div>
                        ) : (
                          <span className="text-[12px] text-gt-muted">No phone on record</span>
                        )}
                      </div>
                    </td>

                    {/* Doctor & Room */}
                    <td className="py-3.5 px-3 align-middle">
                      <div className="text-[13px] font-medium text-gt-ink whitespace-nowrap">
                        {apt.doctor_name || "Assigned Doctor"}
                      </div>
                      {apt.room_number && (
                        <div className="text-[11px] text-gt-muted">{apt.room_number}</div>
                      )}
                    </td>

                    {/* Slot Time + Walk-in Tag */}
                    <td className="py-3.5 px-3 align-middle">
                      <div className="text-[12px] font-medium text-gt-muted tabular-nums whitespace-nowrap">
                        {apt.slot_time}
                      </div>
                      {apt.visit_type === "WALK_IN" && (
                        <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-gt-warn-bg text-gt-warn text-[10px] font-bold">
                          Walk-in
                        </span>
                      )}
                    </td>

                    {/* Status Chip */}
                    <td className="py-3.5 px-3 align-middle">
                      <AppointmentStatusChip
                        status={apt.status}
                        lateMinutes={apt.late_minutes}
                      />
                    </td>

                    {/* Desk Actions */}
                    <td className="py-3.5 px-3 align-middle text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        {(apt.status === "BOOKED" || apt.status === "CONFIRMED") && (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => onCheckIn(apt)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-gt-input bg-gt-primary hover:bg-gt-primary-deep text-white text-[12px] font-semibold transition-colors disabled:opacity-50 whitespace-nowrap"
                            >
                              <Check className="w-3.5 h-3.5" />
                              {actionLoading === apt.id ? "Saving..." : "Check in"}
                            </button>
                            {apt.late_minutes >= 15 && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => onMarkNoShow(apt)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-gt-input bg-gt-surface border border-gt-line hover:bg-gt-danger-bg hover:text-gt-danger text-gt-ink text-[12px] font-semibold transition-colors whitespace-nowrap"
                                title="Mark patient as no-show"
                              >
                                <UserX className="w-3.5 h-3.5" />
                                No-show
                              </button>
                            )}
                          </>
                        )}

                        {apt.status === "CHECKED_IN" && (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => onCallNext(apt.doctor_id)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-gt-input bg-gt-primary hover:bg-gt-primary-deep text-white text-[12px] font-semibold transition-colors disabled:opacity-50 whitespace-nowrap"
                              title={`Call next waiting patient for ${apt.doctor_name}`}
                            >
                              <Megaphone className="w-3.5 h-3.5" />
                              Call next
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => onDefer(apt)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-gt-input bg-gt-surface border border-gt-line hover:bg-gt-surface-low text-gt-ink text-[12px] font-semibold transition-colors whitespace-nowrap"
                            >
                              <Clock className="w-3.5 h-3.5" />
                              Defer
                            </button>
                          </>
                        )}

                        {apt.status === "CALLED" && (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => onMarkArrived(apt)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-gt-input bg-gt-surface border border-gt-line hover:bg-gt-success-bg hover:text-gt-success text-gt-ink text-[12px] font-semibold transition-colors whitespace-nowrap"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Mark arrived
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => onDefer(apt)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-gt-input bg-gt-surface border border-gt-line hover:bg-gt-surface-low text-gt-ink text-[12px] font-semibold transition-colors whitespace-nowrap"
                            >
                              Defer
                            </button>
                          </>
                        )}

                        {apt.status === "IN_CONSULTATION" && (
                          <span className="px-2.5 py-1 rounded-gt-input bg-gt-progress-bg text-gt-progress text-[12px] font-semibold whitespace-nowrap">
                            With Doctor
                          </span>
                        )}

                        <Link
                          href={`/ticket/${apt.appointment_number}`}
                          target="_blank"
                          className="p-1.5 rounded-lg border border-gt-line text-gt-muted hover:text-gt-primary hover:bg-gt-surface-low transition-colors"
                          title="Open live patient digital ticket"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </Link>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Footer Row */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-3 mt-2 border-t border-gt-line/60 text-[12px] text-gt-muted tabular-nums">
        <span>
          Showing {filtered.length} of {appointments.length} today&apos;s records
        </span>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() =>
              setViewMode((prev) => (prev === "COMPLETED" ? "ACTIVE" : "COMPLETED"))
            }
            className="text-gt-primary font-semibold hover:underline"
          >
            {viewMode === "COMPLETED"
              ? "Back to active queue"
              : `View completed (${completedCount})`}
          </button>
          <span className="text-gt-line">•</span>
          <button
            type="button"
            onClick={() => setViewMode((prev) => (prev === "ALL" ? "ACTIVE" : "ALL"))}
            className="text-gt-muted hover:text-gt-ink font-medium"
          >
            {viewMode === "ALL" ? "Active only" : "Show all statuses"}
          </button>
        </div>
      </div>
    </div>
  );
}
