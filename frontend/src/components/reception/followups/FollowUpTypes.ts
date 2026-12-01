export type FollowUpFilterMode =
  | "all"
  | "tasks"
  | "no_shows"
  | "reminders"
  | "failed"
  | "completed";

export interface FollowUpItem {
  id: string;
  category: "TASK" | "NO_SHOW" | "REMINDER" | "FAILED_ALERT" | string;
  category_label: string;
  priority: "high" | "normal" | string;
  status: "PENDING" | "CONTACTED" | "COMPLETED" | "DISMISSED" | string;
  title: string;
  subtitle: string;
  due_date?: string | null;
  due_label: string;
  resolution_note?: string | null;
  resolved_at?: string | null;
  last_outreach_at?: string | null;
  contact_id?: string | null;
  patient_code: string;
  patient_name: string;
  masked_phone: string;
  has_phone: boolean;
  consent: {
    code: string;
    label: string;
    detail: string;
  };
  conversation_id?: string | null;
  appointment_id?: string | null;
  appointment_number?: string | null;
  queue_token?: string | null;
  appointment_status?: string | null;
  doctor_id?: string | null;
  doctor_name?: string | null;
  branch_code?: string | null;
  outbox_id?: string | null;
  error_detail?: string | null;
}

export interface FollowUpCounts {
  all_open: number;
  tasks: number;
  no_shows: number;
  reminders: number;
  failed_alerts: number;
  completed: number;
}

export interface FollowUpKbTemplate {
  id: string;
  category: string;
  label: string;
  text: string;
  source: string;
}
