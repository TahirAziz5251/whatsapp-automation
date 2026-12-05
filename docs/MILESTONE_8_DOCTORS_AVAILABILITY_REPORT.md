# Milestone 8 — Doctors & Availability (`/reception/doctors`) Report

**Date:** 2026-12-04  
**Scope:** Full `AUDIT -> PLAN -> DESIGN -> IMPLEMENT -> TEST -> VERIFY -> DOCUMENT` delivery for [`/reception/doctors`](file:///d:/AI-Automation/frontend/src/app/reception/doctors/page.tsx) matching [`doctors.png`](file:///d:/AI-Automation/docs/stitch_reception_saas_design_system/doctors.png) and [`doctors_and_availability/code.html`](file:///d:/AI-Automation/docs/stitch_reception_saas_design_system/doctors_and_availability/code.html) with 100% live PostgreSQL, Knowledge Base, and SSE integration (zero dummy or hardcoded metrics).

---

## 1. Audit Summary (Schema & Existing Capabilities)

- **UI Route Audit:** `/reception/doctors` previously fell through to [`frontend/src/app/reception/[module]/page.tsx`](file:///d:/AI-Automation/frontend/src/app/reception/[module]/page.tsx), and [`ReceptionShell.tsx`](file:///d:/AI-Automation/frontend/src/components/reception/ReceptionShell.tsx) lacked dedicated `pageTitle` mappings for `/reception/doctors`, `/reception/patients`, `/reception/inbox`, and `/reception/follow-ups`.
- **Database Schedule Audit (`11111111-1111-1111-1111-111111111111`):**
  - `Dr. Tariq Mahmood` (`Cardiology`, `Room 101`, Fee `PKR 2,500`): `Monday–Friday`, `10:00 AM – 02:00 PM` (15 min slots, max 25)
  - `Dr. Ayesha Malik` (`General Medicine`, `Room 102`, Fee `PKR 1,800`): `Monday, Wednesday, Friday`, `04:00 PM – 08:00 PM` (15 min slots, max 30)
  - `Dr. Bilal Asghar` (`Pediatrics`, `Room 103`, Fee `PKR 2,000`): `Monday`, `06:00 PM – 09:00 PM` (15 min slots, max 20)
  - Active `knowledge_documents` row (`id=1`): `"OPD Clinic Timings & Specialty Directory"` (`POLICY`) plus `platform_tenants.settings` (`arrival_minutes`, `cancellation_window_hours`).
- **Schema Gap Closed:** `clinic_doctors` already persisted `is_on_break`, `break_reason`, `break_started_at`, and `walk_ins_paused`, but lacked persistent `is_late`, `late_minutes`, `late_reason`, and `late_marked_at` columns for flagging/clearing doctor delays cleanly.

---

## 2. Backend Changes (`Dynamic DB + KB + SSE + Audit`)

- [`backend/app/db/init_db.py`](file:///d:/AI-Automation/backend/app/db/init_db.py#L308-L335), [`backend/app/models/clinic.py`](file:///d:/AI-Automation/backend/app/models/clinic.py#L35-L53), [`backend/app/main.py`](file:///d:/AI-Automation/backend/app/main.py#L44-L58), & [`docker-compose.coolify.yml`](file:///d:/AI-Automation/docker-compose.coolify.yml#L328-L335):
  - Wrapped `INIT_SQL` `ALTER TABLE` blocks safely inside `EXCEPTION WHEN insufficient_privilege` and isolated `sync_knowledge_base_embeddings` into its own transaction so non-owner runtime DB users (`bizflow_runtime` on Coolify) never roll back startup bootstrap.
  - Added superuser `wa-db-init` `ALTER TABLE clinic_doctors` columns (`walk_ins_paused`, `break_started_at`, `is_late`, `late_minutes`, `late_reason`, `late_marked_at`) in `docker-compose.coolify.yml`, while removing `is_late*` direct ORM mappings from `ClinicDoctor` so `db.query(ClinicDoctor)` never crashes with `UndefinedColumn` on pre-migrated databases.
  - Added `@app.exception_handler(Exception)` in `backend/app/main.py` so unexpected server errors stay inside `CORSMiddleware` instead of triggering opaque browser `Failed to fetch` errors.
- [`backend/app/services/clinic_service.py`](file:///d:/AI-Automation/backend/app/services/clinic_service.py):
  - Added `_get_doctors_late_state_map` (reads today's latest `DOCTOR_LATE_UPDATED` audit entry per doctor in tenant local time, paired with conditional column sync in `flag_doctor_late_db` when `clinic_doctors.is_late` exists).
  - Updated `get_reception_dashboard_summary_db` (`doctors_on_duty` + `sidebar_badges` + `needs_attention`) to expose `is_late`, `late_minutes`, `late_reason`, `walk_ins_paused`, live `doctors_active` / `doctors_total` / `doctors_alerts` sidebar counts, and `DOCTOR_LATE` alerts.
  - Added `_count_schedule_slots_in_hour` and **`get_doctors_availability_db`**:
    - Computes real per-doctor `booked_today`, remaining open slots (`free_remaining` via `_compute_slots_for_day`, or `0` while `is_on_break`), `next_free_slot`, cross-week `next_scheduled_day` / `next_scheduled_slot` (so off-days like weekends show exact next open shift), `duty_status` (`BREAK`, `IN_CONSULTATION`, `LATE`, `AVAILABLE`, `OFF_TODAY`), `schedule_window`, and `weekly_days`.
    - Builds contiguous dynamic `weekly_matrix` (`Mon`–`Sun` for the current local week × contiguous hourly rows derived from active `clinic_doctor_schedules` and week `clinic_appointments`, excluding `CANCELLED`/`NO_SHOW`), computing exact per-cell `booked_count` vs `capacity_slots`, `outside_schedule` walk-in flag, `load_level` (`BOOKED`, `BUSY`, `LIGHT`, `BREAK`, `OFF`), and per-doctor cell breakdown. Supports `doctor_id` filtering.
    - Grounds `kb_policy` and per-doctor `kb_grounded` / `kb_matched_docs` strictly from `_load_active_kb_docs_for_tenant` (`knowledge_documents`) and `platform_tenants.settings`; returns `[]` for `weekly_matrix.rows` when no schedules/appointments exist (zero static dummy rows or fallback branch/hours/reason strings).
  - Added **`flag_doctor_late_db`**: persists late state/minutes/reason, optionally enqueues consent-checked WhatsApp delay alerts (`TenantOutboxMessage` preferring `alpha-clinic`), and logs `DOCTOR_LATE_UPDATED` to `TenantAuditEvent`.
- [`backend/app/api/v1/clinic.py`](file:///d:/AI-Automation/backend/app/api/v1/clinic.py):
  - Added `DoctorLateRequest`, `GET /api/v1/clinic/doctors/availability`, and `POST /api/v1/clinic/doctors/{doctor_id}/late` (broadcasting `DOCTOR_STATUS_UPDATED` via SSE).

---

## 3. Frontend Implementation (`/reception/doctors`)

- [`frontend/src/lib/api.ts`](file:///d:/AI-Automation/frontend/src/lib/api.ts#L409-L433) & [`frontend/src/lib/sse.ts`](file:///d:/AI-Automation/frontend/src/lib/sse.ts#L56-L69): Added `clinicApi.getDoctorsAvailability`, `clinicApi.flagDoctorLate`, and `DOCTOR_STATUS_UPDATED` / `CHANNEL_UPDATED` SSE event subscriptions.
- [`frontend/src/context/BranchContext.tsx`](file:///d:/AI-Automation/frontend/src/context/BranchContext.tsx) & [`frontend/src/components/reception/NeedsAttentionCard.tsx`](file:///d:/AI-Automation/frontend/src/components/reception/NeedsAttentionCard.tsx): Switched `refreshAll` to `Promise.allSettled` so valid `/clinic/context` (`alpha-clinic CONNECTED`) never falls back to `"WhatsApp channel not linked"` if a companion endpoint errors; added `doctors_active`, `doctors_total`, `doctors_alerts` sidebar badges and `DOCTOR_LATE` direct action link to `/reception/doctors`.
- [`frontend/src/components/reception/ReceptionShell.tsx`](file:///d:/AI-Automation/frontend/src/components/reception/ReceptionShell.tsx#L195-L210): Updated `pageTitle` for `/reception/doctors` (`Doctors & Availability`), `/reception/patients`, `/reception/inbox`, and `/reception/follow-ups`, and surfaced amber alert badge on `Doctors & Availability` only when `doctors_alerts > 0` (matching uploaded `stitch_reception_saas_design_system_Doctor&Availability.zip`).
- [`frontend/src/components/reception/doctors/DoctorsTypes.ts`](file:///d:/AI-Automation/frontend/src/components/reception/doctors/DoctorsTypes.ts): Shared TypeScript interfaces for cards, weekly matrix, and KB policy grounding.
- [`frontend/src/components/reception/doctors/DoctorStatusCard.tsx`](file:///d:/AI-Automation/frontend/src/components/reception/doctors/DoctorStatusCard.tsx): Matched uploaded `Doctor&Availability` `code.html`/`screen.png` (rounded-xl avatar + status dot, top-right pill with icon, gray `Today's load`/`Remaining` KPI box, teal `Next available slot` pill with weekend lookahead, fee, and `Mark late`/`Request break` action buttons).
- [`frontend/src/components/reception/doctors/WeeklyAvailabilityMatrix.tsx`](file:///d:/AI-Automation/frontend/src/components/reception/doctors/WeeklyAvailabilityMatrix.tsx): Matched uploaded `Doctor&Availability` `code.html`/`screen.png` (`Weekly availability`, `READ-ONLY FOR RECEPTION`, labeled `Booked`/`Busy`/`Light`/`Off`/`Break`/`Walk-in` cells with `#005c55`/`#3b6564`/`#bbe8e6`/`#dee3e3`, synced click drill-down, bottom legend).
- [`frontend/src/components/reception/doctors/DoctorActionModals.tsx`](file:///d:/AI-Automation/frontend/src/components/reception/doctors/DoctorActionModals.tsx): Interactive `FlagLateModal` (`15m` / `30m` / `45m`, custom reason, optional WhatsApp alert broadcast, Clear Late Flag) and `ScheduleBreakModal` (`10 min break`, `20 min break`, `Lunch (45m)`, Resume Availability).
- [`frontend/src/app/reception/doctors/page.tsx`](file:///d:/AI-Automation/frontend/src/app/reception/doctors/page.tsx): Orchestrates header status pill, doctor filter bar, responsive cards, weekly matrix, collapsible Knowledge Base OPD directory/policy reference, global search, and SSE live reload.

---

## 4. Verification Summary

| Check | Result |
| --- | --- |
| `python -m pytest backend/tests/test_reception_v2_m1.py -v` | **11 passed, 0 failed** (`8.50s`, including `test_m8_doctors_availability_late_break_and_matrix` with `kb_grounded` check) |
| `npx --prefix frontend tsc --noEmit -p frontend/tsconfig.json` | **Exit code 0** |
| `NEXT_DIST_DIR=.next-verify npx --prefix frontend next build frontend` | **15/15 routes compiled**, `/reception/doctors` (`8.95 kB`, `99.2 kB` First Load JS) |
