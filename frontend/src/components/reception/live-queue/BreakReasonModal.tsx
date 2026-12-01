"use client";

import { useState } from "react";
import { Coffee, X } from "lucide-react";

export default function BreakReasonModal({
  open,
  doctorName,
  submitting,
  onClose,
  onSubmit,
}: {
  open: boolean;
  doctorName: string;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (reason: string) => Promise<void>;
}) {
  const [reason, setReason] = useState("Brief clinical recess");

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSubmit(reason.trim() || "Brief clinical recess");
    onClose();
  };

  return (
    <div className="fixed inset-0 bg-gt-ink/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="break-modal-title"
        className="bg-gt-surface rounded-gt-card max-w-md w-full p-6 shadow-gt-modal border border-gt-line"
      >
        <div className="flex items-center justify-between pb-3 border-b border-gt-line">
          <div className="flex items-center gap-2">
            <Coffee className="w-5 h-5 text-gt-warn" />
            <div>
              <h3 id="break-modal-title" className="text-[16px] font-bold text-gt-ink">
                Pause Cabin for Break
              </h3>
              <p className="text-[12px] text-gt-muted">{doctorName}</p>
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
          <div>
            <label className="block text-[12px] font-semibold text-gt-ink mb-1">
              Break / Recess Reason
            </label>
            <input
              type="text"
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Procedure review / Tea break"
              className="w-full h-10 px-3 bg-gt-surface-low border border-gt-line rounded-gt-input text-[13px] text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-focus"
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
              className="h-10 px-4 bg-gt-warn text-white hover:opacity-90 rounded-gt-input text-[13px] font-semibold disabled:opacity-60"
            >
              {submitting ? "Updating..." : "Start Cabin Break"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
