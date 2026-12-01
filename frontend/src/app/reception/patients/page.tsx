"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, RefreshCw, Search, X } from "lucide-react";
import { clinicApi } from "@/lib/api";
import { useBranchContext } from "@/context/BranchContext";
import PatientDirectoryTable from "@/components/reception/patients/PatientDirectoryTable";
import PatientProfileDrawer from "@/components/reception/patients/PatientProfileDrawer";
import AddPatientModal from "@/components/reception/patients/AddPatientModal";
import {
  PatientDirectoryCounts,
  PatientDirectoryItem,
  PatientFilterMode,
} from "@/components/reception/patients/PatientTypes";
import NewAppointmentModal from "@/components/reception/appointments/NewAppointmentModal";

interface DoctorOption {
  id: string;
  name: string;
  specialty: string;
  room_number?: string | null;
  fee_pkr: number;
  branch_id?: string | null;
}

export default function ReceptionPatientsPage() {
  const router = useRouter();
  const {
    tenantId,
    context,
    selectedBranchId,
    scope,
    lastSseEvent,
    globalSearch,
    refreshAll,
  } = useBranchContext();

  const [patients, setPatients] = useState<PatientDirectoryItem[]>([]);
  const [totalActive, setTotalActive] = useState<number>(0);
  const [counts, setCounts] = useState<PatientDirectoryCounts>({
    all: 0,
    today: 0,
    upcoming: 0,
    no_consent: 0,
    duplicates: 0,
  });
  const [privacyNotice, setPrivacyNotice] = useState<string>(
    "No clinical notes or results appear here. Reception sees visit records only."
  );

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<PatientFilterMode>("all");
  const [searchQuery, setSearchQuery] = useState("");

  const [doctors, setDoctors] = useState<DoctorOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addSubmitting, setAddSubmitting] = useState(false);
  const [bookModalOpen, setBookModalOpen] = useState(false);
  const [bookSubmitting, setBookSubmitting] = useState(false);

  const [revealingPhone, setRevealingPhone] = useState(false);
  const [updatingConsent, setUpdatingConsent] = useState(false);
  const [openingInbox, setOpeningInbox] = useState(false);
  const [requestingMerge, setRequestingMerge] = useState(false);

  const [toast, setToast] = useState<{ msg: string; tone: "ok" | "warn" } | null>(null);

  const showToast = useCallback((msg: string, tone: "ok" | "warn" = "ok") => {
    setToast({ msg, tone });
    setTimeout(() => setToast(null), 4000);
  }, []);

  const activeBranchParam = scope === "all" ? null : selectedBranchId || context?.active_branch?.id || null;
  const activeStaffId = context?.staff_user?.id;
  const effectiveSearch = (searchQuery || globalSearch || "").trim() || undefined;
  const todayIso = (context?.server_time_local || "").slice(0, 10) || new Date().toISOString().slice(0, 10);

  const loadDirectory = useCallback(async () => {
    setLoading(true);
    try {
      const res = await clinicApi.getPatients(tenantId, {
        branch_id: activeBranchParam,
        filter_mode: filterMode,
        search: effectiveSearch,
      });
      const list: PatientDirectoryItem[] = Array.isArray(res?.patients) ? res.patients : [];
      setPatients(list);
      setTotalActive(Number(res?.total_active_patients ?? list.length));
      if (res?.counts) setCounts(res.counts);
      if (res?.kb_policy?.privacy_notice) setPrivacyNotice(res.kb_policy.privacy_notice);
      setSelectedId((prev) => {
        if (prev && list.some((p) => p.id === prev)) return prev;
        return list[0]?.id || null;
      });
    } catch (err: any) {
      showToast(err?.message || "Failed to load patient directory", "warn");
    } finally {
      setLoading(false);
    }
  }, [tenantId, activeBranchParam, filterMode, effectiveSearch, showToast]);

  const loadDoctors = useCallback(async () => {
    try {
      const docs = await clinicApi.getDoctors(tenantId);
      setDoctors(Array.isArray(docs) ? docs : []);
    } catch {
      setDoctors([]);
    }
  }, [tenantId]);

  useEffect(() => {
    loadDirectory();
  }, [loadDirectory]);

  useEffect(() => {
    loadDoctors();
  }, [loadDoctors]);

  useEffect(() => {
    if (!lastSseEvent) return;
    if (
      ["PATIENT_UPDATED", "BOOKING_CREATED", "QUEUE_UPDATED", "WALK_IN_ADDED", "CONSULTATION_COMPLETED"].includes(
        lastSseEvent.event
      )
    ) {
      loadDirectory();
    }
  }, [lastSseEvent, loadDirectory]);

  const selectedPatient = useMemo(
    () => patients.find((p) => p.id === selectedId) || null,
    [patients, selectedId]
  );

  const handleRevealPhone = async (patientId: string): Promise<string | null> => {
    setRevealingPhone(true);
    try {
      const res = await clinicApi.revealPatientPhone(patientId, tenantId, activeStaffId);
      showToast("Full phone revealed (audited in access log).");
      return res?.customer_phone || null;
    } catch (err: any) {
      showToast(err?.message || "Failed to reveal phone", "warn");
      return null;
    } finally {
      setRevealingPhone(false);
    }
  };

  const handleUpdateConsent = async (
    patientId: string,
    status: "OPTED_IN" | "OPTED_OUT" | "NO_REPLY"
  ) => {
    setUpdatingConsent(true);
    try {
      await clinicApi.updatePatientConsent(patientId, status, tenantId, activeStaffId);
      showToast(`WhatsApp consent updated (${status.replace("_", " ").toLowerCase()}).`);
      await loadDirectory();
    } catch (err: any) {
      showToast(err?.message || "Failed to update consent", "warn");
    } finally {
      setUpdatingConsent(false);
    }
  };

  const handleOpenMessage = async (patient: PatientDirectoryItem) => {
    if (patient.conversation_id) {
      router.push(`/reception/inbox?conversationId=${encodeURIComponent(patient.conversation_id)}`);
      return;
    }
    setOpeningInbox(true);
    try {
      const res = await clinicApi.openPatientInbox(patient.id, tenantId, activeBranchParam);
      if (res?.conversation_id) {
        router.push(`/reception/inbox?conversationId=${encodeURIComponent(res.conversation_id)}`);
      }
    } catch (err: any) {
      showToast(err?.message || "Could not open WhatsApp thread", "warn");
    } finally {
      setOpeningInbox(false);
    }
  };

  const handleRequestMerge = async (primaryId: string, duplicateId: string, reason: string) => {
    setRequestingMerge(true);
    try {
      await clinicApi.requestDuplicateMerge(primaryId, duplicateId, reason, tenantId, activeStaffId);
      showToast("Duplicate merge request sent for admin approval.");
      await loadDirectory();
    } catch (err: any) {
      showToast(err?.message || "Failed to submit merge request", "warn");
    } finally {
      setRequestingMerge(false);
    }
  };

  const handleAddPatientSubmit = async (payload: {
    full_name: string;
    patient_phone: string;
    age?: number;
    gender?: string;
    email?: string;
    whatsapp_consent: string;
  }) => {
    setAddSubmitting(true);
    try {
      const res = await clinicApi.createPatient(
        { ...payload, staff_user_id: activeStaffId },
        tenantId
      );
      showToast(res?.duplicate_warning || `Saved patient ${res?.full_name || payload.full_name}.`);
      await loadDirectory();
      if (res?.contact_id) setSelectedId(res.contact_id);
    } finally {
      setAddSubmitting(false);
    }
  };

  const handleBookAppointmentSubmit = async (payload: {
    patient_name: string;
    patient_phone: string;
    contact_id?: string;
    doctor_id: string;
    appointment_date: string;
    slot_time: string;
    symptoms: string;
  }) => {
    setBookSubmitting(true);
    try {
      const res = await clinicApi.bookDeskAppointment(payload, tenantId);
      setBookModalOpen(false);
      showToast(`Booked ${res?.appointment_number || "appointment"} (${res?.queue_token || "Token"}).`);
      await Promise.all([loadDirectory(), refreshAll()]);
    } catch (err: any) {
      showToast(err?.message || "Booking failed", "warn");
      throw err;
    } finally {
      setBookSubmitting(false);
    }
  };

  const filteredDoctors = useMemo(() => {
    if (!activeBranchParam) return doctors;
    const match = doctors.filter((d) => !d.branch_id || d.branch_id === activeBranchParam);
    return match.length > 0 ? match : doctors;
  }, [doctors, activeBranchParam]);

  const filterTabs: Array<{ key: PatientFilterMode; label: string; count?: number }> = [
    { key: "all", label: "All" },
    { key: "today", label: "Today", count: counts.today },
    { key: "upcoming", label: "Upcoming", count: counts.upcoming },
    { key: "no_consent", label: "No consent", count: counts.no_consent },
    { key: "duplicates", label: "Duplicates", count: counts.duplicates },
  ];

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
            aria-label="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Top Page Header Strip */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-[24px] font-bold text-gt-ink tracking-tight">Patients</h1>
          <p className="text-[13px] text-gt-muted mt-0.5">
            Contact and visit records for front-desk use
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-gt-surface border border-gt-line text-gt-ink text-[12px] font-medium shadow-xs">
            <span className="w-2 h-2 rounded-full bg-gt-primary animate-pulse" />
            {totalActive} Total Active Patients
          </span>
          <button
            type="button"
            onClick={loadDirectory}
            className="h-9 w-9 rounded-gt-input border border-gt-line bg-gt-surface hover:bg-gt-surface-low flex items-center justify-center text-gt-muted hover:text-gt-ink"
            title="Refresh patients directory"
            aria-label="Refresh patients directory"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Search & Filter Controls Strip */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-xl">
          <Search className="w-4 h-4 text-gt-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search name, phone, token or ID"
            className="w-full h-11 pl-10 pr-4 bg-gt-surface border border-gt-line text-gt-ink text-[13px] rounded-xl shadow-xs focus:outline-none focus:ring-2 focus:ring-gt-primary placeholder:text-gt-muted/80"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 justify-between lg:justify-end">
          <div className="inline-flex items-center p-1 rounded-xl bg-gt-surface-low border border-gt-line gap-1 overflow-x-auto">
            {filterTabs.map((tab) => {
              const active = filterMode === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setFilterMode(tab.key)}
                  className={`px-3.5 py-1.5 rounded-lg text-[12px] transition-all inline-flex items-center gap-1.5 shrink-0 ${
                    active
                      ? "bg-gt-primary text-white font-semibold shadow-sm"
                      : "text-gt-ink hover:text-gt-primary"
                  }`}
                >
                  <span>{tab.label}</span>
                  {typeof tab.count === "number" && tab.count > 0 && (
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                        active ? "bg-white/20 text-white" : "bg-gt-surface border border-gt-line text-gt-muted"
                      }`}
                    >
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => setAddModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 h-11 rounded-xl bg-gt-primary text-white text-[13px] font-semibold shadow-sm hover:bg-gt-primary-container transition-colors shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Add patient</span>
          </button>
        </div>
      </div>

      {/* 2-Column Main Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <PatientDirectoryTable
          patients={patients}
          selectedId={selectedId}
          loading={loading}
          onSelectPatient={(pt) => setSelectedId(pt.id)}
        />

        <PatientProfileDrawer
          patient={selectedPatient}
          allPatients={patients}
          privacyNotice={privacyNotice}
          revealingPhone={revealingPhone}
          updatingConsent={updatingConsent}
          openingInbox={openingInbox}
          requestingMerge={requestingMerge}
          onRevealPhone={handleRevealPhone}
          onUpdateConsent={handleUpdateConsent}
          onOpenBook={() => setBookModalOpen(true)}
          onOpenMessage={handleOpenMessage}
          onRequestMerge={handleRequestMerge}
        />
      </div>

      <AddPatientModal
        open={addModalOpen}
        tenantId={tenantId}
        submitting={addSubmitting}
        onClose={() => setAddModalOpen(false)}
        onSubmit={handleAddPatientSubmit}
      />

      <NewAppointmentModal
        open={bookModalOpen}
        tenantId={tenantId}
        doctors={filteredDoctors}
        defaultDoctorId={selectedPatient?.next_appointment?.doctor_id}
        defaultDate={todayIso}
        defaultPatientName={selectedPatient?.full_name || ""}
        defaultPatientPhone=""
        defaultContactId={selectedPatient?.id}
        maskedPhoneHint={selectedPatient?.masked_phone}
        arrivalMinutes={context?.kb_policy?.arrival_minutes || 15}
        submitting={bookSubmitting}
        onClose={() => setBookModalOpen(false)}
        onSubmit={handleBookAppointmentSubmit}
      />
    </div>
  );
}
