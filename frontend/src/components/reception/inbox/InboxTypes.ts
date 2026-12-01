export interface InboxAppointmentSummary {
  id: string;
  appointment_number: string;
  queue_token: string;
  doctor_id: string;
  doctor_name: string;
  specialty: string;
  room_number?: string | null;
  appointment_date: string;
  slot_time: string;
  slot_time_display: string;
  status: string;
  symptoms?: string | null;
  is_today: boolean;
  is_late: boolean;
  arrival_minutes?: number;
}

export interface InternalNoteItem {
  id: string;
  text: string;
  author: string;
  created_at: string;
}

export interface InboxConversation {
  id: string;
  branch_id?: string | null;
  session_key: string;
  status: string;
  ai_paused: boolean;
  assigned_user_id?: string | null;
  assigned_user_name?: string | null;
  last_message_at?: string | null;
  pending_customer_count: number;
  has_late_appointment: boolean;
  next_appointment_summary?: InboxAppointmentSummary | null;
  contact: {
    id: string;
    customer_phone: string;
    masked_phone?: string;
    full_name: string;
    push_name?: string | null;
    email?: string | null;
    tags: string[];
    internal_notes?: InternalNoteItem[];
  };
  last_message?: {
    content?: string | null;
    sender_type?: string | null;
    created_at?: string | null;
  } | null;
}

export interface InboxMessage {
  id: string;
  sender_type: "CUSTOMER" | "AI_AGENT" | "HUMAN_STAFF" | "SYSTEM" | string;
  message_type: string;
  content: string;
  media_url?: string | null;
  delivery_status?: string | null;
  metadata?: Record<string, any>;
  created_at: string;
}

export interface InboxThread {
  id: string;
  branch_id?: string | null;
  session_key: string;
  status: string;
  ai_paused: boolean;
  assigned_user_id?: string | null;
  assigned_user_name?: string | null;
  last_message_at?: string | null;
  window_24h: {
    window_open: boolean;
    last_customer_message_at?: string | null;
    window_expires_at?: string | null;
    seconds_remaining: number;
  };
  patient_context: {
    next_appointment?: InboxAppointmentSummary | null;
    last_visit?: {
      id: string;
      appointment_number: string;
      queue_token: string;
      doctor_name: string;
      appointment_date: string;
    } | null;
    consent_whatsapp: boolean;
    internal_notes: InternalNoteItem[];
    clinical_notes_hidden: boolean;
  };
  contact: {
    id: string;
    customer_phone: string;
    masked_phone?: string;
    full_name: string;
    push_name?: string | null;
    email?: string | null;
    tags: string[];
    metadata?: Record<string, any>;
  };
  messages: InboxMessage[];
}

export interface QuickReplyTemplate {
  id: string;
  label: string;
  text: string;
  source: string;
}

export interface StaffMember {
  user_id: string;
  full_name: string;
  email: string;
  role: string;
}

export type InboxFilterMode = "all" | "human" | "mine" | "unassigned";
