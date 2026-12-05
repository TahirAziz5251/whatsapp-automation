"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { BookOpen, ChevronDown, ChevronUp, RefreshCw, X } from "lucide-react";
import { clinicApi } from "@/lib/api";
import { useBranchContext } from "@/context/BranchContext";
import { DoctorsAvailabilityResponse, DoctorCardItem } from "@/components/reception/doctors/DoctorsTypes";
import DoctorStatusCard from "@/components/reception/doctors/DoctorStatusCard";
import WeeklyAvailabilityMatrix from "@/components/reception/doctors/WeeklyAvailabilityMatrix";
import { FlagLateModal, ScheduleBreakModal } from "@/components/reception/doctors/DoctorActionModals";

export default function ReceptionDoctorsPage() {
  const {
    tenantId,
    context,
    selectedBranchId,
    scope,
    lastSseEvent,
    globalSearch,
    refreshAll,
  } = useBranchContext();

  const [data, setData] = useState<DoctorsAvailabilityResponse | null>(null);
  const [selectedDoctorId, setSelectedDoctorId] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [lateDoctor, setLateDoctor] = useState<DoctorCardItem | null>(null);
  const [breakDoctor, setBreakDoctor] = useState<DoctorCardItem | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [kbOpen, setKbOpen] = useState<boolean>(false);

  const [toast, setToast] = useState<{ msg: string; tone: "ok" | "warn" } | null>(null);

  const showToast = useCallback((msg: string, tone: "ok" | "warn" = "ok") => {
    setToast({ msg, tone });
    setTimeout(() => setToast(null), 4000);
  }, []);

  const loadDoctors = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await clinicApi.getDoctorsAvailability(tenantId, {
        branch_id: scope === "all" ? null : selectedBranchId,
        doctor_id: selectedDoctorId,
      });
      setData(res);
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to load doctors and availability");
    } finally {
      setLoading(false);
    }
  }, [tenantId, scope, selectedBranchId, selectedDoctorId]);

  useEffect(() => {
    loadDoctors();
  }, [loadDoctors]);

  // Live SSE auto-sync
  useEffect(() => {
    if (!lastSseEvent) return;
    const relevant = [
      "DOCTOR_STATUS_UPDATED",
      "DOCTOR_BREAK_TOGGLED",
      "BOOKING_CREATED",
      "PATIENT_CHECKED_IN",
      "WALK_IN_ADDED",
      "CONSULTATION_STARTED",
      "CONSULTATION_COMPLETED",
      "QUEUE_UPDATED",
      "DELAY_BROADCASTED",
      "BRANCH_UPDATED",
    ];
    if (relevant.includes(lastSseEvent.event)) {
      loadDoctors();
    }
  }, [lastSseEvent, loadDoctors]);

  const filteredDoctors = useMemo(() => {
    const docs = data?.doctors || [];
    const q = globalSearch.trim().toLowerCase();
    if (!q) return docs;
    return docs.filter(
      (d) =>
        d.name.toLowerCase().includes(q) ||
        d.specialty.toLowerCase().includes(q) ||
        d.room_number.toLowerCase().includes(q)
    );
  }, [data?.doctors, globalSearch]);

  const selectedDoctorName = useMemo(() => {
    if (!selectedDoctorId || !data?.doctors) return null;
    return data.doctors.find((d) => d.id === selectedDoctorId)?.name || null;
  }, [selectedDoctorId, data?.doctors]);

  const multiBranchAll = scope === "all" && Boolean(context?.features?.multi_branch_ui);

  const handleLateSubmit = async (payload: {
    doctorId: string;
    isLate: boolean;
    delayMinutes: number;
    reason: string;
    notifyPatients: boolean;
  }) => {
    setSubmitting(true);
    try {
      const res = await clinicApi.flagDoctorLate(
        payload.doctorId,
        {
          is_late: payload.isLate,
          delay_minutes: payload.delayMinutes,
          reason: payload.reason,
          notify_patients: payload.notifyPatients,
          staff_user_id: context?.staff_user?.id || null,
        },
        tenantId
      );
      setLateDoctor(null);
      if (!res.is_late) {
        showToast(`Cleared late flag for ${res.doctor_name}.`);
      } else if (res.patients_notified_count > 0) {
        showToast(
          `${res.doctor_name} marked +${res.late_minutes}m late. ${res.patients_notified_count} WhatsApp alert(s) queued.`
        );
      } else {
        showToast(`${res.doctor_name} flagged late (+${res.late_minutes} min).`);
      }
      await Promise.all([loadDoctors(), refreshAll()]);
    } catch (err: any) {
      showToast(err?.message || "Failed to update doctor delay state", "warn");
    } finally {
      setSubmitting(false);
    }
  };

  const handleBreakSubmit = async (payload: {
    doctorId: string;
    onBreak: boolean;
    reason: string;
  }) => {
    setSubmitting(true);
    try {
      const res = await clinicApi.toggleDoctorBreak(
        payload.doctorId,
        payload.onBreak,
        payload.reason,
        tenantId
      );
      setBreakDoctor(null);
      showToast(
        res.is_on_break
          ? `${res.doctor_name} paused on break (${res.break_reason || "Break"}).`
          : `${res.doctor_name} is available again.`
      );
      await Promise.all([loadDoctors(), refreshAll()]);
    } catch (err: any) {
      showToast(err?.message || "Failed to update break status", "warn");
    } finally {
      setSubmitting(false);
    }
  };

  const branchSubtitle = data?.branch?.name
    ? `${data.branch.name}${data.branch.code ? ` (${data.branch.code})` : ""}`
    : context?.active_branch?.name
    ? `${context.active_branch.name}${context.active_branch.code ? ` (${context.active_branch.code})` : ""}`
    : context?.tenant?.name || "";

  return (
    <div className="space-y-5 pb-8">
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-xl shadow-lg border text-[13px] font-medium flex items-center gap-3 ${
            toast.tone === "warn"
              ? "bg-gt-warn-bg border-gt-warn/30 text-gt-warn"
              : "bg-gt-surface border-gt-primary/30 text-gt-ink"
          }`}
        >
          <span>{toast.msg}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-gt-muted hover:text-gt-ink"
            aria-label="Dismiss toast"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Top Header + Active Badge + Quick Doctor Selector */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-[24px] font-bold text-gt-ink tracking-tight">
              Doctors &amp; Availability
            </h1>
            {data && (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-gt-success-bg text-gt-success text-[12px] font-semibold">
                <span className="w-1.5 h-1.5 rounded-full bg-gt-success" />
                <span className="tabular-nums">
                  {data.active_on_duty_count} Active on Duty
                </span>
              </span>
            )}
          </div>
          <p className="text-[13px] text-gt-muted mt-0.5">
            Today and this week • {branchSubtitle}
          </p>
        </div>

        {/* Doctor Matrix Selector Pills + Refresh */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex flex-wrap items-center gap-1 bg-gt-surface-low border border-gt-line p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setSelectedDoctorId(null)}
              className={`px-3 py-1.5 rounded-lg text-[12.5px] font-semibold transition-colors ${
                selectedDoctorId === null
                  ? "bg-gt-surface text-gt-ink shadow-xs border border-gt-line"
                  : "text-gt-muted hover:text-gt-ink"
              }`}
            >
              All Doctors
            </button>
            {(data?.doctors || []).map((doc) => {
              const active = selectedDoctorId === doc.id;
              const shortLabel = doc.name.split(" ").slice(0, 2).join(" ");
              return (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() =>
                    setSelectedDoctorId((prev) => (prev === doc.id ? null : doc.id))
                  }
                  className={`px-3 py-1.5 rounded-lg text-[12.5px] transition-colors ${
                    active
                      ? "bg-gt-surface text-gt-ink font-semibold shadow-xs border border-gt-line"
                      : "text-gt-muted hover:text-gt-ink font-medium"
                  }`}
                >
                  {shortLabel}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={loadDoctors}
            className="h-9 w-9 rounded-gt-input border border-gt-line bg-gt-surface hover:bg-gt-surface-low flex items-center justify-center text-gt-muted hover:text-gt-ink"
            title="Refresh availability"
            aria-label="Refresh availability"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-gt-card border border-gt-danger/30 bg-gt-danger-bg px-4 py-3 text-[13px] text-gt-danger flex items-center justify-between gap-3">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={loadDoctors}
            className="px-3 py-1 rounded-lg bg-gt-surface text-gt-ink border border-gt-line text-[12px] font-semibold"
          >
            Retry
          </button>
        </div>
      )}

      {/* Row 1: Doctor Status Cards (3 Columns) */}
      {loading && !data ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-64 rounded-gt-card bg-gt-surface border border-gt-line animate-pulse"
            />
          ))}
        </div>
      ) : filteredDoctors.length === 0 ? (
        <div className="bg-gt-surface rounded-gt-card border border-gt-line p-8 text-center text-[13px] text-gt-muted">
          No matching active doctors found in database.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredDoctors.map((doc) => (
            <DoctorStatusCard
              key={doc.id}
              doctor={doc}
              showBranchChip={multiBranchAll}
              selectedForMatrix={selectedDoctorId === doc.id}
              onSelectForMatrix={(id) =>
                setSelectedDoctorId((prev) => (prev === id ? null : id))
              }
              onOpenLateModal={(d) => setLateDoctor(d)}
              onOpenBreakModal={(d) => setBreakDoctor(d)}
            />
          ))}
        </div>
      )}

      {/* Row 2: Weekly Availability Heatmap (Read-only for reception) */}
      {data && (
        <WeeklyAvailabilityMatrix
          columns={data.weekly_matrix.columns}
          rows={data.weekly_matrix.rows}
          weekRangeLabel={data.week_range_label}
          filteredDoctorName={selectedDoctorName}
        />
      )}

      {/* Grounded Knowledge Base Timings & Policy Reference */}
      {data?.kb_policy && (
        <div className="bg-gt-surface rounded-gt-card border border-gt-line shadow-xs overflow-hidden">
          <button
            type="button"
            onClick={() => setKbOpen((v) => !v)}
            className="w-full px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-gt-surface-low transition-colors"
          >
            <div className="flex flex-wrap items-center gap-2.5 text-[13px]">
              <BookOpen className="w-4 h-4 text-gt-primary shrink-0" />
              <span className="font-semibold text-gt-ink">
                Clinic Knowledge Base &amp; Scheduling Policies
              </span>
              <span className="text-[11.5px] text-gt-muted">
                Arrival grace: {data.kb_policy.arrival_minutes}m • Reschedule/cancel window:{" "}
                {data.kb_policy.cancellation_window_hours}h • {data.kb_policy.documents.length}{" "}
                active KB doc(s)
              </span>
            </div>
            {kbOpen ? (
              <ChevronUp className="w-4 h-4 text-gt-muted shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 text-gt-muted shrink-0" />
            )}
          </button>

          {kbOpen && (
            <div className="px-5 pb-4 pt-2 border-t border-gt-line grid grid-cols-1 md:grid-cols-2 gap-3">
              {data.kb_policy.documents.length === 0 ? (
                <p className="text-[12.5px] text-gt-muted">
                  No active Knowledge Base documents found for this tenant.
                </p>
              ) : (
                data.kb_policy.documents.map((doc) => (
                  <div
                    key={doc.id}
                    className="rounded-lg bg-gt-surface-low border border-gt-line p-3 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12.5px] font-bold text-gt-ink">
                        {doc.title}
                      </span>
                      <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-gt-surface border border-gt-line text-gt-muted">
                        {doc.doc_type}
                      </span>
                    </div>
                    <p className="text-[12px] text-gt-muted leading-relaxed whitespace-pre-line">
                      {doc.content}
                    </p>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}

      {/* Interactive Modals */}
      <FlagLateModal
        doctor={lateDoctor}
        submitting={submitting}
        onClose={() => setLateDoctor(null)}
        onSubmit={handleLateSubmit}
      />

      <ScheduleBreakModal
        doctor={breakDoctor}
        submitting={submitting}
        onClose={() => setBreakDoctor(null)}
        onSubmit={handleBreakSubmit}
      />
    </div>
  );
}
