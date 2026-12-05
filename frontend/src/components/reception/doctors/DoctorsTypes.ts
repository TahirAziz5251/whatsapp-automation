export interface DoctorWeeklyDay {
  day: string;
  day_short: string;
  window: string;
  slot_minutes: number;
}

export interface DoctorCardItem {
  id: string;
  name: string;
  specialty: string;
  qualification: string;
  room_number: string;
  fee_pkr: number;
  branch_id?: string | null;
  branch_code: string;
  branch_color: string;
  duty_status: "AVAILABLE" | "IN_CONSULTATION" | "BREAK" | "LATE" | "OFF_TODAY";
  duty_label: string;
  is_on_break: boolean;
  break_reason?: string | null;
  is_late: boolean;
  late_minutes: number;
  late_reason?: string | null;
  walk_ins_paused: boolean;
  booked_today: number;
  free_remaining: number;
  open_slots_unpaused: number;
  next_free_slot?: string | null;
  next_scheduled_day?: string | null;
  next_scheduled_slot?: string | null;
  waiting_today: number;
  completed_today: number;
  active_token?: string | null;
  schedule_window: string;
  scheduled_today: boolean;
  weekly_days: DoctorWeeklyDay[];
  kb_grounded?: boolean;
  kb_matched_docs?: Array<{
    id: number;
    title: string;
    doc_type: string;
  }>;
}

export interface WeeklyMatrixColumn {
  day_index: number;
  day_name: string;
  day_short: string;
  date: string;
  date_label: string;
  is_today: boolean;
}

export interface WeeklyMatrixCellDoctor {
  doctor_id: string;
  doctor_name: string;
  specialty: string;
  room_number: string;
  booked_count: number;
  capacity_slots: number;
  is_on_break: boolean;
  is_late: boolean;
  late_minutes?: number;
}

export interface WeeklyMatrixCell {
  day_short: string;
  day_name: string;
  date: string;
  hour: number;
  hour_label: string;
  load_level: "BOOKED" | "BUSY" | "LIGHT" | "BREAK" | "OFF";
  label: string;
  booked_count: number;
  capacity_slots: number;
  outside_schedule?: boolean;
  doctors: WeeklyMatrixCellDoctor[];
}

export interface WeeklyMatrixRow {
  hour: number;
  hour_label: string;
  cells: WeeklyMatrixCell[];
}

export interface DoctorsAvailabilityResponse {
  date: string;
  date_label: string;
  week_range_label: string;
  branch: {
    id?: string | null;
    name: string;
    code: string;
    hours_label: string;
  };
  active_on_duty_count: number;
  total_doctors_count: number;
  doctors: DoctorCardItem[];
  weekly_matrix: {
    filter_doctor_id?: string | null;
    columns: WeeklyMatrixColumn[];
    rows: WeeklyMatrixRow[];
  };
  kb_policy: {
    arrival_minutes: number;
    cancellation_window_hours: number;
    documents: Array<{
      id: number;
      title: string;
      doc_type: string;
      content: string;
    }>;
  };
}
