export type ReportPeriodKey = "today" | "7d" | "30d" | "custom";

export interface ReportKpis {
  total_visits: number;
  prev_visits: number;
  delta_vs_prev_pct: number | null;
  completion_rate_pct: number | null;
  completed_count: number;
  no_show_count: number;
  cancelled_count: number;
  active_scheduled_count: number;
  booked_count: number;
  walk_in_count: number;
  gross_revenue_pkr: number;
  avg_wait_minutes: number | null;
  wait_samples_count: number;
  wait_target_minutes: number;
  avg_consult_minutes: number | null;
  whatsapp_ai_resolution_pct: number | null;
  whatsapp_ai_resolved_chats: number;
  whatsapp_total_chats: number;
}

export interface DailyVolumePoint {
  label: string;
  date: string;
  booked: number;
  walk_in: number;
  total: number;
}

export interface OutcomeBreakdown {
  total_visits: number;
  completed: number;
  no_shows: number;
  cancelled: number;
  active_scheduled: number;
}

export interface DoctorPerformanceItem {
  doctor_id: string;
  doctor_name: string;
  department: string;
  room_number: string;
  total_visits: number;
  completed_visits: number;
  avg_consult_minutes: number | null;
  avg_wait_minutes: number | null;
  wait_vs_target_minutes: number | null;
  wait_samples_count: number;
  no_shows: number;
  follow_ups: number;
  revenue_pkr: number;
}

export interface ClinicReportsResponse {
  currency: string;
  timezone: string;
  branch: {
    id: string | null;
    name: string;
    code: string;
  };
  period: {
    key: ReportPeriodKey;
    start_date: string;
    end_date: string;
    label: string;
    span_days: number;
  };
  kpis: ReportKpis;
  daily_volume: DailyVolumePoint[];
  outcome_breakdown: OutcomeBreakdown;
  doctor_performance: DoctorPerformanceItem[];
  telemetry: {
    outbox_dispatched: number;
    outbox_failed: number;
    kb_docs_count: number;
    kb_docs: { id: number; title: string; doc_type: string }[];
  };
}
