"use client";

import { useEffect, useRef, useState } from "react";
import { QrCode, CheckCircle2 } from "lucide-react";
import type { AppointmentRow } from "@/components/reception/LiveQueueTableCard";

export default function QuickCheckInCard({
  appointments,
  branchCode,
  loading,
  onCheckInMatch,
  onFilterTable,
}: {
  appointments: AppointmentRow[];
  branchCode?: string;
  loading: boolean;
  onCheckInMatch: (apt: AppointmentRow) => Promise<void>;
  onFilterTable: (query: string) => void;
}) {
  const [inputVal, setInputVal] = useState<string>("");
  const [feedback, setFeedback] = useState<{ text: string; tone: "ok" | "warn" } | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === "c") {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const recentCheckIns = appointments
    .filter((a) => ["CHECKED_IN", "CALLED", "IN_CONSULTATION"].includes(a.status))
    .slice(0, 2);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = inputVal.trim();
    if (!raw) return;
    const q = raw.toLowerCase();
    const qDigits = raw.replace(/\D/g, "");

    const matches = appointments.filter((a) => {
      const pDigits = (a.customer_phone || "").replace(/\D/g, "");
      return (
        a.queue_token.toLowerCase() === q ||
        a.appointment_number.toLowerCase() === q ||
        a.patient_name.toLowerCase().includes(q) ||
        (qDigits.length >= 4 && pDigits.includes(qDigits))
      );
    });

    const pending = matches.filter((m) => m.status === "BOOKED" || m.status === "CONFIRMED");

    if (pending.length === 1) {
      await onCheckInMatch(pending[0]);
      setFeedback({
        text: `Checked in ${pending[0].patient_name} (${pending[0].queue_token})`,
        tone: "ok",
      });
      setInputVal("");
      return;
    }

    if (pending.length > 1) {
      onFilterTable(raw);
      setFeedback({
        text: `${pending.length} pending matches filtered in queue table.`,
        tone: "warn",
      });
      return;
    }

    if (matches.length > 0) {
      onFilterTable(raw);
      setFeedback({
        text: `${matches[0].patient_name} (${matches[0].queue_token}) is already ${matches[0].status}.`,
        tone: "warn",
      });
      return;
    }

    setFeedback({
      text: `No appointment today matched "${raw}".`,
      tone: "warn",
    });
  };

  return (
    <div className="bg-gt-surface rounded-gt-card border border-gt-line p-4 sm:p-5">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <CheckCircle2 className="w-5 h-5 text-gt-primary" strokeWidth={1.7} />
          <h2 className="text-[16px] font-bold text-gt-ink tracking-[-0.01em]">
            Quick check-in
          </h2>
        </div>
        <span className="text-[10.5px] font-bold text-gt-muted uppercase tracking-[0.06em]">
          Fast token
        </span>
      </div>

      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="relative">
          <QrCode className="w-4 h-4 text-gt-muted absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            ref={inputRef}
            type="text"
            value={inputVal}
            onChange={(e) => {
              setInputVal(e.target.value);
              if (feedback) setFeedback(null);
            }}
            placeholder="Token, name or phone"
            className="w-full h-11 pl-9 pr-3 bg-gt-surface-low text-gt-ink text-[14px] rounded-gt-input border border-gt-line focus:outline-none focus:ring-2 focus:ring-gt-focus transition-all"
          />
        </div>

        <button
          type="submit"
          disabled={loading || !inputVal.trim()}
          className="w-full h-11 bg-gt-primary hover:bg-gt-primary-deep text-white text-[14px] font-semibold rounded-gt-input flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
        >
          <CheckCircle2 className="w-4 h-4" />
          Find and check in {branchCode ? `(${branchCode})` : ""}
        </button>
      </form>

      {feedback && (
        <p
          className={`mt-2.5 text-[12px] font-medium ${
            feedback.tone === "ok" ? "text-gt-success" : "text-gt-warn"
          }`}
        >
          {feedback.text}
        </p>
      )}

      {/* Real Recent Check-ins from PostgreSQL */}
      <div className="mt-3 pt-3 border-t border-gt-line/60 flex items-center justify-between gap-2 text-[12px] text-gt-muted">
        <div className="truncate">
          {recentCheckIns.length > 0 ? (
            <span>
              Recent:{" "}
              {recentCheckIns.map((r, idx) => (
                <span key={r.id}>
                  {idx > 0 && ", "}
                  <button
                    type="button"
                    onClick={() => onFilterTable(r.queue_token)}
                    className="text-gt-primary hover:underline font-semibold tabular-nums"
                  >
                    {r.queue_token} {r.patient_name.split(" ")[0]}
                  </button>
                </span>
              ))}
            </span>
          ) : (
            <span>No check-ins recorded yet today</span>
          )}
        </div>
        <kbd className="px-1.5 py-0.5 text-[10px] font-mono bg-gt-surface-low border border-gt-line rounded shrink-0">
          Alt+C
        </kbd>
      </div>
    </div>
  );
}
