"use client";

import {
  AlertTriangle,
  ArrowLeftRight,
  BellRing,
  CheckCircle2,
  Clock,
  Coffee,
  ExternalLink,
  Megaphone,
  PauseCircle,
  Play,
  Radio,
  Stethoscope,
  UserCheck,
  UserX,
  BookOpen,
} from "lucide-react";
import { AppointmentStatusChip } from "../StatusChip";

export interface KbPrepHint {
  doc_id: string;
  doc_title: string;
  doc_type: string;
  snippet: string;
}

export interface BoardPatientItem {
  id: string;
  appointment_number: string;
  queue_token: string;
  patient_name: string;
  customer_phone: string;
  masked_phone: string;
  slot_time: string;
  status: string;
  priority: "NORMAL" | "STAT" | string;
  visit_type: "WALK_IN" | "BOOKED" | string;
  symptoms: string;
  kb_prep_hints?: KbPrepHint[];
  elapsed_or_waited_minutes: number;
  late_minutes: number;
  arrival_grace_minutes?: number;
}

export interface DoctorColumnData {
  doctor: {
    id: string;
    name: string;
    specialty: string;
    room_number?: string | null;
    fee_pkr: number;
    is_on_break: boolean;
    break_reason?: string | null;
    break_elapsed_minutes?: number;
    walk_ins_paused?: boolean;
    on_duty_today: boolean;
    schedule_window?: string;
    cabin_state: "BREAK" | "IN_CABIN" | "CALLED" | "AVAILABLE" | "OFF_TODAY" | string;
    estimated_wait_per_patient: number;
  };
  now_serving: BoardPatientItem | null;
  called_patient: BoardPatientItem | null;
  waiting_queue: BoardPatientItem[];
  pending_arrivals: BoardPatientItem[];
  completed_count: number;
  next_slot: string | null;
}

function initials(name: string): string {
  const parts = name
    .replace(/^Dr\.?\s+/i, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "DR";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

const CABIN_BADGES: Record<string, { label: string; bg: string; text: string; dot: string }> = {
  IN_CABIN: { label: "In Cabin", bg: "bg-gt-progress-bg", text: "text-gt-progress", dot: "bg-gt-progress" },
  CALLED: { label: "Called", bg: "bg-gt-info-bg", text: "text-gt-info", dot: "bg-gt-info" },
  AVAILABLE: { label: "Available / Ready", bg: "bg-gt-success-bg", text: "text-gt-success", dot: "bg-gt-success" },
  BREAK: { label: "On Break", bg: "bg-gt-warn-bg", text: "text-gt-warn", dot: "bg-gt-warn" },
  OFF_TODAY: { label: "Off Today", bg: "bg-gt-neutral-bg", text: "text-gt-neutral", dot: "bg-gt-neutral" },
};

export default function DoctorCabinColumn({
  col,
  busyKey,
  searchQuery,
  onCallNext,
  onMarkArrived,
  onCheckIn,
  onDefer,
  onMarkNoShow,
  onResumeBreak,
  onOpenBreakModal,
  onToggleWalkIns,
  onOpenDelayModal,
  onPageDoctor,
  onOpenTransfer,
  onCompleteVisit,
}: {
  col: DoctorColumnData;
  busyKey: string | null;
  searchQuery: string;
  onCallNext: (doctorId: string, appointmentId?: string) => void;
  onMarkArrived: (appointmentId: string) => void;
  onCheckIn: (appointmentId: string) => void;
  onDefer: (appointmentId: string) => void;
  onMarkNoShow: (appointmentId: string) => void;
  onResumeBreak: (doctorId: string) => void;
  onOpenBreakModal: (doctorId: string, doctorName: string) => void;
  onToggleWalkIns: (doctorId: string, nextPaused: boolean) => void;
  onOpenDelayModal: (doctorId: string) => void;
  onPageDoctor: (doctorId: string) => void;
  onOpenTransfer: (appointmentId: string) => void;
  onCompleteVisit: (appointmentId: string, token: string) => void;
}) {
  const { doctor: d, now_serving, called_patient, waiting_queue, pending_arrivals } = col;
  const badge = CABIN_BADGES[d.cabin_state] || CABIN_BADGES.OFF_TODAY;
  const q = searchQuery.trim().toLowerCase();

  const matchesSearch = (item: BoardPatientItem | null): boolean => {
    if (!item || !q) return true;
    return (
      item.patient_name.toLowerCase().includes(q) ||
      item.queue_token.toLowerCase().includes(q) ||
      item.customer_phone.toLowerCase().includes(q) ||
      item.symptoms.toLowerCase().includes(q)
    );
  };

  const filteredWaiting = q ? waiting_queue.filter(matchesSearch) : waiting_queue;
  const filteredPending = q ? pending_arrivals.filter(matchesSearch) : pending_arrivals;
  const nextWaiting = waiting_queue[0] || null;

  return (
    <section className="bg-gt-surface border border-gt-line rounded-gt-card shadow-gt-card flex flex-col overflow-hidden">
      {/* Column Header */}
      <div className="p-4 border-b border-gt-line bg-gt-surface">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-full bg-gt-primary-50 border border-gt-primary/20 text-gt-primary flex items-center justify-center text-[13px] font-bold shrink-0">
              {initials(d.name)}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h2 className="text-[14px] font-bold text-gt-ink truncate">{d.name}</h2>
                {d.room_number && (
                  <span className="px-1.5 py-0.5 rounded bg-gt-surface-low border border-gt-line text-[10px] font-semibold text-gt-ink">
                    {d.room_number}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-gt-muted truncate">
                {d.specialty} {d.schedule_window ? `• ${d.schedule_window}` : ""}
              </p>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold shrink-0 ${badge.bg} ${badge.text}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${badge.dot}`} />
            {badge.label}
          </span>
        </div>

        <div className="flex items-center justify-between gap-2 mt-3 text-[11px] text-gt-muted tabular-nums">
          <span>
            Load: <strong className="text-gt-ink">{waiting_queue.length} waiting</strong> •{" "}
            <strong className="text-gt-ink">{now_serving ? 1 : 0} active</strong>
            {d.walk_ins_paused && (
              <span className="ml-1.5 px-1.5 py-0.5 rounded bg-gt-warn-bg text-gt-warn font-semibold">
                Walk-ins Paused
              </span>
            )}
          </span>
          <span>{col.next_slot ? `Next booked: ${col.next_slot}` : `${col.completed_count} done today`}</span>
        </div>
      </div>

      {/* Body */}
      <div className="p-3.5 space-y-3.5 flex-1 bg-gt-surface-low/50">
        {/* Break Alert Banner */}
        {d.is_on_break && (
          <div className="rounded-gt-input bg-gt-warn-bg border border-gt-warn/30 p-3 space-y-2">
            <div className="flex items-start gap-2">
              <Coffee className="w-4 h-4 text-gt-warn shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="text-[12px] font-bold text-gt-ink">Doctor On Brief Clinical Recess</p>
                <p className="text-[11px] text-gt-muted mt-0.5">
                  {d.break_reason || "Scheduled break"} • {d.break_elapsed_minutes ?? 0}m elapsed
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={busyKey === `break-${d.id}`}
              onClick={() => onResumeBreak(d.id)}
              className="w-full h-8 rounded-gt-input bg-gt-primary hover:bg-gt-primary-deep text-white text-[12px] font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60"
            >
              <Play className="w-3.5 h-3.5" />
              Resume Cabin Now
            </button>
          </div>
        )}

        {/* Now Serving in Cabin */}
        {now_serving && matchesSearch(now_serving) && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-gt-progress">
              <span className="flex items-center gap-1">
                <Stethoscope className="w-3 h-3" /> Now Serving in Cabin
              </span>
              <span className="tabular-nums">Started {now_serving.elapsed_or_waited_minutes}m ago</span>
            </div>
            <div className="rounded-gt-input bg-gt-surface border-2 border-gt-progress/40 p-3 shadow-xs space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="px-2 py-1 rounded-md bg-gt-progress-bg border border-gt-progress/20 text-gt-progress text-[12px] font-bold tabular-nums shrink-0">
                    {now_serving.queue_token}
                  </div>
                  <div className="min-w-0">
                    <p className="text-[13px] font-bold text-gt-ink truncate">{now_serving.patient_name}</p>
                    <p className="text-[11px] text-gt-muted truncate">
                      {now_serving.slot_time} • {now_serving.symptoms || "OPD Consultation"}
                    </p>
                  </div>
                </div>
                {now_serving.customer_phone && (
                  <a
                    href={`https://wa.me/${now_serving.customer_phone.replace(/\D/g, "")}`}
                    target="_blank"
                    rel="noreferrer"
                    className="p-1.5 rounded border border-gt-line text-gt-muted hover:text-gt-primary hover:border-gt-primary transition-colors shrink-0"
                    title="Open WhatsApp chat"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </div>

              {now_serving.kb_prep_hints && now_serving.kb_prep_hints.length > 0 && (
                <div className="rounded bg-gt-primary-50/70 border border-gt-primary/15 px-2.5 py-1.5 text-[11px] text-gt-primary-deep flex items-start gap-1.5">
                  <BookOpen className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span title={now_serving.kb_prep_hints[0].snippet}>
                    <strong>KB ({now_serving.kb_prep_hints[0].doc_title}):</strong>{" "}
                    {now_serving.kb_prep_hints[0].snippet}
                  </span>
                </div>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={busyKey === `complete-${now_serving.id}`}
                  onClick={() => onCompleteVisit(now_serving.id, now_serving.queue_token)}
                  className="flex-1 h-8 rounded-gt-input bg-gt-primary hover:bg-gt-primary-deep text-white text-[12px] font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  End Visit &amp; Discharge
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Called to Cabin (Walking) */}
        {called_patient && matchesSearch(called_patient) && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-gt-info">
              <span className="flex items-center gap-1">
                <Radio className="w-3 h-3" /> Called to Cabin (Walking)
              </span>
              <span className="tabular-nums">Called {called_patient.elapsed_or_waited_minutes}m ago</span>
            </div>
            <div className="rounded-gt-input bg-gt-surface border border-gt-info/40 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="px-2 py-0.5 rounded bg-gt-info-bg text-gt-info text-[12px] font-bold tabular-nums shrink-0">
                    {called_patient.queue_token}
                  </span>
                  <div className="min-w-0">
                    <p className="text-[13px] font-bold text-gt-ink truncate">{called_patient.patient_name}</p>
                    <p className="text-[11px] text-gt-muted truncate">
                      {called_patient.slot_time} • {called_patient.symptoms || "Walk-in / OPD"}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busyKey === `arrived-${called_patient.id}`}
                  onClick={() => onMarkArrived(called_patient.id)}
                  className="h-7 px-2.5 rounded bg-gt-success-bg text-gt-success hover:bg-gt-success hover:text-white text-[11px] font-semibold flex items-center gap-1 transition-colors shrink-0 disabled:opacity-60"
                >
                  <UserCheck className="w-3.5 h-3.5" />
                  Arrived
                </button>
              </div>

              <div className="flex items-center justify-between gap-1.5 pt-1 border-t border-gt-line">
                <button
                  type="button"
                  disabled={busyKey === `defer-${called_patient.id}`}
                  onClick={() => onDefer(called_patient.id)}
                  className="h-6 px-2 rounded bg-gt-surface-low hover:bg-gt-line/40 text-gt-ink text-[11px] font-medium"
                >
                  Defer
                </button>
                <button
                  type="button"
                  onClick={() => onOpenTransfer(called_patient.id)}
                  className="h-6 px-2 rounded bg-gt-surface-low hover:bg-gt-line/40 text-gt-ink text-[11px] font-medium flex items-center gap-1"
                >
                  <ArrowLeftRight className="w-3 h-3" />
                  Transfer
                </button>
                <button
                  type="button"
                  disabled={busyKey === `noshow-${called_patient.id}`}
                  onClick={() => onMarkNoShow(called_patient.id)}
                  className="h-6 px-2 rounded bg-gt-danger-bg text-gt-danger hover:bg-gt-danger hover:text-white text-[11px] font-medium flex items-center gap-1"
                >
                  <UserX className="w-3 h-3" />
                  No-show
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Cabin Ready & Vacant CTA */}
        {!d.is_on_break && !now_serving && !called_patient && (
          <div className="rounded-gt-input bg-gt-surface border border-dashed border-gt-primary/40 p-3.5 text-center space-y-2">
            <div className="w-8 h-8 rounded-full bg-gt-success-bg text-gt-success flex items-center justify-center mx-auto">
              <Stethoscope className="w-4 h-4" />
            </div>
            <div>
              <p className="text-[12px] font-bold text-gt-ink">Cabin Ready for Next Patient</p>
              <p className="text-[11px] text-gt-muted">
                {nextWaiting
                  ? `Next in queue: ${nextWaiting.queue_token} (${nextWaiting.patient_name})`
                  : "No checked-in patients currently waiting"}
              </p>
            </div>
            {nextWaiting && (
              <button
                type="button"
                disabled={busyKey === `call-${d.id}`}
                onClick={() => onCallNext(d.id)}
                className="w-full h-8 rounded-gt-input bg-gt-primary hover:bg-gt-primary-deep text-white text-[12px] font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60"
              >
                <Megaphone className="w-3.5 h-3.5" />
                Call Patient ({nextWaiting.queue_token}) {d.room_number ? `→ ${d.room_number}` : ""}
              </button>
            )}
          </div>
        )}

        {/* Waiting Lounge Queue */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-gt-muted">
            <span>In Lounge Waiting ({filteredWaiting.length})</span>
            {filteredWaiting.length > 0 && (
              <span className="tabular-nums">
                Est. ~{d.estimated_wait_per_patient}m/pt
              </span>
            )}
          </div>

          {filteredWaiting.length === 0 ? (
            <div className="rounded-gt-input bg-gt-surface border border-gt-line p-3 text-[12px] text-gt-muted text-center">
              No checked-in patients waiting.
            </div>
          ) : (
            <div className="space-y-2">
              {filteredWaiting.map((item) => {
                const isHighWait = item.elapsed_or_waited_minutes >= 20;
                const isStat = item.priority === "STAT";
                return (
                  <div
                    key={item.id}
                    className={`rounded-gt-input bg-gt-surface border p-2.5 space-y-1.5 ${
                      isStat
                        ? "border-gt-danger/50 bg-gt-danger-bg/20"
                        : isHighWait
                        ? "border-gt-warn/50"
                        : "border-gt-line"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-bold tabular-nums shrink-0 ${
                            isStat
                              ? "bg-gt-danger-bg text-gt-danger"
                              : "bg-gt-surface-low border border-gt-line text-gt-ink"
                          }`}
                        >
                          {item.queue_token}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-[12px] font-bold text-gt-ink truncate">
                              {item.patient_name}
                            </span>
                            {isStat && (
                              <span className="px-1.5 py-0.5 rounded bg-gt-danger text-white text-[9px] font-bold uppercase">
                                STAT
                              </span>
                            )}
                            {item.visit_type === "WALK_IN" && (
                              <span className="px-1.5 py-0.5 rounded bg-gt-warn-bg text-gt-warn text-[9px] font-bold uppercase">
                                Walk-in
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-gt-muted truncate">
                            {item.slot_time} • Waited {item.elapsed_or_waited_minutes}m • {item.symptoms || "OPD"}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {!now_serving && !called_patient && !d.is_on_break && (
                          <button
                            type="button"
                            disabled={busyKey === `call-${d.id}-${item.id}`}
                            onClick={() => onCallNext(d.id, item.id)}
                            className="h-7 px-2 rounded bg-gt-primary-50 text-gt-primary hover:bg-gt-primary hover:text-white text-[11px] font-semibold transition-colors"
                          >
                            Call
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onOpenTransfer(item.id)}
                          className="h-7 px-1.5 rounded bg-gt-surface-low text-gt-muted hover:text-gt-ink text-[11px]"
                          title="Transfer to another doctor"
                        >
                          <ArrowLeftRight className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={busyKey === `defer-${item.id}`}
                          onClick={() => onDefer(item.id)}
                          className="h-7 px-2 rounded bg-gt-surface-low text-gt-ink hover:bg-gt-line/40 text-[11px] font-medium"
                        >
                          Defer
                        </button>
                      </div>
                    </div>

                    {item.kb_prep_hints && item.kb_prep_hints.length > 0 && (
                      <div className="rounded bg-gt-info-bg/50 px-2 py-1 text-[10px] text-gt-info flex items-center gap-1 truncate">
                        <BookOpen className="w-3 h-3 shrink-0" />
                        <span className="truncate" title={item.kb_prep_hints[0].snippet}>
                          KB: {item.kb_prep_hints[0].snippet}
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Pending Booked Arrivals */}
        {filteredPending.length > 0 && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-gt-muted">
              <span>Upcoming Booked ({filteredPending.length})</span>
              <span>Check-in desk</span>
            </div>
            <div className="space-y-1.5">
              {filteredPending.slice(0, 4).map((item) => (
                <div
                  key={item.id}
                  className="rounded-gt-input bg-gt-surface border border-gt-line px-2.5 py-2 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-bold text-gt-ink tabular-nums">{item.queue_token}</span>
                      <span className="text-[12px] font-semibold text-gt-ink truncate">{item.patient_name}</span>
                      <AppointmentStatusChip status={item.status} lateMinutes={item.late_minutes} />
                    </div>
                    <p className="text-[11px] text-gt-muted truncate">
                      {item.slot_time} • {item.masked_phone || "No phone"}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={busyKey === `checkin-${item.id}`}
                      onClick={() => onCheckIn(item.id)}
                      className="h-7 px-2 rounded bg-gt-primary text-white hover:bg-gt-primary-deep text-[11px] font-semibold"
                    >
                      Check in
                    </button>
                    {item.late_minutes >= (item.arrival_grace_minutes || 15) && (
                      <button
                        type="button"
                        disabled={busyKey === `noshow-${item.id}`}
                        onClick={() => onMarkNoShow(item.id)}
                        className="h-7 px-1.5 rounded bg-gt-danger-bg text-gt-danger hover:bg-gt-danger hover:text-white text-[11px]"
                        title="Mark late patient No-Show"
                      >
                        <AlertTriangle className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {filteredPending.length > 4 && (
                <p className="text-[11px] text-gt-muted text-center">
                  +{filteredPending.length - 4} more booked today
                </p>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Column Footer Actions */}
      <div className="px-3.5 py-2.5 border-t border-gt-line bg-gt-surface flex items-center justify-between gap-1.5 flex-wrap">
        <button
          type="button"
          onClick={() => onOpenDelayModal(d.id)}
          className="text-[11px] font-semibold text-gt-warn hover:underline flex items-center gap-1"
        >
          <Clock className="w-3.5 h-3.5" />
          Broadcast Delay
        </button>
        <button
          type="button"
          disabled={busyKey === `page-${d.id}`}
          onClick={() => onPageDoctor(d.id)}
          className="text-[11px] font-semibold text-gt-muted hover:text-gt-ink flex items-center gap-1"
        >
          <BellRing className="w-3.5 h-3.5" />
          Page
        </button>
        <button
          type="button"
          disabled={busyKey === `walkins-${d.id}`}
          onClick={() => onToggleWalkIns(d.id, !d.walk_ins_paused)}
          className={`text-[11px] font-semibold flex items-center gap-1 ${
            d.walk_ins_paused ? "text-gt-success" : "text-gt-muted hover:text-gt-ink"
          }`}
        >
          <PauseCircle className="w-3.5 h-3.5" />
          {d.walk_ins_paused ? "Resume Walk-ins" : "Pause Walk-ins"}
        </button>
        <button
          type="button"
          onClick={() => (d.is_on_break ? onResumeBreak(d.id) : onOpenBreakModal(d.id, d.name))}
          className="text-[11px] font-semibold text-gt-muted hover:text-gt-ink flex items-center gap-1"
        >
          <Coffee className="w-3.5 h-3.5" />
          {d.is_on_break ? "Resume" : "Break"}
        </button>
      </div>
    </section>
  );
}
