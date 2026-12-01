"use client";

import { useState } from "react";
import { AlertTriangle, X } from "lucide-react";

export default function CancelAppointmentModal({
  open,
  appointment,
  cancellationWindowHours = 2,
  submitting,
  onClose,
  onConfirm,
}: {
  open: boolean;
  appointment: {
    id: string;
    patient_name: string;
    appointment_number: string;
    doctor_name: string;
    appointment_date: string;
    slot_time: string;
  } | null;
  cancellationWindowHours?: number;
  submitting: boolean;
  onClose: () => void;
  onConfirm: (appointmentId: string, reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState("Patient requested cancellation at front desk");

  if (!open || !appointment) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onConfirm(appointment.id, reason.trim() || "Cancelled at reception desk");
    onClose();
  };

  return (
    <div className="fixed inset-0 bg-gt-ink/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="cancel-apt-title"
        className="bg-gt-surface rounded-gt-card max-w-md w-full p-6 shadow-gt-modal border border-gt-line"
      >
        <div className="flex items-center justify-between pb-3 border-b border-gt-line">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-gt-danger" />
            <div>
              <h3 id="cancel-apt-title" className="text-[16px] font-bold text-gt-ink">
                Cancel Appointment
              </h3>
              <p className="text-[12px] text-gt-muted">
                {appointment.patient_name} • {appointment.appointment_number}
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
          <div className="rounded-gt-input bg-gt-warn-bg border border-gt-warn/30 p-3 text-[12px] text-gt-ink">
            Clinic cancellation policy: standard patient notice window is{" "}
            <strong>{cancellationWindowHours} hours</strong> prior to {appointment.slot_time} ({appointment.appointment_date}). Front desk cancellation releases the slot and writes an audit event.
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-gt-ink mb-1">Cancellation Reason</label>
            <input
              type="text"
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full h-10 px-3 bg-gt-surface-low border border-gt-line rounded-gt-input text-[13px] text-gt-ink"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-gt-line">
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 border border-gt-line text-gt-ink hover:bg-gt-surface-low rounded-gt-input text-[13px] font-semibold"
            >
              Keep Booking
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="h-10 px-4 bg-gt-danger hover:opacity-90 text-white rounded-gt-input text-[13px] font-semibold disabled:opacity-60"
            >
              {submitting ? "Cancelling..." : "Confirm Cancel"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
