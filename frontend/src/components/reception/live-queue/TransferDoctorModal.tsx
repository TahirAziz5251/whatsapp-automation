"use client";

import { useState } from "react";
import { X, ArrowLeftRight } from "lucide-react";

export interface TransferTargetItem {
  id: string;
  queue_token: string;
  patient_name: string;
  current_doctor_id: string;
  current_doctor_name: string;
  status: string;
}

export default function TransferDoctorModal({
  open,
  items,
  doctors,
  initialAppointmentId,
  submitting,
  onClose,
  onSubmit,
}: {
  open: boolean;
  items: TransferTargetItem[];
  doctors: Array<{ id: string; name: string; specialty: string; room_number?: string | null }>;
  initialAppointmentId?: string;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (payload: { appointmentId: string; targetDoctorId: string; reason: string }) => Promise<void>;
}) {
  const [appointmentId, setAppointmentId] = useState(initialAppointmentId || "");
  const [targetDoctorId, setTargetDoctorId] = useState("");
  const [reason, setReason] = useState("Cabin load balancing");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!open) return null;

  const activeAptId = appointmentId || (items[0]?.id ?? "");
  const selectedItem = items.find((i) => i.id === activeAptId);
  const availableTargets = doctors.filter((d) => d.id !== selectedItem?.current_doctor_id);
  const activeTargetId =
    targetDoctorId && availableTargets.some((d) => d.id === targetDoctorId)
      ? targetDoctorId
      : availableTargets[0]?.id || "";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!activeAptId || !activeTargetId) {
      setErrorMsg("Select an active patient and a different target doctor.");
      return;
    }
    try {
      await onSubmit({
        appointmentId: activeAptId,
        targetDoctorId: activeTargetId,
        reason: reason.trim(),
      });
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to transfer patient");
    }
  };

  return (
    <div className="fixed inset-0 bg-gt-ink/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="transfer-modal-title"
        className="bg-gt-surface rounded-gt-card max-w-md w-full p-6 shadow-gt-modal border border-gt-line"
      >
        <div className="flex items-center justify-between pb-3 border-b border-gt-line">
          <div className="flex items-center gap-2">
            <ArrowLeftRight className="w-5 h-5 text-gt-primary" />
            <div>
              <h3 id="transfer-modal-title" className="text-[16px] font-bold text-gt-ink">
                Transfer Patient to Another Doctor
              </h3>
              <p className="text-[12px] text-gt-muted">
                Moves an active waiting/booked patient between doctors cleanly in PostgreSQL.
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

          {items.length === 0 ? (
            <div className="p-3 rounded-gt-input bg-gt-surface-low text-[13px] text-gt-muted">
              No waiting, called, or booked patients are available to transfer right now.
            </div>
          ) : (
            <>
              <div>
                <label className="block text-[12px] font-semibold text-gt-ink mb-1">
                  Patient &amp; Token
                </label>
                <select
                  value={activeAptId}
                  onChange={(e) => setAppointmentId(e.target.value)}
                  className="w-full h-10 px-3 bg-gt-surface-low border border-gt-line rounded-gt-input text-[13px] text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-focus"
                >
                  {items.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.queue_token} — {item.patient_name} ({item.current_doctor_name} • {item.status})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[12px] font-semibold text-gt-ink mb-1">
                  Target Doctor
                </label>
                <select
                  value={activeTargetId}
                  onChange={(e) => setTargetDoctorId(e.target.value)}
                  className="w-full h-10 px-3 bg-gt-surface-low border border-gt-line rounded-gt-input text-[13px] text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-focus"
                >
                  {availableTargets.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} — {d.specialty} {d.room_number ? `(${d.room_number})` : ""}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[12px] font-semibold text-gt-ink mb-1">
                  Transfer Reason (audited)
                </label>
                <input
                  type="text"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="e.g. Shorter wait in Room 102"
                  className="w-full h-10 px-3 bg-gt-surface-low border border-gt-line rounded-gt-input text-[13px] text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-focus"
                />
              </div>
            </>
          )}

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-gt-line">
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 border border-gt-line text-gt-ink hover:bg-gt-surface-low rounded-gt-input text-[13px] font-semibold"
            >
              Cancel
            </button>
            {items.length > 0 && (
              <button
                type="submit"
                disabled={submitting || !activeTargetId}
                className="h-10 px-4 bg-gt-primary hover:bg-gt-primary-deep text-white rounded-gt-input text-[13px] font-semibold disabled:opacity-60"
              >
                {submitting ? "Transferring..." : "Confirm Transfer"}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
