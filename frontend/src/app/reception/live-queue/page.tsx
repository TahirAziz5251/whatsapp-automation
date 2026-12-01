"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Megaphone,
  Plus,
  RefreshCw,
  Users,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { clinicApi } from "@/lib/api";
import { useBranchContext } from "@/context/BranchContext";
import WalkInModal from "@/components/reception/WalkInModal";
import DelayBroadcastModal from "@/components/reception/DelayBroadcastModal";
import QueueKpiStrip, { QueueBoardSummary } from "@/components/reception/live-queue/QueueKpiStrip";
import DoctorCabinColumn, { DoctorColumnData } from "@/components/reception/live-queue/DoctorCabinColumn";
import AnnouncementsChimeCard, {
  QueueAuditEventItem,
  QueueKbPolicy,
} from "@/components/reception/live-queue/AnnouncementsChimeCard";
import TriageActionsCard from "@/components/reception/live-queue/TriageActionsCard";
import TransferDoctorModal, {
  TransferTargetItem,
} from "@/components/reception/live-queue/TransferDoctorModal";
import BreakReasonModal from "@/components/reception/live-queue/BreakReasonModal";

function playBrowserChime() {
  if (typeof window === "undefined") return;
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [587.33, 880.0]; // D5 -> A5 calm clinical two-tone chime
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, ctx.currentTime + idx * 0.16);
      gain.gain.setValueAtTime(0.001, ctx.currentTime + idx * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.14, ctx.currentTime + idx * 0.16 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + idx * 0.16 + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + idx * 0.16);
      osc.stop(ctx.currentTime + idx * 0.16 + 0.36);
    });
  } catch {
    // Ignore autoplay restrictions before user gesture
  }
}

export default function LiveQueueBoardPage() {
  const {
    tenantId,
    context,
    selectedBranchId,
    scope,
    sseConnected,
    lastSseEvent,
    globalSearch,
    refreshAll,
  } = useBranchContext();

  const [boardLoading, setBoardLoading] = useState(true);
  const [summary, setSummary] = useState<QueueBoardSummary | null>(null);
  const [columns, setColumns] = useState<DoctorColumnData[]>([]);
  const [recentEvents, setRecentEvents] = useState<QueueAuditEventItem[]>([]);
  const [kbPolicy, setKbPolicy] = useState<QueueKbPolicy | null>(null);
  const [selectedDoctorTab, setSelectedDoctorTab] = useState<string>("ALL");
  const [chimeEnabled, setChimeEnabled] = useState(true);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [toast, setToast] = useState<{ title: string; tone: "ok" | "warn" } | null>(null);

  const [walkInState, setWalkInState] = useState<{ open: boolean; priority: "NORMAL" | "STAT" }>({
    open: false,
    priority: "NORMAL",
  });
  const [delayModalState, setDelayModalState] = useState<{ open: boolean; doctorId?: string }>({
    open: false,
  });
  const [transferModalState, setTransferModalState] = useState<{
    open: boolean;
    appointmentId?: string;
  }>({ open: false });
  const [breakModalState, setBreakModalState] = useState<{
    open: boolean;
    doctorId: string;
    doctorName: string;
  }>({ open: false, doctorId: "", doctorName: "" });

  const showToast = useCallback((title: string, tone: "ok" | "warn" = "ok") => {
    setToast({ title, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const loadQueueBoard = useCallback(async () => {
    try {
      const branchParam = scope === "all" ? null : selectedBranchId;
      const res = await clinicApi.getQueueBoard(tenantId, {
        branch_id: branchParam,
        doctor_id: selectedDoctorTab !== "ALL" ? selectedDoctorTab : null,
      });
      setSummary(res.summary || null);
      setColumns(Array.isArray(res.doctors) ? res.doctors : []);
      setRecentEvents(Array.isArray(res.recent_events) ? res.recent_events : []);
      setKbPolicy(res.kb_policy || null);
    } catch (err: any) {
      console.error("Failed to fetch live queue board:", err);
      showToast(err?.message || "Failed to load queue board", "warn");
    } finally {
      setBoardLoading(false);
    }
  }, [tenantId, scope, selectedBranchId, selectedDoctorTab, showToast]);

  useEffect(() => {
    loadQueueBoard();
  }, [loadQueueBoard]);

  useEffect(() => {
    if (!lastSseEvent || lastSseEvent.event === "CONNECTED") return;
    if (lastSseEvent.event === "PATIENT_CALLED" && chimeEnabled) {
      playBrowserChime();
    }
    loadQueueBoard();
  }, [lastSseEvent, chimeEnabled, loadQueueBoard]);

  const doctorList = useMemo(
    () => columns.map((c) => c.doctor),
    [columns]
  );

  const transferableItems: TransferTargetItem[] = useMemo(() => {
    const out: TransferTargetItem[] = [];
    columns.forEach((col) => {
      if (col.called_patient) {
        out.push({
          id: col.called_patient.id,
          queue_token: col.called_patient.queue_token,
          patient_name: col.called_patient.patient_name,
          current_doctor_id: col.doctor.id,
          current_doctor_name: col.doctor.name,
          status: col.called_patient.status,
        });
      }
      col.waiting_queue.forEach((w) =>
        out.push({
          id: w.id,
          queue_token: w.queue_token,
          patient_name: w.patient_name,
          current_doctor_id: col.doctor.id,
          current_doctor_name: col.doctor.name,
          status: w.status,
        })
      );
      col.pending_arrivals.forEach((p) =>
        out.push({
          id: p.id,
          queue_token: p.queue_token,
          patient_name: p.patient_name,
          current_doctor_id: col.doctor.id,
          current_doctor_name: col.doctor.name,
          status: p.status,
        })
      );
    });
    return out;
  }, [columns]);

  const firstDeferrable = useMemo(() => {
    for (const col of columns) {
      if (col.called_patient) return col.called_patient;
    }
    for (const col of columns) {
      if (col.waiting_queue.length > 0) return col.waiting_queue[0];
    }
    return null;
  }, [columns]);

  const syncAll = async () => {
    await Promise.all([loadQueueBoard(), refreshAll()]);
  };

  const handleCallNext = async (doctorId: string, appointmentId?: string) => {
    const key = appointmentId ? `call-${doctorId}-${appointmentId}` : `call-${doctorId}`;
    setBusyKey(key);
    try {
      const res = await clinicApi.callNext(doctorId, tenantId, appointmentId);
      if (res.status === "PATIENT_CALLED") {
        if (chimeEnabled) playBrowserChime();
        showToast(`Called ${res.queue_token} (${res.patient_name}) to ${res.room_number || "cabin"}`);
      } else {
        showToast(res.message || res.status, "warn");
      }
      await syncAll();
    } catch (err: any) {
      showToast(err?.message || "Failed to call patient", "warn");
    } finally {
      setBusyKey(null);
    }
  };

  const handleMarkArrived = async (appointmentId: string) => {
    setBusyKey(`arrived-${appointmentId}`);
    try {
      const res = await clinicApi.markArrived(appointmentId, tenantId);
      showToast(`Token ${res.queue_token || ""} admitted into cabin`);
      await syncAll();
    } catch (err: any) {
      showToast(err?.message || "Failed to mark arrived", "warn");
    } finally {
      setBusyKey(null);
    }
  };

  const handleCheckIn = async (appointmentId: string) => {
    setBusyKey(`checkin-${appointmentId}`);
    try {
      const res = await clinicApi.checkIn(appointmentId, tenantId);
      showToast(`Checked in ${res.queue_token || ""}`);
      await syncAll();
    } catch (err: any) {
      showToast(err?.message || "Check-in failed", "warn");
    } finally {
      setBusyKey(null);
    }
  };

  const handleDefer = async (appointmentId: string) => {
    setBusyKey(`defer-${appointmentId}`);
    try {
      const res = await clinicApi.deferAppointment(appointmentId, "Deferred via Live Queue Board", tenantId);
      showToast(`Token ${res.queue_token || ""} moved back to waiting lounge`);
      await syncAll();
    } catch (err: any) {
      showToast(err?.message || "Defer failed", "warn");
    } finally {
      setBusyKey(null);
    }
  };

  const handleMarkNoShow = async (appointmentId: string) => {
    setBusyKey(`noshow-${appointmentId}`);
    try {
      const res = await clinicApi.markNoShow(appointmentId, "Marked no-show on Live Queue Board", tenantId);
      showToast(`Token ${res.queue_token || ""} marked no-show`, "warn");
      await syncAll();
    } catch (err: any) {
      showToast(err?.message || "Mark no-show failed", "warn");
    } finally {
      setBusyKey(null);
    }
  };

  const handleCompleteVisit = async (appointmentId: string, token: string) => {
    setBusyKey(`complete-${appointmentId}`);
    try {
      await clinicApi.completeConsultation(appointmentId, undefined, tenantId);
      showToast(`Completed consultation for ${token}`);
      await syncAll();
    } catch (err: any) {
      showToast(err?.message || "Failed to complete consultation", "warn");
    } finally {
      setBusyKey(null);
    }
  };

  const handleResumeBreak = async (doctorId: string) => {
    setBusyKey(`break-${doctorId}`);
    try {
      const res = await clinicApi.toggleDoctorBreak(doctorId, false, undefined, tenantId);
      showToast(`${res.doctor_name} cabin resumed`);
      await syncAll();
    } catch (err: any) {
      showToast(err?.message || "Failed to resume cabin", "warn");
    } finally {
      setBusyKey(null);
    }
  };

  const handleToggleWalkIns = async (doctorId: string, paused: boolean) => {
    setBusyKey(`walkins-${doctorId}`);
    try {
      const res = await clinicApi.toggleWalkIns(doctorId, paused, tenantId);
      showToast(`${res.doctor_name}: regular walk-ins ${paused ? "paused" : "resumed"}`);
      await syncAll();
    } catch (err: any) {
      showToast(err?.message || "Failed to toggle walk-ins", "warn");
    } finally {
      setBusyKey(null);
    }
  };

  const handlePageDoctor = async (doctorId: string) => {
    setBusyKey(`page-${doctorId}`);
    try {
      const res = await clinicApi.pageDoctor(doctorId, "Reception requested cabin attention", tenantId);
      showToast(`Paged ${res.doctor_name} (${res.room_number || "Cabin"})`);
      await syncAll();
    } catch (err: any) {
      showToast(err?.message || "Failed to page doctor", "warn");
    } finally {
      setBusyKey(null);
    }
  };

  const handleWalkInSubmit = async (payload: {
    patient_name: string;
    patient_phone: string;
    doctor_id: string;
    symptoms: string;
    priority?: "NORMAL" | "STAT";
  }) => {
    setBusyKey("walkin-submit");
    try {
      const res = await clinicApi.walkIn(payload, tenantId);
      showToast(
        `${res.priority === "STAT" ? "STAT Priority" : "Walk-in"} ${res.queue_token} checked in for ${res.doctor_name}`
      );
      await syncAll();
    } finally {
      setBusyKey(null);
    }
  };

  const handleDelaySubmit = async (payload: {
    doctor_id: string;
    delay_minutes: number;
    reason: string;
  }) => {
    setBusyKey("delay-submit");
    try {
      const res = await clinicApi.broadcastDelay(
        payload.doctor_id,
        payload.delay_minutes,
        payload.reason,
        tenantId
      );
      showToast(`Delay notice sent to ${res.patients_notified_count || 0} waiting patient(s)`);
      await syncAll();
    } finally {
      setBusyKey(null);
    }
  };

  const handleTransferSubmit = async (payload: {
    appointmentId: string;
    targetDoctorId: string;
    reason: string;
  }) => {
    setBusyKey("transfer-submit");
    try {
      const res = await clinicApi.transferDoctor(
        payload.appointmentId,
        payload.targetDoctorId,
        payload.reason,
        tenantId
      );
      showToast(`Token ${res.queue_token} transferred to ${res.to_doctor_name}`);
      await syncAll();
    } finally {
      setBusyKey(null);
    }
  };

  const activeRoomsText = doctorList
    .filter((d) => d.room_number)
    .map((d) => d.room_number)
    .join(", ");

  return (
    <div className="space-y-5">
      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-gt-card shadow-gt-modal border flex items-center gap-2.5 text-[13px] font-semibold ${
            toast.tone === "warn"
              ? "bg-gt-warn-bg border-gt-warn/30 text-gt-warn"
              : "bg-gt-surface border-gt-line text-gt-ink"
          }`}
        >
          <CheckCircle2 className="w-4 h-4 text-gt-primary shrink-0" />
          <span>{toast.title}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="p-0.5 text-gt-muted hover:text-gt-ink"
            aria-label="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Header Row */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-[24px] font-bold text-gt-ink tracking-tight">Live Queue Board</h1>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-gt-success-bg text-gt-success text-[11px] font-semibold">
              <span className="w-1.5 h-1.5 rounded-full bg-gt-success" />
              {sseConnected ? "Live Queue Sync Active" : "Sync Reconnecting"}
            </span>
            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-gt-primary-50 text-gt-primary text-[11px] font-semibold tabular-nums">
              <Users className="w-3 h-3" />
              {summary?.total_in_flow ?? 0} Patients in OPD Flow
            </span>
          </div>
          <p className="text-[12px] text-gt-muted">
            {context?.active_branch?.name || "Main Branch"} ({context?.active_branch?.code || "LHR"})
            {activeRoomsText ? ` • ${activeRoomsText}` : ""} • Longest current wait:{" "}
            <strong className="text-gt-ink tabular-nums">{summary?.longest_wait_minutes ?? 0} min</strong>
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap print:hidden">
          <button
            type="button"
            onClick={() => setChimeEnabled((v) => !v)}
            className="h-10 px-3.5 rounded-gt-input bg-gt-surface border border-gt-line hover:bg-gt-surface-low text-[13px] font-semibold text-gt-ink flex items-center gap-1.5"
          >
            {chimeEnabled ? (
              <Volume2 className="w-4 h-4 text-gt-primary" />
            ) : (
              <VolumeX className="w-4 h-4 text-gt-muted" />
            )}
            {chimeEnabled ? "Chime Active" : "Chime Muted"}
          </button>

          <button
            type="button"
            onClick={() => setDelayModalState({ open: true })}
            className="h-10 px-3.5 rounded-gt-input bg-gt-surface border border-gt-line hover:bg-gt-surface-low text-[13px] font-semibold text-gt-ink flex items-center gap-1.5"
          >
            <Megaphone className="w-4 h-4 text-gt-warn" />
            Broadcast Delay
          </button>

          <button
            type="button"
            onClick={() => setWalkInState({ open: true, priority: "NORMAL" })}
            className="h-10 px-4 rounded-gt-input bg-gt-primary hover:bg-gt-primary-deep text-white text-[13px] font-semibold flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            Quick Walk-in Check-in
          </button>

          <button
            type="button"
            onClick={syncAll}
            className="h-10 w-10 rounded-gt-input bg-gt-surface border border-gt-line hover:bg-gt-surface-low flex items-center justify-center text-gt-muted hover:text-gt-ink"
            title="Refresh Queue Board"
            aria-label="Refresh Queue Board"
          >
            <RefreshCw className={`w-4 h-4 ${boardLoading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Doctor Filter Tabs */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => setSelectedDoctorTab("ALL")}
            className={`h-9 px-3.5 rounded-gt-input text-[12px] font-semibold transition-colors flex items-center gap-2 ${
              selectedDoctorTab === "ALL"
                ? "bg-gt-primary text-white"
                : "bg-gt-surface border border-gt-line text-gt-ink hover:bg-gt-surface-low"
            }`}
          >
            <span>All Doctors</span>
            <span
              className={`px-1.5 py-0.5 rounded text-[10px] tabular-nums ${
                selectedDoctorTab === "ALL"
                  ? "bg-white/20 text-white"
                  : "bg-gt-surface-low text-gt-muted"
              }`}
            >
              {summary?.active_doctors_count ?? columns.length} Active
            </span>
          </button>

          {columns.map((c) => {
            const active = selectedDoctorTab === c.doctor.id;
            const dotColor =
              c.doctor.cabin_state === "IN_CABIN"
                ? "bg-gt-progress"
                : c.doctor.cabin_state === "CALLED"
                ? "bg-gt-info"
                : c.doctor.cabin_state === "BREAK"
                ? "bg-gt-warn"
                : "bg-gt-success";
            return (
              <button
                key={c.doctor.id}
                type="button"
                onClick={() => setSelectedDoctorTab(c.doctor.id)}
                className={`h-9 px-3 rounded-gt-input text-[12px] font-semibold transition-colors flex items-center gap-2 ${
                  active
                    ? "bg-gt-primary text-white"
                    : "bg-gt-surface border border-gt-line text-gt-ink hover:bg-gt-surface-low"
                }`}
              >
                <span className={`w-2 h-2 rounded-full ${active ? "bg-white" : dotColor}`} />
                <span>{c.doctor.name}</span>
                {c.doctor.room_number && (
                  <span className={`text-[11px] ${active ? "text-white/80" : "text-gt-muted"}`}>
                    ({c.doctor.room_number})
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-3 text-[10px] font-bold uppercase tracking-wider text-gt-muted">
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-gt-progress" /> In Cabin
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-gt-info" /> Called
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-gt-success" /> Ready
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-gt-warn" /> Break
          </span>
        </div>
      </div>

      {/* 5 Live OPD Flow KPIs */}
      <QueueKpiStrip summary={summary} loading={boardLoading} />

      {/* Multi-Doctor Cabin Kanban Columns */}
      {boardLoading && columns.length === 0 ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map((n) => (
            <div
              key={n}
              className="h-80 rounded-gt-card bg-gt-surface border border-gt-line animate-pulse"
            />
          ))}
        </div>
      ) : columns.length === 0 ? (
        <div className="bg-gt-surface border border-gt-line rounded-gt-card p-8 text-center text-[13px] text-gt-muted">
          No active doctors found for this branch filter.
        </div>
      ) : (
        <div
          className={`grid grid-cols-1 gap-4 ${
            columns.length === 1
              ? "lg:grid-cols-1"
              : columns.length === 2
              ? "lg:grid-cols-2"
              : "lg:grid-cols-3"
          }`}
        >
          {columns.map((col) => (
            <DoctorCabinColumn
              key={col.doctor.id}
              col={col}
              busyKey={busyKey}
              searchQuery={globalSearch}
              onCallNext={handleCallNext}
              onMarkArrived={handleMarkArrived}
              onCheckIn={handleCheckIn}
              onDefer={handleDefer}
              onMarkNoShow={handleMarkNoShow}
              onResumeBreak={handleResumeBreak}
              onOpenBreakModal={(doctorId, doctorName) =>
                setBreakModalState({ open: true, doctorId, doctorName })
              }
              onToggleWalkIns={handleToggleWalkIns}
              onOpenDelayModal={(doctorId) => setDelayModalState({ open: true, doctorId })}
              onPageDoctor={handlePageDoctor}
              onOpenTransfer={(appointmentId) =>
                setTransferModalState({ open: true, appointmentId })
              }
              onCompleteVisit={handleCompleteVisit}
            />
          ))}
        </div>
      )}

      {/* Bottom 12-Col Row: Live Queue & Chime Feed (7 cols) + Overflow & Triage Actions (5 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 print:hidden">
        <div className="lg:col-span-7">
          <AnnouncementsChimeCard
            events={recentEvents}
            kbPolicy={kbPolicy}
            chimeEnabled={chimeEnabled}
            sseConnected={sseConnected}
            onToggleChime={() => setChimeEnabled((v) => !v)}
            onTestChime={() => {
              playBrowserChime();
              showToast("Browser chime played");
            }}
          />
        </div>
        <div className="lg:col-span-5">
          <TriageActionsCard
            transferableCount={transferableItems.length}
            deferrableCount={columns.reduce(
              (acc, c) => acc + c.waiting_queue.length + (c.called_patient ? 1 : 0),
              0
            )}
            shiftLeadName={context?.staff_user?.full_name || "Front Desk"}
            onOpenTransfer={() => setTransferModalState({ open: true })}
            onDeferNext={() => {
              if (firstDeferrable) handleDefer(firstDeferrable.id);
            }}
            onOpenStatWalkIn={() => setWalkInState({ open: true, priority: "STAT" })}
            onPrintSheet={() => {
              if (typeof window !== "undefined") window.print();
            }}
          />
        </div>
      </div>

      {/* Modals */}
      <WalkInModal
        open={walkInState.open}
        doctors={doctorList}
        submitting={busyKey === "walkin-submit"}
        defaultPriority={walkInState.priority}
        defaultDoctorId={selectedDoctorTab !== "ALL" ? selectedDoctorTab : undefined}
        onClose={() => setWalkInState({ open: false, priority: "NORMAL" })}
        onSubmit={handleWalkInSubmit}
      />

      <DelayBroadcastModal
        open={delayModalState.open}
        doctors={doctorList}
        initialDoctorId={delayModalState.doctorId}
        submitting={busyKey === "delay-submit"}
        onClose={() => setDelayModalState({ open: false })}
        onSubmit={handleDelaySubmit}
      />

      <TransferDoctorModal
        open={transferModalState.open}
        items={transferableItems}
        doctors={doctorList}
        initialAppointmentId={transferModalState.appointmentId}
        submitting={busyKey === "transfer-submit"}
        onClose={() => setTransferModalState({ open: false })}
        onSubmit={handleTransferSubmit}
      />

      <BreakReasonModal
        open={breakModalState.open}
        doctorName={breakModalState.doctorName}
        submitting={busyKey === `break-${breakModalState.doctorId}`}
        onClose={() => setBreakModalState({ open: false, doctorId: "", doctorName: "" })}
        onSubmit={async (reason) => {
          setBusyKey(`break-${breakModalState.doctorId}`);
          try {
            const res = await clinicApi.toggleDoctorBreak(
              breakModalState.doctorId,
              true,
              reason,
              tenantId
            );
            showToast(`${res.doctor_name} paused for break`);
            await syncAll();
          } finally {
            setBusyKey(null);
          }
        }}
      />
    </div>
  );
}
