"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Info,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Wallet,
} from "lucide-react";
import { clinicApi } from "@/lib/api";
import { useBranchContext } from "@/context/BranchContext";
import {
  ServiceCatalogItem,
  ServiceCategory,
  ServicesResponse,
  WhatsAppBookingMode,
} from "@/components/reception/services/ServicesTypes";
import {
  ServiceFormModal,
  WalkInPolicyModal,
} from "@/components/reception/services/ServiceModal";

const CATEGORY_TABS: ("All" | ServiceCategory)[] = [
  "All",
  "Consultations",
  "Diagnostics",
  "Procedures",
  "Follow-ups",
];

function categoryPillClass(category: ServiceCategory): string {
  switch (category) {
    case "Consultations":
      return "bg-gt-info-bg text-gt-info";
    case "Diagnostics":
      return "bg-gt-progress-bg text-gt-progress";
    case "Procedures":
      return "bg-gt-neutral-bg text-gt-neutral";
    case "Follow-ups":
      return "bg-gt-primary-100 text-gt-primary";
    default:
      return "bg-gt-neutral-bg text-gt-neutral";
  }
}

function bookingModeBadge(mode: WhatsAppBookingMode) {
  switch (mode) {
    case "ENABLED":
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-gt-success-bg text-gt-success text-[12px] font-medium">
          <span className="w-1.5 h-1.5 rounded-full bg-gt-success" />
          Enabled
        </span>
      );
    case "REQUIRES_SLOT":
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-gt-warn-bg text-gt-warn text-[12px] font-medium">
          <span className="w-1.5 h-1.5 rounded-full bg-gt-warn" />
          Requires Slot
        </span>
      );
    case "WALK_IN_ONLY":
      return (
        <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-gt-neutral-bg text-gt-neutral text-[12px] font-medium">
          Walk-in Only
        </span>
      );
    case "UNPRICED":
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-gt-warn-bg text-gt-warn text-[12px] font-medium">
          <span className="w-1.5 h-1.5 rounded-full bg-gt-warn" />
          Desk Quote
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-gt-danger-bg text-gt-danger text-[12px] font-medium">
          Paused
        </span>
      );
  }
}

function formatMoney(amount: number | null | undefined, currency: string): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) return "Not set";
  return `${currency} ${Math.round(amount).toLocaleString("en-US")}`;
}

export default function ReceptionServicesPage() {
  const {
    tenantId,
    selectedBranchId,
    scope,
    lastSseEvent,
    globalSearch,
    refreshAll,
  } = useBranchContext();

  const [data, setData] = useState<ServicesResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [activeCategory, setActiveCategory] = useState<"All" | ServiceCategory>("All");
  const [localSearch, setLocalSearch] = useState<string>("");
  const [includeInactive, setIncludeInactive] = useState<boolean>(false);
  const [kbOpen, setKbOpen] = useState<boolean>(false);

  const [modalOpen, setModalOpen] = useState<boolean>(false);
  const [modalMode, setModalMode] = useState<"create" | "edit">("create");
  const [editingService, setEditingService] = useState<ServiceCatalogItem | null>(null);
  const [policyModalOpen, setPolicyModalOpen] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const [toast, setToast] = useState<{ msg: string; tone: "ok" | "warn" } | null>(null);

  const showToast = useCallback((msg: string, tone: "ok" | "warn" = "ok") => {
    setToast({ msg, tone });
    setTimeout(() => setToast(null), 4000);
  }, []);

  const loadServices = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await clinicApi.getServices(tenantId, {
        branch_id: scope === "all" ? null : selectedBranchId,
        include_inactive: includeInactive,
      });
      setData(res);
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to load clinic services and fee schedule");
    } finally {
      setLoading(false);
    }
  }, [tenantId, scope, selectedBranchId, includeInactive]);

  useEffect(() => {
    loadServices();
  }, [loadServices]);

  useEffect(() => {
    if (!lastSseEvent) return;
    if (
      [
        "SERVICES_UPDATED",
        "DOCTOR_STATUS_UPDATED",
        "DOCTOR_BREAK_TOGGLED",
        "BRANCH_UPDATED",
      ].includes(lastSseEvent.event)
    ) {
      loadServices();
    }
  }, [lastSseEvent, loadServices]);

  const combinedQuery = useMemo(() => {
    const q1 = localSearch.trim().toLowerCase();
    const q2 = globalSearch.trim().toLowerCase();
    return q1 || q2;
  }, [localSearch, globalSearch]);

  const filteredServices = useMemo(() => {
    const items = data?.services || [];
    return items.filter((item) => {
      const catMatch = activeCategory === "All" || item.category === activeCategory;
      if (!catMatch) return false;
      if (!combinedQuery) return true;
      const haystack = [
        item.name,
        item.service_code,
        item.category,
        item.doctor_or_dept,
        item.department_label || "",
        item.preparation_notes || "",
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(combinedQuery);
    });
  }, [data?.services, activeCategory, combinedQuery]);

  const handleExportCsv = () => {
    const rows = filteredServices;
    if (!rows.length) {
      showToast("No services loaded to export", "warn");
      return;
    }
    const currency = data?.currency || "PKR";
    const esc = (v: any) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const headers = [
      "Service Code",
      "Service Name",
      "Category",
      "Doctor / Department",
      "Duration (min)",
      `Standard Fee (${currency})`,
      `Follow-up Fee (${currency})`,
      "WhatsApp AI Booking",
      "Status",
      "Source",
      "Notes",
    ];
    const csvLines = [
      headers.map(esc).join(","),
      ...rows.map((r) =>
        [
          r.service_code,
          r.name,
          r.category,
          r.doctor_or_dept,
          r.duration_minutes ?? "",
          r.standard_fee_pkr ?? "",
          r.follow_up_fee_pkr ?? "",
          r.whatsapp_booking_mode,
          r.is_active ? "Active" : "Inactive",
          r.source_type,
          r.preparation_notes || "",
        ]
          .map(esc)
          .join(",")
      ),
    ];
    const blob = new Blob([csvLines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `clinic-services-tariff-${(data?.branch?.code || "clinic").toLowerCase()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Exported ${rows.length} service tariffs as CSV`);
  };

  const openCreateModal = () => {
    setModalMode("create");
    setEditingService(null);
    setModalError(null);
    setModalOpen(true);
  };

  const openEditModal = (svc: ServiceCatalogItem) => {
    setModalMode("edit");
    setEditingService(svc);
    setModalError(null);
    setModalOpen(true);
  };

  const handleSaveService = async (payload: any) => {
    setSubmitting(true);
    setModalError(null);
    try {
      if (modalMode === "create") {
        await clinicApi.createService(
          {
            ...payload,
            branch_id: scope === "all" ? null : selectedBranchId,
          },
          tenantId
        );
        showToast(`Added "${payload.name}" to PostgreSQL & WhatsApp AI tariff catalog`);
      } else if (editingService) {
        await clinicApi.updateService(editingService.id, payload, tenantId);
        showToast(`Updated "${payload.name}" — synced to WhatsApp AI quotes`);
      }
      setModalOpen(false);
      await loadServices();
      await refreshAll();
    } catch (err: any) {
      setModalError(err?.message || "Failed to save service tariff");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveWalkInPolicy = async (surcharge: number, note: string) => {
    setSubmitting(true);
    try {
      await clinicApi.updateTariffPolicy(
        {
          walk_in_surcharge_pkr: surcharge,
          walk_in_surcharge_note: note,
        },
        tenantId
      );
      setPolicyModalOpen(false);
      showToast(`Walk-in surcharge updated to ${data?.currency || "PKR"} ${surcharge.toLocaleString()}`);
      await loadServices();
    } catch (err: any) {
      showToast(err?.message || "Unable to update walk-in surcharge", "warn");
    } finally {
      setSubmitting(false);
    }
  };

  const currency = data?.currency || "PKR";
  const kpis = data?.kpis;
  const counts = data?.category_counts || {};

  return (
    <div className="w-full max-w-[1140px] mx-auto flex flex-col gap-6 pb-8">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-[24px] leading-[32px] font-bold tracking-[-0.02em] text-gt-ink">
            Services &amp; Fees
          </h1>
          <p className="text-[14px] text-gt-muted mt-1">
            Dynamic clinic service catalog, consultation tariffs, and real-time pricing synced to WhatsApp AI
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={handleExportCsv}
            className="h-10 px-4 rounded-lg bg-gt-surface border border-gt-line text-gt-ink text-[14px] font-semibold hover:bg-gt-surface-low transition-colors inline-flex items-center gap-2 focus:outline-none focus:ring-2 focus:ring-gt-focus"
          >
            <Download className="w-4 h-4" />
            <span>Export Tariff</span>
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="h-10 px-4 rounded-lg bg-gt-primary text-white text-[14px] font-semibold hover:bg-gt-primary/90 transition-colors inline-flex items-center gap-2 focus:outline-none focus:ring-2 focus:ring-gt-focus"
          >
            <Plus className="w-4 h-4" />
            <span>Add Service</span>
          </button>
        </div>
      </div>

      {/* Info Banner */}
      <div className="flex items-start sm:items-center gap-3 px-4 py-3 rounded-xl bg-gt-info-bg border border-gt-line text-gt-info">
        <Info className="w-5 h-5 shrink-0 mt-0.5 sm:mt-0" />
        <p className="text-[12.5px] font-medium text-gt-ink">
          Fee changes sync immediately to WhatsApp AI booking quotes. Any manual tariff overrides or discount exceptions require Admin approval.
        </p>
      </div>

      {/* Error State */}
      {errorMsg && (
        <div className="flex items-center justify-between px-4 py-3 rounded-xl bg-gt-danger-bg border border-gt-danger/20 text-gt-danger text-[13px]">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={loadServices}
            className="inline-flex items-center gap-1.5 font-semibold underline"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Retry
          </button>
        </div>
      )}

      {/* 4 KPI Cards (Dynamic PostgreSQL + KB Grounded) */}
      <section aria-label="Service Tariff Summary" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-gt-surface rounded-xl border border-gt-line overflow-hidden flex flex-col">
          <div className="h-1.5 w-full bg-gt-primary" />
          <div className="p-4 flex flex-col gap-1">
            <span className="text-[12px] font-medium text-gt-muted">Active Services</span>
            <span className="text-[34px] leading-[40px] font-bold tracking-[-0.02em] text-gt-ink tabular-nums">
              {loading && !kpis ? "—" : kpis?.active_services_count ?? 0}
            </span>
            <span className="text-[12px] font-medium text-gt-success">
              {kpis
                ? `${kpis.whatsapp_synced_count} synced to WhatsApp AI`
                : "Checking PostgreSQL..."}
            </span>
          </div>
        </div>

        <div className="bg-gt-surface rounded-xl border border-gt-line overflow-hidden flex flex-col">
          <div className="h-1.5 w-full bg-gt-badge-blue" />
          <div className="p-4 flex flex-col gap-1">
            <span className="text-[12px] font-medium text-gt-muted">Avg Consultation Fee</span>
            <span className="text-[32px] leading-[40px] font-bold tracking-[-0.02em] text-gt-ink tabular-nums">
              {kpis?.avg_consultation_fee_pkr !== null && kpis?.avg_consultation_fee_pkr !== undefined
                ? `${currency} ${Math.round(kpis.avg_consultation_fee_pkr).toLocaleString("en-US")}`
                : "Not set"}
            </span>
            <span className="text-[12px] font-medium text-gt-muted">
              Across {kpis?.opd_departments_count ?? 0} OPD departments
            </span>
          </div>
        </div>

        <div className="bg-gt-surface rounded-xl border border-gt-line overflow-hidden flex flex-col">
          <div className="h-1.5 w-full bg-gt-branch-1" />
          <div className="p-4 flex flex-col gap-1">
            <div className="flex items-center justify-between">
              <span className="text-[12px] font-medium text-gt-muted">Walk-in Surcharge</span>
              <button
                type="button"
                onClick={() => setPolicyModalOpen(true)}
                className="text-[11px] font-semibold text-gt-primary hover:underline inline-flex items-center gap-1"
                title="Edit walk-in surcharge policy"
              >
                <Pencil className="w-3 h-3" /> Edit
              </button>
            </div>
            <span className="text-[32px] leading-[40px] font-bold tracking-[-0.02em] text-gt-ink tabular-nums">
              {currency} {Math.round(kpis?.walk_in_surcharge_pkr ?? 0).toLocaleString("en-US")}
            </span>
            <span className="text-[12px] font-medium text-gt-muted truncate">
              {kpis?.walk_in_surcharge_note || "Standard tariff applies"}
            </span>
          </div>
        </div>

        <div className="bg-gt-surface rounded-xl border border-gt-line overflow-hidden flex flex-col">
          <div className="h-1.5 w-full bg-gt-progress" />
          <div className="p-4 flex flex-col gap-1">
            <span className="text-[12px] font-medium text-gt-muted">Last Tariff Sync</span>
            <span className="text-[17px] leading-[24px] font-bold text-gt-ink pt-2 pb-2 tabular-nums truncate">
              {kpis?.last_sync_label || "—"}
            </span>
            <span className="text-[12px] font-medium text-gt-muted">
              Auto-verified by {kpis?.verified_by_code || data?.branch?.code || "DB"}
            </span>
          </div>
        </div>
      </section>

      {/* Search & Category Filter Bar */}
      <section className="bg-gt-surface rounded-xl border border-gt-line p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Service Categories">
          {CATEGORY_TABS.map((cat) => {
            const active = activeCategory === cat;
            const catCount = counts[cat];
            return (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveCategory(cat)}
                className={`px-3.5 py-1.5 rounded-full text-[12.5px] font-medium transition-colors inline-flex items-center gap-1.5 ${
                  active
                    ? "bg-gt-primary text-white"
                    : "bg-gt-surface-low text-gt-muted hover:bg-gt-line/60 hover:text-gt-ink"
                }`}
              >
                <span>{cat}</span>
                {catCount !== undefined && (
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[11px] tabular-nums ${
                      active ? "bg-white/20 text-white" : "bg-gt-surface text-gt-muted"
                    }`}
                  >
                    {catCount}
                  </span>
                )}
              </button>
            );
          })}
          <label className="ml-1 inline-flex items-center gap-1.5 text-[12px] text-gt-muted cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeInactive}
              onChange={(e) => setIncludeInactive(e.target.checked)}
              className="rounded border-gt-line text-gt-primary focus:ring-gt-focus"
            />
            Show inactive
          </label>
        </div>

        <div className="relative w-full md:w-72">
          <Search className="w-4 h-4 text-gt-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={localSearch}
            onChange={(e) => setLocalSearch(e.target.value)}
            placeholder="Filter by service, code, or doctor..."
            className="w-full h-10 pl-9 pr-3 rounded-lg border border-gt-line bg-gt-surface-low text-[13.5px] text-gt-ink placeholder:text-gt-muted focus:outline-none focus:ring-2 focus:ring-gt-focus"
          />
        </div>
      </section>

      {/* Main Dynamic Table */}
      <section className="bg-gt-surface rounded-xl border border-gt-line overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-gt-line bg-gt-surface-low">
                <th className="py-3 px-4 text-[10.5px] font-bold tracking-[0.06em] text-gt-muted uppercase">
                  Service &amp; Code
                </th>
                <th className="py-3 px-4 text-[10.5px] font-bold tracking-[0.06em] text-gt-muted uppercase">
                  Category
                </th>
                <th className="py-3 px-4 text-[10.5px] font-bold tracking-[0.06em] text-gt-muted uppercase">
                  Doctor / Dept
                </th>
                <th className="py-3 px-4 text-[10.5px] font-bold tracking-[0.06em] text-gt-muted uppercase">
                  Duration
                </th>
                <th className="py-3 px-4 text-[10.5px] font-bold tracking-[0.06em] text-gt-muted uppercase">
                  Standard Fee ({currency})
                </th>
                <th className="py-3 px-4 text-[10.5px] font-bold tracking-[0.06em] text-gt-muted uppercase">
                  Follow-up Fee
                </th>
                <th className="py-3 px-4 text-[10.5px] font-bold tracking-[0.06em] text-gt-muted uppercase">
                  WhatsApp AI Booking
                </th>
                <th className="py-3 px-4 text-[10.5px] font-bold tracking-[0.06em] text-gt-muted uppercase">
                  Status
                </th>
                <th className="py-3 px-4 text-[10.5px] font-bold tracking-[0.06em] text-gt-muted uppercase text-right">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gt-line">
              {loading && !data ? (
                <tr>
                  <td colSpan={9} className="py-10 px-4 text-center text-[13.5px] text-gt-muted">
                    Loading live service tariffs from PostgreSQL &amp; Knowledge Base...
                  </td>
                </tr>
              ) : filteredServices.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 px-4 text-center text-[13.5px] text-gt-muted">
                    No matching services found in PostgreSQL for the selected filter. Click{" "}
                    <button
                      type="button"
                      onClick={openCreateModal}
                      className="text-gt-primary font-semibold underline"
                    >
                      + Add Service
                    </button>{" "}
                    to publish a new tariff.
                  </td>
                </tr>
              ) : (
                filteredServices.map((svc) => (
                  <tr
                    key={svc.id}
                    className="hover:bg-gt-primary-50/70 transition-colors duration-150"
                  >
                    <td className="py-3.5 px-4">
                      <div className="text-[14px] font-semibold text-gt-ink">{svc.name}</div>
                      <div className="flex items-center gap-2 mt-0.5">
                        <span className="text-[12px] text-gt-muted tabular-nums">
                          {svc.service_code}
                        </span>
                        {svc.source_type === "KB_DISCOVERED" && (
                          <span className="text-[10.5px] px-1.5 py-0.2 rounded bg-gt-warn-bg text-gt-warn font-medium">
                            KB Directory
                          </span>
                        )}
                      </div>
                      {svc.preparation_notes && (
                        <div className="text-[11.5px] text-gt-muted mt-1 max-w-[260px] truncate" title={svc.preparation_notes}>
                          {svc.preparation_notes}
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-4">
                      <span
                        className={`px-2.5 py-1 rounded-full text-[12px] font-medium ${categoryPillClass(
                          svc.category
                        )}`}
                      >
                        {svc.category}
                      </span>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="text-[13.5px] text-gt-ink font-medium">{svc.doctor_or_dept}</div>
                      {(svc.room_number || svc.qualification) && (
                        <div className="text-[11.5px] text-gt-muted">
                          {[svc.room_number, svc.qualification].filter(Boolean).join(" • ")}
                        </div>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-[13.5px] text-gt-muted tabular-nums">
                      {svc.duration_minutes ? `${svc.duration_minutes} min` : "—"}
                    </td>
                    <td className="py-3.5 px-4 text-[13.5px] font-semibold text-gt-ink tabular-nums">
                      {svc.standard_fee_pkr !== null && svc.standard_fee_pkr !== undefined ? (
                        formatMoney(svc.standard_fee_pkr, currency)
                      ) : (
                        <span className="text-[12.5px] font-medium text-gt-warn">Price not set</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-[13.5px] text-gt-ink tabular-nums">
                      {svc.follow_up_fee_pkr !== null && svc.follow_up_fee_pkr !== undefined
                        ? formatMoney(svc.follow_up_fee_pkr, currency)
                        : "—"}
                    </td>
                    <td className="py-3.5 px-4">{bookingModeBadge(svc.whatsapp_booking_mode)}</td>
                    <td className="py-3.5 px-4">
                      {svc.is_active ? (
                        <span className="px-2.5 py-1 rounded-full bg-gt-success-bg text-gt-success text-[12px] font-medium">
                          Active
                        </span>
                      ) : (
                        <span className="px-2.5 py-1 rounded-full bg-gt-neutral-bg text-gt-neutral text-[12px] font-medium">
                          Inactive
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => openEditModal(svc)}
                        className="px-3 py-1.5 rounded-lg border border-gt-line bg-gt-surface hover:bg-gt-surface-low text-[12px] font-semibold text-gt-ink transition-colors"
                      >
                        {svc.standard_fee_pkr === null ? "Set Fee" : "Edit"}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* KB Grounded Payment & Policy Strip */}
      <section className="bg-gt-surface rounded-xl border border-gt-line overflow-hidden">
        <button
          type="button"
          onClick={() => setKbOpen((v) => !v)}
          className="w-full px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-gt-surface-low/60 transition-colors"
        >
          <div className="flex items-center gap-3 flex-wrap">
            <BookOpen className="w-4 h-4 text-gt-primary shrink-0" />
            <span className="text-[13.5px] font-semibold text-gt-ink">
              Counter Payment Modes &amp; Verified Knowledge Base Grounding
            </span>
            {data?.kb_policy?.payment_methods && data.kb_policy.payment_methods.length > 0 && (
              <span className="inline-flex items-center gap-1.5 text-[12px] text-gt-muted">
                <Wallet className="w-3.5 h-3.5 text-gt-primary" />
                {data.kb_policy.payment_methods.join(" • ")}
              </span>
            )}
          </div>
          <span className="inline-flex items-center gap-1 text-[12px] font-semibold text-gt-primary shrink-0">
            {kbOpen ? "Hide KB Docs" : `View ${data?.kb_policy?.documents?.length || 0} KB Docs`}
            {kbOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </span>
        </button>

        {kbOpen && (
          <div className="px-5 pb-4 pt-2 border-t border-gt-line grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {(data?.kb_policy?.documents || []).length === 0 ? (
              <div className="text-[12.5px] text-gt-muted py-2">
                No active policy documents found in Knowledge Base for this clinic.
              </div>
            ) : (
              data?.kb_policy?.documents.map((doc) => (
                <div
                  key={doc.id}
                  className="rounded-lg border border-gt-line bg-gt-surface-low p-3 flex flex-col gap-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12.5px] font-semibold text-gt-ink truncate">
                      {doc.title}
                    </span>
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-gt-primary-100 text-gt-primary uppercase shrink-0">
                      {doc.doc_type} #{doc.id}
                    </span>
                  </div>
                  <p className="text-[12px] text-gt-muted whitespace-pre-line line-clamp-5">
                    {doc.content}
                  </p>
                </div>
              ))
            )}
          </div>
        )}
      </section>

      {/* Modals */}
      <ServiceFormModal
        open={modalOpen}
        mode={modalMode}
        currency={currency}
        initialService={editingService}
        doctors={data?.doctors_options || []}
        submitting={submitting}
        errorMsg={modalError}
        onClose={() => setModalOpen(false)}
        onSubmit={handleSaveService}
      />

      <WalkInPolicyModal
        open={policyModalOpen}
        currency={currency}
        initialSurcharge={kpis?.walk_in_surcharge_pkr ?? 0}
        initialNote={kpis?.walk_in_surcharge_note || "Standard tariff applies"}
        submitting={submitting}
        onClose={() => setPolicyModalOpen(false)}
        onSubmit={handleSaveWalkInPolicy}
      />

      {/* Toast */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 flex items-center gap-2.5 px-4 py-3 rounded-xl border shadow-gt-modal text-[13px] font-medium ${
            toast.tone === "warn"
              ? "bg-gt-warn-bg border-gt-warn/30 text-gt-warn"
              : "bg-gt-sidebar border-gt-sidebar-line text-white"
          }`}
        >
          <CheckCircle2
            className={`w-4 h-4 shrink-0 ${
              toast.tone === "warn" ? "text-gt-warn" : "text-gt-sidebar-accent"
            }`}
          />
          <span>{toast.msg}</span>
        </div>
      )}
    </div>
  );
}
