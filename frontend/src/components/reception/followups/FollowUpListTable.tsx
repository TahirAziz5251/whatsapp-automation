"use client";

import { FollowUpItem } from "./FollowUpTypes";

function categoryBadgeClass(cat: string): string {
  switch (cat) {
    case "NO_SHOW":
      return "bg-gt-danger-bg text-gt-danger";
    case "FAILED_ALERT":
      return "bg-gt-danger-bg text-gt-danger";
    case "REMINDER":
      return "bg-gt-info-bg text-gt-info";
    default:
      return "bg-gt-warn-bg text-gt-warn";
  }
}

function statusBadgeClass(st: string): string {
  switch (st) {
    case "COMPLETED":
      return "bg-gt-success-bg text-gt-success";
    case "CONTACTED":
      return "bg-gt-info-bg text-gt-info";
    case "DISMISSED":
      return "bg-gt-surface-low text-gt-muted border border-gt-line";
    default:
      return "bg-gt-warn-bg text-gt-warn";
  }
}

export default function FollowUpListTable({
  items,
  selectedId,
  loading,
  showBranchChip,
  onSelectItem,
}: {
  items: FollowUpItem[];
  selectedId: string | null;
  loading: boolean;
  showBranchChip: boolean;
  onSelectItem: (item: FollowUpItem) => void;
}) {
  return (
    <section
      className="xl:col-span-8 bg-gt-surface border border-gt-line rounded-gt-card shadow-gt-card overflow-hidden flex flex-col"
      aria-label="Follow-ups queue"
    >
      <div className="grid grid-cols-12 gap-3 px-5 py-3.5 bg-gt-surface-low border-b border-gt-line text-gt-muted text-[11px] font-bold uppercase tracking-wider select-none">
        <div className="col-span-4">Patient</div>
        <div className="col-span-2">Type</div>
        <div className="col-span-3">Task / Reason</div>
        <div className="col-span-2">Schedule</div>
        <div className="col-span-1 text-right">Status</div>
      </div>

      <div className="divide-y divide-gt-line/60 flex flex-col max-h-[700px] overflow-y-auto p-1.5 gap-1">
        {loading && items.length === 0 ? (
          <div className="py-16 text-center text-[13px] text-gt-muted">
            Loading follow-up tasks from PostgreSQL...
          </div>
        ) : items.length === 0 ? (
          <div className="py-16 px-4 text-center rounded-xl bg-gt-surface-low m-2 border border-dashed border-gt-line">
            <p className="text-[14px] font-semibold text-gt-ink">No follow-ups in this view</p>
            <p className="text-[12px] text-gt-muted mt-1">
              All scheduled follow-ups, no-show recalls, and WhatsApp alerts for this filter are clear.
            </p>
          </div>
        ) : (
          items.map((item) => {
            const selected = item.id === selectedId;
            const initial = (item.patient_name || "P").trim().charAt(0).toUpperCase() || "P";

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectItem(item)}
                className={`w-full text-left grid grid-cols-12 gap-3 px-4 py-3.5 items-center rounded-xl transition-all border ${
                  selected
                    ? "bg-gt-primary-50/80 border-gt-primary/35 shadow-sm"
                    : "bg-gt-surface border-transparent hover:bg-gt-surface-low"
                }`}
              >
                <div className="col-span-4 flex items-center gap-3 min-w-0">
                  <div
                    className={`w-9 h-9 rounded-full flex items-center justify-center text-[13px] font-bold shrink-0 ${
                      selected
                        ? "bg-gt-primary-100 text-gt-primary"
                        : "bg-gt-surface-low text-gt-muted"
                    }`}
                  >
                    {initial}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[13px] font-semibold text-gt-ink truncate">
                        {item.patient_name}
                      </span>
                      {showBranchChip && item.branch_code && (
                        <span className="px-1.5 py-0.2 rounded bg-gt-surface-low border border-gt-line text-[10px] font-bold text-gt-ink shrink-0">
                          {item.branch_code}
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-gt-muted font-mono block truncate">
                      {item.masked_phone} • {item.patient_code}
                    </span>
                  </div>
                </div>

                <div className="col-span-2">
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold ${categoryBadgeClass(
                      item.category
                    )}`}
                  >
                    {item.category_label}
                  </span>
                </div>

                <div className="col-span-3 min-w-0">
                  <p className="text-[12px] font-medium text-gt-ink truncate">{item.title}</p>
                  <p className="text-[11px] text-gt-muted truncate">{item.subtitle}</p>
                </div>

                <div className="col-span-2 min-w-0">
                  <span className="text-[12px] font-medium text-gt-ink block truncate">
                    {item.due_label}
                  </span>
                  {item.doctor_name && (
                    <span className="text-[11px] text-gt-muted block truncate">
                      {item.doctor_name}
                    </span>
                  )}
                </div>

                <div className="col-span-1 text-right">
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold capitalize ${statusBadgeClass(
                      item.status
                    )}`}
                  >
                    {item.status.toLowerCase()}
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
