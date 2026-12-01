"use client";

import { useEffect, useState } from "react";
import { BellPlus, X } from "lucide-react";
import { clinicApi } from "@/lib/api";

interface PatientOption {
  id: string;
  full_name: string;
  masked_phone: string;
  total_visits: number;
}

export default function AddFollowUpModal({
  open,
  tenantId,
  branchId,
  submitting,
  onClose,
  onSubmit,
}: {
  open: boolean;
  tenantId: string;
  branchId?: string | null;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (payload: { contact_id: string; task: string }) => Promise<void>;
}) {
  const [patients, setPatients] = useState<PatientOption[]>([]);
  const [contactId, setContactId] = useState("");
  const [task, setTask] = useState("");
  const [loadingPatients, setLoadingPatients] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setTask("");
    setLoadingPatients(true);
    clinicApi
      .getPatients(tenantId, { branch_id: branchId, limit: 100 })
      .then((res) => {
        const list = (Array.isArray(res?.patients) ? res.patients : []).filter(
          (p: PatientOption) => p.total_visits > 0
        );
        setPatients(list);
        if (list[0]?.id) setContactId(list[0].id);
      })
      .catch(() => setPatients([]))
      .finally(() => setLoadingPatients(false));
  }, [open, tenantId, branchId]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!contactId || task.trim().length < 2) {
      setErrorMsg("Select a patient with a visit record and describe the follow-up task.");
      return;
    }
    try {
      await onSubmit({ contact_id: contactId, task: task.trim() });
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to add follow-up task");
    }
  };

  return (
    <div className="fixed inset-0 bg-gt-ink/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-followup-title"
        className="bg-gt-surface rounded-gt-card max-w-md w-full p-6 shadow-gt-modal border border-gt-line"
      >
        <div className="flex items-center justify-between pb-3 border-b border-gt-line">
          <div className="flex items-center gap-2">
            <BellPlus className="w-5 h-5 text-gt-primary" />
            <div>
              <h3 id="add-followup-title" className="text-[16px] font-bold text-gt-ink">
                New Front-Desk Follow-up Task
              </h3>
              <p className="text-[12px] text-gt-muted">
                Non-clinical reminder attached to a patient&apos;s recent visit.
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

          <div>
            <label className="block text-[12px] font-semibold text-gt-ink mb-1">
              Patient <span className="text-gt-muted font-normal">(with recorded visit)</span>
            </label>
            <select
              required
              disabled={loadingPatients}
              value={contactId}
              onChange={(e) => setContactId(e.target.value)}
              className="w-full h-10 px-3 rounded-gt-input bg-gt-surface-low border border-gt-line text-[13px] text-gt-ink"
            >
              {loadingPatients ? (
                <option value="">Loading patients...</option>
              ) : patients.length === 0 ? (
                <option value="">No patients with clinic visits yet</option>
              ) : (
                patients.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.full_name} ({p.masked_phone} • {p.total_visits} visits)
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-gt-ink mb-1">
              Follow-up Task <span className="text-gt-muted font-normal">(required)</span>
            </label>
            <input
              type="text"
              required
              minLength={2}
              value={task}
              onChange={(e) => setTask(e.target.value)}
              placeholder="e.g. Call to schedule 2-week review / report pickup"
              className="w-full h-10 px-3 rounded-gt-input bg-gt-surface-low border border-gt-line text-[13px] text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-focus"
            />
          </div>

          <div className="pt-2 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-4 rounded-gt-input bg-gt-surface border border-gt-line text-[13px] font-semibold text-gt-ink hover:bg-gt-surface-low"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || patients.length === 0}
              className="h-10 px-5 rounded-gt-input bg-gt-primary hover:bg-gt-primary-container text-white text-[13px] font-semibold disabled:opacity-50"
            >
              {submitting ? "Saving..." : "Save task"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
