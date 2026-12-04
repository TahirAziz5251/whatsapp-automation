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

- [`backend/app/db/init_db.py`](file:///d:/AI-Automation/backend/app/db/init_db.py#L309-L316) & [`backend/app/models/clinic.py`](file:///d:/AI-Automation/backend/app/models/clinic.py#L47-L54):
  - Added idempotent `ALTER TABLE clinic_doctors ADD COLUMN IF NOT EXISTS` statements and SQLAlchemy ORM fields for `is_late`, `late_minutes`, `late_reason`, and `late_marked_at` (and applied to local PostgreSQL).
- [`backend/app/services/clinic_service.py`](file:///d:/AI-Automation/backend/app/services/clinic_service.py):
  - Updated `get_reception_dashboard_summary_db` (`doctors_on_duty`) to surface `is_late`, `late_minutes`, `late_reason`, and `walk_ins_paused`.
  - Added `_count_schedule_slots_in_hour` and **`get_doctors_availability_db`**:
    - Computes real per-doctor `booked_today`, remaining open slots (`free_remaining` via `_compute_slots_for_day`, or `0` while `is_on_break`), `next_free_slot`, `duty_status` (`BREAK`, `IN_CONSULTATION`, `LATE`, `AVAILABLE`, `OFF_TODAY`), `schedule_window`, and `weekly_days`.
    - Builds dynamic `weekly_matrix` (`Mon`–`Sun` for the current local week × dynamic hourly rows derived from active `clinic_doctor_schedules` and week `clinic_appointments`, excluding `CANCELLED`/`NO_SHOW`), computing exact per-cell `booked_count` vs `capacity_slots`, `load_level` (`BOOKED`, `BUSY`, `LIGHT`, `BREAK`, `OFF`), and per-doctor cell breakdown. Supports `doctor_id` filtering.
    - Grounds `kb_policy` using `_load_active_kb_docs_for_tenant` (`knowledge_documents`) and `platform_tenants.settings`.
  - Added **`flag_doctor_late_db`**: persists late state/minutes/reason, optionally enqueues consent-checked WhatsApp delay alerts (`TenantOutboxMessage` preferring `alpha-clinic`), and logs `DOCTOR_LATE_UPDATED` to `TenantAuditEvent`.
- [`backend/app/api/v1/clinic.py`](file:///d:/AI-Automation/backend/app/api/v1/clinic.py):
  - Added `DoctorLateRequest`, `GET /api/v1/clinic/doctors/availability`, and `POST /api/v1/clinic/doctors/{doctor_id}/late` (broadcasting `DOCTOR_STATUS_UPDATED` via SSE).

---

## 3. Frontend Implementation (`/reception/doctors`)

- [`frontend/src/lib/api.ts`](file:///d:/AI-Automation/frontend/src/lib/api.ts#L409-L433) & [`frontend/src/lib/sse.ts`](file:///d:/AI-Automation/frontend/src/lib/sse.ts#L56-L69): Added `clinicApi.getDoctorsAvailability`, `clinicApi.flagDoctorLate`, and `DOCTOR_STATUS_UPDATED` / `CHANNEL_UPDATED` SSE event subscriptions.
- [`frontend/src/components/reception/ReceptionShell.tsx`](file:///d:/AI-Automation/frontend/src/components/reception/ReceptionShell.tsx#L195-L210): Updated `pageTitle` for `/reception/doctors`, `/reception/patients`, `/reception/inbox`, and `/reception/follow-ups`.
- [`frontend/src/components/reception/doctors/DoctorsTypes.ts`](file:///d:/AI-Automation/frontend/src/components/reception/doctors/DoctorsTypes.ts): Shared TypeScript interfaces for cards, weekly matrix, and KB policy grounding.
- [`frontend/src/components/reception/doctors/DoctorStatusCard.tsx`](file:///d:/AI-Automation/frontend/src/components/reception/doctors/DoctorStatusCard.tsx): 3-column Stitch-exact doctor duty cards with circular initial avatar, `specialty | room`, status badge, `booked today` / `free remaining`, `Next free` time, and pill-shaped `Mark late` (`Late +XXm`) and `Request break` (`End break`) buttons.
- [`frontend/src/components/reception/doctors/WeeklyAvailabilityMatrix.tsx`](file:///d:/AI-Automation/frontend/src/components/reception/doctors/WeeklyAvailabilityMatrix.tsx): Clean color-coded `Mon`–`Sun` × dynamic hours heatmap (`Booked`, `Busy`, `Light`, `Off / break` matching uploaded Stitch export hex tokens `#005c55`, `#5FA89E`, `#C2E2DD`, `#EEF2F5`) with interactive click drill-down showing exact per-doctor slot counts (`booked_count / capacity_slots`).
- [`frontend/src/components/reception/doctors/DoctorActionModals.tsx`](file:///d:/AI-Automation/frontend/src/components/reception/doctors/DoctorActionModals.tsx): Interactive `FlagLateModal` (`15m` / `30m` / `45m`, custom reason, optional WhatsApp alert broadcast, Clear Late Flag) and `ScheduleBreakModal` (`10 min break`, `20 min break`, `Lunch (45m)`, Resume Availability).
- [`frontend/src/app/reception/doctors/page.tsx`](file:///d:/AI-Automation/frontend/src/app/reception/doctors/page.tsx): Orchestrates header status pill, doctor filter bar, responsive cards, weekly matrix, collapsible Knowledge Base OPD directory/policy reference, global search, and SSE live reload.

---

## 4. Verification Summary

| Check | Result |
| --- | --- |
| `python -m pytest tests/test_reception_v2_m1.py -v` | **11 passed, 0 failed** (`4.67s`, including `test_m8_doctors_availability_late_break_and_matrix`) |
| `npx tsc --noEmit` | **Exit code 0** |
| `NEXT_DIST_DIR=.next-verify npx next build` | **15/15 routes compiled**, `/reception/doctors` (`7.67 kB`, `97.9 kB` First Load JS) |
