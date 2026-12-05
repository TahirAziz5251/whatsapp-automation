"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { clinicApi, ClinicContextResponse, DEFAULT_TENANT_ID } from "@/lib/api";
import { useClinicSSE } from "@/lib/sse";

export interface DashboardSummary {
  date: string;
  sidebar_badges: {
    live_queue: number;
    appointments: number;
    whatsapp_inbox: number;
    follow_ups: number;
    doctors_active?: number;
    doctors_total?: number;
    doctors_alerts?: number;
  };
  doctors_on_duty: Array<{
    id: string;
    name: string;
    specialty: string;
    room_number: string | null;
    fee_pkr: number;
    is_on_break: boolean;
    break_reason: string | null;
    is_late?: boolean;
    late_minutes?: number;
    late_reason?: string | null;
    duty_status: "AVAILABLE" | "IN_CONSULTATION" | "BREAK" | "LATE" | "OFF_TODAY";
    duty_label: string;
    active_token: string | null;
    waiting_count: number;
    schedule_window: string;
  }>;
  kpis: {
    appointments_today: { total: number; booked_count: number; walkin_count: number };
    checked_in: { total: number; pending_arrival: number; pct: number };
    waiting_now: { total: number; longest_wait_minutes: number };
    in_consultation: { total: number; doctors_count: number; occupied_rooms: string[] };
    no_shows: { total: number };
    completed_today: { total: number };
  };
  needs_attention: Array<{
    id: string;
    type: "HANDOFF" | "OUTBOX_FAILED" | "LATE_ARRIVAL" | "DOCTOR_BREAK" | "DOCTOR_LATE";
    severity: "info" | "warn" | "danger" | "progress";
    title: string;
    subtitle: string;
    conversation_id?: string;
    appointment_id?: string;
    outbox_id?: string;
    doctor_id?: string;
    patient_phone?: string;
    action_label: string;
  }>;
}

interface BranchContextState {
  tenantId: string;
  context: ClinicContextResponse | null;
  summary: DashboardSummary | null;
  loading: boolean;
  error: string | null;
  selectedBranchId: string | null;
  scope: "single" | "branch" | "all";
  sseConnected: boolean;
  lastSseEvent: { event: string; data: any; timestamp: number } | null;
  lastSyncedAt: string | null;
  globalSearch: string;
  setGlobalSearch: (q: string) => void;
  setBranch: (branchId: string | null, nextScope?: "branch" | "all") => void;
  refreshAll: () => Promise<void>;
}

const BranchCtx = createContext<BranchContextState>({
  tenantId: DEFAULT_TENANT_ID,
  context: null,
  summary: null,
  loading: true,
  error: null,
  selectedBranchId: null,
  scope: "single",
  sseConnected: false,
  lastSseEvent: null,
  lastSyncedAt: null,
  globalSearch: "",
  setGlobalSearch: () => { },
  setBranch: () => { },
  refreshAll: async () => { },
});

export function BranchProvider({
  children,
  tenantId = DEFAULT_TENANT_ID,
}: {
  children: React.ReactNode;
  tenantId?: string;
}) {
  const [context, setContext] = useState<ClinicContextResponse | null>(null);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedBranchId, setSelectedBranchId] = useState<string | null>(null);
  const [requestedScope, setRequestedScope] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [globalSearch, setGlobalSearch] = useState<string>("");

  const refreshAll = useCallback(async () => {
    try {
      const branchParam = requestedScope === "all" ? null : selectedBranchId;
      const [ctxResult, sumResult] = await Promise.allSettled([
        clinicApi.getContext(tenantId, selectedBranchId, requestedScope),
        clinicApi.getDashboardSummary(tenantId, branchParam),
      ]);

      if (ctxResult.status === "fulfilled") {
        setContext(ctxResult.value);
      }
      if (sumResult.status === "fulfilled") {
        setSummary(sumResult.value);
      }

      if (ctxResult.status === "rejected" && sumResult.status === "rejected") {
        setError(ctxResult.reason?.message || "Failed to load clinic dashboard state");
      } else if (sumResult.status === "rejected") {
        setError(sumResult.reason?.message || "Failed to load live dashboard metrics");
      } else if (ctxResult.status === "rejected") {
        setError(ctxResult.reason?.message || "Failed to load clinic context");
      } else {
        setError(null);
      }

      if (ctxResult.status === "fulfilled" || sumResult.status === "fulfilled") {
        setLastSyncedAt(new Date().toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
      }
    } catch (err: any) {
      setError(err?.message || "Failed to load clinic dashboard state");
    } finally {
      setLoading(false);
    }
  }, [tenantId, selectedBranchId, requestedScope]);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  const { isConnected: sseConnected, lastEvent: lastSseEvent } = useClinicSSE(tenantId, (event) => {
    if (event !== "CONNECTED") {
      refreshAll();
    }
  });

  const setBranch = useCallback((branchId: string | null, nextScope?: "branch" | "all") => {
    if (nextScope === "all") {
      setRequestedScope("all");
      setSelectedBranchId(null);
    } else {
      setRequestedScope(null);
      setSelectedBranchId(branchId);
    }
  }, []);

  const activeBranchId = requestedScope === "all" ? null : (selectedBranchId || context?.active_branch?.id || null);

  return (
    <BranchCtx.Provider
      value={{
        tenantId,
        context,
        summary,
        loading,
        error,
        selectedBranchId: activeBranchId,
        scope: context?.mode || "single",
        sseConnected,
        lastSseEvent,
        lastSyncedAt,
        globalSearch,
        setGlobalSearch,
        setBranch,
        refreshAll,
      }}
    >
      {children}
    </BranchCtx.Provider>
  );
}

export function useBranchContext() {
  return useContext(BranchCtx);
}
