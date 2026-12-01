"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Info,
  MessageSquare,
  RefreshCw,
  Search,
  Sparkles,
  Ticket,
  UserCheck,
  UserPlus,
  X,
} from "lucide-react";
import { clinicApi } from "@/lib/api";
import { useBranchContext } from "@/context/BranchContext";
import { AppointmentStatusChip } from "@/components/reception/StatusChip";

interface ExpectedRow {
  id: string;
  appointment_number: string;
  queue_token: string;
  patient_name: string;
  customer_phone: string;
  masked_phone: string;
  doctor_id: string;
  doctor_name: string;
  specialty: string;
  room_number?: string | null;
  slot_time: string;
  status: string;
  late_minutes: number;
}

interface PreviewDoctorOption {
  id: string;
  name: string;
  specialty: string;
  room_number?: string | null;
  fee_pkr: number;
  is_on_break: boolean;
  break_reason?: string | null;
  walk_ins_paused: boolean;
  on_duty_today: boolean;
  eligible_for_normal: boolean;
  waiting_count: number;
  active_cabin_count: number;
  wait_per_patient_minutes: number;
  queue_position: number;
  estimated_wait_minutes: number;
  preview_token: string;
  is_shortest_wait: boolean;
}

interface ExistingContactMatch {
  contact_id: string;
  full_name: string;
  customer_phone: string;
  masked_phone: string;
  total_visits: number;
  last_visit_date?: string | null;
  last_doctor_id?: string | null;
  last_doctor_name?: string | null;
}

export default function WalkInsAndCheckInPage() {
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

  const [expectedRows, setExpectedRows] = useState<ExpectedRow[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [loadingExpected, setLoadingExpected] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Walk-in registration form state
  const [patientName, setPatientName] = useState("");
  const [patientPhone, setPatientPhone] = useState("");
  const [selectedDoctorId, setSelectedDoctorId] = useState<string>("");
  const [symptoms, setSymptoms] = useState("");
  const [priority, setPriority] = useState<"NORMAL" | "STAT">("NORMAL");
  const [submittingWalkIn, setSubmittingWalkIn] = useState(false);

  // Live preview + existing contact match state
  const [previewDoctors, setPreviewDoctors] = useState<PreviewDoctorOption[]>([]);
  const [selectedPreview, setSelectedPreview] = useState<PreviewDoctorOption | null>(null);
  const [shortestWaitDoctorId, setShortestWaitDoctorId] = useState<string | null>(null);
  const [kbPolicy, setKbPolicy] = useState<{
    arrival_minutes: number;
    cancellation_window_hours: number;
    emergency_number: string;
  }>({ arrival_minutes: 15, cancellation_window_hours: 2, emergency_number: "1122" });
  const [contactMatch, setContactMatch] = useState<ExistingContactMatch | null>(null);
  const [issuedResult, setIssuedResult] = useState<any | null>(null);
  const [toast, setToast] = useState<{ title: string; tone: "ok" | "warn" } | null>(null);

  const showToast = useCallback((title: string, tone: "ok" | "warn" = "ok") => {
    setToast({ title, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const loadExpectedAndPreview = useCallback(async () => {
    try {
      const branchParam = scope === "all" ? null : selectedBranchId;
      const [apts, preview] = await Promise.all([
        clinicApi.getAppointments(tenantId, {
          date_scope: "today",
          branch_id: branchParam,
        }),
        clinicApi.getWalkInPreview(tenantId, {
          doctor_id: selectedDoctorId || null,
          priority,
          branch_id: branchParam,
        }),
      ]);
      setExpectedRows(Array.isArray(apts) ? apts : []);
      const docOpts: PreviewDoctorOption[] = Array.isArray(preview?.doctors) ? preview.doctors : [];
      setPreviewDoctors(docOpts);
      setShortestWaitDoctorId(preview?.shortest_wait_doctor_id || null);
      setSelectedPreview(preview?.selected_preview || null);
      if (!selectedDoctorId && preview?.shortest_wait_doctor_id) {
        setSelectedDoctorId(preview.shortest_wait_doctor_id);
      }
      if (preview?.kb_policy) {
        setKbPolicy(preview.kb_policy);
      }
    } catch (err: any) {
      console.error("Failed to load walk-in/check-in state:", err);
    } finally {
      setLoadingExpected(false);
    }
  }, [tenantId, scope, selectedBranchId, selectedDoctorId, priority]);

  useEffect(() => {
    loadExpectedAndPreview();
  }, [loadExpectedAndPreview]);

  useEffect(() => {
    if (!lastSseEvent || lastSseEvent.event === "CONNECTED") return;
    loadExpectedAndPreview();
  }, [lastSseEvent, loadExpectedAndPreview]);

  // Existing-patient detection in platform_contacts as phone digits are typed
  useEffect(() => {
    const digits = patientPhone.replace(/\D/g, "");
    if (digits.length < 7) {
      setContactMatch(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      clinicApi
        .lookupContact(digits, tenantId)
        .then((res) => {
          if (cancelled) return;
          if (res?.found && Array.isArray(res.matches) && res.matches.length > 0) {
            setContactMatch(res.matches[0]);
          } else {
            setContactMatch(null);
          }
        })
        .catch(() => {
          if (!cancelled) setContactMatch(null);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [patientPhone, tenantId]);

  const filteredExpected = useMemo(() => {
    const q = (searchQuery || globalSearch).trim().toLowerCase();
    const relevant = expectedRows.filter((r) =>
      ["BOOKED", "CONFIRMED", "CHECKED_IN", "CALLED"].includes(r.status)
    );
    if (!q) return relevant;
    return relevant.filter(
      (r) =>
        r.patient_name.toLowerCase().includes(q) ||
        r.customer_phone.toLowerCase().includes(q) ||
        r.queue_token.toLowerCase().includes(q) ||
        r.appointment_number.toLowerCase().includes(q)
    );
  }, [expectedRows, searchQuery, globalSearch]);

  const syncAll = async () => {
    await Promise.all([loadExpectedAndPreview(), refreshAll()]);
  };

  const handleCheckIn = async (row: ExpectedRow) => {
    setBusyId(row.id);
    try {
      const res = await clinicApi.checkIn(row.id, tenantId);
      showToast(`Checked in ${row.patient_name} — Token ${res.queue_token || row.queue_token}`);
      await syncAll();
    } catch (err: any) {
      showToast(err?.message || "Check-in failed", "warn");
    } finally {
      setBusyId(null);
    }
  };

  const activeDocOption =
    previewDoctors.find((d) => d.id === selectedDoctorId) || selectedPreview || null;
  const blockedByPause = Boolean(activeDocOption?.walk_ins_paused && priority !== "STAT");
  const phoneDigits = patientPhone.replace(/\D/g, "");

  const handleWalkInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDocOption) {
      showToast("Please select a consulting doctor", "warn");
      return;
    }
    if (blockedByPause) {
      showToast("Regular walk-ins are paused for this doctor; switch to Emergency / STAT.", "warn");
      return;
    }
    setSubmittingWalkIn(true);
    try {
      const res = await clinicApi.walkIn(
        {
          patient_name: patientName.trim(),
          patient_phone: phoneDigits,
          doctor_id: activeDocOption.id,
          symptoms: symptoms.trim() || undefined,
          priority,
        },
        tenantId
      );
      setIssuedResult(res);
      showToast(`Token ${res.queue_token} issued for ${res.patient_name}`);
      setPatientName("");
      setPatientPhone("");
      setSymptoms("");
      setContactMatch(null);
      await syncAll();
    } catch (err: any) {
      showToast(err?.message || "Failed to register walk-in", "warn");
    } finally {
      setSubmittingWalkIn(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Toast */}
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

      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-[24px] font-bold text-gt-ink tracking-tight">
              Walk-ins and Check-in
            </h1>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-gt-success-bg text-gt-success text-[11px] font-semibold">
              <span className="w-1.5 h-1.5 rounded-full bg-gt-success" />
              Desk Ready
            </span>
          </div>
          <p className="text-[12px] text-gt-muted mt-0.5">
            Fast front-desk check-in &amp; walk-in token registration backed live by{" "}
            <code className="font-mono text-gt-ink">clinic_live_queues</code> and{" "}
            <code className="font-mono text-gt-ink">platform_contacts</code>
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[12px] text-gt-muted font-medium">
            {context?.active_branch?.code || "LHR"} Queue Sync:{" "}
            <strong className="text-gt-ink">{sseConnected ? "Active" : "Syncing"}</strong>
          </span>
          <button
            type="button"
            onClick={syncAll}
            className="h-9 w-9 rounded-gt-input border border-gt-line bg-gt-surface hover:bg-gt-surface-low flex items-center justify-center text-gt-muted hover:text-gt-ink"
            title="Refresh check-in desk"
            aria-label="Refresh check-in desk"
          >
            <RefreshCw className={`w-4 h-4 ${loadingExpected ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* LEFT COLUMN (6 cols): Check in an expected patient */}
        <section className="lg:col-span-6 bg-gt-surface border border-gt-line rounded-gt-card shadow-gt-card p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[16px] font-bold text-gt-ink">Check in an expected patient</h2>
            <span className="text-[10px] font-bold uppercase tracking-wider text-gt-muted">
              Scheduled Today
            </span>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-gt-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by name, phone, token, or booking ID"
                className="w-full h-10 pl-9 pr-3 bg-gt-surface-low border border-gt-line rounded-gt-input text-[13px] text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-focus"
              />
            </div>
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="h-10 px-3 rounded-gt-input border border-gt-line text-[12px] font-semibold text-gt-muted hover:text-gt-ink"
              >
                Clear
              </button>
            )}
          </div>

          <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-0.5">
            {loadingExpected ? (
              <div className="p-6 text-center text-[13px] text-gt-muted">
                Loading today&apos;s appointments from PostgreSQL...
              </div>
            ) : filteredExpected.length === 0 ? (
              <div className="p-6 rounded-gt-input bg-gt-surface-low border border-gt-line text-center text-[13px] text-gt-muted">
                No matching scheduled or waiting appointments found today.
              </div>
            ) : (
              filteredExpected.map((row) => {
                const canCheckIn = row.status === "BOOKED" || row.status === "CONFIRMED";
                return (
                  <div
                    key={row.id}
                    className="rounded-gt-input border border-gt-line bg-gt-surface-low/50 p-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[14px] font-bold text-gt-ink truncate">
                          {row.patient_name}
                        </span>
                        <AppointmentStatusChip status={row.status} lateMinutes={row.late_minutes} />
                      </div>
                      <p className="text-[12px] text-gt-muted truncate">
                        {row.doctor_name} | {row.slot_time}
                        {row.room_number ? ` • ${row.room_number}` : ""}
                      </p>
                      <p className="text-[11px] text-gt-muted tabular-nums">
                        {row.appointment_number}
                        {row.masked_phone ? ` • ${row.masked_phone}` : ""}
                      </p>
                    </div>

                    {canCheckIn ? (
                      <button
                        type="button"
                        disabled={busyId === row.id}
                        onClick={() => handleCheckIn(row)}
                        className="h-9 px-3.5 rounded-gt-input bg-gt-primary hover:bg-gt-primary-deep text-white text-[12px] font-semibold flex items-center gap-1.5 shrink-0 disabled:opacity-60"
                      >
                        <UserCheck className="w-3.5 h-3.5" />
                        {busyId === row.id ? "Checking..." : "Check in"}
                      </button>
                    ) : (
                      <Link
                        href={`/ticket/${row.appointment_number}`}
                        className="h-9 px-3 rounded-gt-input bg-gt-surface border border-gt-line hover:border-gt-primary text-[12px] font-bold text-gt-ink tabular-nums flex items-center gap-1.5 shrink-0"
                      >
                        <Ticket className="w-3.5 h-3.5 text-gt-primary" />
                        Token {row.queue_token}
                      </Link>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Grounded Policy Callouts */}
          <div className="rounded-gt-input bg-gt-primary-50/70 border border-gt-primary/20 p-3.5 text-[12px] space-y-1.5">
            <p className="font-bold text-gt-primary-deep flex items-center gap-1.5">
              <Info className="w-4 h-4" /> After check-in
            </p>
            <ul className="text-gt-ink space-y-0.5 text-[11px] pl-1">
              <li>+ Live DB token issued and prioritized in doctor queue</li>
              <li>+ Doctor Cabin &amp; Live Queue Board refresh via SSE (&lt;500ms)</li>
              <li>+ Wait estimate updates from <code className="font-mono">clinic_live_queues</code></li>
            </ul>
          </div>

          <div className="rounded-gt-input bg-gt-surface-low border border-gt-line p-3.5 text-[11px] text-gt-muted">
            <p className="font-bold text-gt-ink mb-0.5">Late arrival grace policy (KB)</p>
            <p>
              Patients arriving more than <strong>{kbPolicy.arrival_minutes} min</strong> after their
              slot trigger a late warning badge. Open{" "}
              <Link href="/reception/appointments" className="text-gt-primary font-semibold hover:underline">
                Appointments
              </Link>{" "}
              or{" "}
              <Link href="/reception/live-queue" className="text-gt-primary font-semibold hover:underline">
                Live Queue
              </Link>{" "}
              to check in, defer, or mark no-show.
            </p>
          </div>
        </section>

        {/* RIGHT COLUMN (6 cols): Register a walk-in */}
        <section className="lg:col-span-6 bg-gt-surface border border-gt-line rounded-gt-card shadow-gt-card p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <UserPlus className="w-5 h-5 text-gt-primary" />
              <h2 className="text-[16px] font-bold text-gt-ink">Register a walk-in</h2>
            </div>
            <span className="px-2.5 py-0.5 rounded-full bg-gt-primary-50 text-gt-primary text-[11px] font-semibold">
              Front Desk Live
            </span>
          </div>

          {issuedResult && (
            <div className="rounded-gt-input bg-gt-success-bg border border-gt-success/30 p-3 flex items-center justify-between gap-3">
              <div>
                <p className="text-[12px] font-bold text-gt-success">
                  Token {issuedResult.queue_token} issued for {issuedResult.patient_name}
                </p>
                <p className="text-[11px] text-gt-ink">
                  {issuedResult.doctor_name} {issuedResult.room_number ? `(${issuedResult.room_number})` : ""} •{" "}
                  {issuedResult.appointment_number}
                </p>
              </div>
              <Link
                href={`/ticket/${issuedResult.appointment_number}`}
                className="h-8 px-3 rounded bg-gt-surface border border-gt-line text-[11px] font-semibold text-gt-ink flex items-center gap-1 shrink-0"
              >
                <Ticket className="w-3.5 h-3.5 text-gt-primary" />
                View Pass
              </Link>
            </div>
          )}

          <form onSubmit={handleWalkInSubmit} className="space-y-3.5">
            <div>
              <label className="block text-[12px] font-semibold text-gt-ink mb-1">
                Patient name
              </label>
              <input
                type="text"
                required
                minLength={2}
                value={patientName}
                onChange={(e) => setPatientName(e.target.value)}
                placeholder="e.g. Bashir Ahmed"
                className="w-full h-10 px-3 bg-gt-surface-low border border-gt-line rounded-gt-input text-[13px] text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-focus"
              />
            </div>

            <div>
              <label className="block text-[12px] font-semibold text-gt-ink mb-1">
                Phone (WhatsApp — optional for print-only desk tokens)
              </label>
              <div className="relative">
                <input
                  type="tel"
                  value={patientPhone}
                  onChange={(e) => setPatientPhone(e.target.value)}
                  placeholder="e.g. 03001234567 or 923001234567"
                  className="w-full h-10 pl-3 pr-9 bg-gt-surface-low border border-gt-line rounded-gt-input text-[13px] text-gt-ink tabular-nums focus:outline-none focus:ring-2 focus:ring-gt-focus"
                />
                <MessageSquare className="w-4 h-4 text-gt-primary absolute right-3 top-1/2 -translate-y-1/2" />
              </div>

              {/* Existing-patient detection in platform_contacts */}
              {contactMatch && (
                <div className="mt-2 rounded-gt-input bg-gt-info-bg border border-gt-info/30 p-2.5 flex items-center justify-between gap-2 text-[11px]">
                  <div className="min-w-0">
                    <p className="font-bold text-gt-info truncate">
                      Existing patient found in DB: {contactMatch.full_name}
                    </p>
                    <p className="text-gt-ink truncate">
                      {contactMatch.total_visits} recorded visit(s)
                      {contactMatch.last_doctor_name ? ` • Last: ${contactMatch.last_doctor_name}` : ""}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPatientName(contactMatch.full_name);
                      if (contactMatch.last_doctor_id && previewDoctors.some((d) => d.id === contactMatch.last_doctor_id)) {
                        setSelectedDoctorId(contactMatch.last_doctor_id);
                      }
                    }}
                    className="h-7 px-2.5 rounded bg-gt-primary text-white font-semibold shrink-0"
                  >
                    Use existing
                  </button>
                </div>
              )}
            </div>

            <div>
              <label className="block text-[12px] font-semibold text-gt-ink mb-1">
                Doctor (ordered with shortest-wait suggestion)
              </label>
              <select
                value={selectedDoctorId || activeDocOption?.id || ""}
                onChange={(e) => setSelectedDoctorId(e.target.value)}
                className="w-full h-10 px-3 bg-gt-surface-low border border-gt-line rounded-gt-input text-[13px] text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-focus"
              >
                {previewDoctors.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.specialty})
                    {d.is_shortest_wait ? ` — Shortest wait (~${d.estimated_wait_minutes} min)` : ` — ~${d.estimated_wait_minutes} min (${d.waiting_count} waiting)`}
                    {d.walk_ins_paused ? " [Walk-ins Paused]" : d.is_on_break ? " [On Break]" : ""}
                  </option>
                ))}
              </select>
              {shortestWaitDoctorId && activeDocOption && activeDocOption.id === shortestWaitDoctorId && (
                <p className="text-[11px] text-gt-success font-semibold mt-1 flex items-center gap-1">
                  <Sparkles className="w-3 h-3" />
                  Recommended shortest-wait cabin right now ({activeDocOption.waiting_count} waiting).
                </p>
              )}
            </div>

            <div>
              <label className="block text-[12px] font-semibold text-gt-ink mb-1">
                Reason for visit (non-clinical)
              </label>
              <input
                type="text"
                value={symptoms}
                onChange={(e) => setSymptoms(e.target.value)}
                placeholder="e.g. Fever / Follow-up ECG / Pediatric review"
                className="w-full h-10 px-3 bg-gt-surface-low border border-gt-line rounded-gt-input text-[13px] text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-focus"
              />
            </div>

            <div>
              <label className="block text-[12px] font-semibold text-gt-ink mb-1">
                Arrival type
              </label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value === "STAT" ? "STAT" : "NORMAL")}
                className="w-full h-10 px-3 bg-gt-surface-low border border-gt-line rounded-gt-input text-[13px] text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-focus"
              >
                <option value="NORMAL">Normal (standard W-series queue order)</option>
                <option value="STAT">Emergency / STAT (priority S-series ahead of normal queue)</option>
              </select>
            </div>

            <div className="rounded-gt-input bg-gt-warn-bg border border-gt-warn/30 p-3 flex items-start gap-2 text-[11px] text-gt-ink">
              <AlertTriangle className="w-4 h-4 text-gt-warn shrink-0 mt-0.5" />
              <span>
                Urgent or emergency cases: alert the doctor immediately (KB Emergency:{" "}
                <strong>{kbPolicy.emergency_number}</strong>); do not delay care waiting for a token.
              </span>
            </div>

            {/* Real Live DB Token Preview + Real Queue Position & ETA */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-gt-input bg-gt-surface-low border border-gt-line p-3.5">
                <p className="text-[11px] font-semibold text-gt-muted">Token preview (live DB)</p>
                <div className="flex items-center justify-between gap-2 mt-1">
                  <span className="text-[24px] font-bold text-gt-ink tabular-nums">
                    {activeDocOption?.preview_token || "—"}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      priority === "STAT"
                        ? "bg-gt-danger-bg text-gt-danger"
                        : "bg-gt-success-bg text-gt-success"
                    }`}
                  >
                    {priority === "STAT" ? "STAT Next" : "Next Up"}
                  </span>
                </div>
              </div>

              <div className="rounded-gt-input bg-gt-surface-low border border-gt-line p-3.5">
                <p className="text-[11px] font-semibold text-gt-muted">Position &amp; wait (clinic_live_queues)</p>
                <p className="text-[18px] font-bold text-gt-ink tabular-nums mt-1">
                  {activeDocOption ? `#${activeDocOption.queue_position} in queue` : "—"}
                </p>
                <p className="text-[11px] text-gt-muted tabular-nums flex items-center gap-1 mt-0.5">
                  <Clock className="w-3 h-3" />
                  {activeDocOption
                    ? `About ${activeDocOption.estimated_wait_minutes} min (${activeDocOption.wait_per_patient_minutes}m/pt)`
                    : "Calculating..."}
                </p>
              </div>
            </div>

            {blockedByPause && (
              <div className="p-2.5 rounded-gt-input bg-gt-danger-bg text-gt-danger text-[12px] font-semibold">
                Walk-ins are currently paused for {activeDocOption?.name}. Choose another doctor or select Emergency / STAT.
              </div>
            )}

            <button
              type="submit"
              disabled={submittingWalkIn || !activeDocOption || blockedByPause}
              className="w-full h-11 rounded-gt-input bg-gt-primary hover:bg-gt-primary-deep text-white text-[13px] font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
            >
              <ClipboardCheck className="w-4 h-4" />
              {submittingWalkIn ? "Issuing Token..." : "Register and issue token"}
            </button>

            <div className="rounded-gt-input bg-gt-surface-low border border-gt-line p-3.5 text-[11px] text-gt-muted space-y-1">
              <p className="font-bold text-gt-ink">Checks before saving</p>
              <p>
                • Existing patient lookup:{" "}
                <strong className="text-gt-ink">
                  {contactMatch
                    ? `Matched ${contactMatch.full_name} (${contactMatch.total_visits} prior visits)`
                    : phoneDigits.length >= 7
                    ? "New contact will be created in platform_contacts"
                    : "Enter >=7 phone digits to check existing record"}
                </strong>
              </p>
              <p>
                • Doctor intake status:{" "}
                <strong className="text-gt-ink">
                  {activeDocOption
                    ? activeDocOption.is_on_break
                      ? "On break"
                      : activeDocOption.walk_ins_paused
                      ? "Walk-ins paused (STAT only)"
                      : "On duty & accepting walk-ins"
                    : "Pending selection"}
                </strong>
              </p>
              <p>
                • Phone optional:{" "}
                <strong className="text-gt-ink">
                  {phoneDigits.length >= 7
                    ? "WhatsApp pass & reminders enabled"
                    : "Print or read token aloud if patient has no WhatsApp"}
                </strong>
              </p>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}
