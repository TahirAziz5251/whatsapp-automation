"use client";

import { useState } from "react";
import Link from "next/link";
import {
  BookOpen,
  CalendarClock,
  CheckCircle2,
  Eye,
  EyeOff,
  History,
  MessageSquare,
  UserCheck,
  XCircle,
} from "lucide-react";
import { AppointmentStatusChip } from "../StatusChip";

export interface ScheduleAuditItem {
  id: string;
  action: string;
  title: string;
  subtitle: string;
  created_at?: string | null;
  minutes_ago: number;
}

export interface ScheduleAppointmentItem {
  id: string;
  appointment_number: string;
  queue_token: string;
  patient_name: string;
  customer_phone: string;
  masked_phone: string;
  doctor_id: string;
  doctor_name: string;
  specialty: string;
  room_number?: string | null;
  branch_id?: string | null;
  appointment_date: string;
  slot_time: string;
  status: string;
  priority: "NORMAL" | "STAT" | string;
  visit_type: "WALK_IN" | "BOOKED" | string;
  booking_source: string;
  symptoms: string;
  kb_prep_hints?: Array<{ doc_id: string; doc_title: string; doc_type: string; snippet: string }>;
  reminder_24h_sent: boolean;
  reminder_24h_sent_at?: string | null;
  reminder_30m_sent: boolean;
  reminder_30m_sent_at?: string | null;
  waited_minutes: number;
  late_minutes: number;
  arrival_grace_minutes?: number;
  conversation_id?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  audit_history: ScheduleAuditItem[];
}

function formatIsoShort(iso?: string | null): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso.slice(0, 16);
  }
}

export default function AppointmentDetailsPanel({
  appointment,
  busyKey,
  onCheckIn,
  onOpenReschedule,
  onOpenCancel,
}: {
  appointment: ScheduleAppointmentItem | null;
  busyKey: string | null;
  onCheckIn: (appointmentId: string) => void;
  onOpenReschedule: (appointment: ScheduleAppointmentItem) => void;
  onOpenCancel: (appointment: ScheduleAppointmentItem) => void;
}) {
  const [revealPhone, setRevealPhone] = useState(false);

  if (!appointment) {
    return (
      <aside className="bg-gt-surface border border-gt-line rounded-gt-card p-6 shadow-gt-card text-center space-y-2">
        <p className="text-[11px] font-bold uppercase tracking-wider text-gt-muted">
          Appointment Details
        </p>
        <p className="text-[14px] font-semibold text-gt-ink">No appointment selected</p>
        <p className="text-[12px] text-gt-muted">
          Select an appointment block from the schedule grid or click an open slot to book.
        </p>
      </aside>
    );
  }

  const canCheckIn = appointment.status === "BOOKED" || appointment.status === "CONFIRMED";
  const canModify =
    appointment.status !== "COMPLETED" &&
    appointment.status !== "CANCELLED" &&
    appointment.status !== "IN_CONSULTATION";
  const canCancel = appointment.status !== "COMPLETED" && appointment.status !== "CANCELLED";

  const cleanWaDigits = (appointment.customer_phone || "").replace(/\D/g, "");

  return (
    <aside className="bg-gt-surface border border-gt-line rounded-gt-card shadow-gt-card p-5 space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-gt-muted">
            Appointment Details
          </p>
          <h2 className="text-[18px] font-bold text-gt-ink mt-1">{appointment.patient_name}</h2>
          <p className="text-[12px] text-gt-muted mt-0.5">
            {appointment.doctor_name} • {appointment.slot_time}
            {appointment.room_number ? ` • ${appointment.room_number}` : ""}
          </p>
        </div>
        <AppointmentStatusChip status={appointment.status} lateMinutes={appointment.late_minutes} />
      </div>

      {/* Core Metadata */}
      <div className="space-y-3 pt-2 border-t border-gt-line text-[12px]">
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-gt-muted">Phone</p>
            <p className="font-semibold text-gt-ink tabular-nums mt-0.5">
              {revealPhone
                ? appointment.customer_phone || "Not recorded"
                : appointment.masked_phone || "Not recorded"}
            </p>
          </div>
          {appointment.customer_phone && (
            <button
              type="button"
              onClick={() => setRevealPhone((v) => !v)}
              className="text-[11px] font-semibold text-gt-primary hover:underline flex items-center gap-1"
            >
              {revealPhone ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {revealPhone ? "hide" : "reveal"}
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-gt-muted">Source</p>
            <p className="font-semibold text-gt-ink mt-0.5">{appointment.booking_source}</p>
          </div>
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-gt-muted">Booking / Token</p>
            <p className="font-semibold text-gt-ink tabular-nums mt-0.5">
              {appointment.appointment_number} ({appointment.queue_token})
            </p>
          </div>
        </div>

        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-gt-muted">
            Reason / Symptoms
          </p>
          <div className="mt-1 rounded-gt-input bg-gt-surface-low border border-gt-line px-3 py-2 text-[12px] text-gt-ink">
            {appointment.symptoms || "General OPD Consultation"}
          </div>
        </div>

        {appointment.kb_prep_hints && appointment.kb_prep_hints.length > 0 && (
          <div className="rounded-gt-input bg-gt-primary-50/70 border border-gt-primary/20 p-2.5 text-[11px] text-gt-primary-deep space-y-1">
            <div className="font-bold flex items-center gap-1">
              <BookOpen className="w-3.5 h-3.5" />
              KB Guidance ({appointment.kb_prep_hints[0].doc_title})
            </div>
            <p>{appointment.kb_prep_hints[0].snippet}</p>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 pt-1">
          <span className="text-[11px] text-gt-muted font-medium">WhatsApp Reminders</span>
          <div className="flex items-center gap-1.5 text-[11px] font-semibold">
            <span
              className={`px-2 py-0.5 rounded-full ${
                appointment.reminder_24h_sent
                  ? "bg-gt-success-bg text-gt-success"
                  : "bg-gt-neutral-bg text-gt-neutral"
              }`}
              title={formatIsoShort(appointment.reminder_24h_sent_at)}
            >
              24h: {appointment.reminder_24h_sent ? "Sent" : "Pending"}
            </span>
            <span
              className={`px-2 py-0.5 rounded-full ${
                appointment.reminder_30m_sent
                  ? "bg-gt-success-bg text-gt-success"
                  : "bg-gt-neutral-bg text-gt-neutral"
              }`}
              title={formatIsoShort(appointment.reminder_30m_sent_at)}
            >
              30m: {appointment.reminder_30m_sent ? "Sent" : "Pending"}
            </span>
          </div>
        </div>
      </div>

      {/* Primary Action Stack */}
      <div className="space-y-2 pt-2 border-t border-gt-line">
        {canCheckIn && (
          <button
            type="button"
            disabled={busyKey === `checkin-${appointment.id}`}
            onClick={() => onCheckIn(appointment.id)}
            className="w-full h-10 rounded-gt-input bg-gt-primary hover:bg-gt-primary-deep text-white text-[13px] font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
          >
            <UserCheck className="w-4 h-4" />
            Check in
          </button>
        )}

        {canModify && (
          <button
            type="button"
            onClick={() => onOpenReschedule(appointment)}
            className="w-full h-10 rounded-gt-input bg-gt-surface border border-gt-line hover:bg-gt-surface-low text-gt-ink text-[13px] font-semibold flex items-center justify-center gap-2 transition-colors"
          >
            <CalendarClock className="w-4 h-4 text-gt-muted" />
            Reschedule
          </button>
        )}

        {cleanWaDigits && (
          <div className="grid grid-cols-2 gap-2">
            <a
              href={`https://wa.me/${cleanWaDigits}`}
              target="_blank"
              rel="noreferrer"
              className="h-10 rounded-gt-input bg-gt-surface border border-gt-line hover:bg-gt-surface-low text-gt-ink text-[12px] font-semibold flex items-center justify-center gap-1.5"
            >
              <MessageSquare className="w-3.5 h-3.5 text-gt-primary" />
              WhatsApp
            </a>
            <Link
              href={
                appointment.conversation_id
                  ? `/reception/inbox?conversation=${appointment.conversation_id}`
                  : "/reception/inbox"
              }
              className="h-10 rounded-gt-input bg-gt-surface border border-gt-line hover:bg-gt-surface-low text-gt-ink text-[12px] font-semibold flex items-center justify-center gap-1.5"
            >
              Inbox Thread
            </Link>
          </div>
        )}

        {canCancel && (
          <button
            type="button"
            onClick={() => onOpenCancel(appointment)}
            className="w-full h-10 rounded-gt-input bg-gt-surface border border-gt-danger/40 hover:bg-gt-danger-bg text-gt-danger text-[13px] font-semibold flex items-center justify-center gap-2 transition-colors"
          >
            <XCircle className="w-4 h-4" />
            Cancel appointment
          </button>
        )}
      </div>

      {/* Real Audit History */}
      <div className="pt-3 border-t border-gt-line space-y-2 text-[11px]">
        <div className="flex items-center gap-1.5 font-bold uppercase tracking-wider text-gt-muted">
          <History className="w-3.5 h-3.5" />
          Audit History
        </div>
        <div className="text-gt-muted space-y-1">
          <p className="flex items-center gap-1">
            <CheckCircle2 className="w-3 h-3 text-gt-primary shrink-0" />
            Created: <strong className="text-gt-ink">{formatIsoShort(appointment.created_at)}</strong>
          </p>
          {appointment.audit_history && appointment.audit_history.length > 0 ? (
            appointment.audit_history.slice(0, 4).map((ev) => (
              <p key={ev.id} className="text-gt-muted pl-4">
                • <strong className="text-gt-ink">{ev.title}</strong> ({formatIsoShort(ev.created_at)})
              </p>
            ))
          ) : (
            <p className="text-gt-muted pl-4">No post-booking status mutations logged yet.</p>
          )}
        </div>
      </div>
    </aside>
  );
}
