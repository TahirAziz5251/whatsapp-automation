"use client";

import type { DashboardSummary } from "@/context/BranchContext";

export default function KpiMetricsRow({
  kpis,
  branchCode,
  loading,
}: {
  kpis: DashboardSummary["kpis"] | null | undefined;
  branchCode?: string;
  loading: boolean;
}) {
  if (loading || !kpis) {
    return (
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {[1, 2, 3, 4, 5].map((i) => (
          <div
            key={i}
            className="h-[112px] bg-gt-surface rounded-gt-card border border-gt-line animate-pulse"
          />
        ))}
      </section>
    );
  }

  const roomsLabel =
    kpis.in_consultation.occupied_rooms.length > 0
      ? kpis.in_consultation.occupied_rooms.join(", ")
      : `Across ${kpis.in_consultation.doctors_count} doctor${
          kpis.in_consultation.doctors_count === 1 ? "" : "s"
        }`;

  const tiles = [
    {
      label: "Appointments today",
      value: kpis.appointments_today.total,
      left: `${kpis.appointments_today.booked_count} booked, ${kpis.appointments_today.walkin_count} walk-in`,
      right: branchCode || "Total",
      barClass: "bg-gt-primary",
      rightClass: "text-gt-primary",
    },
    {
      label: "Checked in",
      value: kpis.checked_in.total,
      left: `${kpis.checked_in.pending_arrival} pending arrival`,
      right: `${kpis.checked_in.pct}%`,
      barClass: "bg-gt-badge-blue",
      rightClass: "text-gt-badge-blue",
    },
    {
      label: "Waiting now",
      value: kpis.waiting_now.total,
      left:
        kpis.waiting_now.total > 0
          ? `Longest wait ${kpis.waiting_now.longest_wait_minutes} min (est.)`
          : "No patients waiting",
      right: "Queue",
      barClass: "bg-gt-badge-amber",
      rightClass: "text-gt-warn",
    },
    {
      label: "In consultation",
      value: kpis.in_consultation.total,
      left: roomsLabel,
      right: "Live",
      barClass: "bg-gt-progress",
      rightClass: "text-gt-progress",
    },
    {
      label: "No-shows",
      value: kpis.no_shows.total,
      left: `${kpis.completed_today.total} completed today`,
      right: "Today",
      barClass: "bg-gt-badge-red",
      rightClass: "text-gt-danger",
    },
  ];

  return (
    <section
      aria-label="Key reception metrics"
      className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3"
    >
      {tiles.map((t) => (
        <div
          key={t.label}
          className="bg-gt-surface rounded-gt-card p-4 border border-gt-line relative overflow-hidden flex flex-col justify-between"
        >
          <div className={`absolute left-0 top-0 bottom-0 w-[5px] ${t.barClass}`} />
          <div>
            <span className="text-[12px] font-medium text-gt-muted">{t.label}</span>
            <div className="text-[28px] lg:text-[36px] leading-none font-bold text-gt-ink mt-1.5 tabular-nums tracking-[-0.02em]">
              {t.value}
            </div>
          </div>
          <div className="mt-3 pt-2 border-t border-gt-line/60 flex items-center justify-between gap-2 text-[11px] text-gt-muted tabular-nums">
            <span className="truncate">{t.left}</span>
            <span className={`font-semibold shrink-0 ${t.rightClass}`}>{t.right}</span>
          </div>
        </div>
      ))}
    </section>
  );
}
