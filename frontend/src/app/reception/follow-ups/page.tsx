"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, RefreshCw, Search, X } from "lucide-react";
import { clinicApi } from "@/lib/api";
import { useBranchContext } from "@/context/BranchContext";
import FollowUpListTable from "@/components/reception/followups/FollowUpListTable";
import FollowUpDetailDrawer from "@/components/reception/followups/FollowUpDetailDrawer";
import AddFollowUpModal from "@/components/reception/followups/AddFollowUpModal";
import {
  FollowUpCounts,
  FollowUpFilterMode,
  FollowUpItem,
  FollowUpKbTemplate,
} from "@/components/reception/followups/FollowUpTypes";
import NewAppointmentModal from "@/components/reception/appointments/NewAppointmentModal";

interface DoctorOption {
  id: string;
  name: string;
  specialty: string;
  room_number?: string | null;
  fee_pkr: number;
  branch_id?: string | null;
}

export default function ReceptionFollowUpsPage() {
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

  const [items, setItems] = useState<FollowUpItem[]>([]);
  const [counts, setCounts] = useState<FollowUpCounts>({
    all_open: 0,
    tasks: 0,
    no_shows: 0,
    reminders: 0,
    failed_alerts: 0,
    completed: 0,
  });
  const [kbTemplates, setKbTemplates] = useState<FollowUpKbTemplate[]>([]);
  const [privacyNotice, setPrivacyNotice] = useState<string>(
    "No clinical consultation notes shown here. Front-desk follow-up tasks & scheduling outreach only."
  );

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<FollowUpFilterMode>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [doctors, setDoctors] = useState<DoctorOption[]>([]);

  const [loading, setLoading] = useState(true);
  const [revealingPhone, setRevealingPhone] = useState(false);
  const [sendingWhatsapp, setSendingWhatsapp] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [openingInbox, setOpeningInbox] = useState(false);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addSubmitting, setAddSubmitting] = useState(false);
  const [bookModalOpen, setBookModalOpen] = useState(false);
  const [bookTarget, setBookTarget] = useState<FollowUpItem | null>(null);
  const [bookSubmitting, setBookSubmitting] = useState(false);

  const [toast, setToast] = useState<{ msg: string; tone: "ok" | "warn" } | null>(null);

  const showToast = useCallback((msg: string, tone: "ok" | "warn" = "ok") => {
    setToast({ msg, tone });
    setTimeout(() => setToast(null), 4000);
  }, []);

  const activeBranchParam = scope === "all" ? null : selectedBranchId || context?.active_branch?.id || null;
  const activeStaffId = context?.staff_user?.id;
  const effectiveSearch = (searchQuery || globalSearch || "").trim() || undefined;
  const todayIso = (context?.server_time_local || "").slice(0, 10) || new Date().toISOString().slice(0, 10);

  const loadFollowUps = useCallback(async () => {
    setLoading(true);
    try {
      const res = await clinicApi.getFollowUps(tenantId, {
        branch_id: activeBranchParam,
        filter_mode: filterMode,
        search: effectiveSearch,
      });
      const list: FollowUpItem[] = Array.isArray(res?.items) ? res.items : [];
      setItems(list);
      if (res?.counts) setCounts(res.counts);
      if (Array.isArray(res?.kb_templates)) setKbTemplates(res.kb_templates);
      if (res?.kb_policy?.privacy_notice) setPrivacyNotice(res.kb_policy.privacy_notice);
      setSelectedId((prev) => {
        if (prev && list.some((x) => x.id === prev)) return prev;
        return list[0]?.id || null;
      });
    } catch (err: any) {
      showToast(err?.message || "Failed to load follow-ups", "warn");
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
    loadFollowUps();
  }, [loadFollowUps]);

  useEffect(() => {
    loadDoctors();
  }, [loadDoctors]);

  useEffect(() => {
    if (!lastSseEvent) return;
    if (
      [
        "FOLLOWUP_UPDATED",
        "FOLLOW_UP_TASK_ASSIGNED",
        "BOOKING_CREATED",
        "QUEUE_UPDATED",
        "CONSULTATION_COMPLETED",
        "INBOX_UPDATED",
      ].includes(lastSseEvent.event)
    ) {
      loadFollowUps();
    }
  }, [lastSseEvent, loadFollowUps]);

  const selectedItem = useMemo(
    () => items.find((i) => i.id === selectedId) || null,
    [items, selectedId]
  );

  const filteredDoctors = useMemo(() => {
    if (!activeBranchParam) return doctors;
    const match = doctors.filter((d) => !d.branch_id || d.branch_id === activeBranchParam);
    return match.length > 0 ? match : doctors;
  }, [doctors, activeBranchParam]);

  const handleRevealPhone = async (contactId: string): Promise<string | null> => {
    setRevealingPhone(true);
    try {
      const res = await clinicApi.revealPatientPhone(contactId, tenantId, activeStaffId);
      showToast("Phone number revealed (audited in access log).");
      return res?.customer_phone || null;
    } catch (err: any) {
      showToast(err?.message || "Failed to reveal phone", "warn");
      return null;
    } finally {
      setRevealingPhone(false);
    }
  };

  const handleSendWhatsapp = async (itemId: string, message: string) => {
    setSendingWhatsapp(true);
    try {
      await clinicApi.sendFollowUpWhatsApp(itemId, message, tenantId, activeStaffId);
      showToast("WhatsApp follow-up queued & synced to Inbox.");
      await Promise.all([loadFollowUps(), refreshAll()]);
    } catch (err: any) {
      showToast(err?.message || "Failed to send WhatsApp follow-up", "warn");
    } finally {
      setSendingWhatsapp(false);
    }
  };

  const handleUpdateStatus = async (
    itemId: string,
    status: "PENDING" | "CONTACTED" | "COMPLETED" | "DISMISSED",
    note?: string
  ) => {
    setUpdatingStatus(true);
    try {
      await clinicApi.updateFollowUpStatus(itemId, status, note, tenantId, activeStaffId);
      showToast(`Follow-up updated (${status.toLowerCase()}).`);
      await Promise.all([loadFollowUps(), refreshAll()]);
    } catch (err: any) {
      showToast(err?.message || "Failed to update follow-up status", "warn");
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleOpenInbox = async (item: FollowUpItem) => {
    if (item.conversation_id) {
      router.push(`/reception/inbox?conversationId=${encodeURIComponent(item.conversation_id)}`);
      return;
    }
    if (!item.contact_id) return;
    setOpeningInbox(true);
    try {
      const res = await clinicApi.openPatientInbox(item.contact_id, tenantId, activeBranchParam);
      if (res?.conversation_id) {
        router.push(`/reception/inbox?conversationId=${encodeURIComponent(res.conversation_id)}`);
      }
    } catch (err: any) {
      showToast(err?.message || "Could not open WhatsApp thread", "warn");
    } finally {
      setOpeningInbox(false);
    }
  };

  const handleAddTaskSubmit = async (payload: { contact_id: string; task: string }) => {
    setAddSubmitting(true);
    try {
      await clinicApi.createFollowUpTask(
        { ...payload, staff_user_id: activeStaffId },
        tenantId
      );
      showToast("Follow-up task added.");
      await Promise.all([loadFollowUps(), refreshAll()]);
    } finally {
      setAddSubmitting(false);
    }
  };

  const handleBookFollowUpSubmit = async (payload: {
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
      if (bookTarget) {
        await clinicApi.updateFollowUpStatus(
          bookTarget.id,
          "COMPLETED",
          `Booked follow-up ${res?.appointment_number || ""}`.trim(),
          tenantId,
          activeStaffId
        );
      }
      showToast(`Booked ${res?.appointment_number || "follow-up"} (${res?.queue_token || "Token"}).`);
      await Promise.all([loadFollowUps(), refreshAll()]);
    } catch (err: any) {
      showToast(err?.message || "Booking failed", "warn");
      throw err;
    } finally {
      setBookSubmitting(false);
    }
  };

  const filterTabs: Array<{ key: FollowUpFilterMode; label: string; count: number }> = [
    { key: "all", label: "All Open", count: counts.all_open },
    { key: "tasks", label: "Post-visit", count: counts.tasks },
    { key: "no_shows", label: "No-shows", count: counts.no_shows },
    { key: "reminders", label: "Reminders", count: counts.reminders },
    { key: "failed", label: "Failed", count: counts.failed_alerts },
    { key: "completed", label: "Completed", count: counts.completed },
  ];

  const kpiCards = [
    { label: "Post-Visit Tasks", value: counts.tasks, accent: "border-t-gt-warn" },
    { label: "No-Show Recalls", value: counts.no_shows, accent: "border-t-gt-danger" },
    { label: "Reminders Due", value: counts.reminders, accent: "border-t-gt-info" },
    { label: "Failed Alerts", value: counts.failed_alerts, accent: "border-t-gt-primary" },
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

      {/* Top Page Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-[24px] font-bold text-gt-ink tracking-tight">Follow-ups</h1>
          <p className="text-[13px] text-gt-muted mt-0.5">
            Post-visit tasks, missed appointments, and WhatsApp reminder outreach
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-gt-surface border border-gt-line text-gt-ink text-[12px] font-medium shadow-xs">
            <span className="w-2 h-2 rounded-full bg-gt-warn" />
            {counts.all_open} Open Follow-ups
          </span>
          <button
            type="button"
            onClick={loadFollowUps}
            className="h-9 w-9 rounded-gt-input border border-gt-line bg-gt-surface hover:bg-gt-surface-low flex items-center justify-center text-gt-muted hover:text-gt-ink"
            title="Refresh follow-ups"
            aria-label="Refresh follow-ups"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* Live DB KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        {kpiCards.map((card) => (
          <div
            key={card.label}
            className={`bg-gt-surface border border-gt-line border-t-4 ${card.accent} rounded-gt-card p-4 shadow-xs`}
          >
            <span className="text-[11px] font-bold uppercase tracking-wider text-gt-muted block">
              {card.label}
            </span>
            <span className="text-[28px] font-bold text-gt-ink tabular-nums mt-1 block">
              {card.value}
            </span>
          </div>
        ))}
      </div>

      {/* Search & Filter Controls */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-gt-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search patient, task, phone, token or doctor"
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
                  className={`px-3 py-1.5 rounded-lg text-[12px] transition-all inline-flex items-center gap-1.5 shrink-0 ${
                    active
                      ? "bg-gt-primary text-white font-semibold shadow-sm"
                      : "text-gt-ink hover:text-gt-primary"
                  }`}
                >
                  <span>{tab.label}</span>
                  {tab.count > 0 && (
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
            <span>Add task</span>
          </button>
        </div>
      </div>

      {/* Main List + Profile Drawer */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <FollowUpListTable
          items={items}
          selectedId={selectedId}
          loading={loading}
          showBranchChip={scope === "all"}
          onSelectItem={(it) => setSelectedId(it.id)}
        />

        <FollowUpDetailDrawer
          item={selectedItem}
          kbTemplates={kbTemplates}
          privacyNotice={privacyNotice}
          revealingPhone={revealingPhone}
          sendingWhatsapp={sendingWhatsapp}
          updatingStatus={updatingStatus}
          openingInbox={openingInbox}
          onRevealPhone={handleRevealPhone}
          onSendWhatsapp={handleSendWhatsapp}
          onUpdateStatus={handleUpdateStatus}
          onBookFollowUp={(it) => {
            setBookTarget(it);
            setBookModalOpen(true);
          }}
          onOpenInbox={handleOpenInbox}
        />
      </div>

      <AddFollowUpModal
        open={addModalOpen}
        tenantId={tenantId}
        branchId={activeBranchParam}
        submitting={addSubmitting}
        onClose={() => setAddModalOpen(false)}
        onSubmit={handleAddTaskSubmit}
      />

      <NewAppointmentModal
        open={bookModalOpen}
        tenantId={tenantId}
        doctors={filteredDoctors}
        defaultDoctorId={bookTarget?.doctor_id || undefined}
        defaultDate={todayIso}
        defaultPatientName={bookTarget?.patient_name || ""}
        defaultPatientPhone=""
        defaultContactId={bookTarget?.contact_id || undefined}
        maskedPhoneHint={bookTarget?.masked_phone}
        defaultSymptoms={bookTarget?.category === "TASK" ? bookTarget.title : "Follow-up Consultation"}
        arrivalMinutes={context?.kb_policy?.arrival_minutes || 15}
        submitting={bookSubmitting}
        onClose={() => setBookModalOpen(false)}
        onSubmit={handleBookFollowUpSubmit}
      />
    </div>
  );
}
