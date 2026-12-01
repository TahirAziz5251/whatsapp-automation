"use client";

import { useEffect, useState } from "react";
import { Check, UserPlus, X } from "lucide-react";

export default function WalkInModal({
  open,
  doctors,
  submitting,
  defaultDoctorId,
  defaultPriority = "NORMAL",
  onClose,
  onSubmit,
}: {
  open: boolean;
  doctors: Array<{
    id: string;
    name: string;
    specialty: string;
    room_number?: string | null;
    fee_pkr: number;
    walk_ins_paused?: boolean;
  }>;
  submitting: boolean;
  defaultDoctorId?: string;
  defaultPriority?: "NORMAL" | "STAT";
  onClose: () => void;
  onSubmit: (payload: {
    patient_name: string;
    patient_phone: string;
    doctor_id: string;
    symptoms: string;
    priority?: "NORMAL" | "STAT";
  }) => Promise<void>;
}) {
  const [patientName, setPatientName] = useState("");
  const [patientPhone, setPatientPhone] = useState("");
  const [doctorId, setDoctorId] = useState("");
  const [symptoms, setSymptoms] = useState("");
  const [priority, setPriority] = useState<"NORMAL" | "STAT">(defaultPriority);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setPriority(defaultPriority);
      setErrorMsg(null);
      if (defaultDoctorId) {
        setDoctorId(defaultDoctorId);
      } else if (doctors.length > 0 && !doctorId) {
        setDoctorId(doctors[0].id);
      }
    }
  }, [open, doctors, doctorId, defaultDoctorId, defaultPriority]);

  if (!open) return null;

  const selectedDoc = doctors.find((d) => d.id === doctorId);
  const blockedByPause = Boolean(selectedDoc?.walk_ins_paused && priority !== "STAT");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!doctorId) {
      setErrorMsg("Please select a consulting doctor.");
      return;
    }
    if (blockedByPause) {
      setErrorMsg(`Walk-ins are paused for ${selectedDoc?.name}. Select Emergency / STAT or pick another doctor.`);
      return;
    }
    try {
      await onSubmit({
        patient_name: patientName.trim(),
        patient_phone: patientPhone.trim(),
        doctor_id: doctorId,
        symptoms: symptoms.trim(),
        priority,
      });
      setPatientName("");
      setPatientPhone("");
      setSymptoms("");
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to register walk-in patient");
    }
  };

  return (
    <div className="fixed inset-0 bg-gt-ink/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="walkin-modal-title"
        className="bg-gt-surface rounded-gt-card max-w-md w-full p-6 shadow-gt-modal border border-gt-line"
      >
        <div className="flex items-center justify-between pb-3 border-b border-gt-line">
          <div className="flex items-center gap-2">
            <UserPlus className="w-5 h-5 text-gt-primary" />
            <div>
              <h3 id="walkin-modal-title" className="text-[16px] font-bold text-gt-ink">
                Register Walk-in Patient
              </h3>
              <p className="text-[12px] text-gt-muted">
                Issues a live PostgreSQL queue token and checks patient in immediately.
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

          <div>
            <label className="block text-[12px] font-semibold text-gt-ink mb-1">
              Patient Full Name (required)
            </label>
            <input
              type="text"
              required
              minLength={2}
              placeholder="Full name"
              value={patientName}
              onChange={(e) => setPatientName(e.target.value)}
              className="w-full h-10 px-3 bg-gt-surface-low border border-gt-line rounded-gt-input text-[14px] text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-focus"
            />
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-gt-ink mb-1">
              WhatsApp Mobile Number (required)
            </label>
            <input
              type="tel"
              required
              minLength={10}
              placeholder="e.g. 923001234567"
              value={patientPhone}
              onChange={(e) => setPatientPhone(e.target.value)}
              className="w-full h-10 px-3 bg-gt-surface-low border border-gt-line rounded-gt-input text-[14px] text-gt-ink tabular-nums focus:outline-none focus:ring-2 focus:ring-gt-focus"
            />
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-gt-ink mb-1">
              Consulting Doctor (required)
            </label>
            <select
              value={doctorId}
              onChange={(e) => setDoctorId(e.target.value)}
              className="w-full h-10 px-3 bg-gt-surface-low border border-gt-line rounded-gt-input text-[14px] text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-focus"
            >
              {doctors.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} — {d.specialty}
                  {d.room_number ? ` (${d.room_number})` : ""} • PKR{" "}
                  {Number(d.fee_pkr).toLocaleString()}
                  {d.walk_ins_paused ? " [Walk-ins Paused]" : ""}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-gt-ink mb-1">
              Queue Priority
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setPriority("NORMAL")}
                className={`h-9 rounded-gt-input text-[12px] font-semibold border transition-colors ${
                  priority === "NORMAL"
                    ? "bg-gt-primary-50 border-gt-primary text-gt-primary"
                    : "bg-gt-surface-low border-gt-line text-gt-muted hover:text-gt-ink"
                }`}
              >
                Standard Walk-in
              </button>
              <button
                type="button"
                onClick={() => setPriority("STAT")}
                className={`h-9 rounded-gt-input text-[12px] font-semibold border transition-colors ${
                  priority === "STAT"
                    ? "bg-gt-danger-bg border-gt-danger text-gt-danger"
                    : "bg-gt-surface-low border-gt-line text-gt-muted hover:text-gt-ink"
                }`}
              >
                Emergency / STAT
              </button>
            </div>
            {blockedByPause && (
              <p className="text-[11px] text-gt-danger mt-1 font-medium">
                Walk-ins are paused for this cabin; switch to Emergency / STAT or pick another doctor.
              </p>
            )}
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-gt-ink mb-1">
              Symptoms / Reason (optional)
            </label>
            <input
              type="text"
              placeholder="Chief complaint"
              value={symptoms}
              onChange={(e) => setSymptoms(e.target.value)}
              className="w-full h-10 px-3 bg-gt-surface-low border border-gt-line rounded-gt-input text-[14px] text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-focus"
            />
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
              disabled={submitting}
              className="h-10 px-4 bg-gt-primary hover:bg-gt-primary-deep text-white rounded-gt-input text-[13px] font-semibold flex items-center gap-1.5 disabled:opacity-60"
            >
              <Check className="w-4 h-4" />
              {submitting ? "Registering..." : "Assign Token & Check In"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
