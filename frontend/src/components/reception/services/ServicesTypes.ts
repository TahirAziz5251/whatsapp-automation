export type ServiceCategory = "Consultations" | "Diagnostics" | "Procedures" | "Follow-ups";

export type WhatsAppBookingMode =
  | "ENABLED"
  | "REQUIRES_SLOT"
  | "WALK_IN_ONLY"
  | "PAUSED"
  | "UNPRICED";

export interface ServiceCatalogItem {
  id: string;
  doctor_id?: string | null;
  service_code: string;
  name: string;
  category: ServiceCategory;
  doctor_or_dept: string;
  department_label?: string | null;
  qualification?: string | null;
  room_number?: string | null;
  duration_minutes: number | null;
  standard_fee_pkr: number | null;
  follow_up_fee_pkr: number | null;
  whatsapp_booking_mode: WhatsAppBookingMode;
  is_active: boolean;
  source_type: "DOCTOR" | "CATALOG" | "KB_DISCOVERED";
  source_ref?: string | null;
  kb_doc_id?: number | null;
  kb_doc_title?: string | null;
  preparation_notes?: string | null;
  branch_id?: string | null;
  updated_at?: string | null;
}

export interface ServicesKpis {
  active_services_count: number;
  whatsapp_synced_count: number;
  avg_consultation_fee_pkr: number | null;
  opd_departments_count: number;
  walk_in_surcharge_pkr: number;
  walk_in_surcharge_note: string;
  last_sync_iso: string | null;
  last_sync_label: string;
  verified_by_code: string;
}

export interface ServicesDoctorOption {
  id: string;
  name: string;
  specialty: string;
  fee_pkr: number;
}

export interface ServicesKbDoc {
  id: number;
  title: string;
  doc_type: string;
  content: string;
}

export interface ServicesResponse {
  currency: string;
  branch: {
    id: string | null;
    name: string;
    code: string;
  };
  kpis: ServicesKpis;
  category_counts: Record<string, number>;
  services: ServiceCatalogItem[];
  doctors_options: ServicesDoctorOption[];
  kb_policy: {
    payment_methods: string[];
    arrival_minutes: number;
    cancellation_window_hours: number;
    documents: ServicesKbDoc[];
  };
}
