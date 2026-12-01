# Milestone 7 — Follow-ups (`/reception/follow-ups`) & Header Cleanup Report

**Date:** 2026-12-01  
**Scope:** Full `AUDIT -> PLAN -> DESIGN -> IMPLEMENT -> TEST -> VERIFY -> DOCUMENT` delivery for `/reception/follow-ups`, dynamic PostgreSQL + Knowledge Base + SSE integration, sidebar badge reconciliation, and removal of `• Real-time PostgreSQL & SSE sync` from the reception shell header.

---

## 1. Header Cleanup
- Updated [`frontend/src/components/reception/ReceptionShell.tsx`](file:///d:/AI-Automation/frontend/src/components/reception/ReceptionShell.tsx#L538-L540) to display `{tenantName}` cleanly in the top header without `• Real-time PostgreSQL & SSE sync`.

---

## 2. Backend Follow-ups Engine (`100% Dynamic DB + Knowledge Base + Audit`)

### Modified Files
- [`backend/app/services/clinic_service.py`](file:///d:/AI-Automation/backend/app/services/clinic_service.py)
  - **`_build_followup_items` & `list_followups_db`**: Aggregates 4 real PostgreSQL follow-up queues without hallucinated entries:
    1. **`TASK` (Post-visit tasks)**: `clinic_appointments.follow_up_task` assigned by doctors or front desk.
    2. **`NO_SHOW` (No-show recalls)**: Missed appointments in the last 14 days without a newer booked/completed appointment.
    3. **`REMINDER` (Reminders due)**: Today/tomorrow `BOOKED`/`CONFIRMED` appointments with `reminder_24h_sent = False`.
    4. **`FAILED_ALERT` (Failed WhatsApp alerts)**: `tenant_outbox_messages` with `status = 'FAILED'` over the last 7 days.
  - **`_count_active_followups_for_badge`**: Reconciled `get_reception_dashboard_summary_db`'s `sidebar_badges.follow_ups` so the sidebar badge reflects the exact pending + contacted count (excluding `COMPLETED` and `DISMISSED`).
  - **`_build_followup_kb_templates`**: Generates WhatsApp outreach templates from `platform_tenants.settings` (`arrival_minutes`, `cancellation_window_hours`), `clinic_branches` (hours, address), and active `knowledge_documents`.
  - **`update_followup_status_db`**: Stores resolution state (`PENDING`, `CONTACTED`, `COMPLETED`, `DISMISSED`) in `platform_contacts.metadata_["followup_resolutions"]` (`flag_modified`), re-queues failed outbox alerts on `PENDING`, and records `FOLLOW_UP_STATUS_UPDATED` / `OUTBOX_RETRY_QUEUED` audit logs.
  - **`send_followup_whatsapp_db`**: Enforces WhatsApp consent (blocks `OPTED_OUT`), enqueues `TenantOutboxMessage`, syncs `HUMAN_STAFF` message to `TenantConversation` so `/reception/inbox` updates cleanly, sets `reminder_24h_sent` on due reminders, and audits `FOLLOW_UP_OUTREACH_SENT`.
  - **`create_followup_task_for_contact_db`**: Attaches non-clinical front-desk follow-up tasks onto a patient's appointment and logs `FOLLOW_UP_TASK_ASSIGNED`.
- [`backend/app/api/v1/clinic.py`](file:///d:/AI-Automation/backend/app/api/v1/clinic.py)
  - Added `GET /api/v1/clinic/follow-ups`, `POST /api/v1/clinic/follow-ups`, `POST /api/v1/clinic/follow-ups/{item_id}/status`, and `POST /api/v1/clinic/follow-ups/{item_id}/send-whatsapp` with `FOLLOWUP_UPDATED` and `INBOX_UPDATED` SSE broadcasts.

---

## 3. Frontend Follow-ups Workspace (`/reception/follow-ups`)

### New & Updated Files
- [`frontend/src/components/reception/followups/FollowUpTypes.ts`](file:///d:/AI-Automation/frontend/src/components/reception/followups/FollowUpTypes.ts)
- [`frontend/src/components/reception/followups/FollowUpListTable.tsx`](file:///d:/AI-Automation/frontend/src/components/reception/followups/FollowUpListTable.tsx): List view with patient masked phone/ID, branch chip in all-branches mode, category badge (`Post-visit task`, `No-show recall`, `Reminder due`, `Alert failed`), task/reason summary, due date/doctor, and status pill.
- [`frontend/src/components/reception/followups/FollowUpDetailDrawer.tsx`](file:///d:/AI-Automation/frontend/src/components/reception/followups/FollowUpDetailDrawer.tsx): Sticky front-desk workspace drawer with audited `(reveal, logged)` phone reveal, KB template chips, opt-out guard, WhatsApp outreach sender, `Book visit` (reusable [`NewAppointmentModal`](file:///d:/AI-Automation/frontend/src/components/reception/appointments/NewAppointmentModal.tsx)), `Open inbox`, `Retry failed WhatsApp alert`, and `Mark done` / `Dismiss` / `Reopen`.
- [`frontend/src/components/reception/followups/AddFollowUpModal.tsx`](file:///d:/AI-Automation/frontend/src/components/reception/followups/AddFollowUpModal.tsx): Modal to attach new non-clinical follow-up tasks to patients with visit records.
- [`frontend/src/app/reception/follow-ups/page.tsx`](file:///d:/AI-Automation/frontend/src/app/reception/follow-ups/page.tsx): Coordinates live KPIs (`Post-Visit Tasks`, `No-Show Recalls`, `Reminders Due`, `Failed Alerts`), filters (`All Open`, `Post-visit`, `No-shows`, `Reminders`, `Failed`, `Completed`), search, and live SSE synchronization (`FOLLOWUP_UPDATED`, `FOLLOW_UP_TASK_ASSIGNED`, `BOOKING_CREATED`, `QUEUE_UPDATED`).
- [`frontend/src/lib/api.ts`](file:///d:/AI-Automation/frontend/src/lib/api.ts) & [`frontend/src/lib/sse.ts`](file:///d:/AI-Automation/frontend/src/lib/sse.ts): Typed Follow-ups API methods and `FOLLOWUP_UPDATED` SSE event subscription.

---

## 4. Verification Summary

| Check | Result |
| --- | --- |
| `python -m pytest tests/test_reception_v2_m1.py -k test_m7_followups -v` | **1 passed** (`test_m7_followups_tasks_noshows_whatsapp_outreach_and_badge_sync`) |
| `python -m pytest tests/test_reception_v2_m1.py tests/test_crm_and_realtime.py tests/test_patient_whatsapp_unit.py -v` | **45 passed, 1 failed** (`test_clinic_context`..`test_m7_followups` 9/9 passed; `test_patient_whatsapp_unit.py` 26/26 passed; legacy `test_clinic_doctor_queue_lifecycle` failed with `ALREADY_CALLED` due to pre-existing active `CALLED` row `APT-W-202612-23725` / `W-M11` on `2026-12-01` in live DB) |
| `npx tsc --noEmit` | **Exit code 0** |
| `NEXT_DIST_DIR=.next-verify npx next build` | **14/14 routes built**, `/reception/follow-ups` (`8.2 kB`) cleanly generated |
| Live Frontend (`http://127.0.0.1:3000`) | All 7 routes (`/reception`, `/live-queue`, `/appointments`, `/walk-ins`, `/patients`, `/inbox`, `/follow-ups`) returned **HTTP 200** with header SSE string removed |
| Live Backend (`http://127.0.0.1:8001/api/v1`) | `/health` (`200`, `93B`), `/clinic/follow-ups` (`200`, `14404B`), `/clinic/dashboard-summary` (`200`, `4060B`) |
