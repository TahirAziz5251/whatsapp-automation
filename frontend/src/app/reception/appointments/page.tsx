"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CalendarPlus,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Coffee,
  Plus,
  RefreshCw,
  X,
} from "lucide-react";
import { clinicApi } from "@/lib/api";
import { useBranchContext } from "@/context/BranchContext";
import { AppointmentStatusChip } from "@/components/reception/StatusChip";
import AppointmentDetailsPanel, {
  ScheduleAppointmentItem,
} from "@/components/reception/appointments/AppointmentDetailsPanel";
import NewAppointmentModal from "@/components/reception/appointments/NewAppointmentModal";
import RescheduleModal from "@/components/reception/appointments/RescheduleModal";
import CancelAppointmentModal from "@/components/reception/appointments/CancelAppointmentModal";

interface ScheduleDoctor {
  id: string;
  name: string;
  specialty: string;
  room_number?: string | null;
  fee_pkr: number;
  is_on_break: boolean;
  break_reason?: string | null;
  on_duty_day: boolean;
  schedule_window: string;
  all_day_slots: string[];
  open_slots: string[];
}

interface WeekDaySummary {
  date: string;
  label: string;
  is_today: boolean;
  count: number;
}

const ALL_STATUSES = [
  "ALL",
  "BOOKED",
  "CONFIRMED",
  "CHECKED_IN",
  "CALLED",
  "IN_CONSULTATION",
  "COMPLETED",
  "NO_SHOW",
  "CANCELLED",
];

function shiftIsoDate(iso: string, deltaDays: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function cardColors(status: string, lateMin: number): string {
  if ((status === "BOOKED" || status === "CONFIRMED") && lateMin >= 15) {
    return "bg-gt-danger-bg border-gt-danger/40 text-gt-ink";
  }
  switch (status) {
    case "COMPLETED":
    case "CHECKED_IN":
      return "bg-gt-success-bg/80 border-gt-success/40 text-gt-ink";
    case "IN_CONSULTATION":
      return "bg-gt-progress-bg border-gt-progress/50 text-gt-ink";
    case "CALLED":
      return "bg-gt-info-bg border-gt-info/40 text-gt-ink";
    case "NO_SHOW":
      return "bg-gt-danger-bg border-gt-danger/40 text-gt-ink";
    case "CANCELLED":
      return "bg-gt-neutral-bg border-gt-line text-gt-muted opacity-75";
    default:
      return "bg-gt-surface border-gt-line text-gt-ink";
  }
}

export default function AppointmentsSchedulePage() {
  const {
    tenantId,
    context,
    selectedBranchId,
    scope,
    lastSseEvent,
    globalSearch,
    refreshAll,
  } = useBranchContext();

  const initialToday = (context?.server_time_local || new Date().toISOString()).slice(0, 10);
  const [selectedDate, setSelectedDate] = useState<string>(initialToday);
  const [viewMode, setViewMode] = useState<"day" | "week" | "list">("day");
  const [doctorFilter, setDoctorFilter] = useState<string>("ALL");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");

  const [loading, setLoading] = useState(true);
  const [doctors, setDoctors] = useState<ScheduleDoctor[]>([]);
  const [timeGrid, setTimeGrid] = useState<string[]>([]);
  const [appointments, setAppointments] = useState<ScheduleAppointmentItem[]>([]);
  const [weekDays, setWeekDays] = useState<WeekDaySummary[]>([]);
  const [kbPolicy, setKbPolicy] = useState<{ arrival_minutes: number; cancellation_window_hours: number }>({
    arrival_minutes: 15,
    cancellation_window_hours: 2,
  });
  const [selectedAptId, setSelectedAptId] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [toast, setToast] = useState<{ title: string; tone: "ok" | "warn" } | null>(null);

  const [newModalState, setNewModalState] = useState<{
    open: boolean;
    doctorId?: string;
    slotTime?: string;
  }>({ open: false });
  const [reschedModalApt, setReschedModalApt] = useState<ScheduleAppointmentItem | null>(null);
  const [cancelModalApt, setCancelModalApt] = useState<ScheduleAppointmentItem | null>(null);

  const showToast = useCallback((title: string, tone: "ok" | "warn" = "ok") => {
    setToast({ title, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const loadSchedule = useCallback(async () => {
    try {
      const branchParam = scope === "all" ? null : selectedBranchId;
      const res = await clinicApi.getAppointmentsSchedule(tenantId, {
        date_str: selectedDate,
        view: viewMode === "week" ? "week" : "day",
        branch_id: branchParam,
        doctor_id: doctorFilter !== "ALL" ? doctorFilter : null,
        status: statusFilter !== "ALL" ? statusFilter : null,
      });
      setDoctors(Array.isArray(res.doctors) ? res.doctors : []);
      setTimeGrid(Array.isArray(res.time_grid) ? res.time_grid : []);
      const appts: ScheduleAppointmentItem[] = Array.isArray(res.appointments) ? res.appointments : [];
      setAppointments(appts);
      setWeekDays(Array.isArray(res.week_days) ? res.week_days : []);
      if (res.kb_policy) {
        setKbPolicy({
          arrival_minutes: res.kb_policy.arrival_minutes ?? 15,
          cancellation_window_hours: res.kb_policy.cancellation_window_hours ?? 2,
        });
      }
      setSelectedAptId((prev) => {
        if (prev && appts.some((a) => a.id === prev)) return prev;
        return appts[0]?.id || null;
      });
    } catch (err: any) {
      showToast(err?.message || "Failed to load appointment schedule", "warn");
    } finally {
      setLoading(false);
    }
  }, [tenantId, selectedDate, viewMode, scope, selectedBranchId, doctorFilter, statusFilter, showToast]);

  useEffect(() => {
    loadSchedule();
  }, [loadSchedule]);

  useEffect(() => {
    if (!lastSseEvent || lastSseEvent.event === "CONNECTED") return;
    loadSchedule();
  }, [lastSseEvent, loadSchedule]);

  const filteredAppointments = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    if (!q) return appointments;
    return appointments.filter(
      (a) =>
        a.patient_name.toLowerCase().includes(q) ||
        a.customer_phone.toLowerCase().includes(q) ||
        a.queue_token.toLowerCase().includes(q) ||
        a.appointment_number.toLowerCase().includes(q) ||
        a.symptoms.toLowerCase().includes(q)
    );
  }, [appointments, globalSearch]);

  const selectedAppointment = useMemo(
    () => filteredAppointments.find((a) => a.id === selectedAptId) || filteredAppointments[0] || null,
    [filteredAppointments, selectedAptId]
  );

  const syncAll = async () => {
    await Promise.all([loadSchedule(), refreshAll()]);
  };

  const handleCheckIn = async (appointmentId: string) => {
    setBusyKey(`checkin-${appointmentId}`);
    try {
      const res = await clinicApi.checkIn(appointmentId, tenantId);
      showToast(`Checked in ${res.queue_token || ""}`);
      await syncAll();
    } catch (err: any) {
      showToast(err?.message || "Failed to check in", "warn");
    } finally {
      setBusyKey(null);
    }
  };

  const handleBookSubmit = async (payload: {
    patient_name: string;
    patient_phone: string;
    doctor_id: string;
    appointment_date: string;
    slot_time: string;
    symptoms: string;
  }) => {
    setBusyKey("book-submit");
    try {
      const res = await clinicApi.bookDeskAppointment(payload, tenantId);
      showToast(`Booked ${res.appointment_number} (${res.queue_token}) at ${res.slot_time}`);
      setSelectedDate(payload.appointment_date);
      await syncAll();
    } finally {
      setBusyKey(null);
    }
  };

  const handleRescheduleSubmit = async (appointmentId: string, newDate: string, newSlot: string) => {
    setBusyKey("resched-submit");
    try {
      const res = await clinicApi.rescheduleAppointment(appointmentId, newDate, newSlot, tenantId);
      showToast(`Rescheduled ${res.queue_token} to ${res.appointment_date} at ${res.slot_time}`);
      await syncAll();
    } finally {
      setBusyKey(null);
    }
  };

  const handleCancelSubmit = async (appointmentId: string, reason: string) => {
    setBusyKey("cancel-submit");
    try {
      const res = await clinicApi.cancelAppointment(appointmentId, reason, tenantId);
      showToast(`Cancelled ${res.appointment_number}`, "warn");
      await syncAll();
    } finally {
      setBusyKey(null);
    }
  };

  const visibleDoctors = doctors;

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

      {/* Header & Controls */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-[24px] font-bold text-gt-ink tracking-tight">Appointments</h1>
            <p className="text-[12px] text-gt-muted">
              {viewMode === "day" ? "Day view" : viewMode === "week" ? "Week view" : "List view"} |{" "}
              {context?.active_branch?.name || "Main Branch"} ({context?.active_branch?.code || "LHR"}) •{" "}
              <strong className="text-gt-ink tabular-nums">{filteredAppointments.length}</strong> appointments loaded from PostgreSQL
            </p>
          </div>
          <button
            type="button"
            onClick={() => setNewModalState({ open: true })}
            className="h-10 px-4 rounded-gt-input bg-gt-primary hover:bg-gt-primary-deep text-white text-[13px] font-semibold flex items-center gap-1.5 self-start sm:self-auto"
          >
            <Plus className="w-4 h-4" />
            New appointment
          </button>
        </div>

        {/* Date Nav + View Switcher + Filters */}
        <div className="bg-gt-surface border border-gt-line rounded-gt-card p-3 flex items-center justify-between gap-3 flex-wrap shadow-gt-card">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center border border-gt-line rounded-gt-input bg-gt-surface-low overflow-hidden">
              <button
                type="button"
                onClick={() => setSelectedDate(shiftIsoDate(selectedDate, viewMode === "week" ? -7 : -1))}
                className="h-9 w-9 flex items-center justify-center text-gt-muted hover:text-gt-ink hover:bg-gt-surface"
                aria-label="Previous"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
                className="h-9 px-2.5 bg-transparent text-[13px] font-semibold text-gt-ink tabular-nums focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setSelectedDate(shiftIsoDate(selectedDate, viewMode === "week" ? 7 : 1))}
                className="h-9 w-9 flex items-center justify-center text-gt-muted hover:text-gt-ink hover:bg-gt-surface"
                aria-label="Next"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setSelectedDate(initialToday)}
              className="h-9 px-3 rounded-gt-input border border-gt-line bg-gt-surface hover:bg-gt-surface-low text-[12px] font-semibold text-gt-ink"
            >
              Today
            </button>

            <div className="inline-flex rounded-gt-input border border-gt-line bg-gt-surface-low p-0.5">
              {(["day", "week", "list"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setViewMode(mode)}
                  className={`h-8 px-3 rounded-md text-[12px] font-semibold capitalize transition-colors ${
                    viewMode === mode
                      ? "bg-gt-primary text-white"
                      : "text-gt-muted hover:text-gt-ink"
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <select
              value={doctorFilter}
              onChange={(e) => setDoctorFilter(e.target.value)}
              className="h-9 px-3 rounded-gt-input border border-gt-line bg-gt-surface-low text-[12px] font-semibold text-gt-ink"
            >
              <option value="ALL">Doctor: All</option>
              {doctors.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-9 px-3 rounded-gt-input border border-gt-line bg-gt-surface-low text-[12px] font-semibold text-gt-ink"
            >
              {ALL_STATUSES.map((st) => (
                <option key={st} value={st}>
                  Status: {st === "ALL" ? "All" : st.replace("_", " ")}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={syncAll}
              className="h-9 w-9 rounded-gt-input border border-gt-line bg-gt-surface-low hover:bg-gt-surface flex items-center justify-center text-gt-muted hover:text-gt-ink"
              title="Refresh schedule"
              aria-label="Refresh schedule"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>
        </div>
      </div>

      {/* Main Content: 8-Col Grid + 4-Col Details Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-8">
          {/* DAY VIEW */}
          {viewMode === "day" && (
            <div className="bg-gt-surface border border-gt-line rounded-gt-card shadow-gt-card overflow-x-auto">
              {visibleDoctors.length === 0 ? (
                <div className="p-8 text-center text-[13px] text-gt-muted">
                  No active doctors match this filter.
                </div>
              ) : (
                <table className="w-full border-collapse min-w-[640px]">
                  <thead>
                    <tr className="border-b border-gt-line bg-gt-surface-low/70">
                      <th className="w-24 px-3 py-3 text-left text-[11px] font-bold uppercase tracking-wider text-gt-muted">
                        Time
                      </th>
                      {visibleDoctors.map((doc) => (
                        <th key={doc.id} className="px-3 py-3 text-left">
                          <div className="flex items-center justify-between gap-2">
                            <div>
                              <p className="text-[13px] font-bold text-gt-ink">{doc.name}</p>
                              <p className="text-[11px] font-normal text-gt-muted">
                                {doc.specialty} {doc.room_number ? `• ${doc.room_number}` : ""}
                              </p>
                            </div>
                            {doc.is_on_break && (
                              <span className="px-2 py-0.5 rounded-full bg-gt-warn-bg text-gt-warn text-[10px] font-semibold flex items-center gap-1">
                                <Coffee className="w-3 h-3" /> Break
                              </span>
                            )}
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {timeGrid.length === 0 ? (
                      <tr>
                        <td
                          colSpan={visibleDoctors.length + 1}
                          className="p-8 text-center text-[13px] text-gt-muted"
                        >
                          No doctor schedule shifts or booked appointments on {selectedDate}. Use{" "}
                          <strong>New appointment</strong> or pick an active weekday.
                        </td>
                      </tr>
                    ) : (
                      timeGrid.map((slotLbl) => (
                        <tr key={slotLbl} className="border-b border-gt-line last:border-b-0">
                          <td className="px-3 py-2.5 text-[11px] font-semibold text-gt-muted tabular-nums align-top whitespace-nowrap">
                            {slotLbl}
                          </td>
                          {visibleDoctors.map((doc) => {
                            const slotApts = filteredAppointments.filter(
                              (a) =>
                                a.doctor_id === doc.id &&
                                a.appointment_date === selectedDate &&
                                a.slot_time === slotLbl
                            );
                            const isOpenSlot = doc.open_slots.includes(slotLbl);
                            const inSchedule = doc.all_day_slots.includes(slotLbl);

                            return (
                              <td key={doc.id} className="px-2 py-1.5 align-top min-w-[175px]">
                                {slotApts.length > 0 ? (
                                  <div className="space-y-1.5">
                                    {slotApts.map((apt) => {
                                      const isSelected = selectedAppointment?.id === apt.id;
                                      return (
                                        <button
                                          key={apt.id}
                                          type="button"
                                          onClick={() => setSelectedAptId(apt.id)}
                                          className={`w-full text-left rounded-gt-input border p-2 transition-all ${cardColors(
                                            apt.status,
                                            apt.late_minutes
                                          )} ${
                                            isSelected
                                              ? "ring-2 ring-gt-primary"
                                              : "hover:border-gt-primary/50"
                                          }`}
                                        >
                                          <div className="flex items-center justify-between gap-1">
                                            <span className="text-[12px] font-bold truncate">
                                              {apt.patient_name}
                                              {apt.visit_type === "WALK_IN" ? " (walk-in)" : ""}
                                            </span>
                                            <span className="text-[10px] font-bold text-gt-muted tabular-nums shrink-0">
                                              {apt.queue_token}
                                            </span>
                                          </div>
                                          <div className="mt-1 flex items-center justify-between gap-1">
                                            <AppointmentStatusChip
                                              status={apt.status}
                                              lateMinutes={apt.late_minutes}
                                            />
                                            {apt.waited_minutes > 0 && (
                                              <span className="text-[10px] text-gt-muted tabular-nums">
                                                {apt.waited_minutes}m
                                              </span>
                                            )}
                                          </div>
                                        </button>
                                      );
                                    })}
                                  </div>
                                ) : doc.is_on_break && inSchedule ? (
                                  <div className="rounded-gt-input bg-gt-neutral-bg border border-gt-line px-2.5 py-2 text-[11px] text-gt-muted flex items-center gap-1.5">
                                    <Coffee className="w-3.5 h-3.5" />
                                    Block: {doc.break_reason || "break"}
                                  </div>
                                ) : isOpenSlot ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setNewModalState({
                                        open: true,
                                        doctorId: doc.id,
                                        slotTime: slotLbl,
                                      })
                                    }
                                    className="w-full rounded-gt-input border border-dashed border-gt-line hover:border-gt-primary hover:bg-gt-primary-50/40 px-2.5 py-2 text-[11px] text-gt-muted hover:text-gt-primary font-medium flex items-center gap-1 transition-colors"
                                  >
                                    <CalendarPlus className="w-3.5 h-3.5 shrink-0" />
                                    Available - tap to book
                                  </button>
                                ) : (
                                  <div className="h-8" />
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {/* WEEK VIEW */}
          {viewMode === "week" && (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-2.5">
              {weekDays.map((day) => {
                const dayApts = filteredAppointments.filter((a) => a.appointment_date === day.date);
                return (
                  <div
                    key={day.date}
                    className={`bg-gt-surface border rounded-gt-card p-3 space-y-2 shadow-gt-card ${
                      day.date === selectedDate ? "border-gt-primary" : "border-gt-line"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedDate(day.date);
                        setViewMode("day");
                      }}
                      className="w-full flex items-center justify-between text-left"
                    >
                      <span className="text-[12px] font-bold text-gt-ink">{day.label}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-bold tabular-nums ${
                          day.is_today
                            ? "bg-gt-primary text-white"
                            : "bg-gt-surface-low text-gt-muted"
                        }`}
                      >
                        {dayApts.length}
                      </span>
                    </button>

                    <div className="space-y-1.5 max-h-[360px] overflow-y-auto">
                      {dayApts.length === 0 ? (
                        <p className="text-[11px] text-gt-muted py-2">No bookings</p>
                      ) : (
                        dayApts.map((apt) => (
                          <button
                            key={apt.id}
                            type="button"
                            onClick={() => setSelectedAptId(apt.id)}
                            className={`w-full text-left rounded-md border p-2 text-[11px] ${cardColors(
                              apt.status,
                              apt.late_minutes
                            )} ${selectedAppointment?.id === apt.id ? "ring-2 ring-gt-primary" : ""}`}
                          >
                            <p className="font-bold truncate">{apt.patient_name}</p>
                            <p className="text-[10px] text-gt-muted tabular-nums truncate">
                              {apt.slot_time} • {apt.queue_token}
                            </p>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* LIST VIEW */}
          {viewMode === "list" && (
            <div className="bg-gt-surface border border-gt-line rounded-gt-card shadow-gt-card overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-gt-line bg-gt-surface-low/70 text-[11px] font-bold uppercase tracking-wider text-gt-muted">
                    <th className="px-4 py-3">Token</th>
                    <th className="px-4 py-3">Patient</th>
                    <th className="px-4 py-3">Doctor</th>
                    <th className="px-4 py-3">Slot</th>
                    <th className="px-4 py-3">Source</th>
                    <th className="px-4 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gt-line text-[13px]">
                  {filteredAppointments.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-8 text-center text-gt-muted">
                        No appointments found for {selectedDate}.
                      </td>
                    </tr>
                  ) : (
                    filteredAppointments.map((apt) => (
                      <tr
                        key={apt.id}
                        onClick={() => setSelectedAptId(apt.id)}
                        className={`cursor-pointer hover:bg-gt-surface-low/70 ${
                          selectedAppointment?.id === apt.id ? "bg-gt-primary-50/40" : ""
                        }`}
                      >
                        <td className="px-4 py-3 font-bold tabular-nums">{apt.queue_token}</td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-gt-ink">{apt.patient_name}</div>
                          <div className="text-[11px] text-gt-muted tabular-nums">{apt.masked_phone}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="text-gt-ink font-medium">{apt.doctor_name}</div>
                          <div className="text-[11px] text-gt-muted">{apt.room_number}</div>
                        </td>
                        <td className="px-4 py-3 tabular-nums">{apt.slot_time}</td>
                        <td className="px-4 py-3 text-[12px] text-gt-muted">{apt.booking_source}</td>
                        <td className="px-4 py-3">
                          <AppointmentStatusChip status={apt.status} lateMinutes={apt.late_minutes} />
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Right Details Inspector */}
        <div className="lg:col-span-4 lg:sticky lg:top-6">
          <AppointmentDetailsPanel
            appointment={selectedAppointment}
            busyKey={busyKey}
            onCheckIn={handleCheckIn}
            onOpenReschedule={(apt) => setReschedModalApt(apt)}
            onOpenCancel={(apt) => setCancelModalApt(apt)}
          />
        </div>
      </div>

      {/* Modals */}
      <NewAppointmentModal
        open={newModalState.open}
        tenantId={tenantId}
        doctors={doctors}
        defaultDoctorId={newModalState.doctorId}
        defaultDate={selectedDate}
        defaultSlot={newModalState.slotTime}
        arrivalMinutes={kbPolicy.arrival_minutes}
        submitting={busyKey === "book-submit"}
        onClose={() => setNewModalState({ open: false })}
        onSubmit={handleBookSubmit}
      />

      <RescheduleModal
        open={Boolean(reschedModalApt)}
        tenantId={tenantId}
        appointment={reschedModalApt}
        submitting={busyKey === "resched-submit"}
        onClose={() => setReschedModalApt(null)}
        onSubmit={handleRescheduleSubmit}
      />

      <CancelAppointmentModal
        open={Boolean(cancelModalApt)}
        appointment={cancelModalApt}
        cancellationWindowHours={kbPolicy.cancellation_window_hours}
        submitting={busyKey === "cancel-submit"}
        onClose={() => setCancelModalApt(null)}
        onConfirm={handleCancelSubmit}
      />
    </div>
  );
}
