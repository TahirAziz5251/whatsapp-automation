// Dynamic API resolution for Client and Server environments
export function getApiBase(): string {
  if (typeof window !== "undefined") {
    const protocol = window.location.protocol;
    const hostname = window.location.hostname;
    const envUrl = process.env.NEXT_PUBLIC_API_URL;
    // If explicit non-localhost URL is provided, use it
    if (envUrl && !envUrl.includes("localhost") && !envUrl.includes("127.0.0.1") && envUrl.includes("://")) {
      return envUrl;
    }
    // Automatically match the current browser host on port 8001
    return `${protocol}//${hostname}:8001/api/v1`;
  }
  return process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8001/api/v1";
}

export const DEFAULT_TENANT_ID = process.env.NEXT_PUBLIC_TENANT_ID || "11111111-1111-1111-1111-111111111111";

export async function fetchFromApi<T = any>(
  endpoint: string,
  options: RequestInit = {},
  tenantId: string = DEFAULT_TENANT_ID
): Promise<T> {
  const apiBase = getApiBase();
  const headers = new Headers(options.headers || {});
  headers.set("Content-Type", "application/json");
  headers.set("X-Tenant-ID", tenantId);

  const res = await fetch(`${apiBase}${endpoint}`, {
    ...options,
    headers,
  });

  if (!res.ok) {
    const errorText = await res.text();
    throw new Error(`API Error (${res.status}): ${errorText}`);
  }

  return res.json();
}

// Clinic Endpoints
export interface BranchInfo {
  id: string | null;
  code: string;
  slug: string;
  name: string;
  color_token: string;
  color_hex: string;
  address?: string | null;
  phone?: string | null;
  timezone: string;
  hours_label: string;
  is_open: boolean;
  is_default: boolean;
  status: string;
  token_prefix: string;
  waiting_count: number;
  connection?: {
    id: string;
    channel_type: string;
    phone_number_id: string;
    display_phone_number: string;
    masked_phone: string;
    status: string;
  } | null;
}

export interface ClinicContextResponse {
  tenant: {
    id: string;
    slug: string;
    name: string;
    business_template_id: string;
    timezone: string;
    currency: string;
    status: string;
  };
  staff_user: {
    id?: string;
    full_name: string;
    role: string;
  };
  mode: "single" | "branch" | "all";
  active_branch: BranchInfo;
  allowed_branches: BranchInfo[];
  features: {
    multi_branch_ui: boolean;
    cross_branch_transfer: boolean;
  };
  kb_policy: {
    arrival_minutes: number;
    cancellation_window_hours: number;
    emergency_number: string;
    address: string;
    timings: string;
    active_documents_count: number;
    documents: Array<{ id: number; title: string; doc_type: string; version: string }>;
  };
  server_time_local: string;
}

export const clinicApi = {
  getContext: (tenantId: string = DEFAULT_TENANT_ID, branchId?: string | null, scope?: string | null) => {
    const q = new URLSearchParams();
    if (branchId) q.set("branch_id", branchId);
    if (scope) q.set("scope", scope);
    const qs = q.toString() ? `?${q.toString()}` : "";
    return fetchFromApi<ClinicContextResponse>(`/clinic/context${qs}`, { method: "GET" }, tenantId);
  },

  getDashboardSummary: (tenantId: string = DEFAULT_TENANT_ID, branchId?: string | null) => {
    const qs = branchId ? `?branch_id=${encodeURIComponent(branchId)}` : "";
    return fetchFromApi<any>(`/clinic/dashboard-summary${qs}`, { method: "GET" }, tenantId);
  },

  getQueueBoard: (tenantId: string = DEFAULT_TENANT_ID, params?: { branch_id?: string | null; doctor_id?: string | null }) => {
    const q = new URLSearchParams();
    if (params?.branch_id) q.set("branch_id", params.branch_id);
    if (params?.doctor_id) q.set("doctor_id", params.doctor_id);
    const qs = q.toString() ? `?${q.toString()}` : "";
    return fetchFromApi<any>(`/clinic/queue/board${qs}`, { method: "GET" }, tenantId);
  },

  getDoctors: (tenantId: string = DEFAULT_TENANT_ID) =>
    fetchFromApi<any[]>("/clinic/doctors", { method: "GET" }, tenantId),

  getAppointments: (
    tenantId: string = DEFAULT_TENANT_ID,
    params?: { date_scope?: string; branch_id?: string | null; doctor_id?: string | null; status?: string | null }
  ) => {
    const q = new URLSearchParams();
    if (params?.date_scope) q.set("date_scope", params.date_scope);
    if (params?.branch_id) q.set("branch_id", params.branch_id);
    if (params?.doctor_id) q.set("doctor_id", params.doctor_id);
    if (params?.status) q.set("status", params.status);
    const qs = q.toString() ? `?${q.toString()}` : "";
    return fetchFromApi<any[]>(`/clinic/appointments${qs}`, { method: "GET" }, tenantId);
  },

  getAppointmentsSchedule: (
    tenantId: string = DEFAULT_TENANT_ID,
    params?: { date_str?: string; view?: "day" | "week"; branch_id?: string | null; doctor_id?: string | null; status?: string | null }
  ) => {
    const q = new URLSearchParams();
    if (params?.date_str) q.set("date_str", params.date_str);
    if (params?.view) q.set("view", params.view);
    if (params?.branch_id) q.set("branch_id", params.branch_id);
    if (params?.doctor_id) q.set("doctor_id", params.doctor_id);
    if (params?.status) q.set("status", params.status);
    const qs = q.toString() ? `?${q.toString()}` : "";
    return fetchFromApi<any>(`/clinic/appointments/schedule${qs}`, { method: "GET" }, tenantId);
  },

  getScheduleSlots: (
    tenantId: string = DEFAULT_TENANT_ID,
    params: { doctor?: string; date_str?: string }
  ) => {
    const q = new URLSearchParams();
    if (params.doctor) q.set("doctor", params.doctor);
    if (params.date_str) q.set("date_str", params.date_str);
    return fetchFromApi<any>(`/clinic/schedules/slots?${q.toString()}`, { method: "GET" }, tenantId);
  },

  bookDeskAppointment: (
    data: {
      patient_name: string;
      patient_phone?: string;
      contact_id?: string;
      doctor_id: string;
      appointment_date: string;
      slot_time: string;
      symptoms?: string;
    },
    tenantId: string = DEFAULT_TENANT_ID
  ) => fetchFromApi("/clinic/appointments/book", { method: "POST", body: JSON.stringify(data) }, tenantId),

  rescheduleAppointment: (
    appointmentId: string,
    appointmentDate: string,
    slotTime: string,
    tenantId: string = DEFAULT_TENANT_ID
  ) =>
    fetchFromApi(
      `/clinic/appointments/${appointmentId}/reschedule`,
      { method: "POST", body: JSON.stringify({ appointment_date: appointmentDate, slot_time: slotTime }) },
      tenantId
    ),

  cancelAppointment: (
    appointmentId: string,
    reason?: string,
    tenantId: string = DEFAULT_TENANT_ID
  ) =>
    fetchFromApi(
      `/clinic/appointments/${appointmentId}/cancel`,
      { method: "POST", body: JSON.stringify({ reason: reason || "Cancelled at reception desk" }) },
      tenantId
    ),

  getLiveQueue: (tenantId: string = DEFAULT_TENANT_ID) =>
    fetchFromApi<any>("/clinic/queue/live", { method: "GET" }, tenantId),

  checkIn: (appointmentId: string, tenantId: string = DEFAULT_TENANT_ID) =>
    fetchFromApi(`/clinic/appointments/${appointmentId}/check-in`, { method: "POST" }, tenantId),

  markArrived: (appointmentId: string, tenantId: string = DEFAULT_TENANT_ID) =>
    fetchFromApi(`/clinic/appointments/${appointmentId}/mark-arrived`, { method: "POST" }, tenantId),

  markNoShow: (appointmentId: string, reason?: string, tenantId: string = DEFAULT_TENANT_ID) =>
    fetchFromApi(`/clinic/appointments/${appointmentId}/mark-no-show`, {
      method: "POST",
      body: JSON.stringify({ reason: reason || null }),
    }, tenantId),

  deferAppointment: (appointmentId: string, reason?: string, tenantId: string = DEFAULT_TENANT_ID) =>
    fetchFromApi(`/clinic/appointments/${appointmentId}/defer`, {
      method: "POST",
      body: JSON.stringify({ reason: reason || null }),
    }, tenantId),

  walkIn: (data: { patient_name: string; patient_phone?: string; doctor_id: string; symptoms?: string; priority?: "NORMAL" | "STAT" }, tenantId: string = DEFAULT_TENANT_ID) =>
    fetchFromApi("/clinic/walk-in", { method: "POST", body: JSON.stringify(data) }, tenantId),

  lookupContact: (phone: string, tenantId: string = DEFAULT_TENANT_ID) =>
    fetchFromApi<any>(`/clinic/contacts/lookup?phone=${encodeURIComponent(phone)}`, { method: "GET" }, tenantId),

  getWalkInPreview: (
    tenantId: string = DEFAULT_TENANT_ID,
    params?: { doctor_id?: string | null; priority?: "NORMAL" | "STAT"; branch_id?: string | null }
  ) => {
    const q = new URLSearchParams();
    if (params?.doctor_id) q.set("doctor_id", params.doctor_id);
    if (params?.priority) q.set("priority", params.priority);
    if (params?.branch_id) q.set("branch_id", params.branch_id);
    const qs = q.toString() ? `?${q.toString()}` : "";
    return fetchFromApi<any>(`/clinic/walk-ins/preview${qs}`, { method: "GET" }, tenantId);
  },

  getPatients: (
    tenantId: string = DEFAULT_TENANT_ID,
    params?: { branch_id?: string | null; filter_mode?: string; search?: string; limit?: number; offset?: number }
  ) => {
    const q = new URLSearchParams();
    if (params?.branch_id) q.set("branch_id", params.branch_id);
    if (params?.filter_mode) q.set("filter_mode", params.filter_mode);
    if (params?.search) q.set("search", params.search);
    if (params?.limit) q.set("limit", String(params.limit));
    if (params?.offset) q.set("offset", String(params.offset));
    const qs = q.toString() ? `?${q.toString()}` : "";
    return fetchFromApi<any>(`/clinic/patients${qs}`, { method: "GET" }, tenantId);
  },

  createPatient: (
    data: {
      full_name: string;
      patient_phone: string;
      age?: number;
      gender?: string;
      email?: string;
      whatsapp_consent?: string;
      staff_user_id?: string;
    },
    tenantId: string = DEFAULT_TENANT_ID
  ) => fetchFromApi<any>("/clinic/patients", { method: "POST", body: JSON.stringify(data) }, tenantId),

  revealPatientPhone: (
    contactId: string,
    tenantId: string = DEFAULT_TENANT_ID,
    staffUserId?: string
  ) => {
    const qs = staffUserId ? `?staff_user_id=${encodeURIComponent(staffUserId)}` : "";
    return fetchFromApi<any>(`/clinic/patients/${contactId}/reveal-phone${qs}`, { method: "POST" }, tenantId);
  },

  updatePatientConsent: (
    contactId: string,
    consentStatus: "OPTED_IN" | "OPTED_OUT" | "NO_REPLY",
    tenantId: string = DEFAULT_TENANT_ID,
    staffUserId?: string
  ) =>
    fetchFromApi<any>(
      `/clinic/patients/${contactId}/consent`,
      { method: "PATCH", body: JSON.stringify({ consent_status: consentStatus, staff_user_id: staffUserId }) },
      tenantId
    ),

  openPatientInbox: (
    contactId: string,
    tenantId: string = DEFAULT_TENANT_ID,
    branchId?: string | null
  ) => {
    const qs = branchId ? `?branch_id=${encodeURIComponent(branchId)}` : "";
    return fetchFromApi<any>(`/clinic/patients/${contactId}/open-inbox${qs}`, { method: "POST" }, tenantId);
  },

  requestDuplicateMerge: (
    contactId: string,
    duplicateContactId: string,
    reason?: string,
    tenantId: string = DEFAULT_TENANT_ID,
    staffUserId?: string
  ) =>
    fetchFromApi<any>(
      `/clinic/patients/${contactId}/request-merge`,
      {
        method: "POST",
        body: JSON.stringify({ duplicate_contact_id: duplicateContactId, reason, staff_user_id: staffUserId }),
      },
      tenantId
    ),

  getFollowUps: (
    tenantId: string = DEFAULT_TENANT_ID,
    params?: { branch_id?: string | null; filter_mode?: string; search?: string }
  ) => {
    const q = new URLSearchParams();
    if (params?.branch_id) q.set("branch_id", params.branch_id);
    if (params?.filter_mode) q.set("filter_mode", params.filter_mode);
    if (params?.search) q.set("search", params.search);
    const qs = q.toString() ? `?${q.toString()}` : "";
    return fetchFromApi<any>(`/clinic/follow-ups${qs}`, { method: "GET" }, tenantId);
  },

  createFollowUpTask: (
    payload: { contact_id: string; task: string; appointment_id?: string; staff_user_id?: string },
    tenantId: string = DEFAULT_TENANT_ID
  ) => fetchFromApi<any>("/clinic/follow-ups", { method: "POST", body: JSON.stringify(payload) }, tenantId),

  updateFollowUpStatus: (
    itemId: string,
    status: "PENDING" | "CONTACTED" | "COMPLETED" | "DISMISSED",
    note?: string,
    tenantId: string = DEFAULT_TENANT_ID,
    staffUserId?: string
  ) =>
    fetchFromApi<any>(
      `/clinic/follow-ups/${encodeURIComponent(itemId)}/status`,
      { method: "POST", body: JSON.stringify({ status, note, staff_user_id: staffUserId }) },
      tenantId
    ),

  sendFollowUpWhatsApp: (
    itemId: string,
    message: string,
    tenantId: string = DEFAULT_TENANT_ID,
    staffUserId?: string
  ) =>
    fetchFromApi<any>(
      `/clinic/follow-ups/${encodeURIComponent(itemId)}/send-whatsapp`,
      { method: "POST", body: JSON.stringify({ message, staff_user_id: staffUserId }) },
      tenantId
    ),

  getWhatsAppStatus: (
    tenantId: string = DEFAULT_TENANT_ID,
    params?: { branch_id?: string | null; gateway_url?: string | null }
  ) => {
    const q = new URLSearchParams();
    if (params?.branch_id) q.set("branch_id", params.branch_id);
    if (params?.gateway_url) q.set("gateway_url", params.gateway_url);
    const qs = q.toString() ? `?${q.toString()}` : "";
    return fetchFromApi<any>(`/clinic/whatsapp/status${qs}`, { method: "GET" }, tenantId);
  },

  requestWhatsAppPairingCode: (
    payload: {
      phone_number?: string | null;
      branch_id?: string | null;
      gateway_url?: string | null;
      reset_stale_session?: boolean;
      staff_user_id?: string | null;
    },
    tenantId: string = DEFAULT_TENANT_ID
  ) =>
    fetchFromApi<any>(
      "/clinic/whatsapp/pair-code",
      { method: "POST", body: JSON.stringify(payload) },
      tenantId
    ),

  callNext: (doctorId: string, tenantId: string = DEFAULT_TENANT_ID, appointmentId?: string) =>
    fetchFromApi("/clinic/doctor/call-next", { method: "POST", body: JSON.stringify({ doctor_id: doctorId, appointment_id: appointmentId || null }) }, tenantId),

  toggleWalkIns: (doctorId: string, paused: boolean, tenantId: string = DEFAULT_TENANT_ID) =>
    fetchFromApi("/clinic/doctor/toggle-walk-ins", { method: "POST", body: JSON.stringify({ doctor_id: doctorId, paused }) }, tenantId),

  pageDoctor: (doctorId: string, message?: string, tenantId: string = DEFAULT_TENANT_ID) =>
    fetchFromApi("/clinic/doctor/page", { method: "POST", body: JSON.stringify({ doctor_id: doctorId, message }) }, tenantId),

  transferDoctor: (appointmentId: string, targetDoctorId: string, reason?: string, tenantId: string = DEFAULT_TENANT_ID) =>
    fetchFromApi(`/clinic/appointments/${appointmentId}/transfer-doctor`, {
      method: "POST",
      body: JSON.stringify({ target_doctor_id: targetDoctorId, reason: reason || null }),
    }, tenantId),

  startConsultation: (appointmentId: string, tenantId: string = DEFAULT_TENANT_ID) =>
    fetchFromApi("/clinic/doctor/start-consultation", { method: "POST", body: JSON.stringify({ appointment_id: appointmentId }) }, tenantId),

  completeConsultation: (appointmentId: string, notes?: string, tenantId: string = DEFAULT_TENANT_ID) =>
    fetchFromApi("/clinic/doctor/complete-consultation", { method: "POST", body: JSON.stringify({ appointment_id: appointmentId, notes }) }, tenantId),

  assignFollowUpTask: (appointmentId: string, task: string, tenantId: string = DEFAULT_TENANT_ID) =>
    fetchFromApi("/clinic/doctor/follow-up-task", { method: "POST", body: JSON.stringify({ appointment_id: appointmentId, task }) }, tenantId),

  toggleDoctorBreak: (doctorId: string, onBreak: boolean, reason?: string, tenantId: string = DEFAULT_TENANT_ID) =>
    fetchFromApi("/clinic/doctor/toggle-break", { method: "POST", body: JSON.stringify({ doctor_id: doctorId, on_break: onBreak, reason }) }, tenantId),

  getDoctorsAvailability: (
    tenantId: string = DEFAULT_TENANT_ID,
    params?: { branch_id?: string | null; doctor_id?: string | null }
  ) => {
    const q = new URLSearchParams();
    if (params?.branch_id) q.set("branch_id", params.branch_id);
    if (params?.doctor_id) q.set("doctor_id", params.doctor_id);
    const qs = q.toString() ? `?${q.toString()}` : "";
    return fetchFromApi<any>(`/clinic/doctors/availability${qs}`, { method: "GET" }, tenantId);
  },

  flagDoctorLate: (
    doctorId: string,
    payload: {
      is_late: boolean;
      delay_minutes?: number;
      reason?: string | null;
      notify_patients?: boolean;
      staff_user_id?: string | null;
    },
    tenantId: string = DEFAULT_TENANT_ID
  ) =>
    fetchFromApi<any>(
      `/clinic/doctors/${encodeURIComponent(doctorId)}/late`,
      { method: "POST", body: JSON.stringify(payload) },
      tenantId
    ),

  getServices: (
    tenantId: string = DEFAULT_TENANT_ID,
    params?: {
      branch_id?: string | null;
      category?: string | null;
      search?: string | null;
      include_inactive?: boolean;
    }
  ) => {
    const q = new URLSearchParams();
    if (params?.branch_id) q.set("branch_id", params.branch_id);
    if (params?.category && params.category !== "All") q.set("category", params.category);
    if (params?.search) q.set("search", params.search);
    if (params?.include_inactive) q.set("include_inactive", "true");
    const qs = q.toString() ? `?${q.toString()}` : "";
    return fetchFromApi<any>(`/clinic/services${qs}`, { method: "GET" }, tenantId);
  },

  createService: (
    payload: {
      name: string;
      service_code?: string | null;
      category: string;
      doctor_id?: string | null;
      department_label?: string | null;
      branch_id?: string | null;
      duration_minutes?: number | null;
      standard_fee_pkr?: number | null;
      follow_up_fee_pkr?: number | null;
      whatsapp_booking_mode?: string | null;
      preparation_notes?: string | null;
      is_active?: boolean;
      staff_user_id?: string | null;
    },
    tenantId: string = DEFAULT_TENANT_ID
  ) =>
    fetchFromApi<any>(
      `/clinic/services`,
      { method: "POST", body: JSON.stringify(payload) },
      tenantId
    ),

  updateService: (
    serviceId: string,
    payload: {
      name?: string;
      service_code?: string;
      category?: string;
      department_label?: string | null;
      duration_minutes?: number | null;
      standard_fee_pkr?: number | null;
      follow_up_fee_pkr?: number | null;
      whatsapp_booking_mode?: string;
      preparation_notes?: string | null;
      is_active?: boolean;
      admin_approved?: boolean;
      staff_user_id?: string | null;
    },
    tenantId: string = DEFAULT_TENANT_ID
  ) =>
    fetchFromApi<any>(
      `/clinic/services/${encodeURIComponent(serviceId)}`,
      { method: "PATCH", body: JSON.stringify(payload) },
      tenantId
    ),

  updateTariffPolicy: (
    payload: {
      walk_in_surcharge_pkr: number;
      walk_in_surcharge_note?: string | null;
      staff_user_id?: string | null;
    },
    tenantId: string = DEFAULT_TENANT_ID
  ) =>
    fetchFromApi<any>(
      `/clinic/services/policy`,
      { method: "PATCH", body: JSON.stringify(payload) },
      tenantId
    ),

  getReports: (
    tenantId: string = DEFAULT_TENANT_ID,
    params?: {
      period?: "today" | "7d" | "30d" | "custom";
      start_date?: string | null;
      end_date?: string | null;
      branch_id?: string | null;
    }
  ) => {
    const q = new URLSearchParams();
    if (params?.period) q.set("period", params.period);
    if (params?.start_date) q.set("start_date", params.start_date);
    if (params?.end_date) q.set("end_date", params.end_date);
    if (params?.branch_id) q.set("branch_id", params.branch_id);
    const qs = q.toString() ? `?${q.toString()}` : "";
    return fetchFromApi<any>(`/clinic/reports${qs}`, { method: "GET" }, tenantId);
  },

  broadcastDelay: (doctorId: string, delayMinutes: number, reason?: string, tenantId: string = DEFAULT_TENANT_ID) =>
    fetchFromApi("/clinic/queue/delay-broadcast", { method: "POST", body: JSON.stringify({ doctor_id: doctorId, delay_minutes: delayMinutes, reason }) }, tenantId),

  getTicket: (ticketId: string, tenantId: string = DEFAULT_TENANT_ID) =>
    fetchFromApi(`/clinic/patient/ticket/${ticketId}`, { method: "GET" }, tenantId),

  getPatientTicket: (ticketId: string, tenantId: string = DEFAULT_TENANT_ID) =>
    fetchFromApi(`/clinic/patient/ticket/${ticketId}`, { method: "GET" }, tenantId),

  cancelTicket: (ticketId: string, reason?: string, tenantId: string = DEFAULT_TENANT_ID) =>
    fetchFromApi(`/clinic/patient/ticket/${ticketId}/cancel`, {
      method: "POST",
      body: JSON.stringify({ reason: reason || "Customer cancelled via WhatsApp ticket link" }),
    }, tenantId),

  rescheduleTicket: (ticketId: string, appointmentDate: string, slotTime: string, tenantId: string = DEFAULT_TENANT_ID) =>
    fetchFromApi(`/clinic/patient/ticket/${ticketId}/reschedule`, {
      method: "POST",
      body: JSON.stringify({ appointment_date: appointmentDate, slot_time: slotTime }),
    }, tenantId),

  getOwnerAnalytics: (tenantId: string = DEFAULT_TENANT_ID, params?: { period?: string; start_date?: string; end_date?: string }) => {
    const q = new URLSearchParams();
    if (params?.period) q.set("period", params.period);
    if (params?.start_date) q.set("start_date", params.start_date);
    if (params?.end_date) q.set("end_date", params.end_date);
    const qs = q.toString() ? `?${q.toString()}` : "";
    return fetchFromApi<any>(`/clinic/owner/analytics${qs}`, { method: "GET" }, tenantId);
  },

  sendSimulatedWhatsApp: (data: {
    tenant_id: string;
    instance: string;
    phone: string;
    message: string;
    push_name?: string;
  }) => {
    const apiBase = getApiBase();
    return fetch(`${apiBase}/channels/whatsapp/evolution`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        event: "messages.upsert",
        instance: data.instance,
        data: {
          key: {
            remoteJid: `${data.phone}@s.whatsapp.net`,
            fromMe: false,
            id: `SIM_${Date.now()}`
          },
          pushName: data.push_name || "Patient",
          message: {
            conversation: data.message
          },
          messageTimestamp: Math.floor(Date.now() / 1000)
        }
      })
    }).then(async r => {
      if (!r.ok) {
        const text = await r.text();
        throw new Error(text || "Failed to send simulated message");
      }
      return r.json();
    });
  }
};

// Billing & Metering Endpoints
export const billingApi = {
  getSubscription: (tenantId: string = DEFAULT_TENANT_ID) =>
    fetchFromApi<any>("/billing/subscription", { method: "GET" }, tenantId),

  getUsage: (tenantId: string = DEFAULT_TENANT_ID) =>
    fetchFromApi<any>("/billing/usage", { method: "GET" }, tenantId),

  getPlans: () =>
    fetchFromApi<any[]>("/billing/plans", { method: "GET" })
};

// CRM & Audit Endpoints
export const crmApi = {
  getAuditEvents: (tenantId: string = DEFAULT_TENANT_ID) =>
    fetchFromApi<any[]>("/crm/audit-events", { method: "GET" }, tenantId),

  getConversations: (
    tenantId: string = DEFAULT_TENANT_ID,
    options?: boolean | {
      ai_paused?: boolean;
      filter_mode?: string;
      branch_id?: string;
      staff_user_id?: string;
      search?: string;
    }
  ) => {
    const params = new URLSearchParams();
    if (typeof options === "boolean") {
      params.set("ai_paused", String(options));
    } else if (options) {
      if (options.ai_paused !== undefined) params.set("ai_paused", String(options.ai_paused));
      if (options.filter_mode) params.set("filter_mode", options.filter_mode);
      if (options.branch_id) params.set("branch_id", options.branch_id);
      if (options.staff_user_id) params.set("staff_user_id", options.staff_user_id);
      if (options.search) params.set("search", options.search);
    }
    const qs = params.toString() ? `?${params.toString()}` : "";
    return fetchFromApi<any[]>(`/crm/conversations${qs}`, { method: "GET" }, tenantId);
  },

  getThread: (conversationId: string, tenantId: string = DEFAULT_TENANT_ID) =>
    fetchFromApi<any>(`/crm/conversations/${conversationId}`, { method: "GET" }, tenantId),

  pauseAi: (conversationId: string, tenantId: string = DEFAULT_TENANT_ID, staffUserId?: string) => {
    const qs = staffUserId ? `?staff_user_id=${encodeURIComponent(staffUserId)}` : "";
    return fetchFromApi(`/crm/conversations/${conversationId}/pause-ai${qs}`, { method: "POST" }, tenantId);
  },

  resumeAi: (conversationId: string, tenantId: string = DEFAULT_TENANT_ID, staffUserId?: string) => {
    const qs = staffUserId ? `?staff_user_id=${encodeURIComponent(staffUserId)}` : "";
    return fetchFromApi(`/crm/conversations/${conversationId}/resume-ai${qs}`, { method: "POST" }, tenantId);
  },

  sendMessage: (
    conversationId: string,
    message: string,
    tenantId: string = DEFAULT_TENANT_ID,
    staffUserId?: string
  ) =>
    fetchFromApi<any>(
      `/crm/conversations/${conversationId}/messages`,
      {
        method: "POST",
        body: JSON.stringify({ message, staff_user_id: staffUserId }),
      },
      tenantId
    ),

  assignConversation: (
    conversationId: string,
    assigneeUserId: string | null,
    tenantId: string = DEFAULT_TENANT_ID,
    staffUserId?: string
  ) =>
    fetchFromApi<any>(
      `/crm/conversations/${conversationId}/assign`,
      {
        method: "POST",
        body: JSON.stringify({ assignee_user_id: assigneeUserId, staff_user_id: staffUserId }),
      },
      tenantId
    ),

  updateContact: (
    contactId: string,
    payload: {
      full_name?: string;
      email?: string;
      tags?: string[];
      metadata?: Record<string, any>;
      internal_note?: string;
      staff_user_id?: string;
    },
    tenantId: string = DEFAULT_TENANT_ID
  ) =>
    fetchFromApi<any>(
      `/crm/contacts/${contactId}`,
      {
        method: "PATCH",
        body: JSON.stringify(payload),
      },
      tenantId
    ),

  getStaff: (tenantId: string = DEFAULT_TENANT_ID) =>
    fetchFromApi<Array<{ user_id: string; full_name: string; email: string; role: string }>>(
      "/crm/staff",
      { method: "GET" },
      tenantId
    ),

  getQuickReplies: (
    tenantId: string = DEFAULT_TENANT_ID,
    params?: { branch_id?: string; doctor_id?: string }
  ) => {
    const qs = new URLSearchParams();
    if (params?.branch_id) qs.set("branch_id", params.branch_id);
    if (params?.doctor_id) qs.set("doctor_id", params.doctor_id);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return fetchFromApi<{
      templates: Array<{ id: string; label: string; text: string; source: string }>;
      kb_sources: Array<{ id: number; title: string; doc_type: string; version: string }>;
    }>(`/crm/quick-replies${suffix}`, { method: "GET" }, tenantId);
  },
};
