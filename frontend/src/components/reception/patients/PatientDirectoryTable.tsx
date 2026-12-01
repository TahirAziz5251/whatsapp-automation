"use client";

import { PatientDirectoryItem } from "./PatientTypes";

function consentPillStyle(code: string): string {
  switch (code) {
    case "OPTED_IN":
      return "bg-gt-success-bg text-gt-success";
    case "NO_REPLY":
      return "bg-gt-warn-bg text-gt-warn";
    case "OPTED_OUT":
      return "bg-gt-danger-bg text-gt-danger";
    default:
      return "bg-gt-info-bg text-gt-info";
  }
}

function avatarTone(code: string, selected: boolean): string {
  if (selected) return "bg-gt-primary-100 text-gt-primary";
  switch (code) {
    case "NO_REPLY":
      return "bg-gt-warn-bg text-gt-warn";
    case "OPTED_OUT":
      return "bg-gt-danger-bg text-gt-danger";
    case "NEW":
      return "bg-gt-info-bg text-gt-info";
    default:
      return "bg-gt-primary-50 text-gt-primary";
  }
}

export default function PatientDirectoryTable({
  patients,
  selectedId,
  loading,
  onSelectPatient,
}: {
  patients: PatientDirectoryItem[];
  selectedId: string | null;
  loading: boolean;
  onSelectPatient: (patient: PatientDirectoryItem) => void;
}) {
  return (
    <section
      className="xl:col-span-8 bg-gt-surface border border-gt-line rounded-gt-card shadow-gt-card overflow-hidden flex flex-col"
      aria-label="Patients directory"
    >
      {/* Header Row */}
      <div className="grid grid-cols-12 gap-3 px-5 py-3.5 bg-gt-surface-low border-b border-gt-line text-gt-muted text-[11px] font-bold uppercase tracking-wider select-none">
        <div className="col-span-4">Patient</div>
        <div className="col-span-2">Phone</div>
        <div className="col-span-2">Last visit</div>
        <div className="col-span-2">Next</div>
        <div className="col-span-2 text-right">Consent</div>
      </div>

      {/* Rows */}
      <div className="divide-y divide-gt-line/60 flex flex-col max-h-[720px] overflow-y-auto p-1.5 gap-1">
        {loading && patients.length === 0 ? (
          <div className="py-16 text-center text-[13px] text-gt-muted">Loading patient records from database...</div>
        ) : patients.length === 0 ? (
          <div className="py-16 px-4 text-center rounded-xl bg-gt-surface-low m-2 border border-dashed border-gt-line">
            <p className="text-[14px] font-semibold text-gt-ink">No matching patients found</p>
            <p className="text-[12px] text-gt-muted mt-1">
              Try clearing filters or click &quot;+ Add patient&quot; to register a front-desk contact.
            </p>
          </div>
        ) : (
          patients.map((pt) => {
            const isSelected = pt.id === selectedId;
            const initial = (pt.full_name || "P").trim().charAt(0).toUpperCase() || "P";

            return (
              <button
                key={pt.id}
                type="button"
                onClick={() => onSelectPatient(pt)}
                className={`w-full text-left grid grid-cols-12 gap-3 px-4 py-3.5 items-center rounded-xl transition-all border ${
                  isSelected
                    ? "bg-gt-primary-50/80 border-gt-primary/35 shadow-sm"
                    : "bg-gt-surface border-transparent hover:bg-gt-surface-low"
                }`}
              >
                <div className="col-span-4 flex items-center gap-3 min-w-0">
                  <div
                    className={`w-10 h-10 rounded-full flex items-center justify-center text-[14px] font-bold shrink-0 ${avatarTone(
                      pt.consent.code,
                      isSelected
                    )}`}
                  >
                    {initial}
                  </div>
                  <div className="flex flex-col min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[14px] font-semibold text-gt-ink truncate">
                        {pt.full_name}
                      </span>
                      {pt.is_duplicate && (
                        <span className="px-1.5 py-0.2 rounded bg-gt-warn-bg text-gt-warn text-[10px] font-bold uppercase shrink-0">
                          Dup
                        </span>
                      )}
                    </div>
                    <span className="text-[12px] text-gt-muted">ID {pt.patient_code}</span>
                  </div>
                </div>

                <div className="col-span-2 text-[13px] text-gt-ink font-mono tracking-tight truncate">
                  {pt.masked_phone}
                </div>

                <div className="col-span-2 text-[13px] text-gt-muted truncate">
                  {pt.last_visit_short || "--"}
                </div>

                <div
                  className={`col-span-2 text-[13px] truncate ${
                    pt.has_upcoming ? "font-semibold text-gt-primary" : "text-gt-muted"
                  }`}
                >
                  {pt.next_appointment_short || "--"}
                </div>

                <div className="col-span-2 text-right">
                  <span
                    className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${consentPillStyle(
                      pt.consent.code
                    )}`}
                  >
                    {pt.consent.label}
                  </span>
                </div>
              </button>
            );
          })
        )}
      </div>
    </section>
  );
}
