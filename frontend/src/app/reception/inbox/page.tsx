"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw, X } from "lucide-react";
import { clinicApi, crmApi } from "@/lib/api";
import { useBranchContext } from "@/context/BranchContext";
import ConversationListPane from "@/components/reception/inbox/ConversationListPane";
import ChatThreadPane from "@/components/reception/inbox/ChatThreadPane";
import PatientContextPane from "@/components/reception/inbox/PatientContextPane";
import {
  InboxConversation,
  InboxFilterMode,
  InboxThread,
  QuickReplyTemplate,
  StaffMember,
} from "@/components/reception/inbox/InboxTypes";
import NewAppointmentModal from "@/components/reception/appointments/NewAppointmentModal";
import RescheduleModal from "@/components/reception/appointments/RescheduleModal";

interface DoctorOption {
  id: string;
  name: string;
  specialty: string;
  room_number?: string | null;
  fee_pkr: number;
  branch_id?: string | null;
}

export default function ReceptionInboxPage() {
  const {
    tenantId,
    context,
    summary,
    selectedBranchId,
    scope,
    sseConnected,
    lastSseEvent,
    globalSearch,
    refreshAll,
  } = useBranchContext();

  const [conversations, setConversations] = useState<InboxConversation[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [thread, setThread] = useState<InboxThread | null>(null);
  const [filterMode, setFilterMode] = useState<InboxFilterMode>("all");
  const [searchQuery, setSearchQuery] = useState("");

  const [quickReplies, setQuickReplies] = useState<QuickReplyTemplate[]>([]);
  const [staffList, setStaffList] = useState<StaffMember[]>([]);
  const [doctors, setDoctors] = useState<DoctorOption[]>([]);

  const [loadingList, setLoadingList] = useState(true);
  const [loadingThread, setLoadingThread] = useState(false);
  const [togglingAi, setTogglingAi] = useState(false);
  const [sendingMessage, setSendingMessage] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [savingNote, setSavingNote] = useState(false);
  const [modalSubmitting, setModalSubmitting] = useState(false);

  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const [bookModalOpen, setBookModalOpen] = useState(false);

  const [toast, setToast] = useState<{ msg: string; tone: "ok" | "warn" } | null>(null);

  const showToast = useCallback((msg: string, tone: "ok" | "warn" = "ok") => {
    setToast({ msg, tone });
    setTimeout(() => setToast(null), 4000);
  }, []);

  const activeBranchParam = scope === "all" ? null : selectedBranchId || context?.active_branch?.id || null;
  const activeStaffId = context?.staff_user?.id;
  const effectiveSearch = (searchQuery || globalSearch || "").trim() || undefined;
  const todayIso = (context?.server_time_local || "").slice(0, 10) || new Date().toISOString().slice(0, 10);

  // Support optional URL deep links (?conversationId=... or ?phone=...)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const cid = params.get("conversationId");
    const phone = params.get("phone");
    if (cid) setSelectedId(cid);
    if (phone) setSearchQuery(phone);
  }, []);

  const loadConversations = useCallback(async () => {
    setLoadingList(true);
    try {
      const rows = await crmApi.getConversations(tenantId, {
        branch_id: activeBranchParam || undefined,
        filter_mode: filterMode,
        staff_user_id: activeStaffId,
        search: effectiveSearch,
      });
      const list: InboxConversation[] = Array.isArray(rows) ? rows : [];
      setConversations(list);
      setSelectedId((prev) => {
        if (prev && list.some((c) => c.id === prev)) return prev;
        return list[0]?.id || null;
      });
    } catch (err: any) {
      showToast(err?.message || "Failed to load WhatsApp conversations", "warn");
    } finally {
      setLoadingList(false);
    }
  }, [tenantId, activeBranchParam, filterMode, activeStaffId, effectiveSearch, showToast]);

  const loadThread = useCallback(
    async (convId: string | null) => {
      if (!convId) {
        setThread(null);
        return;
      }
      setLoadingThread(true);
      try {
        const data = await crmApi.getThread(convId, tenantId);
        setThread(data);
      } catch (err: any) {
        showToast(err?.message || "Failed to load thread messages", "warn");
      } finally {
        setLoadingThread(false);
      }
    },
    [tenantId, showToast]
  );

  const loadMeta = useCallback(async () => {
    try {
      const [staffRes, docsRes] = await Promise.all([
        crmApi.getStaff(tenantId).catch(() => []),
        clinicApi.getDoctors(tenantId).catch(() => []),
      ]);
      setStaffList(Array.isArray(staffRes) ? staffRes : []);
      setDoctors(Array.isArray(docsRes) ? docsRes : []);
    } catch {
      // Non-fatal
    }
  }, [tenantId]);

  const activeDoctorId = thread?.patient_context?.next_appointment?.doctor_id;

  const loadQuickReplies = useCallback(async () => {
    try {
      const res = await crmApi.getQuickReplies(tenantId, {
        branch_id: activeBranchParam || undefined,
        doctor_id: activeDoctorId || undefined,
      });
      setQuickReplies(Array.isArray(res?.templates) ? res.templates : []);
    } catch {
      setQuickReplies([]);
    }
  }, [tenantId, activeBranchParam, activeDoctorId]);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    loadThread(selectedId);
  }, [selectedId, loadThread]);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  useEffect(() => {
    loadQuickReplies();
  }, [loadQuickReplies]);

  // Real-time SSE sync
  useEffect(() => {
    if (!lastSseEvent) return;
    if (
      ["INBOX_UPDATED", "HANDOFF_REQUESTED", "BOOKING_CREATED", "QUEUE_UPDATED", "DELAY_BROADCASTED"].includes(
        lastSseEvent.event
      )
    ) {
      loadConversations();
      if (selectedId) {
        loadThread(selectedId);
      }
    }
  }, [lastSseEvent, loadConversations, loadThread, selectedId]);

  const humanCount = useMemo(() => {
    const inList = conversations.filter((c) => c.ai_paused || c.status === "PAUSED_FOR_HUMAN").length;
    if (filterMode === "all" && !effectiveSearch) return inList;
    return summary?.sidebar_badges?.whatsapp_inbox ?? inList;
  }, [conversations, filterMode, effectiveSearch, summary?.sidebar_badges?.whatsapp_inbox]);

  const handleToggleAi = async (pause: boolean) => {
    if (!thread) return;
    setTogglingAi(true);
    try {
      if (pause) {
        await crmApi.pauseAi(thread.id, tenantId, activeStaffId);
        showToast("AI paused — reception desk takeover active.");
      } else {
        await crmApi.resumeAi(thread.id, tenantId, activeStaffId);
        showToast("AI assistant resumed for this conversation.");
      }
      await Promise.all([loadConversations(), loadThread(thread.id), refreshAll()]);
    } catch (err: any) {
      showToast(err?.message || "Could not update AI status", "warn");
    } finally {
      setTogglingAi(false);
    }
  };

  const handleSendMessage = async (text: string) => {
    if (!thread) return;
    setSendingMessage(true);
    try {
      await crmApi.sendMessage(thread.id, text, tenantId, activeStaffId);
      await Promise.all([loadConversations(), loadThread(thread.id)]);
    } catch (err: any) {
      showToast(err?.message || "Failed to send WhatsApp reply", "warn");
    } finally {
      setSendingMessage(false);
    }
  };

  const handleAssignColleague = async (assigneeUserId: string | null) => {
    if (!thread) return;
    setAssigning(true);
    try {
      const res = await crmApi.assignConversation(thread.id, assigneeUserId, tenantId, activeStaffId);
      showToast(
        res?.assigned_user_name
          ? `Assigned to ${res.assigned_user_name}`
          : "Conversation marked unassigned"
      );
      await Promise.all([loadConversations(), loadThread(thread.id)]);
    } catch (err: any) {
      showToast(err?.message || "Failed to update assignment", "warn");
    } finally {
      setAssigning(false);
    }
  };

  const handleSaveInternalNote = async (noteText: string) => {
    if (!thread) return;
    setSavingNote(true);
    try {
      await crmApi.updateContact(
        thread.contact.id,
        {
          internal_note: noteText,
          staff_user_id: activeStaffId,
        },
        tenantId
      );
      showToast("Internal desk note saved.");
      await Promise.all([loadConversations(), loadThread(thread.id)]);
    } catch (err: any) {
      showToast(err?.message || "Failed to save note", "warn");
    } finally {
      setSavingNote(false);
    }
  };

  const handleRescheduleSubmit = async (appointmentId: string, newDate: string, newSlot: string) => {
    setModalSubmitting(true);
    try {
      await clinicApi.rescheduleAppointment(appointmentId, newDate, newSlot, tenantId);
      setRescheduleOpen(false);
      showToast(`Appointment rescheduled to ${newDate} at ${newSlot}.`);
      await Promise.all([loadConversations(), selectedId ? loadThread(selectedId) : Promise.resolve(), refreshAll()]);
    } catch (err: any) {
      showToast(err?.message || "Reschedule failed", "warn");
      throw err;
    } finally {
      setModalSubmitting(false);
    }
  };

  const handleBookNewSubmit = async (payload: {
    patient_name: string;
    patient_phone: string;
    doctor_id: string;
    appointment_date: string;
    slot_time: string;
    symptoms: string;
  }) => {
    setModalSubmitting(true);
    try {
      const res = await clinicApi.bookDeskAppointment(payload, tenantId);
      setBookModalOpen(false);
      showToast(`Booked ${res?.appointment_number || "appointment"} (${res?.queue_token || "Token"})`);
      await Promise.all([loadConversations(), selectedId ? loadThread(selectedId) : Promise.resolve(), refreshAll()]);
    } catch (err: any) {
      showToast(err?.message || "Booking failed", "warn");
      throw err;
    } finally {
      setModalSubmitting(false);
    }
  };

  const filteredDoctors = useMemo(() => {
    if (!activeBranchParam) return doctors;
    const match = doctors.filter((d) => !d.branch_id || d.branch_id === activeBranchParam);
    return match.length > 0 ? match : doctors;
  }, [doctors, activeBranchParam]);

  const nextAppt = thread?.patient_context?.next_appointment || null;

  return (
    <div className="space-y-4 pb-8">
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

      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-2.5">
          <h1 className="text-[24px] font-bold text-gt-ink tracking-tight">WhatsApp Inbox</h1>
          <span className="text-[13px] text-gt-muted">
            Shared inbox | {humanCount} {humanCount === 1 ? "needs" : "need"} a human
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-[12px] text-gt-muted font-medium">
            {context?.active_branch?.code || "LHR"} Stream:{" "}
            <strong className="text-gt-ink">{sseConnected ? "Live" : "Syncing"}</strong>
          </span>
          <button
            type="button"
            onClick={() => Promise.all([loadConversations(), selectedId ? loadThread(selectedId) : Promise.resolve()])}
            className="h-9 w-9 rounded-gt-input border border-gt-line bg-gt-surface hover:bg-gt-surface-low flex items-center justify-center text-gt-muted hover:text-gt-ink"
            title="Refresh inbox"
            aria-label="Refresh inbox"
          >
            <RefreshCw className={`w-4 h-4 ${loadingList ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {/* 3-Pane Shared Inbox */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <ConversationListPane
          conversations={conversations}
          selectedId={selectedId}
          filterMode={filterMode}
          searchQuery={searchQuery}
          humanCount={humanCount}
          loading={loadingList}
          onSelectConversation={(c) => setSelectedId(c.id)}
          onFilterChange={(m) => setFilterMode(m)}
          onSearchChange={(q) => setSearchQuery(q)}
        />

        <ChatThreadPane
          thread={thread}
          quickReplies={quickReplies}
          loadingThread={loadingThread}
          togglingAi={togglingAi}
          sendingMessage={sendingMessage}
          onToggleAi={handleToggleAi}
          onSendMessage={handleSendMessage}
        />

        <PatientContextPane
          thread={thread}
          staffList={staffList}
          assigning={assigning}
          savingNote={savingNote}
          onOpenReschedule={() => setRescheduleOpen(true)}
          onOpenBookNew={() => setBookModalOpen(true)}
          onAssignColleague={handleAssignColleague}
          onSaveInternalNote={handleSaveInternalNote}
        />
      </div>

      {/* Milestone 4 Reusable Appointment Modals */}
      <RescheduleModal
        open={rescheduleOpen}
        tenantId={tenantId}
        appointment={
          nextAppt
            ? {
                id: nextAppt.id,
                patient_name: thread?.contact?.full_name || "Patient",
                queue_token: nextAppt.queue_token,
                doctor_id: nextAppt.doctor_id,
                doctor_name: nextAppt.doctor_name,
                appointment_date: nextAppt.appointment_date,
                slot_time: nextAppt.slot_time,
              }
            : null
        }
        submitting={modalSubmitting}
        onClose={() => setRescheduleOpen(false)}
        onSubmit={handleRescheduleSubmit}
      />

      <NewAppointmentModal
        open={bookModalOpen}
        tenantId={tenantId}
        doctors={filteredDoctors}
        defaultDoctorId={nextAppt?.doctor_id}
        defaultDate={todayIso}
        defaultPatientName={thread?.contact?.full_name || ""}
        defaultPatientPhone={thread?.contact?.customer_phone || ""}
        arrivalMinutes={context?.kb_policy?.arrival_minutes || 15}
        submitting={modalSubmitting}
        onClose={() => setBookModalOpen(false)}
        onSubmit={handleBookNewSubmit}
      />
    </div>
  );
}
