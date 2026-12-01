"use client";

import { AlertOctagon, ArrowLeftRight, Clock, Printer, SlidersHorizontal } from "lucide-react";

export default function TriageActionsCard({
  transferableCount,
  deferrableCount,
  shiftLeadName,
  onOpenTransfer,
  onDeferNext,
  onOpenStatWalkIn,
  onPrintSheet,
}: {
  transferableCount: number;
  deferrableCount: number;
  shiftLeadName: string;
  onOpenTransfer: () => void;
  onDeferNext: () => void;
  onOpenStatWalkIn: () => void;
  onPrintSheet: () => void;
}) {
  return (
    <div className="bg-gt-surface border border-gt-line rounded-gt-card shadow-gt-card flex flex-col">
      <div className="px-4 py-3 border-b border-gt-line flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-gt-surface-low border border-gt-line text-gt-ink flex items-center justify-center shrink-0">
            <SlidersHorizontal className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-[14px] font-bold text-gt-ink truncate">
              Queue Overflow &amp; Triage Actions
            </h3>
            <p className="text-[11px] text-gt-muted truncate">
              Live database re-balancing for front desk reception
            </p>
          </div>
        </div>
        <span className="px-2.5 py-0.5 rounded bg-gt-warn-bg text-gt-warn text-[10px] font-bold uppercase shrink-0">
          Front Desk
        </span>
      </div>

      <div className="p-4 space-y-2.5 flex-1">
        {/* Transfer Patient */}
        <div className="rounded-gt-input border border-gt-line bg-gt-surface-low/50 p-3 flex items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <ArrowLeftRight className="w-4 h-4 text-gt-muted shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="text-[12px] font-bold text-gt-ink">Transfer Patient to Another Doctor</p>
              <p className="text-[11px] text-gt-muted truncate">
                {transferableCount} active patient{transferableCount === 1 ? "" : "s"} eligible for doctor reassignment
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={transferableCount === 0}
            onClick={onOpenTransfer}
            className="h-8 px-3 rounded-gt-input bg-gt-surface border border-gt-line hover:bg-gt-surface-low text-[12px] font-semibold text-gt-ink shrink-0 disabled:opacity-50"
          >
            Transfer
          </button>
        </div>

        {/* Defer Waiting / Called Patient */}
        <div className="rounded-gt-input border border-gt-line bg-gt-surface-low/50 p-3 flex items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <Clock className="w-4 h-4 text-gt-muted shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="text-[12px] font-bold text-gt-ink">Defer Called Patient Back to Lounge</p>
              <p className="text-[11px] text-gt-muted truncate">
                {deferrableCount} patient{deferrableCount === 1 ? "" : "s"} currently called/waiting
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={deferrableCount === 0}
            onClick={onDeferNext}
            className="h-8 px-3 rounded-gt-input bg-gt-surface border border-gt-line hover:bg-gt-surface-low text-[12px] font-semibold text-gt-ink shrink-0 disabled:opacity-50"
          >
            Defer
          </button>
        </div>

        {/* Emergency Priority STAT Insertion */}
        <div className="rounded-gt-input border border-gt-danger/30 bg-gt-danger-bg/40 p-3 flex items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertOctagon className="w-4 h-4 text-gt-danger shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="text-[12px] font-bold text-gt-danger">Emergency Priority Insertion (STAT)</p>
              <p className="text-[11px] text-gt-muted truncate">
                Issues S-prefix token sorted ahead of normal waiting queue
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenStatWalkIn}
            className="h-8 px-3 rounded-gt-input bg-gt-danger hover:opacity-90 text-white text-[12px] font-semibold shrink-0"
          >
            Insert STAT
          </button>
        </div>
      </div>

      <div className="px-4 py-2.5 border-t border-gt-line bg-gt-surface-low/60 flex items-center justify-between gap-2 text-[11px]">
        <span className="text-gt-muted truncate">
          Lead: <strong className="text-gt-ink">{shiftLeadName}</strong>
        </span>
        <button
          type="button"
          onClick={onPrintSheet}
          className="font-semibold text-gt-primary hover:text-gt-primary-deep flex items-center gap-1 shrink-0"
        >
          <Printer className="w-3.5 h-3.5" />
          Print Queue Sheet
        </button>
      </div>
    </div>
  );
}
