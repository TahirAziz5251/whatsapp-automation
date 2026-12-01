"use client";

import { BookOpen, Bell, Megaphone, PlayCircle, Radio, Volume2, VolumeX } from "lucide-react";

export interface QueueAuditEventItem {
  id: string;
  action: string;
  title: string;
  subtitle: string;
  created_at?: string | null;
  minutes_ago: number;
}

export interface QueueKbPolicy {
  arrival_minutes: number;
  cancellation_window_hours: number;
  emergency_number: string;
  active_documents: Array<{ id: number; title: string; doc_type: string; version: string }>;
}

export default function AnnouncementsChimeCard({
  events,
  kbPolicy,
  chimeEnabled,
  sseConnected,
  onToggleChime,
  onTestChime,
}: {
  events: QueueAuditEventItem[];
  kbPolicy?: QueueKbPolicy | null;
  chimeEnabled: boolean;
  sseConnected: boolean;
  onToggleChime: () => void;
  onTestChime: () => void;
}) {
  return (
    <div className="bg-gt-surface border border-gt-line rounded-gt-card shadow-gt-card flex flex-col">
      <div className="px-4 py-3 border-b border-gt-line flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-gt-primary-50 text-gt-primary flex items-center justify-center shrink-0">
            <Radio className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-[14px] font-bold text-gt-ink truncate">
              Live Queue &amp; Chime Announcements Feed
            </h3>
            <p className="text-[11px] text-gt-muted truncate">
              Real-time PostgreSQL audit stream + browser Web Audio chime
            </p>
          </div>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold shrink-0 ${
            sseConnected ? "bg-gt-success-bg text-gt-success" : "bg-gt-warn-bg text-gt-warn"
          }`}
        >
          <span className={`w-1.5 h-1.5 rounded-full ${sseConnected ? "bg-gt-success" : "bg-gt-warn"}`} />
          {sseConnected ? "SSE Sync Live" : "Reconnecting"}
        </span>
      </div>

      <div className="p-4 space-y-2.5 flex-1 max-h-[260px] overflow-y-auto">
        {events.length === 0 ? (
          <div className="p-4 rounded-gt-input bg-gt-surface-low text-[12px] text-gt-muted text-center">
            No queue announcement events recorded yet today. Call or check in a patient to see live updates.
          </div>
        ) : (
          events.slice(0, 8).map((ev) => {
            const isDelayOrBreak = ev.action === "DELAY_BROADCASTED" || ev.action === "DOCTOR_BREAK_TOGGLED";
            const isCall = ev.action === "PATIENT_CALLED" || ev.action === "DOCTOR_PAGED";
            return (
              <div
                key={ev.id}
                className="flex items-start justify-between gap-3 p-2.5 rounded-gt-input bg-gt-surface-low/80 border border-gt-line"
              >
                <div className="flex items-start gap-2.5 min-w-0">
                  <div
                    className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                      isDelayOrBreak
                        ? "bg-gt-warn-bg text-gt-warn"
                        : isCall
                        ? "bg-gt-info-bg text-gt-info"
                        : "bg-gt-success-bg text-gt-success"
                    }`}
                  >
                    {isDelayOrBreak ? (
                      <Bell className="w-3.5 h-3.5" />
                    ) : (
                      <Megaphone className="w-3.5 h-3.5" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-[12px] font-semibold text-gt-ink truncate">{ev.title}</p>
                    {ev.subtitle && <p className="text-[11px] text-gt-muted truncate">{ev.subtitle}</p>}
                  </div>
                </div>
                <span className="text-[11px] text-gt-muted tabular-nums shrink-0">
                  {ev.minutes_ago === 0 ? "Just now" : `${ev.minutes_ago}m ago`}
                </span>
              </div>
            );
          })
        )}
      </div>

      <div className="px-4 py-2.5 border-t border-gt-line bg-gt-surface-low/60 flex items-center justify-between gap-3 flex-wrap text-[11px]">
        <div className="flex items-center gap-2 text-gt-muted min-w-0">
          <BookOpen className="w-3.5 h-3.5 text-gt-primary shrink-0" />
          <span className="truncate">
            KB Policy: Arrive <strong>{kbPolicy?.arrival_minutes ?? 15}m</strong> early • Cancel{" "}
            <strong>{kbPolicy?.cancellation_window_hours ?? 2}h</strong> prior • Emergency{" "}
            <strong>{kbPolicy?.emergency_number ?? "1122"}</strong> (
            {kbPolicy?.active_documents?.length ?? 0} active KB docs)
          </span>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onToggleChime}
            className="font-semibold text-gt-ink hover:text-gt-primary flex items-center gap-1"
          >
            {chimeEnabled ? <Volume2 className="w-3.5 h-3.5 text-gt-primary" /> : <VolumeX className="w-3.5 h-3.5 text-gt-muted" />}
            {chimeEnabled ? "Chime On" : "Muted"}
          </button>
          <button
            type="button"
            onClick={onTestChime}
            className="font-semibold text-gt-primary hover:text-gt-primary-deep flex items-center gap-1"
          >
            <PlayCircle className="w-3.5 h-3.5" />
            Test Browser Chime
          </button>
        </div>
      </div>
    </div>
  );
}
