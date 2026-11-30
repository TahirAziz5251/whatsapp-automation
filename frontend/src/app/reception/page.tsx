"use client";

import { useCallback, useEffect, useState } from "react";
import { Megaphone, Plus, RefreshCw, CheckCircle2, X } from "lucide-react";
import { clinicApi, crmApi } from "@/lib/api";
import { useBranchContext } from "@/context/BranchContext";
import DoctorsOnDutyStrip from "@/components/reception/DoctorsOnDutyStrip";
import KpiMetricsRow from "@/components/reception/KpiMetricsRow";
import LiveQueueTableCard, { AppointmentRow } from "@/components/reception/LiveQueueTableCard";
import QuickCheckInCard from "@/components/reception/QuickCheckInCard";
import NeedsAttentionCard from "@/components/reception/NeedsAttentionCard";
import PolicyGroundingCard from "@/components/reception/PolicyGroundingCard";
import WalkInModal from "@/components/reception/WalkInModal";
import DelayBroadcastModal from "@/components/reception/DelayBroadcastModal";

function formatServerDate(iso?: string): string {
  if (!iso) return "";
  try {
    const dt = new Date(iso);
    return dt.toLocaleDateString("en-US", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  } catch {
    return iso.slice(0, 10);
  }
}

export default function ReceptionDashboardPage() {
  const {
    tenantId,
    context,
    summary,
    loading: contextLoading,
    error: contextError,
    selectedBranchId,
    scope,
    sseConnected,
    lastSseEvent,
    lastSyncedAt,
    globalSearch,
    setGlobalSearch,
    refreshAll,
  } = useBranchContext();

  const [appointments, setAppointments] = useState<AppointmentRow[]>([]);
  const [doctors, setDoctors] = useState<any[]>([]);
  const [tableLoading, setTableLoading] = useState<boolean>(true);
  const [selectedDoctorId, setSelectedDoctorId] = useState<string>("ALL");
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [highlightedIds, setHighlightedIds] = useState<string[]>([]);

  const [toast, setToast] = useState<{ title: string; tone: "ok" | "warn" } | null>(null);
  const [showWalkInModal, setShowWalkInModal] = useState<boolean>(false);
  const [delayModalState, setDelayModalState] = useState<{
    open: boolean;
    doctorId?: string;
  }>({ open: false });

  const showToast = useCallback((title: string, tone: "ok" | "warn" = "ok") => {
    setToast({ title, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const loadOperationalData = useCallback(async () => {
    try {
      const branchParam = scope === "all" ? null : selectedBranchId;
      const [apts, docs] = await Promise.all([
        clinicApi.getAppointments(tenantId, {
          date_scope: "today",
          branch_id: branchParam,
        }),
        clinicApi.getDoctors(tenantId),
      ]);
      setAppointments(Array.isArray(apts) ? apts : []);
      setDoctors(Array.isArray(docs) ? docs : []);
    } catch (err) {
      console.error("Failed to fetch appointments/doctors:", err);
    } finally {
      setTableLoading(false);
    }
  }, [tenantId, scope, selectedBranchId]);

  useEffect(() => {
    loadOperationalData();
  }, [loadOperationalData]);

  // Refresh queue table on real SSE broadcasts + briefly highlight touched record
  useEffect(() => {
    if (!lastSseEvent || lastSseEvent.event === "CONNECTED") return;
    loadOperationalData();

    const aptId = lastSseEvent.data?.appointment_id;
    if (aptId) {
      setHighlightedIds((prev) => Array.from(new Set([...prev, aptId])));
      setTimeout(() => {
        setHighlightedIds((prev) => prev.filter((x) => x !== aptId));
      }, 2000);
    }

    if (lastSseEvent.event === "BOOKING_CREATED" || lastSseEvent.event === "WALK_IN_ADDED") {
      showToast(
        `Registered: ${lastSseEvent.data?.patient_name || "Patient"} (${lastSseEvent.data?.queue_token || "Token issued"})`
      );
    } else if (lastSseEvent.event === "PATIENT_CALLED") {
      showToast(
        `Called ${lastSseEvent.data?.queue_token || "next patient"} to ${lastSseEvent.data?.room_number || "cabin"}`
      );
    } else if (lastSseEvent.event === "HANDOFF_REQUESTED") {
      showToast(
        `Human reception handoff requested: +${lastSseEvent.data?.patient_phone || "Patient"}`,
        "warn"
      );
    }
  }, [lastSseEvent, loadOperationalData, showToast]);

  const syncAll = async () => {
    await Promise.all([refreshAll(), loadOperationalData()]);
  };

  const handleCheckIn = async (apt: AppointmentRow) => {
    try {
      setActionLoading(apt.id);
      const res = await clinicApi.checkIn(apt.id, tenantId);
      showToast(`Checked in ${apt.patient_name} (${res?.queue_token || apt.queue_token})`);
      await syncAll();
    } catch (err: any) {
      showToast(err?.message || "Check-in failed", "warn");
    } finally {
      setActionLoading(null);
    }
  };

  const handleCallNext = async (doctorId: string) => {
    try {
      setActionLoading(`call-${doctorId}`);
      const res = await clinicApi.callNext(doctorId, tenantId);
      if (res?.status === "PATIENT_CALLED") {
        showToast(`Called Token ${res.queue_token} (${res.patient_name}) to ${res.room_number || "cabin"}`);
      } else {
        showToast(res?.message || `Queue notice: ${res?.status || "No waiting patient"}`, "warn");
      }
      await syncAll();
    } catch (err: any) {
      showToast(err?.message || "Call next failed", "warn");
    } finally {
      setActionLoading(null);
    }
  };

  const handleMarkArrived = async (apt: AppointmentRow) => {
    try {
      setActionLoading(apt.id);
      await clinicApi.markArrived(apt.id, tenantId);
      showToast(`Marked ${apt.patient_name} (${apt.queue_token}) arrived in cabin`);
      await syncAll();
    } catch (err: any) {
      showToast(err?.message || "Failed to mark arrived", "warn");
    } finally {
      setActionLoading(null);
    }
  };

  const handleDefer = async (apt: AppointmentRow) => {
    try {
      setActionLoading(apt.id);
      await clinicApi.deferAppointment(apt.id, "Deferred by reception desk", tenantId);
      showToast(`Deferred ${apt.patient_name} (${apt.queue_token}) in lounge`);
      await syncAll();
    } catch (err: any) {
      showToast(err?.message || "Failed to defer patient", "warn");
    } finally {
      setActionLoading(null);
    }
  };

  const handleMarkNoShow = async (appointmentId: string) => {
    try {
      setActionLoading(appointmentId);
      const res = await clinicApi.markNoShow(appointmentId, "Marked no-show by reception", tenantId);
      showToast(`Marked ${res?.queue_token || "appointment"} as No-Show`);
      await syncAll();
    } catch (err: any) {
      showToast(err?.message || "Failed to mark no-show", "warn");
    } finally {
      setActionLoading(null);
    }
  };

  const handleResumeAi = async (conversationId: string) => {
    try {
      setActionLoading(`resume-${conversationId}`);
      await crmApi.resumeAi(conversationId, tenantId);
      showToast("AI Auto-Replies resumed for conversation");
      await syncAll();
    } catch (err: any) {
      showToast(err?.message || "Failed to resume AI", "warn");
    } finally {
      setActionLoading(null);
    }
  };

  const handleWalkInSubmit = async (payload: {
    patient_name: string;
    patient_phone: string;
    doctor_id: string;
    symptoms: string;
  }) => {
    setActionLoading("walkin");
    try {
      const res = await clinicApi.walkIn(payload, tenantId);
      showToast(`Walk-in ${res?.patient_name || payload.patient_name} checked in (${res?.queue_token || "Token"})`);
      await syncAll();
    } finally {
      setActionLoading(null);
    }
  };

  const handleDelaySubmit = async (payload: {
    doctor_id: string;
    delay_minutes: number;
    reason: string;
  }) => {
    setActionLoading("delay");
    try {
      const res = await clinicApi.broadcastDelay(
        payload.doctor_id,
        payload.delay_minutes,
        payload.reason,
        tenantId
      );
      showToast(
        `Delay alert queued for ${res?.patients_notified_count ?? 0} waiting patient(s)`
      );
      await syncAll();
    } finally {
      setActionLoading(null);
    }
  };

  const branch = context?.active_branch;
  const serverDateStr = formatServerDate(context?.server_time_local);

  return (
    <div className="space-y-5">
      {/* 4s Action / SSE Toast */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-16 md:bottom-5 right-5 z-50 flex items-center gap-2.5 px-4 py-3 rounded-gt-input shadow-gt-modal border text-[13px] font-semibold ${
            toast.tone === "warn"
              ? "bg-gt-warn-bg text-gt-warn border-gt-badge-amber/40"
              : "bg-gt-ink text-white border-gt-sidebar-line"
          }`}
        >
          <CheckCircle2 className="w-4 h-4 text-gt-branch-1 shrink-0" />
          <span>{toast.title}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="p-0.5 opacity-80 hover:opacity-100"
            aria-label="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Backend Error Banner */}
      {contextError && (
        <div className="p-3.5 rounded-gt-card bg-gt-danger-bg border border-gt-danger/30 text-gt-danger text-[13px] font-semibold">
          Unable to load clinic backend: {contextError}
        </div>
      )}

      {/* Page Context Sub-header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 flex-wrap">
          <h1 className="text-[20px] sm:text-[24px] font-bold text-gt-ink tracking-[-0.02em]">
            {branch ? `${branch.name} Live Console` : "Reception Live Console"}
          </h1>
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
              sseConnected
                ? "bg-gt-success-bg text-gt-success"
                : "bg-gt-warn-bg text-gt-warn"
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                sseConnected ? "bg-gt-success animate-pulse" : "bg-gt-warn"
              }`}
            />
            {sseConnected ? "Real-time sync" : "Connecting"}
          </span>
          {(serverDateStr || lastSyncedAt) && (
            <span className="text-[12px] text-gt-muted tabular-nums">
              | {serverDateStr}
              {branch ? ` • ${branch.code}` : ""}
              {lastSyncedAt ? ` • Synced ${lastSyncedAt}` : ""}
            </span>
          )}
        </div>

        {/* Primary Action Controls */}
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={syncAll}
            className="h-9 px-3 rounded-gt-input bg-gt-surface border border-gt-line hover:bg-gt-surface-low text-gt-ink text-[12px] font-semibold inline-flex items-center gap-1.5 transition-colors"
            title="Refresh dashboard from PostgreSQL"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${contextLoading || tableLoading ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => setDelayModalState({ open: true })}
            className="h-9 px-3 rounded-gt-input bg-gt-surface border border-gt-line hover:bg-gt-surface-low text-gt-ink text-[12px] font-semibold inline-flex items-center gap-1.5 transition-colors"
          >
            <Megaphone className="w-4 h-4 text-gt-muted" />
            Broadcast Delay
          </button>
          <button
            type="button"
            onClick={() => setShowWalkInModal(true)}
            className="h-9 px-3.5 rounded-gt-input bg-gt-primary hover:bg-gt-primary-deep text-white text-[12px] font-semibold inline-flex items-center gap-1.5 transition-colors"
          >
            <Plus className="w-4 h-4" />
            New Walk-in
          </button>
        </div>
      </div>

      {/* Doctors on Duty Strip */}
      <DoctorsOnDutyStrip
        doctors={summary?.doctors_on_duty || []}
        selectedDoctorId={selectedDoctorId}
        onSelectDoctor={setSelectedDoctorId}
        loading={contextLoading && !summary}
      />

      {/* 5-Column Real KPI Row */}
      <KpiMetricsRow
        kpis={summary?.kpis}
        branchCode={branch?.code}
        loading={contextLoading && !summary}
      />

      {/* Main 2-Column Workspace Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-8">
          <LiveQueueTableCard
            appointments={appointments}
            doctors={doctors}
            branchCode={branch?.code}
            selectedDoctorId={selectedDoctorId}
            onSelectDoctor={setSelectedDoctorId}
            searchQuery={globalSearch}
            highlightedIds={highlightedIds}
            actionLoading={actionLoading}
            completedCount={summary?.kpis?.completed_today?.total || 0}
            loading={tableLoading}
            onCheckIn={handleCheckIn}
            onCallNext={handleCallNext}
            onMarkArrived={handleMarkArrived}
            onDefer={handleDefer}
            onMarkNoShow={(apt) => handleMarkNoShow(apt.id)}
          />
        </div>

        <aside className="lg:col-span-4 space-y-4">
          <QuickCheckInCard
            appointments={appointments}
            branchCode={branch?.code}
            loading={actionLoading !== null}
            onCheckInMatch={handleCheckIn}
            onFilterTable={setGlobalSearch}
          />

          <NeedsAttentionCard
            alerts={summary?.needs_attention || []}
            actionLoading={actionLoading}
            onResumeAi={handleResumeAi}
            onMarkNoShow={handleMarkNoShow}
            onOpenDelayModal={(docId) => setDelayModalState({ open: true, doctorId: docId })}
          />

          <PolicyGroundingCard kbPolicy={context?.kb_policy} />
        </aside>
      </div>

      {/* Modals */}
      <WalkInModal
        open={showWalkInModal}
        doctors={doctors}
        submitting={actionLoading === "walkin"}
        onClose={() => setShowWalkInModal(false)}
        onSubmit={handleWalkInSubmit}
      />

      <DelayBroadcastModal
        open={delayModalState.open}
        doctors={doctors}
        initialDoctorId={delayModalState.doctorId}
        submitting={actionLoading === "delay"}
        onClose={() => setDelayModalState({ open: false })}
        onSubmit={handleDelaySubmit}
      />
    </div>
  );
}
