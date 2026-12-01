# Milestone 5B — WhatsApp Inbox (`/reception/inbox`) & Frontend Dev Fix Report

**Date:** 2026-12-01  
**Scope:** Root-cause fix for `localhost:3000` blank/500 screen + End-to-end Milestone 5B (`/reception/inbox`) implementation, PostgreSQL/KB grounding, real-time SSE sync, tests, build verification, and documentation.

---

## 1. Root Cause & Fix for Blank Page (`http://localhost:3000/reception` & `/reception/live-queue`)

- **Observed Symptom:** `http://localhost:3000/reception` and `http://localhost:3000/reception/live-queue` rendered blank (`HTTP 500`, `body{display:none}`, `/_next/static/chunks/fallback/webpack.js`), then stalled.
- **Root Cause:** Running production `npx next build` inside `frontend/` earlier overwrote the shared `.next/` directory (`BUILD_ID`, `server/`, `static/`) while the local `next dev -p 3000` server (`pnpm run dev`) was actively serving dev manifests from `.next/`.
- **Permanent Fix Implemented:**
  - Updated [`frontend/next.config.js`](file:///d:/AI-Automation/frontend/next.config.js) with `distDir: process.env.NEXT_DIST_DIR || ".next"` so verification builds use an isolated directory (`NEXT_DIST_DIR=.next-verify`) without touching the active dev server's `.next/` cache.
  - Stopped the wedged Node dev process, cleared the corrupted `.next/` cache, and restarted `pnpm run dev` on port `3000` outside the sandbox (`http://localhost:3000/reception`, `/reception/live-queue`, and `/reception/inbox` verified at `HTTP 200`).

---

## 2. Backend Upgrades (100% PostgreSQL + Knowledge Base + SSE)

### Modified Files
- [`backend/app/services/crm_service.py`](file:///d:/AI-Automation/backend/app/services/crm_service.py)
  - **`list_conversations_db`**: Added `branch_id`, `filter_mode` (`all` / `human` / `mine` / `unassigned`), and `staff_user_id` filters; computes real `pending_customer_count` from trailing consecutive `CUSTOMER` messages, `masked_phone`, `assigned_user_name` from `PlatformUser`, and `has_late_appointment` / `next_appointment_summary` from `clinic_appointments` + `clinic_doctors` + tenant `arrival_minutes`.
  - **`get_conversation_thread_db`**: Added `window_24h` (`window_open`, `last_customer_message_at`, `window_expires_at`, `seconds_remaining`), live `patient_context` (`next_appointment`, `last_visit`, `consent_whatsapp`, `internal_notes`, `clinical_notes_hidden`), and masked phone formatting.
  - **`update_contact_crm_db`**: Fixed SQLAlchemy JSONB persistence (`dict(contact.metadata_ or {})` + `flag_modified(contact, "metadata_")`) and added `internal_note` append support for front-desk non-clinical desk notes with `CONTACT_INTERNAL_NOTE_ADDED` audit logging.
  - **`list_clinic_staff_db`**: Queries active `TenantMembership` + `PlatformUser` rows for the active tenant.
  - **`assign_conversation_db`**: Validates tenant membership, updates `TenantConversation.assigned_user_id`, and logs `CONVERSATION_ASSIGNED` in `tenant_audit_events`.
  - **`get_inbox_quick_replies_db`**: Builds dynamic WhatsApp quick-reply templates strictly from `platform_tenants.settings` (`arrival_minutes`), `clinic_branches` (hours & address), `clinic_doctors` (live break/room/fee), and active `knowledge_documents` via `_load_active_kb_docs_for_tenant`.
- [`backend/app/api/v1/crm.py`](file:///d:/AI-Automation/backend/app/api/v1/crm.py)
  - Added `GET /api/v1/crm/staff`, `GET /api/v1/crm/quick-replies`, and `POST /api/v1/crm/conversations/{conversation_id}/assign`.
  - Extended `GET /api/v1/crm/conversations` (`filter_mode`, `branch_id`, `staff_user_id`) and `PATCH /api/v1/crm/contacts/{contact_id}` (`internal_note`).
  - Converted `pause-ai`, `resume-ai`, `assign`, and `messages` routes to `async def` and broadcast real-time `INBOX_UPDATED` events via `broadcaster`.
- [`backend/app/api/v1/webhook.py`](file:///d:/AI-Automation/backend/app/api/v1/webhook.py)
  - Broadcasts `INBOX_UPDATED` SSE events both when inbound WhatsApp messages arrive on AI-paused threads and when normal AI turns commit.
- [`backend/app/services/clinic_service.py`](file:///d:/AI-Automation/backend/app/services/clinic_service.py)
  - Included real `staff_user.id` in `get_clinic_context_db` when a `TenantMembership` + `PlatformUser` record exists.

---

## 3. Frontend Three-Pane WhatsApp Inbox (`/reception/inbox`)

### New & Updated Files
- [`frontend/src/lib/sse.ts`](file:///d:/AI-Automation/frontend/src/lib/sse.ts): Subscribed to `INBOX_UPDATED` alongside clinic queue events.
- [`frontend/src/lib/api.ts`](file:///d:/AI-Automation/frontend/src/lib/api.ts): Expanded `crmApi` (`getConversations`, `getThread`, `pauseAi`, `resumeAi`, `sendMessage`, `assignConversation`, `updateContact`, `getStaff`, `getQuickReplies`) and added optional `staff_user.id` on `ClinicContextResponse`.
- [`frontend/src/components/reception/appointments/NewAppointmentModal.tsx`](file:///d:/AI-Automation/frontend/src/components/reception/appointments/NewAppointmentModal.tsx): Added optional `defaultPatientName`, `defaultPatientPhone`, and `defaultSymptoms` prefill props for booking straight from a WhatsApp thread.
- [`frontend/src/components/reception/inbox/InboxTypes.ts`](file:///d:/AI-Automation/frontend/src/components/reception/inbox/InboxTypes.ts)
- [`frontend/src/components/reception/inbox/ConversationListPane.tsx`](file:///d:/AI-Automation/frontend/src/components/reception/inbox/ConversationListPane.tsx): Left pane with search, `All` / `Human` / `Mine` / `Unassigned` filter tabs, live `Human` count, trailing customer message count pills, and `Human` / `Late` / `AI` / `Unassigned` status badges.
- [`frontend/src/components/reception/inbox/ChatThreadPane.tsx`](file:///d:/AI-Automation/frontend/src/components/reception/inbox/ChatThreadPane.tsx): Center pane with `Pause AI` / `Resume AI` takeover controls, amber paused banner, chronological bubbles (`CUSTOMER`, `AI_AGENT`, `HUMAN_STAFF`, `SYSTEM`), DB/KB-backed Quick Replies strip, real 24h WhatsApp customer-service window status, and manual reply composer.
- [`frontend/src/components/reception/inbox/PatientContextPane.tsx`](file:///d:/AI-Automation/frontend/src/components/reception/inbox/PatientContextPane.tsx): Right pane displaying live next appointment, doctor/room, booking ID/token, WhatsApp opt-in consent, last visit, assigned colleague, reusable Milestone 4 `Reschedule` and `Book new appointment` modals, `Assign to colleague`, `Add note (internal)`, and explicit `"Reception cannot see clinical notes."` compliance footer.
- [`frontend/src/app/reception/inbox/page.tsx`](file:///d:/AI-Automation/frontend/src/app/reception/inbox/page.tsx): Orchestrates 3-pane state, `?conversationId=` / `?phone=` deep links, `BranchContext`, and live SSE refresh.

---

## 4. Verification Summary

| Check | Scope | Result |
| --- | --- | --- |
| `python -m pytest tests/test_reception_v2_m1.py tests/test_crm_and_realtime.py tests/test_patient_whatsapp_unit.py -v` | M1–M5B + unit safety suite | **44 passed** (`test_m5b_inbox_filters_quick_replies_assign_and_internal_notes` added & passing) |
| `npx tsc --noEmit` | Full Next.js TypeScript typecheck | **Exit code 0** |
| `NEXT_DIST_DIR=.next-verify npx next build` | Production build without disturbing dev `.next` | **12/12 routes built**, `/reception/inbox` rendered cleanly |
| Live Local Frontend (`http://localhost:3000`) | `/reception`, `/reception/live-queue`, `/reception/inbox` | All returned **HTTP 200** |
| Live Local Backend (`http://127.0.0.1:8001/api/v1`) | `/clinic/context`, `/crm/quick-replies`, `/crm/staff`, `/crm/conversations` | All returned **HTTP 200** |
