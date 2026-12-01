"use client";

import { useEffect, useState } from "react";
import { CalendarClock, X } from "lucide-react";
import { clinicApi } from "@/lib/api";

export default function RescheduleModal({
  open,
  tenantId,
  appointment,
  submitting,
  onClose,
  onSubmit,
}: {
  open: boolean;
  tenantId: string;
  appointment: {
    id: string;
    patient_name: string;
    queue_token: string;
    doctor_id: string;
    doctor_name: string;
    appointment_date: string;
    slot_time: string;
  } | null;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (appointmentId: string, newDate: string, newSlot: string) => Promise<void>;
}) {
  const [dateStr, setDateStr] = useState("");
  const [slotTime, setSlotTime] = useState("");
  const [openSlots, setOpenSlots] = useState<string[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open && appointment) {
      setErrorMsg(null);
      setDateStr(appointment.appointment_date);
      setSlotTime("");
    }
  }, [open, appointment]);

  useEffect(() => {
    if (!open || !appointment || !dateStr) return;
    let cancelled = false;
    setLoadingSlots(true);
    clinicApi
      .getScheduleSlots(tenantId, { doctor: appointment.doctor_id, date_str: dateStr })
      .then((res) => {
        if (cancelled) return;
        const doc = Array.isArray(res?.doctors) ? res.doctors[0] : null;
        const slots: string[] = Array.isArray(doc?.open_slots) ? doc.open_slots : [];
        setOpenSlots(slots);
        setSlotTime(slots[0] || "");
      })
      .catch(() => {
        if (!cancelled) setOpenSlots([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingSlots(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, tenantId, appointment, dateStr]);

  if (!open || !appointment) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!dateStr || !slotTime) {
      setErrorMsg("Choose a valid date with an available schedule slot.");
      return;
    }
    try {
      await onSubmit(appointment.id, dateStr, slotTime);
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || "Reschedule failed");
    }
  };

  return (
    <div className="fixed inset-0 bg-gt-ink/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="reschedule-modal-title"
        className="bg-gt-surface rounded-gt-card max-w-md w-full p-6 shadow-gt-modal border border-gt-line"
      >
        <div className="flex items-center justify-between pb-3 border-b border-gt-line">
          <div className="flex items-center gap-2">
            <CalendarClock className="w-5 h-5 text-gt-primary" />
            <div>
              <h3 id="reschedule-modal-title" className="text-[16px] font-bold text-gt-ink">
                Reschedule Appointment
              </h3>
              <p className="text-[12px] text-gt-muted">
                {appointment.patient_name} ({appointment.queue_token}) • {appointment.doctor_name}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-gt-muted hover:text-gt-ink rounded-lg hover:bg-gt-surface-low"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          {errorMsg && (
            <div className="p-2.5 rounded-gt-input bg-gt-danger-bg text-gt-danger text-[12px] font-semibold">
              {errorMsg}
            </div>
          )}

          <div className="rounded-gt-input bg-gt-surface-low border border-gt-line p-2.5 text-[12px] text-gt-muted">
            Current slot: <strong className="text-gt-ink">{appointment.appointment_date} at {appointment.slot_time}</strong>
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-gt-ink mb-1">New Date</label>
            <input
              type="date"
              required
              value={dateStr}
              onChange={(e) => setDateStr(e.target.value)}
              className="w-full h-10 px-3 bg-gt-surface-low border border-gt-line rounded-gt-input text-[13px] text-gt-ink tabular-nums"
            />
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-gt-ink mb-1">
              Open Schedule Slot {loadingSlots ? "(Loading...)" : `(${openSlots.length} open)`}
            </label>
            <select
              value={slotTime}
              onChange={(e) => setSlotTime(e.target.value)}
              disabled={loadingSlots || openSlots.length === 0}
              className="w-full h-10 px-3 bg-gt-surface-low border border-gt-line rounded-gt-input text-[13px] text-gt-ink tabular-nums disabled:opacity-60"
            >
              {openSlots.length === 0 ? (
                <option value="">No open slots available</option>
              ) : (
                openSlots.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-gt-line">
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 border border-gt-line text-gt-ink hover:bg-gt-surface-low rounded-gt-input text-[13px] font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !slotTime}
              className="h-10 px-4 bg-gt-primary hover:bg-gt-primary-deep text-white rounded-gt-input text-[13px] font-semibold disabled:opacity-60"
            >
              {submitting ? "Rescheduling..." : "Save New Slot"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
