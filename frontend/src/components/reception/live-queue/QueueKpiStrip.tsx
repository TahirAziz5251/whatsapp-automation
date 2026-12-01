"use client";

import { Activity, CheckCircle2, Clock, Footprints, Users } from "lucide-react";

export interface QueueBoardSummary {
  in_consultation: number;
  occupied_rooms: string[];
  waiting_lounge: number;
  called_walking: number;
  called_tokens: string[];
  completed_today: number;
  yesterday_completed: number;
  completed_delta_vs_yesterday: number;
  avg_service_minutes: number | null;
  longest_wait_minutes: number;
  active_doctors_count: number;
  total_in_flow: number;
}

export default function QueueKpiStrip({
  summary,
  loading,
}: {
  summary?: QueueBoardSummary | null;
  loading?: boolean;
}) {
  const s = summary || {
    in_consultation: 0,
    occupied_rooms: [],
    waiting_lounge: 0,
    called_walking: 0,
    called_tokens: [],
    completed_today: 0,
    yesterday_completed: 0,
    completed_delta_vs_yesterday: 0,
    avg_service_minutes: null,
    longest_wait_minutes: 0,
    active_doctors_count: 0,
    total_in_flow: 0,
  };

  const roomsText =
    s.occupied_rooms && s.occupied_rooms.length > 0
      ? `${s.occupied_rooms.join(", ")} occupied`
      : "No rooms occupied";

  const tokensText =
    s.called_tokens && s.called_tokens.length > 0
      ? `Tokens ${s.called_tokens.join(", ")}`
      : "No patients currently walking";

  const delta = s.completed_delta_vs_yesterday;
  const deltaText =
    s.yesterday_completed > 0 || s.completed_today > 0
      ? `${delta >= 0 ? "+" : ""}${delta} vs yesterday (${s.yesterday_completed})`
      : "0 completed yesterday";

  const cards = [
    {
      label: "In Consultation",
      value: loading ? "—" : String(s.in_consultation),
      sub: roomsText,
      icon: Activity,
      iconColor: "text-gt-progress",
      barColor: "bg-gt-progress",
      barPct: Math.min(100, s.active_doctors_count > 0 ? Math.round((s.in_consultation / s.active_doctors_count) * 100) : 0),
    },
    {
      label: "In Waiting Lounge",
      value: loading ? "—" : String(s.waiting_lounge),
      sub: s.waiting_lounge > 0 ? `Longest wait: ${s.longest_wait_minutes} min` : "Lounge clear",
      subWarn: s.longest_wait_minutes >= 20,
      icon: Users,
      iconColor: "text-gt-warn",
      barColor: "bg-gt-warn",
      barPct: Math.min(100, s.waiting_lounge * 12),
    },
    {
      label: "Called / Walking",
      value: loading ? "—" : String(s.called_walking),
      sub: tokensText,
      icon: Footprints,
      iconColor: "text-gt-info",
      barColor: "bg-gt-info",
      barPct: Math.min(100, s.called_walking * 25),
    },
    {
      label: "Completed Today",
      value: loading ? "—" : String(s.completed_today),
      sub: deltaText,
      subGood: delta > 0,
      icon: CheckCircle2,
      iconColor: "text-gt-success",
      barColor: "bg-gt-success",
      barPct: Math.min(100, s.total_in_flow + s.completed_today > 0 ? Math.round((s.completed_today / (s.total_in_flow + s.completed_today)) * 100) : 0),
    },
    {
      label: "Avg Service Time",
      value: loading ? "—" : s.avg_service_minutes !== null ? `${s.avg_service_minutes} min` : "—",
      sub: s.avg_service_minutes !== null ? "Real completed visit duration" : "Awaiting completed visits today",
      icon: Clock,
      iconColor: "text-gt-primary",
      barColor: "bg-gt-primary",
      barPct: s.avg_service_minutes !== null ? Math.min(100, Math.round((s.avg_service_minutes / 30) * 100)) : 0,
    },
  ];

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
      {cards.map((c) => {
        const Icon = c.icon;
        return (
          <div
            key={c.label}
            className="bg-gt-surface border border-gt-line rounded-gt-card p-4 shadow-gt-card flex flex-col justify-between"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-semibold text-gt-muted">{c.label}</span>
              <Icon className={`w-4 h-4 ${c.iconColor}`} />
            </div>
            <div className="text-[28px] leading-tight font-bold text-gt-ink tabular-nums mt-2">
              {c.value}
            </div>
            <div
              className={`text-[11px] font-medium mt-1 truncate ${
                c.subWarn ? "text-gt-danger font-semibold" : c.subGood ? "text-gt-success font-semibold" : "text-gt-muted"
              }`}
              title={c.sub}
            >
              {c.sub}
            </div>
            <div className="h-1 w-full bg-gt-surface-low rounded-full overflow-hidden mt-3">
              <div
                className={`h-full ${c.barColor} rounded-full transition-all`}
                style={{ width: `${Math.max(c.barPct > 0 ? 12 : 0, c.barPct)}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}
