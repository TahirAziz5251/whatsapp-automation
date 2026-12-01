"use client";

import { useEffect, useState } from "react";
import { CalendarPlus, Eye, EyeOff, GitMerge, Lock, MessageSquare } from "lucide-react";
import { PatientDirectoryItem } from "./PatientTypes";

export default function PatientProfileDrawer({
  patient,
  allPatients,
  privacyNotice,
  revealingPhone,
  updatingConsent,
  openingInbox,
  requestingMerge,
  onRevealPhone,
  onUpdateConsent,
  onOpenBook,
  onOpenMessage,
  onRequestMerge,
}: {
  patient: PatientDirectoryItem | null;
  allPatients: PatientDirectoryItem[];
  privacyNotice: string;
  revealingPhone: boolean;
  updatingConsent: boolean;
  openingInbox: boolean;
  requestingMerge: boolean;
  onRevealPhone: (patientId: string) => Promise<string | null>;
  onUpdateConsent: (patientId: string, status: "OPTED_IN" | "OPTED_OUT" | "NO_REPLY") => Promise<void>;
  onOpenBook: (patient: PatientDirectoryItem) => void;
  onOpenMessage: (patient: PatientDirectoryItem) => Promise<void>;
  onRequestMerge: (primaryId: string, duplicateId: string, reason: string) => Promise<void>;
}) {
  const [revealedPhone, setRevealedPhone] = useState<string | null>(null);
  const [showMergePanel, setShowMergePanel] = useState(false);
  const [mergeTargetId, setMergeTargetId] = useState("");
  const [mergeReason, setMergeReason] = useState("");

  useEffect(() => {
    setRevealedPhone(null);
    setShowMergePanel(false);
    setMergeTargetId(patient?.duplicate_candidate_ids?.[0] || "");
    setMergeReason("");
  }, [patient?.id, patient?.duplicate_candidate_ids]);

  if (!patient) {
    return (
      <aside
        className="xl:col-span-4 bg-gt-surface border border-gt-line rounded-gt-card shadow-gt-card p-6 sticky top-[118px]"
        aria-label="Patient profile drawer"
      >
        <div className="flex items-center justify-between pb-3 border-b border-gt-line">
          <h2 className="text-[16px] font-bold text-gt-ink">Patient profile</h2>
          <span className="px-2 py-0.5 rounded bg-gt-surface-low text-gt-muted text-[10px] font-bold uppercase tracking-wider">
            Front Desk
          </span>
        </div>
        <p className="text-[13px] text-gt-muted py-10 text-center">
          Select a patient row on the left to inspect front-desk contact details, consent status, and date-only visits.
        </p>
      </aside>
    );
  }

  const initial = (patient.full_name || "P").trim().charAt(0).toUpperCase() || "P";
  const subtitleParts: string[] = [];
  if (typeof patient.age === "number") subtitleParts.push(`${patient.age} years`);
  if (patient.gender) subtitleParts.push(patient.gender);
  subtitleParts.push(patient.patient_code);

  const duplicateOptions = allPatients.filter(
    (other) =>
      other.id !== patient.id &&
      (patient.duplicate_candidate_ids.includes(other.id) || patient.is_duplicate)
  );

  const handleToggleReveal = async () => {
    if (revealedPhone) {
      setRevealedPhone(null);
      return;
    }
    const raw = await onRevealPhone(patient.id);
    if (raw) setRevealedPhone(raw);
  };

  const handleMergeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mergeTargetId) return;
    await onRequestMerge(
      patient.id,
      mergeTargetId,
      mergeReason.trim() || "Front-desk detected duplicate patient record"
    );
    setShowMergePanel(false);
  };

  return (
    <aside
      className="xl:col-span-4 bg-gt-surface border border-gt-line rounded-gt-card shadow-gt-card p-6 sticky top-[118px] space-y-5"
      aria-label="Patient profile drawer"
    >
      {/* Header */}
      <div className="flex items-center justify-between">
        <h2 className="text-[16px] font-bold text-gt-ink">Patient profile</h2>
        <span className="px-2 py-0.5 rounded bg-gt-surface-low border border-gt-line text-gt-muted text-[10px] font-bold uppercase tracking-wider">
          Front Desk
        </span>
      </div>

      {/* Identity */}
      <div className="flex items-center gap-3.5">
        <div className="w-14 h-14 rounded-full bg-gt-primary-100 text-gt-primary flex items-center justify-center text-[22px] font-bold shrink-0">
          {initial}
        </div>
        <div className="min-w-0">
          <h3 className="text-[20px] font-bold text-gt-ink leading-tight truncate">
            {patient.full_name}
          </h3>
          <p className="text-[13px] text-gt-muted mt-0.5">{subtitleParts.join(" | ")}</p>
        </div>
      </div>

      {/* Details */}
      <div className="space-y-3.5 text-[13px]">
        <div>
          <span className="text-[12px] text-gt-muted block mb-0.5">Phone</span>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold text-gt-ink font-mono">
              {revealedPhone || patient.masked_phone}
            </span>
            {patient.has_phone && (
              <button
                type="button"
                disabled={revealingPhone}
                onClick={handleToggleReveal}
                className="inline-flex items-center gap-1 text-[12px] text-gt-primary hover:underline font-medium disabled:opacity-50"
              >
                {revealedPhone ? (
                  <>
                    <EyeOff className="w-3.5 h-3.5" /> (mask)
                  </>
                ) : (
                  <>
                    <Eye className="w-3.5 h-3.5" /> {revealingPhone ? "logging..." : "(reveal, logged)"}
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between gap-2 mb-0.5">
            <span className="text-[12px] text-gt-muted">WhatsApp consent</span>
            <select
              aria-label="Update WhatsApp consent"
              disabled={updatingConsent}
              value={
                patient.consent.code === "OPTED_OUT"
                  ? "OPTED_OUT"
                  : patient.consent.code === "NO_REPLY"
                  ? "NO_REPLY"
                  : "OPTED_IN"
              }
              onChange={(e) =>
                onUpdateConsent(patient.id, e.target.value as "OPTED_IN" | "OPTED_OUT" | "NO_REPLY")
              }
              className="text-[11px] font-medium px-2 py-0.5 rounded bg-gt-surface-low border border-gt-line text-gt-ink"
            >
              <option value="OPTED_IN">Opted in</option>
              <option value="NO_REPLY">No reply</option>
              <option value="OPTED_OUT">Opted out</option>
            </select>
          </div>
          <span className="font-semibold text-gt-ink block">{patient.consent.detail}</span>
        </div>

        <div>
          <span className="text-[12px] text-gt-muted block mb-0.5">Next appointment</span>
          <span
            className={`font-semibold block ${
              patient.next_appointment_label ? "text-gt-primary" : "text-gt-muted"
            }`}
          >
            {patient.next_appointment_label || "None scheduled"}
          </span>
        </div>

        <div>
          <span className="text-[12px] text-gt-muted block mb-0.5">Last visit</span>
          <span className="text-gt-ink block">
            {patient.last_visit_label || "No prior completed visit"}
          </span>
        </div>

        {/* Recent Visits (Dates Only — Zero Clinical Notes) */}
        <div className="pt-1">
          <span className="text-[13px] font-semibold text-gt-ink block mb-2">
            Recent visits (dates only)
          </span>
          {patient.recent_visits.length === 0 ? (
            <p className="text-[12px] text-gt-muted">No recorded clinic visits yet.</p>
          ) : (
            <div className="space-y-2">
              {patient.recent_visits.map((v) => (
                <div key={v.id} className="flex items-center justify-between text-[13px]">
                  <span className="font-medium text-gt-ink">{v.date_label}</span>
                  <span
                    className={
                      v.status === "no-show" || v.status === "cancelled"
                        ? "text-gt-danger font-medium"
                        : "text-gt-muted"
                    }
                  >
                    {v.visit_type}, {v.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Strict Privacy Compliance Callout */}
      <div className="p-3.5 rounded-xl bg-gt-warn-bg/50 border border-gt-warn/25 flex items-start gap-2.5 leading-snug">
        <Lock className="w-4 h-4 text-gt-warn shrink-0 mt-0.5" />
        <div className="text-[12px] text-gt-warn">
          <span className="font-bold text-gt-ink block">
            No clinical notes or results appear here.
          </span>
          <span>
            {privacyNotice.includes("Reception sees")
              ? "Reception sees visit records only."
              : privacyNotice}
          </span>
        </div>
      </div>

      {/* Actions */}
      <div className="space-y-2.5 pt-1">
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => onOpenBook(patient)}
            className="h-10 rounded-xl bg-gt-primary hover:bg-gt-primary-container text-white text-[13px] font-semibold shadow-sm transition-colors flex items-center justify-center gap-1.5"
          >
            <CalendarPlus className="w-4 h-4" />
            Book
          </button>

          <button
            type="button"
            disabled={openingInbox}
            onClick={() => onOpenMessage(patient)}
            className="h-10 rounded-xl bg-gt-surface border border-gt-line hover:bg-gt-surface-low text-gt-ink text-[13px] font-semibold transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            <MessageSquare className="w-4 h-4 text-gt-primary" />
            {openingInbox ? "Opening..." : "Message"}
          </button>
        </div>

        <button
          type="button"
          onClick={() => setShowMergePanel((prev) => !prev)}
          className="w-full h-9 rounded-xl bg-gt-surface-low border border-gt-line/80 text-gt-muted hover:text-gt-ink hover:bg-gt-surface text-[12px] font-medium transition-colors flex items-center justify-center gap-1.5"
        >
          <GitMerge className="w-3.5 h-3.5" />
          Merge duplicate (admin approval)
        </button>

        {patient.merge_request?.status === "PENDING_ADMIN_APPROVAL" && (
          <div className="p-2.5 rounded-lg bg-gt-info-bg/70 text-gt-info text-[11px] font-medium">
            Merge requested with {patient.merge_request.duplicate_name} (
            {patient.merge_request.duplicate_masked_phone}) — Pending admin approval.
          </div>
        )}

        {showMergePanel && (
          <form
            onSubmit={handleMergeSubmit}
            className="p-3 rounded-xl bg-gt-surface-low border border-gt-line space-y-2"
          >
            <label className="block text-[11px] font-bold uppercase tracking-wider text-gt-muted">
              Select duplicate record to merge
            </label>
            <select
              required
              value={mergeTargetId}
              onChange={(e) => setMergeTargetId(e.target.value)}
              className="w-full h-9 px-2.5 rounded-gt-input bg-gt-surface border border-gt-line text-[12px] text-gt-ink"
            >
              <option value="">Choose patient record...</option>
              {(duplicateOptions.length > 0 ? duplicateOptions : allPatients.filter((x) => x.id !== patient.id)).map(
                (cand) => (
                  <option key={cand.id} value={cand.id}>
                    {cand.full_name} ({cand.patient_code} • {cand.masked_phone})
                  </option>
                )
              )}
            </select>
            <input
              type="text"
              value={mergeReason}
              onChange={(e) => setMergeReason(e.target.value)}
              placeholder="Reason for admin review (e.g. second phone)"
              className="w-full h-8 px-2.5 rounded-gt-input bg-gt-surface border border-gt-line text-[12px] text-gt-ink"
            />
            <button
              type="submit"
              disabled={!mergeTargetId || requestingMerge}
              className="w-full h-8 rounded-lg bg-gt-primary text-white text-[12px] font-semibold hover:bg-gt-primary-container disabled:opacity-50"
            >
              {requestingMerge ? "Submitting..." : "Submit merge request"}
            </button>
          </form>
        )}
      </div>
    </aside>
  );
}
