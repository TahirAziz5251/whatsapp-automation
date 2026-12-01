# Milestone 6 — Patients Directory (`/reception/patients`) Report

**Date:** 2026-12-01  
**Scope:** Full `DESIGN -> IMPLEMENT -> TEST -> VERIFY -> DOCUMENT` delivery for `/reception/patients` grounded strictly in PostgreSQL (`platform_contacts`, `clinic_appointments`, `clinic_doctors`, `clinic_branches`, `tenant_conversations`, `tenant_messages`, `tenant_outbox_messages`, `tenant_audit_events`, `knowledge_documents`), plus local Uvicorn SSE reload hang fix.

---

## 1. Backend Upgrade (`100% Dynamic DB + Knowledge Base + Audit`)

### Modified Files
- [`backend/app/services/clinic_service.py`](file:///d:/AI-Automation/backend/app/services/clinic_service.py)
  - **`list_patients_directory_db`**: Lists `platform_contacts` scoped to tenant/branch without leaking full unmasked phones; derives real WhatsApp consent (`Opted in`, `No reply`, `Opted out`, `New`) from `metadata_.whatsapp_consent` + `tenant_messages` (`CUSTOMER`) + `tenant_outbox_messages`; flags real duplicates (`Matching phone digits` on normalized last 10 digits or `Matching patient name`); returns `next_appointment`, `last_visit`, and `recent_visits` (**dates, visit type, doctor, status only — strictly omitting clinical notes & diagnosis**).
  - **`create_patient_db`**: Validates full name/phone, warns non-destructively when matching an existing phone record, persists age/gender/email/consent in `platform_contacts.metadata_` (`flag_modified`), and writes `PATIENT_CREATED` / `PATIENT_UPDATED` audit events.
  - **`reveal_patient_phone_db`**: Writes an immutable `PATIENT_PHONE_REVEALED` entry to `tenant_audit_events` before returning the unmasked `customer_phone`.
  - **`update_patient_consent_db`**: Updates `metadata_.whatsapp_consent` (`OPTED_IN` / `OPTED_OUT` / `NO_REPLY`) + timestamp with `PATIENT_CONSENT_UPDATED` audit logging.
  - **`open_patient_inbox_db`**: Resolves or creates a `TenantConversation` for a patient contact so the **Message** action opens `/reception/inbox?conversationId=<id>`.
  - **`request_duplicate_merge_db`**: Records a non-destructive `PENDING_ADMIN_APPROVAL` merge request in `metadata_.merge_request` and `DUPLICATE_MERGE_REQUESTED` in `tenant_audit_events`.
  - **`book_desk_appointment_db`**: Accepts optional `contact_id` fallback so booking from a masked Patient Profile drawer uses the stored phone without exposing PII before `(reveal, logged)`.
- [`backend/app/api/v1/clinic.py`](file:///d:/AI-Automation/backend/app/api/v1/clinic.py)
  - Added `/api/v1/clinic/patients`, `POST /api/v1/clinic/patients`, `POST /api/v1/clinic/patients/{contact_id}/reveal-phone`, `PATCH /api/v1/clinic/patients/{contact_id}/consent`, `POST /api/v1/clinic/patients/{contact_id}/open-inbox`, and `POST /api/v1/clinic/patients/{contact_id}/request-merge` with `PATIENT_UPDATED` SSE broadcasts.
- [`run_backend.bat`](file:///d:/AI-Automation/run_backend.bat)
  - Added `--timeout-graceful-shutdown 2` on local `uvicorn --reload` so open SSE `EventSource` browser tabs never block code reloads.

---

## 2. Frontend Workspace (`/reception/patients`)

### New & Updated Files
- [`frontend/src/components/reception/patients/PatientTypes.ts`](file:///d:/AI-Automation/frontend/src/components/reception/patients/PatientTypes.ts)
- [`frontend/src/components/reception/patients/PatientDirectoryTable.tsx`](file:///d:/AI-Automation/frontend/src/components/reception/patients/PatientDirectoryTable.tsx): Patient (`Patient`, `ID P-...`, duplicate pill), masked `Phone`, `Last visit`, `Next`, and color-coded `Consent` chip.
- [`frontend/src/components/reception/patients/PatientProfileDrawer.tsx`](file:///d:/AI-Automation/frontend/src/components/reception/patients/PatientProfileDrawer.tsx): `Front Desk` drawer with audited `(reveal, logged)` / `(mask)` toggle, inline WhatsApp consent selector, next/last visit, date-only recent visits, `"No clinical notes or results appear here. Reception sees visit records only."` banner, `Book`, `Message`, and `Merge duplicate (admin approval)`.
- [`frontend/src/components/reception/patients/AddPatientModal.tsx`](file:///d:/AI-Automation/frontend/src/components/reception/patients/AddPatientModal.tsx): Non-blocking inline duplicate lookup warning (`clinicApi.lookupContact`) per form design rules.
- [`frontend/src/app/reception/patients/page.tsx`](file:///d:/AI-Automation/frontend/src/app/reception/patients/page.tsx): Search (`name, phone, token or ID`), `All` / `Today` / `Upcoming` / `No consent` / `Duplicates` tabs, `+ Add patient`, live SSE refresh (`PATIENT_UPDATED`, `BOOKING_CREATED`, `QUEUE_UPDATED`), and reusable `NewAppointmentModal`.
- [`frontend/src/lib/api.ts`](file:///d:/AI-Automation/frontend/src/lib/api.ts) & [`frontend/src/lib/sse.ts`](file:///d:/AI-Automation/frontend/src/lib/sse.ts): Typed Patients endpoints and `PATIENT_UPDATED` SSE event.
- [`frontend/src/components/reception/appointments/NewAppointmentModal.tsx`](file:///d:/AI-Automation/frontend/src/components/reception/appointments/NewAppointmentModal.tsx): Optional `defaultContactId` and `maskedPhoneHint` support for privacy-preserving desk bookings.

---

## 3. Verification Summary

| Check | Result |
| --- | --- |
| `python -m pytest tests/test_reception_v2_m1.py tests/test_crm_and_realtime.py tests/test_patient_whatsapp_unit.py -v` | **45 passed** (`test_m6_patients_directory_reveal_consent_open_inbox_and_merge_request` added & passing) |
| `npx tsc --noEmit` | **Exit code 0** |
| `NEXT_DIST_DIR=.next-verify npx next build` | **13/13 routes built**, `/reception/patients` (`8.01 kB`) cleanly generated |
| Live Frontend (`http://127.0.0.1:3000`) | `/reception`, `/reception/live-queue`, `/reception/appointments`, `/reception/walk-ins`, `/reception/patients`, `/reception/inbox` all **200 OK** |
| Live Backend (`http://127.0.0.1:8001/api/v1`) | `/health`, `/clinic/patients`, `/crm/quick-replies` all **200 OK** |
