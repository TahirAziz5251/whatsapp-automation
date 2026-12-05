"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  BookOpen,
  Download,
  Printer,
  RefreshCw,
  Search,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { clinicApi } from "@/lib/api";
import { useBranchContext } from "@/context/BranchContext";
import {
  ClinicReportsResponse,
  ReportPeriodKey,
} from "@/components/reception/reports/ReportsTypes";

const PERIOD_TABS: { key: ReportPeriodKey; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "7d", label: "Last 7 Days" },
  { key: "30d", label: "Last 30 Days" },
  { key: "custom", label: "Custom" },
];

function RingGauge({
  pct,
  strokeColor,
  textClass,
}: {
  pct: number | null;
  strokeColor: string;
  textClass: string;
}) {
  const circumference = 2 * Math.PI * 20; // r = 20 -> 125.66
  const safePct = pct === null || Number.isNaN(pct) ? 0 : Math.min(100, Math.max(0, pct));
  const offset = circumference * (1 - safePct / 100);

  return (
    <div className="relative w-14 h-14 shrink-0 flex items-center justify-center">
      <svg className="w-14 h-14 -rotate-90" viewBox="0 0 48 48">
        <circle
          cx="24"
          cy="24"
          r="20"
          fill="none"
          stroke="#E3ECEA"
          strokeWidth="4.5"
        />
        <circle
          cx="24"
          cy="24"
          r="20"
          fill="none"
          stroke={strokeColor}
          strokeWidth="4.5"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
        />
      </svg>
      <span className={`absolute text-[11.5px] font-bold tabular-nums ${textClass}`}>
        {pct === null ? "—" : `${Math.round(safePct)}%`}
      </span>
    </div>
  );
}

export default function ReceptionReportsPage() {
  const { tenantId, selectedBranchId, scope, lastSseEvent, globalSearch } =
    useBranchContext();

  const [period, setPeriod] = useState<ReportPeriodKey>("7d");
  const [customStart, setCustomStart] = useState<string>("");
  const [customEnd, setCustomEnd] = useState<string>("");
  const [doctorFilter, setDoctorFilter] = useState<string>("");

  const [data, setData] = useState<ClinicReportsResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadReports = useCallback(async () => {
    if (period === "custom" && (!customStart || !customEnd)) {
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await clinicApi.getReports(tenantId, {
        period,
        start_date: period === "custom" ? customStart : null,
        end_date: period === "custom" ? customEnd : null,
        branch_id: scope === "all" ? null : selectedBranchId,
      });
      setData(res);
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to load clinic reports and analytics");
    } finally {
      setLoading(false);
    }
  }, [tenantId, period, customStart, customEnd, scope, selectedBranchId]);

  useEffect(() => {
    loadReports();
  }, [loadReports]);

  useEffect(() => {
    if (!lastSseEvent) return;
    if (
      [
        "BOOKING_CREATED",
        "PATIENT_CHECKED_IN",
        "WALK_IN_ADDED",
        "CONSULTATION_STARTED",
        "CONSULTATION_COMPLETED",
        "QUEUE_UPDATED",
        "FOLLOWUP_UPDATED",
        "INBOX_UPDATED",
        "BRANCH_UPDATED",
      ].includes(lastSseEvent.event)
    ) {
      loadReports();
    }
  }, [lastSseEvent, loadReports]);

  const combinedQuery = useMemo(() => {
    return (doctorFilter.trim() || globalSearch.trim()).toLowerCase();
  }, [doctorFilter, globalSearch]);

  const filteredDoctors = useMemo(() => {
    const docs = data?.doctor_performance || [];
    if (!combinedQuery) return docs;
    return docs.filter(
      (d) =>
        d.doctor_name.toLowerCase().includes(combinedQuery) ||
        d.department.toLowerCase().includes(combinedQuery) ||
        (d.room_number || "").toLowerCase().includes(combinedQuery)
    );
  }, [data?.doctor_performance, combinedQuery]);

  const handleExportCsv = () => {
    if (!data) return;
    const esc = (v: any) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const headers = [
      "Doctor",
      "Department",
      "Room",
      "Total Visits",
      "Completed Visits",
      "Avg Consult (min)",
      "Avg Wait (min)",
      "No-Shows",
      "Follow-ups",
      `Revenue (${data.currency})`,
    ];
    const lines = [
      headers.map(esc).join(","),
      ...filteredDoctors.map((d) =>
        [
          d.doctor_name,
          d.department,
          d.room_number,
          d.total_visits,
          d.completed_visits,
          d.avg_consult_minutes ?? "",
          d.avg_wait_minutes ?? "",
          d.no_shows,
          d.follow_ups,
          d.revenue_pkr,
        ]
          .map(esc)
          .join(",")
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `clinic-report-${data.period.start_date}-to-${data.period.end_date}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const kpis = data?.kpis;
  const currency = data?.currency || "PKR";
  const waitTarget = kpis?.wait_target_minutes ?? 15;

  // Daily chart scaling strictly from real DB series
  const dailyMax = useMemo(() => {
    const pts = data?.daily_volume || [];
    const maxVal = Math.max(...pts.map((p) => Math.max(p.booked, p.walk_in)), 0);
    return maxVal > 0 ? maxVal : 1;
  }, [data?.daily_volume]);

  // Donut segments strictly reconciling Outcome Breakdown
  const donutSegments = useMemo(() => {
    const ob = data?.outcome_breakdown;
    const total = ob?.total_visits || 0;
    const C = 2 * Math.PI * 46; // 289.03
    if (!ob || total <= 0) {
      return { total: 0, C, items: [] as { label: string; count: number; pct: number; color: string; dotClass: string; dash: number; offset: number }[] };
    }
    const defs = [
      { label: "Completed", count: ob.completed, color: "#0F766E", dotClass: "bg-gt-primary" },
      { label: "No-Shows", count: ob.no_shows, color: "#DC2626", dotClass: "bg-gt-badge-red" },
      { label: "Cancelled", count: ob.cancelled, color: "#F59E0B", dotClass: "bg-gt-badge-amber" },
      { label: "Scheduled / Active", count: ob.active_scheduled, color: "#2563EB", dotClass: "bg-gt-badge-blue" },
    ];
    let accOffset = 0;
    const items = defs.map((d) => {
      const pct = (d.count / total) * 100;
      const dash = (d.count / total) * C;
      const item = { ...d, pct, dash, offset: -accOffset };
      accOffset += dash;
      return item;
    });
    return { total, C, items };
  }, [data?.outcome_breakdown]);

  return (
    <div className="w-full max-w-[1140px] mx-auto flex flex-col gap-6 pb-8">
      {/* Header & Period / Export Toolbar */}
      <section className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-[24px] leading-[32px] font-bold tracking-[-0.02em] text-gt-ink">
            Reports &amp; Analytics
          </h1>
          <p className="text-[14px] text-gt-muted mt-1">
            Real-time clinic performance, patient flow, and WhatsApp AI efficiency
            {data?.period?.label ? ` • ${data.period.label}` : ""}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <div
            role="group"
            aria-label="Date range filter"
            className="inline-flex items-center p-1 rounded-lg bg-gt-surface border border-gt-line"
          >
            {PERIOD_TABS.map((tab) => {
              const active = period === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => {
                    if (tab.key === "custom" && (!customStart || !customEnd) && data?.period) {
                      setCustomStart(data.period.start_date);
                      setCustomEnd(data.period.end_date);
                    }
                    setPeriod(tab.key);
                  }}
                  className={`px-3 py-1.5 rounded-md text-[12.5px] font-medium transition-colors ${
                    active
                      ? "bg-gt-primary text-white"
                      : "text-gt-muted hover:text-gt-ink"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={!data}
            className="inline-flex items-center gap-2 h-10 px-4 rounded-lg bg-gt-surface border border-gt-line text-[13.5px] font-semibold text-gt-ink hover:bg-gt-surface-low disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            <span>Export CSV</span>
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 h-10 px-4 rounded-lg bg-gt-primary text-white text-[13.5px] font-semibold hover:bg-gt-primary/90"
          >
            <Printer className="w-4 h-4" />
            <span>Print Report</span>
          </button>
        </div>
      </section>

      {/* Custom Date Range Pickers */}
      {period === "custom" && (
        <div className="bg-gt-surface rounded-xl border border-gt-line px-4 py-3 flex flex-wrap items-center gap-3 print:hidden">
          <span className="text-[12.5px] font-semibold text-gt-ink">Custom Date Range:</span>
          <input
            type="date"
            value={customStart}
            onChange={(e) => setCustomStart(e.target.value)}
            className="h-9 px-3 rounded-lg border border-gt-line bg-gt-surface-low text-[13px] text-gt-ink"
          />
          <span className="text-gt-muted text-[12px]">to</span>
          <input
            type="date"
            value={customEnd}
            onChange={(e) => setCustomEnd(e.target.value)}
            className="h-9 px-3 rounded-lg border border-gt-line bg-gt-surface-low text-[13px] text-gt-ink"
          />
          <button
            type="button"
            onClick={loadReports}
            className="h-9 px-3.5 rounded-lg bg-gt-primary text-white text-[12.5px] font-semibold hover:bg-gt-primary/90"
          >
            Apply Range
          </button>
        </div>
      )}

      {/* Error State */}
      {errorMsg && (
        <div className="flex items-center justify-between px-4 py-3 rounded-xl bg-gt-danger-bg border border-gt-danger/20 text-gt-danger text-[13px]">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={loadReports}
            className="inline-flex items-center gap-1.5 font-semibold underline"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Retry
          </button>
        </div>
      )}

      {/* 4 KPI Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Card 1: Total Patient Visits */}
        <div className="bg-gt-surface rounded-xl border border-gt-line overflow-hidden">
          <div className="h-1.5 bg-gt-primary w-full" />
          <div className="p-4">
            <div className="text-[12px] font-medium text-gt-muted">Total Patient Visits</div>
            <div className="text-[36px] leading-[40px] font-bold tracking-[-0.02em] text-gt-ink tabular-nums mt-1">
              {loading && !kpis ? "—" : kpis?.total_visits ?? 0}
            </div>
            <div className="flex items-center gap-1 mt-2 text-[12px] font-medium">
              {kpis?.delta_vs_prev_pct === null || kpis?.delta_vs_prev_pct === undefined ? (
                <span className="text-gt-muted">
                  {kpis ? `Prior period: ${kpis.prev_visits} visits` : "Loading SQL totals..."}
                </span>
              ) : kpis.delta_vs_prev_pct >= 0 ? (
                <span className="inline-flex items-center gap-1 text-gt-success">
                  <TrendingUp className="w-3.5 h-3.5" />
                  +{kpis.delta_vs_prev_pct}% vs prior period
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-gt-warn">
                  <TrendingDown className="w-3.5 h-3.5" />
                  {kpis.delta_vs_prev_pct}% vs prior period
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Card 2: Completion Rate */}
        <div className="bg-gt-surface rounded-xl border border-gt-line overflow-hidden">
          <div className="h-1.5 bg-gt-success w-full" />
          <div className="p-4 flex items-center justify-between gap-3">
            <div>
              <div className="text-[12px] font-medium text-gt-muted">Completion Rate</div>
              <div className="text-[36px] leading-[40px] font-bold tracking-[-0.02em] text-gt-ink tabular-nums mt-1">
                {kpis?.completion_rate_pct !== null && kpis?.completion_rate_pct !== undefined
                  ? `${kpis.completion_rate_pct}%`
                  : "—"}
              </div>
              <div className="mt-2 text-[12px] text-gt-muted tabular-nums">
                {kpis
                  ? `${kpis.completed_count} completed • ${kpis.no_show_count} no-shows`
                  : "Loading..."}
              </div>
            </div>
            <RingGauge
              pct={kpis?.completion_rate_pct ?? null}
              strokeColor="#15803D"
              textClass="text-gt-success"
            />
          </div>
        </div>

        {/* Card 3: Avg Wait Time */}
        <div className="bg-gt-surface rounded-xl border border-gt-line overflow-hidden">
          <div className="h-1.5 bg-gt-info w-full" />
          <div className="p-4">
            <div className="text-[12px] font-medium text-gt-muted">Avg Wait Time</div>
            <div className="text-[34px] leading-[40px] font-bold tracking-[-0.02em] text-gt-ink tabular-nums mt-1">
              {kpis?.avg_wait_minutes !== null && kpis?.avg_wait_minutes !== undefined
                ? `${Math.round(kpis.avg_wait_minutes)} min`
                : "—"}
            </div>
            <div className="mt-2 text-[12px] font-medium text-gt-info">
              {kpis && kpis.wait_samples_count > 0
                ? `Target < ${waitTarget} min (${kpis.wait_samples_count} timed)`
                : `Target < ${waitTarget} min • No timed check-ins`}
            </div>
          </div>
        </div>

        {/* Card 4: WhatsApp AI Resolution */}
        <div className="bg-gt-surface rounded-xl border border-gt-line overflow-hidden">
          <div className="h-1.5 bg-gt-progress w-full" />
          <div className="p-4 flex items-center justify-between gap-3">
            <div>
              <div className="text-[12px] font-medium text-gt-muted">WhatsApp AI Resolution</div>
              <div className="text-[36px] leading-[40px] font-bold tracking-[-0.02em] text-gt-ink tabular-nums mt-1">
                {kpis?.whatsapp_ai_resolution_pct !== null &&
                kpis?.whatsapp_ai_resolution_pct !== undefined
                  ? `${kpis.whatsapp_ai_resolution_pct}%`
                  : "—"}
              </div>
              <div className="mt-2 text-[12px] text-gt-muted tabular-nums">
                {kpis
                  ? kpis.whatsapp_total_chats > 0
                    ? `${kpis.whatsapp_ai_resolved_chats} of ${kpis.whatsapp_total_chats} chats resolved`
                    : "No WhatsApp chats in period"
                  : "Loading..."}
              </div>
            </div>
            <RingGauge
              pct={kpis?.whatsapp_ai_resolution_pct ?? null}
              strokeColor="#6D28D9"
              textClass="text-gt-progress"
            />
          </div>
        </div>
      </section>

      {/* 3 Analytics Visualization Cards */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Daily Patient Volume Bar Chart */}
        <div className="bg-gt-surface rounded-xl border border-gt-line p-5 flex flex-col justify-between lg:col-span-4">
          <div className="flex items-start justify-between gap-2 mb-4">
            <div>
              <h2 className="text-[16px] font-bold text-gt-ink">
                Daily Patient Volume
              </h2>
              <p className="text-[12px] text-gt-muted">
                Booked appointments vs walk-in registrations
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11.5px] shrink-0">
              <span className="flex items-center gap-1.5 text-gt-ink">
                <span className="w-2.5 h-2.5 rounded-sm bg-gt-primary" />
                Booked
              </span>
              <span className="flex items-center gap-1.5 text-gt-ink">
                <span className="w-2.5 h-2.5 rounded-sm bg-[#5EEAD4]" />
                Walk-in
              </span>
            </div>
          </div>

          <div
            className="grid gap-2 items-end h-52 pt-4 border-b border-gt-line pb-2"
            style={{
              gridTemplateColumns: `repeat(${Math.max(1, data?.daily_volume?.length || 7)}, minmax(0, 1fr))`,
            }}
          >
            {(data?.daily_volume || []).map((pt) => {
              const bookedPct = pt.booked > 0 ? Math.max(8, Math.round((pt.booked / dailyMax) * 100)) : 2;
              const walkInPct = pt.walk_in > 0 ? Math.max(8, Math.round((pt.walk_in / dailyMax) * 100)) : 2;
              return (
                <div key={pt.date + pt.label} className="flex flex-col items-center gap-2 h-full justify-end">
                  <div className="flex items-end gap-1 w-full justify-center h-40">
                    <div
                      className={`w-3 rounded-t transition-all ${
                        pt.booked > 0 ? "bg-gt-primary" : "bg-gt-line"
                      }`}
                      style={{ height: `${bookedPct}%` }}
                      title={`${pt.label}: Booked ${pt.booked}`}
                    />
                    <div
                      className={`w-3 rounded-t transition-all ${
                        pt.walk_in > 0 ? "bg-[#5EEAD4]" : "bg-gt-line"
                      }`}
                      style={{ height: `${walkInPct}%` }}
                      title={`${pt.label}: Walk-in ${pt.walk_in}`}
                    />
                  </div>
                  <span className="text-[11px] text-gt-muted truncate max-w-full">{pt.label}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Visit & Outcome Breakdown Donut */}
        <div className="lg:col-span-4 bg-gt-surface rounded-xl border border-gt-line p-5 flex flex-col justify-between">
          <div className="mb-4">
            <h2 className="text-[16px] font-bold text-gt-ink">
              Visit &amp; Outcome Breakdown
            </h2>
            <p className="text-[12px] text-gt-muted">
              Appointment completion &amp; attendance
            </p>
          </div>

          <div className="flex flex-col sm:flex-row lg:flex-col xl:flex-row items-center justify-center gap-5 flex-1">
            <div className="relative w-44 h-44 shrink-0 flex items-center justify-center">
              <svg className="w-44 h-44 -rotate-90" viewBox="0 0 120 120">
                <circle
                  cx="60"
                  cy="60"
                  r="46"
                  fill="none"
                  stroke="#E3ECEA"
                  strokeWidth="14"
                />
                {donutSegments.items
                  .filter((seg) => seg.count > 0)
                  .map((seg) => (
                    <circle
                      key={seg.label}
                      cx="60"
                      cy="60"
                      r="46"
                      fill="none"
                      stroke={seg.color}
                      strokeWidth="14"
                      strokeDasharray={`${seg.dash} ${donutSegments.C}`}
                      strokeDashoffset={seg.offset}
                    />
                  ))}
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="text-[24px] font-bold text-gt-ink tabular-nums leading-none">
                  {donutSegments.total}
                </span>
                <span className="text-[10px] font-bold tracking-[0.06em] text-gt-muted uppercase mt-1">
                  Total Visits
                </span>
              </div>
            </div>

            <div className="w-full space-y-2.5">
              {(donutSegments.items.length > 0
                ? donutSegments.items
                : [
                    { label: "Completed", count: 0, pct: 0, dotClass: "bg-gt-primary" },
                    { label: "No-Shows", count: 0, pct: 0, dotClass: "bg-gt-badge-red" },
                    { label: "Cancelled", count: 0, pct: 0, dotClass: "bg-gt-badge-amber" },
                    { label: "Scheduled / Active", count: 0, pct: 0, dotClass: "bg-gt-badge-blue" },
                  ]
              ).map((seg) => (
                <div key={seg.label} className="flex items-center justify-between gap-2 text-[12px]">
                  <span className="flex items-center gap-2 text-gt-ink shrink-0">
                    <span className={`w-2.5 h-2.5 rounded-sm shrink-0 ${seg.dotClass}`} />
                    <span>{seg.label}</span>
                  </span>
                  <span className="flex items-center gap-2 tabular-nums shrink-0">
                    <span className="font-semibold text-gt-ink w-8 text-right">{seg.count}</span>
                    <span className="text-gt-muted w-12 text-right">
                      {donutSegments.total > 0 ? `${seg.pct.toFixed(1)}%` : "0.0%"}
                    </span>
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Queue & Wait Time by Doctor */}
        <div className="bg-gt-surface rounded-xl border border-gt-line p-5 flex flex-col justify-between lg:col-span-4">
          <div className="mb-4">
            <h2 className="text-[16px] font-bold text-gt-ink">
              Queue &amp; Wait Time by Doctor
            </h2>
            <p className="text-[12px] text-gt-muted">
              Average wait duration against {waitTarget} min clinic target
            </p>
          </div>

          <div className="space-y-4 flex-1 flex flex-col justify-center">
            {(data?.doctor_performance || []).length === 0 ? (
              <div className="text-[13px] text-gt-muted">No active doctors found in PostgreSQL.</div>
            ) : (
              (data?.doctor_performance || []).map((doc) => {
                const wait = doc.avg_wait_minutes;
                const isOver = wait !== null && wait >= waitTarget;
                const barPct =
                  wait !== null
                    ? Math.min(100, Math.max(8, Math.round((wait / Math.max(waitTarget * 1.5, 20)) * 100)))
                    : 0;
                const subline =
                  wait === null
                    ? `${doc.department} • Awaiting timed check-ins`
                    : doc.wait_vs_target_minutes !== null && doc.wait_vs_target_minutes < 0
                    ? `${doc.department} • ${Math.abs(doc.wait_vs_target_minutes)} min under target`
                    : doc.wait_vs_target_minutes === 0
                    ? `${doc.department} • At target limit`
                    : `${doc.department} • +${doc.wait_vs_target_minutes} min over target`;

                return (
                  <div key={doc.doctor_id}>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-[13.5px] font-semibold text-gt-ink">
                        {doc.doctor_name}
                      </span>
                      <span
                        className={`text-[13.5px] font-semibold tabular-nums ${
                          wait === null
                            ? "text-gt-muted"
                            : isOver
                            ? "text-gt-warn"
                            : "text-gt-success"
                        }`}
                      >
                        {wait !== null ? `${Math.round(wait)} min` : "—"}
                      </span>
                    </div>
                    <div className="w-full h-2.5 rounded-full bg-gt-surface-low overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          wait === null
                            ? "bg-gt-line"
                            : isOver
                            ? "bg-gt-badge-amber"
                            : "bg-gt-primary"
                        }`}
                        style={{ width: `${barPct}%` }}
                      />
                    </div>
                    <div className="mt-1 text-[11.5px] text-gt-muted">{subline}</div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </section>

      {/* Doctor & Department Performance Breakdown Table */}
      <section className="bg-gt-surface rounded-xl border border-gt-line overflow-hidden">
        <div className="p-5 border-b border-gt-line flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-[16px] font-bold text-gt-ink">
              Doctor &amp; Department Performance Breakdown
            </h2>
            <p className="text-[12px] text-gt-muted">
              Detailed consultation throughput, wait times, follow-ups, and SQL-reconciled fee revenue
            </p>
          </div>
          <div className="relative w-full sm:w-64 print:hidden">
            <Search className="w-4 h-4 text-gt-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={doctorFilter}
              onChange={(e) => setDoctorFilter(e.target.value)}
              placeholder="Filter doctor or department..."
              className="w-full h-10 pl-9 pr-3 rounded-lg border border-gt-line bg-gt-surface-low text-[13.5px] text-gt-ink placeholder:text-gt-muted focus:outline-none focus:ring-2 focus:ring-gt-focus"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-gt-surface-low border-b border-gt-line">
                <th className="py-3 px-5 text-[10.5px] font-bold uppercase tracking-[0.06em] text-gt-muted">
                  Doctor
                </th>
                <th className="py-3 px-5 text-[10.5px] font-bold uppercase tracking-[0.06em] text-gt-muted">
                  Department
                </th>
                <th className="py-3 px-5 text-[10.5px] font-bold uppercase tracking-[0.06em] text-gt-muted text-right">
                  Total Visits
                </th>
                <th className="py-3 px-5 text-[10.5px] font-bold uppercase tracking-[0.06em] text-gt-muted text-right">
                  Avg Consult
                </th>
                <th className="py-3 px-5 text-[10.5px] font-bold uppercase tracking-[0.06em] text-gt-muted text-right">
                  Avg Wait
                </th>
                <th className="py-3 px-5 text-[10.5px] font-bold uppercase tracking-[0.06em] text-gt-muted text-right">
                  No-Shows
                </th>
                <th className="py-3 px-5 text-[10.5px] font-bold uppercase tracking-[0.06em] text-gt-muted text-right">
                  Follow-ups
                </th>
                <th className="py-3 px-5 text-[10.5px] font-bold uppercase tracking-[0.06em] text-gt-muted text-right">
                  Revenue ({currency})
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gt-line">
              {loading && !data ? (
                <tr>
                  <td colSpan={8} className="py-8 px-5 text-center text-[13px] text-gt-muted">
                    Loading live PostgreSQL report breakdown...
                  </td>
                </tr>
              ) : filteredDoctors.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 px-5 text-center text-[13px] text-gt-muted">
                    No doctors match the current filter.
                  </td>
                </tr>
              ) : (
                filteredDoctors.map((doc) => (
                  <tr key={doc.doctor_id} className="hover:bg-gt-primary-50/70 transition-colors">
                    <td className="py-3.5 px-5">
                      <div className="text-[14px] font-semibold text-gt-ink">{doc.doctor_name}</div>
                      {doc.room_number && (
                        <div className="text-[11.5px] text-gt-muted">{doc.room_number}</div>
                      )}
                    </td>
                    <td className="py-3.5 px-5 text-[13.5px] text-gt-muted">{doc.department}</td>
                    <td className="py-3.5 px-5 text-[13.5px] text-gt-ink text-right tabular-nums">
                      {doc.total_visits}
                    </td>
                    <td className="py-3.5 px-5 text-[13.5px] text-gt-ink text-right tabular-nums">
                      {doc.avg_consult_minutes !== null ? `${Math.round(doc.avg_consult_minutes)} min` : "—"}
                    </td>
                    <td className="py-3.5 px-5 text-right">
                      {doc.avg_wait_minutes === null ? (
                        <span className="text-[12.5px] text-gt-muted">—</span>
                      ) : (
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[12px] font-medium tabular-nums ${
                            doc.avg_wait_minutes >= waitTarget
                              ? "bg-gt-warn-bg text-gt-warn"
                              : "bg-gt-success-bg text-gt-success"
                          }`}
                        >
                          {Math.round(doc.avg_wait_minutes)} min
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-5 text-[13.5px] text-gt-ink text-right tabular-nums">
                      {doc.no_shows}
                    </td>
                    <td className="py-3.5 px-5 text-[13.5px] text-gt-ink text-right tabular-nums">
                      {doc.follow_ups}
                    </td>
                    <td className="py-3.5 px-5 text-[13.5px] font-semibold text-gt-ink text-right tabular-nums">
                      {currency} {Math.round(doc.revenue_pkr).toLocaleString("en-US")}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* PostgreSQL & KB Telemetry Footer */}
      {data && (
        <section className="px-4 py-3 rounded-xl bg-gt-surface border border-gt-line flex flex-wrap items-center justify-between gap-3 text-[12px] text-gt-muted">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-gt-primary shrink-0" />
            <span>
              Reconciled directly from PostgreSQL ({data.branch.code}) •{" "}
              <strong className="text-gt-ink">{data.telemetry.kb_docs_count}</strong> active KB policy docs
            </span>
          </div>
          <div className="flex items-center gap-4 tabular-nums">
            <span>
              Completed Revenue: <strong className="text-gt-ink">{currency} {Math.round(kpis?.gross_revenue_pkr || 0).toLocaleString("en-US")}</strong>
            </span>
            <span>
              Outbox Dispatched: <strong className="text-gt-success">{data.telemetry.outbox_dispatched}</strong>
              {data.telemetry.outbox_failed > 0 && (
                <> • Failed: <strong className="text-gt-danger">{data.telemetry.outbox_failed}</strong></>
              )}
            </span>
          </div>
        </section>
      )}
    </div>
  );
}
