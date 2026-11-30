"use client";

import { BookOpenCheck, ShieldCheck } from "lucide-react";
import type { ClinicContextResponse } from "@/lib/api";

export default function PolicyGroundingCard({
  kbPolicy,
}: {
  kbPolicy: ClinicContextResponse["kb_policy"] | null | undefined;
}) {
  if (!kbPolicy) return null;

  return (
    <div className="bg-gt-surface rounded-gt-card border border-gt-line p-4 sm:p-5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-gt-input bg-gt-success-bg text-gt-success flex items-center justify-center shrink-0">
            <BookOpenCheck className="w-5 h-5" strokeWidth={1.7} />
          </div>
          <div className="min-w-0">
            <div className="text-[14px] font-semibold text-gt-ink truncate">
              Clinic Policy &amp; Knowledge Base
            </div>
            <div className="text-[12px] text-gt-muted truncate tabular-nums">
              {kbPolicy.active_documents_count} active verified KB{" "}
              {kbPolicy.active_documents_count === 1 ? "document" : "documents"}
            </div>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-gt-primary-50 text-gt-primary text-[11px] font-semibold shrink-0">
          <ShieldCheck className="w-3 h-3" />
          Grounded
        </span>
      </div>

      <div className="grid grid-cols-3 gap-2 pt-2 border-t border-gt-line/60 text-[12px] tabular-nums">
        <div className="bg-gt-surface-low rounded-lg p-2">
          <div className="text-[10.5px] text-gt-muted uppercase font-bold">Arrival Window</div>
          <div className="font-semibold text-gt-ink mt-0.5">{kbPolicy.arrival_minutes} min</div>
        </div>
        <div className="bg-gt-surface-low rounded-lg p-2">
          <div className="text-[10.5px] text-gt-muted uppercase font-bold">Cancel Cutoff</div>
          <div className="font-semibold text-gt-ink mt-0.5">
            {kbPolicy.cancellation_window_hours}h prior
          </div>
        </div>
        <div className="bg-gt-surface-low rounded-lg p-2">
          <div className="text-[10.5px] text-gt-muted uppercase font-bold">Emergency</div>
          <div className="font-semibold text-gt-ink mt-0.5">{kbPolicy.emergency_number}</div>
        </div>
      </div>

      {kbPolicy.documents.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {kbPolicy.documents.slice(0, 3).map((doc) => (
            <span
              key={doc.id}
              className="px-2 py-0.5 rounded-full bg-gt-surface-low border border-gt-line text-[11px] text-gt-muted truncate max-w-full"
            >
              {doc.title}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
