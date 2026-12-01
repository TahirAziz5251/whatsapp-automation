"use client";

import { useEffect, useState } from "react";
import { CalendarPlus, Check, Clock, X } from "lucide-react";
import { clinicApi } from "@/lib/api";

export default function NewAppointmentModal({
  open,
  tenantId,
  doctors,
  defaultDoctorId,
  defaultDate,
  defaultSlot,
  defaultPatientName,
  defaultPatientPhone,
  defaultContactId,
  maskedPhoneHint,
  defaultSymptoms,
  arrivalMinutes = 15,
  submitting,
  onClose,
  onSubmit,
}: {
  open: boolean;
  tenantId: string;
  doctors: Array<{ id: string; name: string; specialty: string; room_number?: string | null; fee_pkr: number }>;
  defaultDoctorId?: string;
  defaultDate: string;
  defaultSlot?: string;
  defaultPatientName?: string;
  defaultPatientPhone?: string;
  defaultContactId?: string;
  maskedPhoneHint?: string;
  defaultSymptoms?: string;
  arrivalMinutes?: number;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    patient_name: string;
    patient_phone: string;
    contact_id?: string;
    doctor_id: string;
    appointment_date: string;
    slot_time: string;
    symptoms: string;
  }) => Promise<void>;
}) {
  const [patientName, setPatientName] = useState("");
  const [patientPhone, setPatientPhone] = useState("");
  const [doctorId, setDoctorId] = useState("");
  const [dateStr, setDateStr] = useState(defaultDate);
  const [slotTime, setSlotTime] = useState("");
  const [symptoms, setSymptoms] = useState("");
  const [openSlots, setOpenSlots] = useState<string[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setErrorMsg(null);
      setDateStr(defaultDate);
      setDoctorId(defaultDoctorId || doctors[0]?.id || "");
      setSlotTime(defaultSlot || "");
      if (defaultPatientName !== undefined) setPatientName(defaultPatientName);
      if (defaultPatientPhone !== undefined) setPatientPhone(defaultPatientPhone);
      if (defaultSymptoms !== undefined) setSymptoms(defaultSymptoms);
    }
  }, [open, defaultDate, defaultDoctorId, defaultSlot, defaultPatientName, defaultPatientPhone, defaultSymptoms, doctors]);

  useEffect(() => {
    if (!open || !doctorId || !dateStr) return;
    let cancelled = false;
    setSlotsLoading(true);
    clinicApi
      .getScheduleSlots(tenantId, { doctor: doctorId, date_str: dateStr })
      .then((res) => {
        if (cancelled) return;
        const doc = Array.isArray(res?.doctors) ? res.doctors[0] : null;
        const slots: string[] = Array.isArray(doc?.open_slots) ? doc.open_slots : [];
        setOpenSlots(slots);
        if (defaultSlot && slots.includes(defaultSlot)) {
          setSlotTime(defaultSlot);
        } else if (!slots.includes(slotTime)) {
          setSlotTime(slots[0] || "");
        }
      })
      .catch(() => {
        if (!cancelled) setOpenSlots([]);
      })
      .finally(() => {
        if (!cancelled) setSlotsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, tenantId, doctorId, dateStr, defaultSlot]);

  if (!open) return null;

  const selectedDoc = doctors.find((d) => d.id === doctorId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!doctorId || !dateStr || !slotTime) {
      setErrorMsg("Select a doctor, valid date, and an open schedule slot.");
      return;
    }
    try {
      await onSubmit({
        patient_name: patientName.trim(),
        patient_phone: patientPhone.trim(),
        contact_id: defaultContactId,
        doctor_id: doctorId,
        appointment_date: dateStr,
        slot_time: slotTime,
        symptoms: symptoms.trim() || "General Consultation",
      });
      setPatientName("");
      setPatientPhone("");
      setSymptoms("");
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to book appointment");
    }
  };

  return (
    <div className="fixed inset-0 bg-gt-ink/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-apt-title"
        className="bg-gt-surface rounded-gt-card max-w-lg w-full p-6 shadow-gt-modal border border-gt-line"
      >
        <div className="flex items-center justify-between pb-3 border-b border-gt-line">
          <div className="flex items-center gap-2">
            <CalendarPlus className="w-5 h-5 text-gt-primary" />
            <div>
              <h3 id="new-apt-title" className="text-[16px] font-bold text-gt-ink">
                New Scheduled Appointment
              </h3>
              <p className="text-[12px] text-gt-muted">
                Selects only live open slots from PostgreSQL <code className="font-mono">clinic_doctor_schedules</code>.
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

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          {errorMsg && (
            <div className="p-2.5 rounded-gt-input bg-gt-danger-bg text-gt-danger text-[12px] font-semibold">
              {errorMsg}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-semibold text-gt-ink mb-1">Patient Full Name</label>
              <input
                type="text"
                required
                minLength={2}
                value={patientName}
                onChange={(e) => setPatientName(e.target.value)}
                placeholder="e.g. Ayesha Siddiqui"
                className="w-full h-10 px-3 bg-gt-surface-low border border-gt-line rounded-gt-input text-[13px] text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-focus"
              />
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-gt-ink mb-1">
                WhatsApp Mobile {defaultContactId ? "(optional override)" : ""}
              </label>
              <input
                type="tel"
                required={!defaultContactId}
                minLength={defaultContactId ? undefined : 10}
                value={patientPhone}
                onChange={(e) => setPatientPhone(e.target.value)}
                placeholder={maskedPhoneHint ? `Registered: ${maskedPhoneHint}` : "e.g. 923001234567"}
                className="w-full h-10 px-3 bg-gt-surface-low border border-gt-line rounded-gt-input text-[13px] text-gt-ink tabular-nums focus:outline-none focus:ring-2 focus:ring-gt-focus"
              />
            </div>
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-gt-ink mb-1">Consulting Doctor</label>
            <select
              value={doctorId}
              onChange={(e) => setDoctorId(e.target.value)}
              className="w-full h-10 px-3 bg-gt-surface-low border border-gt-line rounded-gt-input text-[13px] text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-focus"
            >
              {doctors.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} — {d.specialty} {d.room_number ? `(${d.room_number})` : ""} • PKR {Number(d.fee_pkr).toLocaleString()}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-semibold text-gt-ink mb-1">Appointment Date</label>
              <input
                type="date"
                required
                value={dateStr}
                onChange={(e) => setDateStr(e.target.value)}
                className="w-full h-10 px-3 bg-gt-surface-low border border-gt-line rounded-gt-input text-[13px] text-gt-ink tabular-nums focus:outline-none focus:ring-2 focus:ring-gt-focus"
              />
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-gt-ink mb-1">
                Open DB Slot {slotsLoading ? "(Loading...)" : `(${openSlots.length} open)`}
              </label>
              <select
                value={slotTime}
                onChange={(e) => setSlotTime(e.target.value)}
                disabled={slotsLoading || openSlots.length === 0}
                className="w-full h-10 px-3 bg-gt-surface-low border border-gt-line rounded-gt-input text-[13px] text-gt-ink tabular-nums focus:outline-none focus:ring-2 focus:ring-gt-focus disabled:opacity-60"
              >
                {openSlots.length === 0 ? (
                  <option value="">No open slots on this date</option>
                ) : (
                  openSlots.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-gt-ink mb-1">Reason / Symptoms</label>
            <input
              type="text"
              value={symptoms}
              onChange={(e) => setSymptoms(e.target.value)}
              placeholder="e.g. ECG follow-up / Cardiology consultation"
              className="w-full h-10 px-3 bg-gt-surface-low border border-gt-line rounded-gt-input text-[13px] text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-focus"
            />
          </div>

          {selectedDoc && (
            <div className="rounded-gt-input bg-gt-primary-50/70 border border-gt-primary/20 px-3 py-2 text-[11px] text-gt-primary-deep flex items-center gap-2">
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span>
                Fee: <strong>PKR {Number(selectedDoc.fee_pkr).toLocaleString()}</strong> • KB arrival policy:{" "}
                <strong>{arrivalMinutes} min prior</strong>.
              </span>
            </div>
          )}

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
              className="h-10 px-4 bg-gt-primary hover:bg-gt-primary-deep text-white rounded-gt-input text-[13px] font-semibold flex items-center gap-1.5 disabled:opacity-60"
            >
              <Check className="w-4 h-4" />
              {submitting ? "Booking..." : "Confirm Appointment"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
