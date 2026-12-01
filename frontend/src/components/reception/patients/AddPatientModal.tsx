"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, UserPlus, X } from "lucide-react";
import { clinicApi } from "@/lib/api";

export default function AddPatientModal({
  open,
  tenantId,
  submitting,
  onClose,
  onSubmit,
}: {
  open: boolean;
  tenantId: string;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    full_name: string;
    patient_phone: string;
    age?: number;
    gender?: string;
    email?: string;
    whatsapp_consent: string;
  }) => Promise<void>;
}) {
  const [fullName, setFullName] = useState("");
  const [patientPhone, setPatientPhone] = useState("");
  const [age, setAge] = useState("");
  const [gender, setGender] = useState("");
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState("OPTED_IN");
  const [dupNotice, setDupNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setErrorMsg(null);
      setDupNotice(null);
    }
  }, [open]);

  useEffect(() => {
    const digits = patientPhone.replace(/\D/g, "");
    if (!open || digits.length < 7) {
      setDupNotice(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      clinicApi
        .lookupContact(digits, tenantId)
        .then((res) => {
          if (cancelled) return;
          if (res?.found && Array.isArray(res.matches) && res.matches.length > 0) {
            const first = res.matches[0];
            setDupNotice(
              `Possible duplicate: ${first.full_name} (${first.masked_phone}, ${first.total_visits} visits). Saving will update existing contact.`
            );
          } else {
            setDupNotice(null);
          }
        })
        .catch(() => {
          if (!cancelled) setDupNotice(null);
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, patientPhone, tenantId]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (fullName.trim().length < 2) {
      setErrorMsg("Patient full name is required (at least 2 characters).");
      return;
    }
    if (patientPhone.replace(/\D/g, "").length < 7) {
      setErrorMsg("Please enter a complete WhatsApp or contact phone number.");
      return;
    }
    try {
      await onSubmit({
        full_name: fullName.trim(),
        patient_phone: patientPhone.trim(),
        age: age.trim() ? Number(age.trim()) : undefined,
        gender: gender || undefined,
        email: email.trim() || undefined,
        whatsapp_consent: consent,
      });
      setFullName("");
      setPatientPhone("");
      setAge("");
      setGender("");
      setEmail("");
      setConsent("OPTED_IN");
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || "Failed to save patient");
    }
  };

  return (
    <div className="fixed inset-0 bg-gt-ink/50 backdrop-blur-xs z-50 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-patient-title"
        className="bg-gt-surface rounded-gt-card max-w-lg w-full p-6 shadow-gt-modal border border-gt-line"
      >
        <div className="flex items-center justify-between pb-3 border-b border-gt-line">
          <div className="flex items-center gap-2">
            <UserPlus className="w-5 h-5 text-gt-primary" />
            <div>
              <h3 id="add-patient-title" className="text-[16px] font-bold text-gt-ink">
                Add Patient Record
              </h3>
              <p className="text-[12px] text-gt-muted">
                Saves front-desk identity &amp; WhatsApp consent to PostgreSQL{" "}
                <code className="font-mono">platform_contacts</code>.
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

          {dupNotice && (
            <div className="p-2.5 rounded-gt-input bg-gt-warn-bg/60 border border-gt-warn/30 text-gt-warn text-[12px] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{dupNotice}</span>
            </div>
          )}

          <div>
            <label className="block text-[12px] font-semibold text-gt-ink mb-1">
              Full Name <span className="text-gt-muted font-normal">(required)</span>
            </label>
            <input
              type="text"
              required
              minLength={2}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g. Ahmed Raza"
              className="w-full h-10 px-3 rounded-gt-input bg-gt-surface-low border border-gt-line text-[13px] text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-focus"
            />
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-gt-ink mb-1">
              Phone Number <span className="text-gt-muted font-normal">(required, masked on display)</span>
            </label>
            <input
              type="tel"
              required
              value={patientPhone}
              onChange={(e) => setPatientPhone(e.target.value)}
              placeholder="e.g. +92 300 1234567"
              className="w-full h-10 px-3 rounded-gt-input bg-gt-surface-low border border-gt-line text-[13px] text-gt-ink font-mono focus:outline-none focus:ring-2 focus:ring-gt-focus"
            />
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-[12px] font-semibold text-gt-ink mb-1">Age</label>
              <input
                type="number"
                min={0}
                max={130}
                value={age}
                onChange={(e) => setAge(e.target.value)}
                placeholder="Years"
                className="w-full h-10 px-3 rounded-gt-input bg-gt-surface-low border border-gt-line text-[13px] text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-focus"
              />
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-gt-ink mb-1">Gender</label>
              <select
                value={gender}
                onChange={(e) => setGender(e.target.value)}
                className="w-full h-10 px-3 rounded-gt-input bg-gt-surface-low border border-gt-line text-[13px] text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-focus"
              >
                <option value="">Unspecified</option>
                <option value="Male">Male</option>
                <option value="Female">Female</option>
                <option value="Other">Other</option>
              </select>
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-gt-ink mb-1">Consent</label>
              <select
                value={consent}
                onChange={(e) => setConsent(e.target.value)}
                className="w-full h-10 px-3 rounded-gt-input bg-gt-surface-low border border-gt-line text-[13px] text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-focus"
              >
                <option value="OPTED_IN">Opted in</option>
                <option value="NO_REPLY">No reply</option>
                <option value="OPTED_OUT">Opted out</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-gt-ink mb-1">Email (optional)</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="patient@example.com"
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
              disabled={submitting}
              className="h-10 px-5 rounded-gt-input bg-gt-primary hover:bg-gt-primary-container text-white text-[13px] font-semibold disabled:opacity-50"
            >
              {submitting ? "Saving..." : "Save patient"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
