"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CalendarPlus,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  MessageSquare,
  RotateCcw,
  Send,
  Sparkles,
  XCircle,
} from "lucide-react";
import { FollowUpItem, FollowUpKbTemplate } from "./FollowUpTypes";

export default function FollowUpDetailDrawer({
  item,
  kbTemplates,
  privacyNotice,
  revealingPhone,
  sendingWhatsapp,
  updatingStatus,
  openingInbox,
  onRevealPhone,
  onSendWhatsapp,
  onUpdateStatus,
  onBookFollowUp,
  onOpenInbox,
}: {
  item: FollowUpItem | null;
  kbTemplates: FollowUpKbTemplate[];
  privacyNotice: string;
  revealingPhone: boolean;
  sendingWhatsapp: boolean;
  updatingStatus: boolean;
  openingInbox: boolean;
  onRevealPhone: (contactId: string) => Promise<string | null>;
  onSendWhatsapp: (itemId: string, message: string) => Promise<void>;
  onUpdateStatus: (
    itemId: string,
    status: "PENDING" | "CONTACTED" | "COMPLETED" | "DISMISSED",
    note?: string
  ) => Promise<void>;
  onBookFollowUp: (item: FollowUpItem) => void;
  onOpenInbox: (item: FollowUpItem) => Promise<void>;
}) {
  const [revealedPhone, setRevealedPhone] = useState<string | null>(null);
  const [messageDraft, setMessageDraft] = useState("");
  const [resolutionNote, setResolutionNote] = useState("");

  useEffect(() => {
    setRevealedPhone(null);
    setResolutionNote(item?.resolution_note || "");
    if (!item) {
      setMessageDraft("");
      return;
    }
    const preferred =
      kbTemplates.find((t) => t.category === item.category) || kbTemplates[0] || null;
    setMessageDraft(preferred ? preferred.text : "");
  }, [item?.id, item?.category, item?.resolution_note, kbTemplates]);

  if (!item) {
    return (
      <aside
        className="xl:col-span-4 bg-gt-surface border border-gt-line rounded-gt-card shadow-gt-card p-6 sticky top-[118px]"
        aria-label="Follow-up detail drawer"
      >
        <div className="flex items-center justify-between pb-3 border-b border-gt-line">
          <h2 className="text-[16px] font-bold text-gt-ink">Follow-up workspace</h2>
          <span className="px-2 py-0.5 rounded bg-gt-surface-low text-gt-muted text-[10px] font-bold uppercase tracking-wider">
            Front Desk
          </span>
        </div>
        <p className="text-[13px] text-gt-muted py-12 text-center">
          Select a follow-up item on the left to send KB-grounded WhatsApp outreach, book a return visit, or resolve the task.
        </p>
      </aside>
    );
  }

  const initial = (item.patient_name || "P").trim().charAt(0).toUpperCase() || "P";
  const isOptedOut = item.consent?.code === "OPTED_OUT";
  const isDone = item.status === "COMPLETED" || item.status === "DISMISSED";

  const handleRevealToggle = async () => {
    if (revealedPhone) {
      setRevealedPhone(null);
      return;
    }
    if (!item.contact_id) return;
    const raw = await onRevealPhone(item.contact_id);
    if (raw) setRevealedPhone(raw);
  };

  const handleSendSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = messageDraft.trim();
    if (!clean || sendingWhatsapp || isOptedOut || !item.has_phone) return;
    await onSendWhatsapp(item.id, clean);
  };

  return (
    <aside
      className="xl:col-span-4 bg-gt-surface border border-gt-line rounded-gt-card shadow-gt-card p-5 sticky top-[118px] space-y-4"
      aria-label="Follow-up detail drawer"
    >
      {/* Header */}
      <div className="flex items-center justify-between pb-2 border-b border-gt-line">
        <h2 className="text-[16px] font-bold text-gt-ink">Follow-up workspace</h2>
        <span className="px-2 py-0.5 rounded bg-gt-surface-low border border-gt-line text-gt-muted text-[10px] font-bold uppercase tracking-wider">
          {item.category_label}
        </span>
      </div>

      {/* Patient Banner */}
      <div className="flex items-center gap-3">
        <div className="w-12 h-12 rounded-full bg-gt-primary-100 text-gt-primary font-bold text-[18px] flex items-center justify-center shrink-0">
          {initial}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-[17px] font-bold text-gt-ink truncate">{item.patient_name}</h3>
          <div className="flex items-center gap-2 flex-wrap mt-0.5">
            <span className="text-[12px] text-gt-ink font-mono">
              {revealedPhone || item.masked_phone}
            </span>
            {item.has_phone && item.contact_id && (
              <button
                type="button"
                disabled={revealingPhone}
                onClick={handleRevealToggle}
                className="inline-flex items-center gap-1 text-[11px] text-gt-primary hover:underline font-medium"
              >
                {revealedPhone ? (
                  <>
                    <EyeOff className="w-3 h-3" /> (mask)
                  </>
                ) : (
                  <>
                    <Eye className="w-3 h-3" /> {revealingPhone ? "logging..." : "(reveal, logged)"}
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Task & Visit Details */}
      <div className="p-3 rounded-xl bg-gt-surface-low border border-gt-line space-y-1.5 text-[12px]">
        <div className="flex items-center justify-between gap-2">
          <span className="text-gt-muted">Task / Alert</span>
          <span className="font-semibold text-gt-ink">{item.due_label}</span>
        </div>
        <p className="text-[13px] font-semibold text-gt-ink">{item.title}</p>
        <p className="text-gt-muted">{item.subtitle}</p>
        <div className="flex items-center justify-between pt-1">
          <span className="text-gt-muted">WhatsApp consent</span>
          <span className="font-semibold text-gt-ink">{item.consent.label}</span>
        </div>
      </div>

      {/* Privacy Guard Notice */}
      <div className="p-3 rounded-xl bg-gt-warn-bg/50 border border-gt-warn/25 flex items-start gap-2 text-[12px] text-gt-warn">
        <Lock className="w-4 h-4 shrink-0 mt-0.5" />
        <span>{privacyNotice}</span>
      </div>

      {/* WhatsApp Outreach Composer */}
      <form onSubmit={handleSendSubmit} className="space-y-2.5">
        <div className="flex items-center justify-between">
          <label className="text-[12px] font-semibold text-gt-ink inline-flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-gt-primary" />
            WhatsApp Outreach (KB Templates)
          </label>
        </div>

        {kbTemplates.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {kbTemplates.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                title={tpl.source}
                onClick={() => setMessageDraft(tpl.text)}
                className="px-2 py-1 rounded-md bg-gt-surface-low border border-gt-line text-[11px] font-medium text-gt-ink hover:border-gt-primary/50 hover:text-gt-primary transition-colors"
              >
                {tpl.label}
              </button>
            ))}
          </div>
        )}

        {isOptedOut && (
          <div className="p-2.5 rounded-lg bg-gt-danger-bg text-gt-danger text-[11px] font-medium flex items-start gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>Patient opted out of WhatsApp messages. Update consent in Patients before messaging.</span>
          </div>
        )}

        <textarea
          rows={3}
          value={messageDraft}
          onChange={(e) => setMessageDraft(e.target.value)}
          disabled={isOptedOut || !item.has_phone}
          placeholder="Write or pick a KB template to send..."
          className="w-full p-2.5 rounded-gt-input bg-gt-surface-low border border-gt-line text-[12px] text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-primary disabled:opacity-50"
        />

        <button
          type="submit"
          disabled={!messageDraft.trim() || sendingWhatsapp || isOptedOut || !item.has_phone}
          className="w-full h-10 rounded-xl bg-gt-primary hover:bg-gt-primary-container text-white text-[13px] font-semibold shadow-sm transition-colors flex items-center justify-center gap-1.5 disabled:opacity-40"
        >
          <Send className="w-4 h-4" />
          {sendingWhatsapp ? "Sending WhatsApp..." : "Send WhatsApp Follow-up"}
        </button>
      </form>

      {/* Secondary Quick Desk Actions */}
      <div className="space-y-2 pt-1 border-t border-gt-line">
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={!item.contact_id}
            onClick={() => onBookFollowUp(item)}
            className="h-9 rounded-lg bg-gt-surface border border-gt-line hover:bg-gt-surface-low text-gt-ink text-[12px] font-semibold flex items-center justify-center gap-1.5 disabled:opacity-40"
          >
            <CalendarPlus className="w-3.5 h-3.5 text-gt-primary" />
            Book visit
          </button>

          <button
            type="button"
            disabled={!item.contact_id || openingInbox}
            onClick={() => onOpenInbox(item)}
            className="h-9 rounded-lg bg-gt-surface border border-gt-line hover:bg-gt-surface-low text-gt-ink text-[12px] font-semibold flex items-center justify-center gap-1.5 disabled:opacity-40"
          >
            <MessageSquare className="w-3.5 h-3.5 text-gt-primary" />
            {openingInbox ? "Opening..." : "Open inbox"}
          </button>
        </div>

        {item.category === "FAILED_ALERT" && !isDone && (
          <button
            type="button"
            disabled={updatingStatus}
            onClick={() => onUpdateStatus(item.id, "PENDING", "Re-queued failed alert")}
            className="w-full h-9 rounded-lg bg-gt-warn-bg text-gt-warn border border-gt-warn/30 text-[12px] font-semibold flex items-center justify-center gap-1.5 hover:opacity-90 disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Retry failed WhatsApp alert
          </button>
        )}

        <input
          type="text"
          value={resolutionNote}
          onChange={(e) => setResolutionNote(e.target.value)}
          placeholder="Optional desk outcome note (non-clinical)..."
          className="w-full h-8 px-2.5 rounded-gt-input bg-gt-surface-low border border-gt-line text-[12px] text-gt-ink"
        />

        <div className="grid grid-cols-2 gap-2">
          {!isDone ? (
            <>
              <button
                type="button"
                disabled={updatingStatus}
                onClick={() => onUpdateStatus(item.id, "COMPLETED", resolutionNote)}
                className="h-9 rounded-lg bg-gt-success-bg text-gt-success text-[12px] font-semibold flex items-center justify-center gap-1.5 hover:opacity-90 disabled:opacity-50"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Mark done
              </button>
              <button
                type="button"
                disabled={updatingStatus}
                onClick={() => onUpdateStatus(item.id, "DISMISSED", resolutionNote)}
                className="h-9 rounded-lg bg-gt-surface-low border border-gt-line text-gt-muted hover:text-gt-ink text-[12px] font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <XCircle className="w-3.5 h-3.5" />
                Dismiss
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={updatingStatus}
              onClick={() => onUpdateStatus(item.id, "PENDING", resolutionNote)}
              className="col-span-2 h-9 rounded-lg bg-gt-surface-low border border-gt-line text-gt-ink text-[12px] font-semibold flex items-center justify-center gap-1.5 hover:bg-gt-surface disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reopen follow-up
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
