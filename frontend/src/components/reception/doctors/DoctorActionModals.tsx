"use client";

import React, { useEffect, useState } from "react";
import { AlertTriangle, Coffee, Loader2, X } from "lucide-react";
import { DoctorCardItem } from "./DoctorsTypes";

interface LateModalProps {
  doctor: DoctorCardItem | null;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    doctorId: string;
    isLate: boolean;
    delayMinutes: number;
    reason: string;
    notifyPatients: boolean;
  }) => Promise<void>;
}

export function FlagLateModal({
  doctor,
  submitting,
  onClose,
  onSubmit,
}: LateModalProps) {
  const [minutes, setMinutes] = useState<number>(30);
  const [reason, setReason] = useState<string>("Delayed in ward round / traffic");
  const [notifyPatients, setNotifyPatients] = useState<boolean>(true);

  useEffect(() => {
    if (!doctor) return;
    setMinutes(doctor.late_minutes > 0 ? doctor.late_minutes : 30);
    setReason(doctor.late_reason || "Delayed in ward round / traffic");
    setNotifyPatients(true);
  }, [doctor]);

  if (!doctor) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-[1px] p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-gt-surface rounded-gt-card border border-gt-line shadow-gt-modal w-full max-w-md p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-gt-badge-amber" />
            <h4 className="text-[16px] font-bold text-gt-ink">
              {doctor.is_late ? "Update or Clear Late Status" : "Report Delay"}
            </h4>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-gt-muted hover:text-gt-ink rounded-lg"
            aria-label="Close delay modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-[13px] text-gt-muted">
          Flag <strong className="text-gt-ink">{doctor.name}</strong> ({doctor.room_number}) as running
          late. Today&apos;s active bookings:{" "}
          <strong className="text-gt-ink tabular-nums">{doctor.booked_today}</strong>.
        </p>

        <div className="space-y-1.5">
          <label className="text-[12px] font-semibold text-gt-ink block">
            Estimated delay duration
          </label>
          <div className="grid grid-cols-3 gap-2">
            {[15, 30, 45].map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => setMinutes(opt)}
                className={`py-2 rounded-lg text-[13px] font-semibold border transition-colors ${
                  minutes === opt
                    ? "bg-gt-primary text-white border-gt-primary"
                    : "bg-gt-surface-low hover:bg-gt-surface text-gt-ink border-gt-line"
                }`}
              >
                {opt} mins
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-[12px] font-semibold text-gt-ink block">
            Reason (logged for front desk &amp; alerts)
          </label>
          <input
            type="text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Ward round / emergency procedure"
            className="w-full h-9 px-3 rounded-gt-input border border-gt-line bg-gt-surface text-[13px] text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-primary/25 focus:border-gt-primary"
          />
        </div>

        <label className="flex items-start gap-2 text-[12px] text-gt-muted cursor-pointer select-none">
          <input
            type="checkbox"
            checked={notifyPatients}
            onChange={(e) => setNotifyPatients(e.target.checked)}
            className="mt-0.5 rounded border-gt-line text-gt-primary focus:ring-gt-primary"
          />
          <span>
            Send WhatsApp delay alert to today&apos;s booked &amp; waiting patients (respects opt-out)
          </span>
        </label>

        <div className="flex items-center justify-between gap-2 pt-2">
          {doctor.is_late ? (
            <button
              type="button"
              disabled={submitting}
              onClick={() =>
                onSubmit({
                  doctorId: doctor.id,
                  isLate: false,
                  delayMinutes: 0,
                  reason: "",
                  notifyPatients: false,
                })
              }
              className="px-3.5 py-2 rounded-lg border border-gt-success/40 bg-gt-success-bg text-gt-success text-[12.5px] font-semibold hover:opacity-90 disabled:opacity-60"
            >
              Clear Late Flag
            </button>
          ) : (
            <div />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg bg-gt-surface-low hover:bg-gt-surface border border-gt-line text-[13px] font-semibold text-gt-ink"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() =>
                onSubmit({
                  doctorId: doctor.id,
                  isLate: true,
                  delayMinutes: minutes,
                  reason,
                  notifyPatients,
                })
              }
              className="px-4 py-2 rounded-lg bg-gt-primary hover:bg-gt-primary-deep text-white text-[13px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{notifyPatients ? "Save & Notify Patients" : "Save Late Flag"}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

interface BreakModalProps {
  doctor: DoctorCardItem | null;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    doctorId: string;
    onBreak: boolean;
    reason: string;
  }) => Promise<void>;
}

const BREAK_PRESETS = ["10 min break", "20 min break", "Lunch (45m)"];

export function ScheduleBreakModal({
  doctor,
  submitting,
  onClose,
  onSubmit,
}: BreakModalProps) {
  const [selectedReason, setSelectedReason] = useState<string>("10 min break");
  const [customReason, setCustomReason] = useState<string>("");

  useEffect(() => {
    if (!doctor) return;
    setSelectedReason("10 min break");
    setCustomReason("");
  }, [doctor]);

  if (!doctor) return null;

  const effectiveReason = customReason.trim() || selectedReason;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 backdrop-blur-[1px] p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="bg-gt-surface rounded-gt-card border border-gt-line shadow-gt-modal w-full max-w-md p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Coffee className="w-5 h-5 text-gt-primary" />
            <h4 className="text-[16px] font-bold text-gt-ink">
              {doctor.is_on_break ? "Resume Doctor Duty" : "Schedule Break"}
            </h4>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-gt-muted hover:text-gt-ink rounded-lg"
            aria-label="Close break modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {doctor.is_on_break ? (
          <>
            <p className="text-[13px] text-gt-muted">
              <strong className="text-gt-ink">{doctor.name}</strong> is currently on break
              {doctor.break_reason ? ` (${doctor.break_reason})` : ""}. Resume active queue &amp;
              slot routing now?
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-lg bg-gt-surface-low hover:bg-gt-surface border border-gt-line text-[13px] font-semibold text-gt-ink"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() =>
                  onSubmit({
                    doctorId: doctor.id,
                    onBreak: false,
                    reason: "",
                  })
                }
                className="px-4 py-2 rounded-lg bg-gt-primary hover:bg-gt-primary-deep text-white text-[13px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Resume Availability</span>
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="text-[13px] text-gt-muted">
              Pause live queue &amp; slot availability for{" "}
              <strong className="text-gt-ink">{doctor.name}</strong> ({doctor.room_number}).
            </p>

            <div className="space-y-1.5">
              <label className="text-[12px] font-semibold text-gt-ink block">
                Break duration
              </label>
              <div className="grid grid-cols-3 gap-2">
                {BREAK_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setSelectedReason(preset);
                      setCustomReason("");
                    }}
                    className={`py-2 px-2 rounded-lg text-[12.5px] font-semibold border transition-colors ${
                      selectedReason === preset && !customReason.trim()
                        ? "bg-gt-primary text-white border-gt-primary"
                        : "bg-gt-surface-low hover:bg-gt-surface text-gt-ink border-gt-line"
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-[12px] font-semibold text-gt-ink block">
                Custom note (optional)
              </label>
              <input
                type="text"
                value={customReason}
                onChange={(e) => setCustomReason(e.target.value)}
                placeholder="e.g. Namaz break / Emergency consult"
                className="w-full h-9 px-3 rounded-gt-input border border-gt-line bg-gt-surface text-[13px] text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-primary/25 focus:border-gt-primary"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-lg bg-gt-surface-low hover:bg-gt-surface border border-gt-line text-[13px] font-semibold text-gt-ink"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() =>
                  onSubmit({
                    doctorId: doctor.id,
                    onBreak: true,
                    reason: effectiveReason,
                  })
                }
                className="px-4 py-2 rounded-lg bg-gt-primary hover:bg-gt-primary-deep text-white text-[13px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Confirm Break</span>
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
