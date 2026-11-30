"use client";

import { useEffect, useState } from "react";
import { Megaphone, MessageCircle, X } from "lucide-react";

export default function DelayBroadcastModal({
  open,
  doctors,
  initialDoctorId,
  submitting,
  onClose,
  onSubmit,
}: {
  open: boolean;
  doctors: Array<{ id: string; name: string; specialty: string }>;
  initialDoctorId?: string;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    doctor_id: string;
    delay_minutes: number;
    reason: string;
  }) => Promise<void>;
}) {
  const [doctorId, setDoctorId] = useState("");
  const [delayMinutes, setDelayMinutes] = useState(30);
  const [reason, setReason] = useState("Clinical emergency procedure");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      if (initialDoctorId) {
        setDoctorId(initialDoctorId);
      } else if (doctors.length > 0 && !doctorId) {
        setDoctorId(doctors[0].id);
      }
    }
  }, [open, initialDoctorId, doctors, doctorId]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!doctorId) {
      setErrorMsg("Please choose a doctor.");
      return;
    }
    try {
      await onSubmit({
        doctor_id: doctorId,
        delay_minutes: delayMinutes,
        reason: reason.trim(),
      });
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || "Delay broadcast failed");
    }
  };

  return (
    <div className="fixed inset-0 bg-gt-ink/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="delay-modal-title"
        className="bg-gt-surface rounded-gt-card max-w-md w-full p-6 shadow-gt-modal border border-gt-line"
      >
        <div className="flex items-center justify-between pb-3 border-b border-gt-line">
          <div className="flex items-center gap-2">
            <Megaphone className="w-5 h-5 text-gt-warn" />
            <div>
              <h3 id="delay-modal-title" className="text-[16px] font-bold text-gt-ink">
                Broadcast Doctor Delay
              </h3>
              <p className="text-[12px] text-gt-muted">
                Enqueues WhatsApp alerts to active waiting patients today.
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
              Doctor (required)
            </label>
            <select
              value={doctorId}
              onChange={(e) => setDoctorId(e.target.value)}
              className="w-full h-10 px-3 bg-gt-surface-low border border-gt-line rounded-gt-input text-[14px] text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-focus"
            >
              {doctors.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.specialty})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-gt-ink mb-1.5">
              Delay Duration (minutes)
            </label>
            <div className="grid grid-cols-4 gap-2 mb-2">
              {[15, 30, 45, 60].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setDelayMinutes(m)}
                  className={`h-9 text-[12px] font-semibold rounded-gt-input border transition-colors tabular-nums ${
                    delayMinutes === m
                      ? "bg-gt-warn text-white border-gt-warn"
                      : "bg-gt-surface-low text-gt-ink border-gt-line hover:bg-gt-warn-bg"
                  }`}
                >
                  +{m}m
                </button>
              ))}
            </div>
            <input
              type="number"
              min={5}
              max={180}
              step={5}
              value={delayMinutes}
              onChange={(e) => setDelayMinutes(Number(e.target.value))}
              className="w-full h-10 px-3 bg-gt-surface-low border border-gt-line rounded-gt-input text-[14px] text-gt-ink tabular-nums focus:outline-none focus:ring-2 focus:ring-gt-focus"
            />
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-gt-ink mb-1">
              Reason
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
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
              className="h-10 px-4 bg-gt-warn hover:opacity-90 text-white rounded-gt-input text-[13px] font-semibold flex items-center gap-1.5 disabled:opacity-60"
            >
              <MessageCircle className="w-4 h-4" />
              {submitting ? "Broadcasting..." : "Broadcast via WhatsApp"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
