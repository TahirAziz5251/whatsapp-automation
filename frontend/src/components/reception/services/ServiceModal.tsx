"use client";

import React, { useEffect, useState } from "react";
import { X, AlertCircle } from "lucide-react";
import {
  ServiceCatalogItem,
  ServiceCategory,
  ServicesDoctorOption,
  WhatsAppBookingMode,
} from "./ServicesTypes";

const CATEGORIES: ServiceCategory[] = ["Consultations", "Diagnostics", "Procedures", "Follow-ups"];

const BOOKING_MODES: { value: WhatsAppBookingMode; label: string }[] = [
  { value: "ENABLED", label: "Enabled (Auto-quote & book)" },
  { value: "REQUIRES_SLOT", label: "Requires Slot (Doctor/Lab confirmation)" },
  { value: "WALK_IN_ONLY", label: "Walk-in Only" },
  { value: "PAUSED", label: "Paused" },
  { value: "UNPRICED", label: "Desk Quote Only (Unpriced)" },
];

interface ServiceModalProps {
  open: boolean;
  mode: "create" | "edit";
  currency: string;
  initialService: ServiceCatalogItem | null;
  doctors: ServicesDoctorOption[];
  submitting: boolean;
  errorMsg: string | null;
  onClose: () => void;
  onSubmit: (payload: {
    name: string;
    service_code?: string;
    category: ServiceCategory;
    doctor_id?: string | null;
    department_label?: string | null;
    duration_minutes?: number | null;
    standard_fee_pkr?: number | null;
    follow_up_fee_pkr?: number | null;
    whatsapp_booking_mode: WhatsAppBookingMode;
    preparation_notes?: string | null;
    is_active: boolean;
    admin_approved: boolean;
  }) => Promise<void>;
}

export function ServiceFormModal({
  open,
  mode,
  currency,
  initialService,
  doctors,
  submitting,
  errorMsg,
  onClose,
  onSubmit,
}: ServiceModalProps) {
  const [name, setName] = useState("");
  const [serviceCode, setServiceCode] = useState("");
  const [category, setCategory] = useState<ServiceCategory>("Diagnostics");
  const [doctorId, setDoctorId] = useState<string>("");
  const [departmentLabel, setDepartmentLabel] = useState("");
  const [durationMinutes, setDurationMinutes] = useState<string>("");
  const [standardFee, setStandardFee] = useState<string>("");
  const [followUpFee, setFollowUpFee] = useState<string>("");
  const [bookingMode, setBookingMode] = useState<WhatsAppBookingMode>("ENABLED");
  const [prepNotes, setPrepNotes] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [adminApproved, setAdminApproved] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (mode === "edit" && initialService) {
      setName(initialService.name);
      setServiceCode(initialService.service_code);
      setCategory(initialService.category);
      setDoctorId(initialService.doctor_id || "");
      setDepartmentLabel(initialService.department_label || initialService.doctor_or_dept || "");
      setDurationMinutes(
        initialService.duration_minutes !== null && initialService.duration_minutes !== undefined
          ? String(initialService.duration_minutes)
          : ""
      );
      setStandardFee(
        initialService.standard_fee_pkr !== null && initialService.standard_fee_pkr !== undefined
          ? String(initialService.standard_fee_pkr)
          : ""
      );
      setFollowUpFee(
        initialService.follow_up_fee_pkr !== null && initialService.follow_up_fee_pkr !== undefined
          ? String(initialService.follow_up_fee_pkr)
          : ""
      );
      setBookingMode(
        initialService.source_type === "KB_DISCOVERED" && initialService.whatsapp_booking_mode === "UNPRICED"
          ? "ENABLED"
          : initialService.whatsapp_booking_mode
      );
      setPrepNotes(initialService.preparation_notes || "");
      setIsActive(initialService.is_active);
      setAdminApproved(false);
    } else {
      setName("");
      setServiceCode("");
      setCategory("Diagnostics");
      setDoctorId("");
      setDepartmentLabel("Diagnostic Lab");
      setDurationMinutes("15");
      setStandardFee("");
      setFollowUpFee("");
      setBookingMode("ENABLED");
      setPrepNotes("");
      setIsActive(true);
      setAdminApproved(true);
    }
  }, [open, mode, initialService]);

  if (!open) return null;

  const isDoctorSource = mode === "edit" && initialService?.source_type === "DOCTOR";
  const isKbPromotion = mode === "edit" && initialService?.source_type === "KB_DISCOVERED";

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedStd = standardFee.trim() === "" ? null : Number(standardFee);
    const parsedFu = followUpFee.trim() === "" ? null : Number(followUpFee);
    const parsedDur = durationMinutes.trim() === "" ? null : Number(durationMinutes);

    await onSubmit({
      name: name.trim(),
      service_code: serviceCode.trim() || undefined,
      category,
      doctor_id: doctorId || null,
      department_label: departmentLabel.trim() || null,
      duration_minutes: parsedDur,
      standard_fee_pkr: parsedStd,
      follow_up_fee_pkr: parsedFu,
      whatsapp_booking_mode: parsedStd === null && bookingMode === "ENABLED" ? "UNPRICED" : bookingMode,
      preparation_notes: prepNotes.trim() || null,
      is_active: isActive,
      admin_approved: adminApproved,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-gt-ink/40 backdrop-blur-[1px] p-4">
      <div className="w-full max-w-lg rounded-xl bg-gt-surface border border-gt-line shadow-gt-modal overflow-hidden">
        <div className="px-5 py-4 border-b border-gt-line flex items-center justify-between">
          <div>
            <h2 className="text-[16px] font-bold text-gt-ink">
              {mode === "create"
                ? "Add Clinic Service & Tariff"
                : isKbPromotion
                ? "Publish Official Fee for KB Service"
                : `Edit Service (${initialService?.service_code})`}
            </h2>
            <p className="text-[12px] text-gt-muted mt-0.5">
              {isDoctorSource
                ? "Updates clinic_doctors consultation tariff & syncs WhatsApp AI quotes"
                : "Persists in PostgreSQL & updates real-time WhatsApp AI fee lookup"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-gt-muted hover:text-gt-ink hover:bg-gt-surface-low"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleFormSubmit} className="p-5 flex flex-col gap-4 max-h-[80vh] overflow-y-auto">
          {errorMsg && (
            <div className="flex items-start gap-2 px-3 py-2.5 rounded-lg bg-gt-danger-bg border border-gt-danger/20 text-gt-danger text-[12.5px]">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-[12px] font-semibold text-gt-ink mb-1">
                Service Name *
              </label>
              <input
                type="text"
                required
                minLength={2}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. 12-Lead ECG"
                className="w-full h-10 px-3 rounded-lg border border-gt-line bg-gt-surface-low text-[13.5px] text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-focus"
              />
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-gt-ink mb-1">
                Service Code
              </label>
              <input
                type="text"
                value={serviceCode}
                onChange={(e) => setServiceCode(e.target.value.toUpperCase())}
                placeholder="Auto (e.g. SRV-104)"
                className="w-full h-10 px-3 rounded-lg border border-gt-line bg-gt-surface-low text-[13.5px] text-gt-ink tabular-nums focus:outline-none focus:ring-2 focus:ring-gt-focus"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[12px] font-semibold text-gt-ink mb-1">
                Category *
              </label>
              <select
                value={category}
                disabled={isDoctorSource}
                onChange={(e) => setCategory(e.target.value as ServiceCategory)}
                className="w-full h-10 px-3 rounded-lg border border-gt-line bg-gt-surface-low text-[13.5px] text-gt-ink disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-gt-focus"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>

            {mode === "create" && category === "Consultations" && doctors.length > 0 ? (
              <div>
                <label className="block text-[12px] font-semibold text-gt-ink mb-1">
                  Assign Doctor
                </label>
                <select
                  value={doctorId}
                  onChange={(e) => setDoctorId(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-gt-line bg-gt-surface-low text-[13.5px] text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-focus"
                >
                  <option value="">All / Department Desk</option>
                  {doctors.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.specialty})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div>
                <label className="block text-[12px] font-semibold text-gt-ink mb-1">
                  Doctor / Department
                </label>
                <input
                  type="text"
                  disabled={isDoctorSource}
                  value={departmentLabel}
                  onChange={(e) => setDepartmentLabel(e.target.value)}
                  placeholder="e.g. Cardiology Lab, Nursing Station"
                  className="w-full h-10 px-3 rounded-lg border border-gt-line bg-gt-surface-low text-[13.5px] text-gt-ink disabled:opacity-60 focus:outline-none focus:ring-2 focus:ring-gt-focus"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[12px] font-semibold text-gt-ink mb-1">
                Standard Fee ({currency})
              </label>
              <input
                type="number"
                min={0}
                step="1"
                value={standardFee}
                onChange={(e) => setStandardFee(e.target.value)}
                placeholder="e.g. 1500"
                className="w-full h-10 px-3 rounded-lg border border-gt-line bg-gt-surface-low text-[13.5px] text-gt-ink tabular-nums focus:outline-none focus:ring-2 focus:ring-gt-focus"
              />
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-gt-ink mb-1">
                Follow-up Fee ({currency})
              </label>
              <input
                type="number"
                min={0}
                step="1"
                value={followUpFee}
                onChange={(e) => setFollowUpFee(e.target.value)}
                placeholder="Optional"
                className="w-full h-10 px-3 rounded-lg border border-gt-line bg-gt-surface-low text-[13.5px] text-gt-ink tabular-nums focus:outline-none focus:ring-2 focus:ring-gt-focus"
              />
            </div>
            <div>
              <label className="block text-[12px] font-semibold text-gt-ink mb-1">
                Duration (min)
              </label>
              <input
                type="number"
                min={1}
                max={480}
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(e.target.value)}
                placeholder="e.g. 15"
                className="w-full h-10 px-3 rounded-lg border border-gt-line bg-gt-surface-low text-[13.5px] text-gt-ink tabular-nums focus:outline-none focus:ring-2 focus:ring-gt-focus"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
            <div>
              <label className="block text-[12px] font-semibold text-gt-ink mb-1">
                WhatsApp AI Booking Mode
              </label>
              <select
                value={bookingMode}
                onChange={(e) => setBookingMode(e.target.value as WhatsAppBookingMode)}
                className="w-full h-10 px-3 rounded-lg border border-gt-line bg-gt-surface-low text-[13.5px] text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-focus"
              >
                {BOOKING_MODES.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <label className="flex items-center gap-2.5 h-10 px-3 rounded-lg border border-gt-line bg-gt-surface-low cursor-pointer">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="rounded border-gt-line text-gt-primary focus:ring-gt-focus"
              />
              <span className="text-[13px] font-medium text-gt-ink">
                Service Active
              </span>
            </label>
          </div>

          <div>
            <label className="block text-[12px] font-semibold text-gt-ink mb-1">
              Preparation / Policy Notes
            </label>
            <textarea
              rows={2}
              value={prepNotes}
              onChange={(e) => setPrepNotes(e.target.value)}
              placeholder="e.g. 8-12h fasting required, or counter payment rules"
              className="w-full p-2.5 rounded-lg border border-gt-line bg-gt-surface-low text-[13px] text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-focus"
            />
          </div>

          {mode === "edit" && (
            <label className="flex items-start gap-2.5 px-3 py-2.5 rounded-lg bg-gt-warn-bg/60 border border-gt-warn/20 cursor-pointer">
              <input
                type="checkbox"
                checked={adminApproved}
                onChange={(e) => setAdminApproved(e.target.checked)}
                className="mt-0.5 rounded border-gt-line text-gt-primary focus:ring-gt-focus"
              />
              <span className="text-[12px] text-gt-ink leading-snug">
                Confirm tariff update is authorized under clinic Admin fee schedule (audit logged).
              </span>
            </label>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-gt-line">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-4 rounded-lg border border-gt-line bg-gt-surface text-[13px] font-semibold text-gt-ink hover:bg-gt-surface-low"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="h-9 px-4 rounded-lg bg-gt-primary text-white text-[13px] font-semibold hover:bg-gt-primary/90 disabled:opacity-60"
            >
              {submitting
                ? "Saving..."
                : mode === "create"
                ? "Save Service Tariff"
                : isKbPromotion
                ? "Publish Tariff"
                : "Update Tariff"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface PolicyModalProps {
  open: boolean;
  currency: string;
  initialSurcharge: number;
  initialNote: string;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (surcharge: number, note: string) => Promise<void>;
}

export function WalkInPolicyModal({
  open,
  currency,
  initialSurcharge,
  initialNote,
  submitting,
  onClose,
  onSubmit,
}: PolicyModalProps) {
  const [surcharge, setSurcharge] = useState(String(initialSurcharge));
  const [note, setNote] = useState(initialNote);

  useEffect(() => {
    if (!open) return;
    setSurcharge(String(initialSurcharge));
    setNote(initialNote);
  }, [open, initialSurcharge, initialNote]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const val = Math.max(0, Number(surcharge || 0));
    await onSubmit(val, note.trim());
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-gt-ink/40 backdrop-blur-[1px] p-4">
      <div className="w-full max-w-md rounded-xl bg-gt-surface border border-gt-line shadow-gt-modal overflow-hidden">
        <div className="px-5 py-4 border-b border-gt-line flex items-center justify-between">
          <h2 className="text-[16px] font-bold text-gt-ink">Walk-in Surcharge Policy</h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-gt-muted hover:text-gt-ink hover:bg-gt-surface-low"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="p-5 flex flex-col gap-4">
          <div>
            <label className="block text-[12px] font-semibold text-gt-ink mb-1">
              Walk-in Surcharge ({currency})
            </label>
            <input
              type="number"
              min={0}
              step="1"
              required
              value={surcharge}
              onChange={(e) => setSurcharge(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-gt-line bg-gt-surface-low text-[14px] text-gt-ink tabular-nums focus:outline-none focus:ring-2 focus:ring-gt-focus"
            />
          </div>
          <div>
            <label className="block text-[12px] font-semibold text-gt-ink mb-1">
              Policy Label
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Standard tariff applies"
              className="w-full h-10 px-3 rounded-lg border border-gt-line bg-gt-surface-low text-[13.5px] text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-focus"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-gt-line">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-4 rounded-lg border border-gt-line bg-gt-surface text-[13px] font-semibold text-gt-ink hover:bg-gt-surface-low"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="h-9 px-4 rounded-lg bg-gt-primary text-white text-[13px] font-semibold hover:bg-gt-primary/90 disabled:opacity-60"
            >
              {submitting ? "Updating..." : "Save Policy"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
