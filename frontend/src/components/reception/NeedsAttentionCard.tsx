"use client";

import { AlertTriangle, MessageCircle } from "lucide-react";
import Link from "next/link";
import type { DashboardSummary } from "@/context/BranchContext";

const BAR_CLASS: Record<string, string> = {
  info: "bg-gt-badge-blue",
  warn: "bg-gt-badge-amber",
  danger: "bg-gt-badge-red",
  progress: "bg-gt-progress",
};

const BTN_CLASS: Record<string, string> = {
  info: "text-gt-info hover:bg-gt-info-bg",
  warn: "text-gt-warn hover:bg-gt-warn-bg",
  danger: "text-gt-danger hover:bg-gt-danger-bg",
  progress: "text-gt-progress hover:bg-gt-progress-bg",
};

export default function NeedsAttentionCard({
  alerts,
  actionLoading,
  onResumeAi,
  onMarkNoShow,
  onOpenDelayModal,
}: {
  alerts: DashboardSummary["needs_attention"];
  actionLoading: string | null;
  onResumeAi: (conversationId: string, label: string) => void;
  onMarkNoShow: (appointmentId: string) => void;
  onOpenDelayModal: (doctorId?: string) => void;
}) {
  return (
    <div
      id="needs-attention-panel"
      className="bg-gt-surface rounded-gt-card border border-gt-line p-4 sm:p-5"
    >
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <AlertTriangle className="w-5 h-5 text-gt-badge-amber" strokeWidth={1.7} />
          <h2 className="text-[16px] font-bold text-gt-ink tracking-[-0.01em]">
            Needs attention
          </h2>
        </div>
        <span
          className={`px-2 py-0.5 rounded-full text-[11px] font-bold tabular-nums ${
            alerts.length > 0
              ? "bg-gt-warn-bg text-gt-warn"
              : "bg-gt-success-bg text-gt-success"
          }`}
        >
          {alerts.length} {alerts.length === 1 ? "Alert" : "Alerts"}
        </span>
      </div>

      {alerts.length === 0 ? (
        <div className="p-3 rounded-lg bg-gt-surface-low border border-gt-line text-[12px] text-gt-muted">
          All queues, handoffs, and WhatsApp reminders are clear right now.
        </div>
      ) : (
        <div className="space-y-2.5">
          {alerts.map((item) => {
            const bar = BAR_CLASS[item.severity] || BAR_CLASS.info;
            const btn = BTN_CLASS[item.severity] || BTN_CLASS.info;
            const cleanPhone = (item.patient_phone || "").replace(/\D/g, "");

            return (
              <div
                key={item.id}
                className="relative pl-3.5 pr-2.5 py-2.5 rounded-lg bg-gt-surface-low border border-gt-line/60 flex items-start justify-between gap-2"
              >
                <div
                  className={`absolute left-0 top-1.5 bottom-1.5 w-1 rounded-full ${bar}`}
                />
                <div className="flex flex-col min-w-0 pr-1">
                  <span className="text-[13px] font-semibold text-gt-ink truncate leading-tight">
                    {item.title}
                  </span>
                  <span className="text-[12px] text-gt-muted truncate mt-0.5">
                    {item.subtitle}
                  </span>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {item.type === "HANDOFF" && item.conversation_id && (
                    <button
                      type="button"
                      disabled={actionLoading === `resume-${item.conversation_id}`}
                      onClick={() => onResumeAi(item.conversation_id!, item.subtitle)}
                      className={`px-2 py-1 rounded bg-gt-surface border border-gt-line text-[11px] font-semibold transition-colors ${btn}`}
                    >
                      {actionLoading === `resume-${item.conversation_id}`
                        ? "Resuming..."
                        : "Resume AI"}
                    </button>
                  )}

                  {item.type === "LATE_ARRIVAL" && item.appointment_id && (
                    <button
                      type="button"
                      disabled={actionLoading === item.appointment_id}
                      onClick={() => onMarkNoShow(item.appointment_id!)}
                      className={`px-2 py-1 rounded bg-gt-surface border border-gt-line text-[11px] font-semibold transition-colors ${btn}`}
                    >
                      No-show
                    </button>
                  )}

                  {item.type === "DOCTOR_BREAK" && (
                    <button
                      type="button"
                      onClick={() => onOpenDelayModal(item.doctor_id)}
                      className={`px-2 py-1 rounded bg-gt-surface border border-gt-line text-[11px] font-semibold transition-colors ${btn}`}
                    >
                      Broadcast
                    </button>
                  )}

                  {item.type === "DOCTOR_LATE" && (
                    <Link
                      href="/reception/doctors"
                      className={`px-2 py-1 rounded bg-gt-surface border border-gt-line text-[11px] font-semibold transition-colors ${btn}`}
                    >
                      Manage
                    </Link>
                  )}

                  {cleanPhone && (
                    <a
                      href={`https://wa.me/${cleanPhone}`}
                      target="_blank"
                      rel="noreferrer"
                      className="p-1.5 rounded bg-gt-surface border border-gt-line text-gt-primary hover:bg-gt-primary-50"
                      title={`Chat on WhatsApp (+${cleanPhone})`}
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
