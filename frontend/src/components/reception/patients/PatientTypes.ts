export type PatientFilterMode = "all" | "today" | "upcoming" | "no_consent" | "duplicates";

export interface PatientRecentVisit {
  id: string;
  date_label: string;
  appointment_date: string;
  visit_type: string;
  status: string;
  doctor_name: string;
  queue_token: string;
}

export interface PatientNextAppointment {
  id: string;
  appointment_number: string;
  queue_token: string;
  doctor_id: string;
  doctor_name: string;
  appointment_date: string;
  slot_time: string;
  slot_time_display: string;
  status: string;
}

export interface PatientDirectoryItem {
  id: string;
  patient_code: string;
  full_name: string;
  age?: number | null;
  gender?: string | null;
  masked_phone: string;
  has_phone: boolean;
  last_visit_short?: string | null;
  last_visit_label?: string | null;
  next_appointment_short?: string | null;
  next_appointment_label?: string | null;
  next_appointment?: PatientNextAppointment | null;
  consent: {
    code: "OPTED_IN" | "NO_REPLY" | "OPTED_OUT" | "NEW" | string;
    label: string;
    detail: string;
  };
  conversation_id?: string | null;
  total_visits: number;
  recent_visits: PatientRecentVisit[];
  has_today: boolean;
  has_upcoming: boolean;
  is_duplicate: boolean;
  duplicate_reasons: string[];
  duplicate_candidate_ids: string[];
  merge_request?: {
    status: string;
    target_contact_id: string;
    duplicate_contact_id: string;
    duplicate_name: string;
    duplicate_masked_phone: string;
    reason: string;
    requested_at: string;
    requested_by: string;
  } | null;
}

export interface PatientDirectoryCounts {
  all: number;
  today: number;
  upcoming: number;
  no_consent: number;
  duplicates: number;
}
