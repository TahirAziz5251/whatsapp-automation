# Milestone 2 — Clarification Audit, Plan & Component Design

**Scope:** Clinical Teal Reception Shell (`Sidebar` 250px/72px + `Top Bar` 64px + `Branch Context Bar` 38px) + Main Reception Dashboard (`/reception`)  
**Stitch Reference:** [`reception_dashboard/code.html`](file:///d:/AI-Automation/docs/stitch_reception_saas_design_system/reception_dashboard/code.html), [`reception_dashboard/screen.png`](file:///d:/AI-Automation/docs/stitch_reception_saas_design_system/reception_dashboard/screen.png), [`sidebar_menu.png/screen.png`](file:///d:/AI-Automation/docs/stitch_reception_saas_design_system/sidebar_menu.png/screen.png), [`clinical_teal_reception/DESIGN.md`](file:///d:/AI-Automation/docs/stitch_reception_saas_design_system/clinical_teal_reception/DESIGN.md)

---

## 1. Milestone 2 Clarification Audit (Stitch Static Mockup -> 100% Real PostgreSQL & KB)

| Stitch Element (`reception_dashboard/` & `sidebar_menu.png`) | Static Mockup Value | Verified Real PostgreSQL / KB / SSE Binding |
| :--- | :--- | :--- |
| Brand & Clinic Name (Sidebar Header + Top Bar) | `"GlimsTech AI"` / `"Alpha Heart & Medical"` | `context.tenant.name` from `platform_tenants` (`GET /clinic/context`), monogram fallback (no expiring `lh3.googleusercontent.com` image URLs). |
| Branch Selector Pill (Sidebar + Context Bar) | `"Lahore - Main"`, `"LHR"`, `"Open"` | `context.active_branch` from `clinic_branches` (`name`, `code`, `is_open`, `status`, `hours_label`, `timezone`, `color_hex`). Switcher dropdown hidden in `mode === "single"` (`DM-05`), auto-enabled when `allowed_branches.length > 1`. |
| Sidebar Badges (`Live Queue 6`, `Appointments 4`, `WhatsApp Inbox 3`, `Follow-ups 5`) | Static integers `6, 4, 3, 5` | Live `summary.sidebar_badges` (`live_queue`, `appointments`, `whatsapp_inbox`, `follow_ups`), capped at `99+`, refreshed on every SSE event. |
| Sidebar Footer Connection & AI Status | `"WhatsApp LHR connected"`, toggle `"AI replies active"`, `"Musfiq / Receptionist"` | `active_branch.connection` (`channel_connections.status` + masked phone); read-only `"AI Active"` / `"{N} paused"` derived from DB (clinic-wide toggle reserved for Owner per `sidebar_menu.png` #6); `staff_user` from `tenant_memberships` + `platform_users` (fallback `"Front Desk"`, zero fake `"Musfiq"`). |
| Live SSE Status & Date | `"Live SSE"`, `"Auto-sync 3s"`, `"Mon 23 Nov 2026"` | `useClinicSSE` (`useRef`-stabilized `isConnected`), `context.server_time_local` formatted in branch timezone (`Asia/Karachi`), client last-synced timestamp. |
| `Doctors on Duty` Strip | 5 hardcoded doctors (`Ayesha`, `Bilal`, `Sana`, `Omar`, `Hira`) | Dynamic list from `summary.doctors_on_duty` (`clinic_doctors` + today's `clinic_doctor_schedules` + live appointment/break states). Clicking a card filters the queue table below. |
| 5 KPI Cards | `42`, `28`, `9`, `4`, `2` + `"After grace period Auto-defer"` | Real counts from `summary.kpis` (`appointments_today`, `checked_in`, `waiting_now` + longest wait, `in_consultation` + doctors/rooms, `no_shows` + `completed_today` subtext — omitting fake `"Auto-defer"` claim). |
| `Live Queue` Table (6 cols) | `A-05..C-02`, masked phones, status chips, actions | Real `clinicApi.getAppointments(tenantId, { date_scope: "today", branch_id })`: shows `queue_token`, `patient_name` + masked/full `customer_phone` + `wa.me` link, `doctor_name` + `room_number`, `slot_time` + `WALK_IN` badge, all 8 statuses cleanly styled, real actions (`1-Click Check In`, `Call Next`, `Mark Arrived`, `Defer`, `Mark No-Show`, `/ticket/...`), plus clickable `View completed ({completed_today})`. |
| `Quick check-in` Card | Static `"Recent: A-04 Khan, C-01 Bibi"` | Live search input matching `queue_token` / `appointment_number` / `patient_name` / `customer_phone`; button triggers `clinicApi.checkIn`; `Recent` chips render the actual last 2 checked-in rows today from DB (or empty-state text). |
| `Needs attention` Card | 5 static items incl. fake `"Waitlist offer pending"` | Real DB feed (`summary.needs_attention`): `HANDOFF` (`Resolve & Resume AI`), `LATE_ARRIVAL` (`Check In` / `Mark No-Show`), `DOCTOR_BREAK` (`Broadcast Delay`), `OUTBOX_FAILED` (delivery status). Zero fake waitlist offers. |
| Bottom-Right / Bottom Chart Cards | `"Peak Wait-time Prediction"` curve & `"AI Shift Assistant"` | Omitted as fictional charts; replaced cleanly with **`Clinic Policy & Knowledge Grounding`** card powered by real `context.kb_policy` (`arrival_minutes`, `cancellation_window_hours`, `emergency_number`, active `knowledge_documents` count/titles). |

---

## 2. Layered UI & Component Plan (Re-usable Across Stages 2–4 With Zero Rewrite)

1. **`frontend/src/components/AppShellWrapper.tsx`** + update **`frontend/src/app/layout.tsx`**:
   - Bypasses legacy `<Header />`, `max-w-7xl` `<main>`, and global SaaS `<footer>` when `pathname?.startsWith("/reception")`; keeps `/`, `/doctor`, `/owner`, `/ticket/[id]` untouched.
2. **`frontend/src/app/reception/layout.tsx`**:
   - Wraps `/reception/*` in `<BranchProvider>` + `<ReceptionShell>`.
3. **`frontend/src/components/reception/ReceptionShell.tsx`**:
   - Composes `<ReceptionSidebar />` (`250px` / `72px` persisted collapse state in `localStorage`, mobile slide-over drawer + bottom bar `< 768px`), `<ReceptionTopBar />` (`64px` with global search `Ctrl+K`, notifications bell badge, Live SSE indicator, staff pill), and `<BranchContextBar />` (`38px` single/multi-branch bar with branch dot/code, open status, hours/timezone, masked WhatsApp connection + `CONNECT`/`DISCONNECTED` badge).
   - Shared `sidebar_badges`, `searchQuery`, `onGlobalSearch`, and `sseConnected` live telemetry flow cleanly via context/state so `ReceptionShell` works seamlessly for `/reception` (M2), `/reception/live-queue` (M3), and Phase 2 routes (M4+) as well as Stage 2–4 multi-branch switcher rollout.
4. **Refactored [`frontend/src/app/reception/page.tsx`](file:///d:/AI-Automation/frontend/src/app/reception/page.tsx):**
   - Renders modular sections under [`frontend/src/components/reception/`](file:///d:/AI-Automation/frontend/src/components/reception):
     - `DoctorsOnDutyStrip.tsx`
     - `KpiMetricsRow.tsx`
     - `LiveQueueTableCard.tsx`
     - `QuickCheckInCard.tsx`
     - `NeedsAttentionCard.tsx`
     - `PolicyGroundingCard.tsx`
     - `WalkInModal.tsx` & `DelayBroadcastModal.tsx` (preserving existing modals' validation & UX inside the Clinical Teal visual system).
