-- Phase 7: Multi-Branch Ready Reception v2 Schema (Single-Branch Mode A Baseline)
-- Idempotent SQL safe to run as postgres superuser on platform_db.

CREATE TABLE IF NOT EXISTS clinic_branches (
    tenant_id UUID NOT NULL REFERENCES platform_tenants(id) ON DELETE CASCADE,
    id UUID NOT NULL DEFAULT gen_random_uuid(),
    code VARCHAR(16) NOT NULL,
    slug VARCHAR(64) NOT NULL,
    name VARCHAR(120) NOT NULL,
    color_token VARCHAR(32) NOT NULL DEFAULT '--gt-branch-1',
    color_hex VARCHAR(16) NOT NULL DEFAULT '#34D399',
    address TEXT,
    phone VARCHAR(50),
    timezone VARCHAR(50) NOT NULL DEFAULT 'Asia/Karachi',
    hours_label VARCHAR(100) NOT NULL DEFAULT '09:00 AM - 08:00 PM',
    is_open BOOLEAN NOT NULL DEFAULT TRUE,
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'PAUSED', 'CLOSED')),
    token_prefix VARCHAR(10) NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    PRIMARY KEY (tenant_id, id),
    CONSTRAINT uq_tenant_branch_slug UNIQUE (tenant_id, slug),
    CONSTRAINT uq_tenant_branch_code UNIQUE (tenant_id, code)
);

ALTER TABLE clinic_doctors ADD COLUMN IF NOT EXISTS is_on_break BOOLEAN DEFAULT FALSE;
ALTER TABLE clinic_doctors ADD COLUMN IF NOT EXISTS break_reason VARCHAR(255);
ALTER TABLE clinic_doctors ADD COLUMN IF NOT EXISTS walk_ins_paused BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE clinic_doctors ADD COLUMN IF NOT EXISTS break_started_at TIMESTAMPTZ;
ALTER TABLE clinic_appointments ADD COLUMN IF NOT EXISTS priority VARCHAR(16) NOT NULL DEFAULT 'NORMAL';
DO $$
BEGIN
    ALTER TABLE clinic_appointments DROP CONSTRAINT IF EXISTS clinic_appointments_priority_check;
    ALTER TABLE clinic_appointments ADD CONSTRAINT clinic_appointments_priority_check
        CHECK (priority IN ('NORMAL', 'STAT'));
EXCEPTION
    WHEN OTHERS THEN NULL;
END $$;
ALTER TABLE clinic_appointments ADD COLUMN IF NOT EXISTS reminder_24h_sent BOOLEAN DEFAULT FALSE;
ALTER TABLE clinic_appointments ADD COLUMN IF NOT EXISTS reminder_24h_sent_at TIMESTAMPTZ;
ALTER TABLE clinic_appointments ADD COLUMN IF NOT EXISTS reminder_2h_sent BOOLEAN DEFAULT FALSE;
ALTER TABLE clinic_appointments ADD COLUMN IF NOT EXISTS reminder_2h_sent_at TIMESTAMPTZ;
ALTER TABLE clinic_appointments ADD COLUMN IF NOT EXISTS reminder_30m_sent BOOLEAN DEFAULT FALSE;
ALTER TABLE clinic_appointments ADD COLUMN IF NOT EXISTS reminder_30m_sent_at TIMESTAMPTZ;
ALTER TABLE clinic_appointments ADD COLUMN IF NOT EXISTS consultation_started_at TIMESTAMPTZ;
ALTER TABLE clinic_appointments ADD COLUMN IF NOT EXISTS consultation_ended_at TIMESTAMPTZ;
ALTER TABLE clinic_appointments ADD COLUMN IF NOT EXISTS consultation_duration_seconds INT;
ALTER TABLE clinic_appointments ADD COLUMN IF NOT EXISTS follow_up_task VARCHAR(255);

DO $$
BEGIN
    ALTER TABLE clinic_appointments DROP CONSTRAINT IF EXISTS clinic_appointments_status_check;
    ALTER TABLE clinic_appointments ADD CONSTRAINT clinic_appointments_status_check
        CHECK (status IN ('BOOKED', 'CONFIRMED', 'CHECKED_IN', 'CALLED', 'IN_CONSULTATION', 'COMPLETED', 'CANCELLED', 'NO_SHOW'));
EXCEPTION
    WHEN OTHERS THEN NULL;
END $$;

ALTER TABLE channel_connections ADD COLUMN IF NOT EXISTS branch_id UUID;
ALTER TABLE clinic_doctors ADD COLUMN IF NOT EXISTS branch_id UUID;
ALTER TABLE clinic_doctor_schedules ADD COLUMN IF NOT EXISTS branch_id UUID;
ALTER TABLE clinic_appointments ADD COLUMN IF NOT EXISTS branch_id UUID;
ALTER TABLE clinic_live_queues ADD COLUMN IF NOT EXISTS branch_id UUID;
ALTER TABLE tenant_conversations ADD COLUMN IF NOT EXISTS branch_id UUID;

INSERT INTO clinic_branches (tenant_id, id, code, slug, name, color_token, color_hex, address, phone, timezone, hours_label, is_open, is_default, status)
VALUES
('11111111-1111-1111-1111-111111111111', 'bbbb0000-1111-0000-0000-000000000001', 'LHR', 'lahore-main', 'Main Branch', '--gt-branch-1', '#34D399', 'Plot 45-B, Main Boulevard, Gulberg III, Lahore', '042-35780000', 'Asia/Karachi', '09:00 AM - 08:00 PM', TRUE, TRUE, 'ACTIVE'),
('33333333-3333-3333-3333-333333333333', 'bbbb0000-3333-0000-0000-000000000001', 'KHI', 'karachi-main', 'Main Branch', '--gt-branch-1', '#34D399', 'Suite 4, Block 5, Clifton, Karachi', '021-35870000', 'Asia/Karachi', '10:00 AM - 09:00 PM', TRUE, TRUE, 'ACTIVE'),
('44444444-4444-4444-4444-444444444444', 'bbbb0000-4444-0000-0000-000000000001', 'ISB', 'islamabad-main', 'Main Branch', '--gt-branch-1', '#34D399', 'Fazl-e-Haq Road, Blue Area, Islamabad', '051-2800000', 'Asia/Karachi', '09:00 AM - 09:00 PM', TRUE, TRUE, 'ACTIVE')
ON CONFLICT (tenant_id, slug) DO UPDATE SET
    name = EXCLUDED.name,
    address = EXCLUDED.address,
    phone = EXCLUDED.phone,
    hours_label = EXCLUDED.hours_label,
    updated_at = NOW();

UPDATE channel_connections cc
SET branch_id = b.id
FROM clinic_branches b
WHERE cc.tenant_id = b.tenant_id AND b.is_default = TRUE AND cc.branch_id IS NULL;

UPDATE clinic_doctors d
SET branch_id = b.id
FROM clinic_branches b
WHERE d.tenant_id = b.tenant_id AND b.is_default = TRUE AND d.branch_id IS NULL;

UPDATE clinic_doctor_schedules s
SET branch_id = b.id
FROM clinic_branches b
WHERE s.tenant_id = b.tenant_id AND b.is_default = TRUE AND s.branch_id IS NULL;

UPDATE clinic_appointments a
SET branch_id = b.id
FROM clinic_branches b
WHERE a.tenant_id = b.tenant_id AND b.is_default = TRUE AND a.branch_id IS NULL;

UPDATE clinic_live_queues q
SET branch_id = b.id
FROM clinic_branches b
WHERE q.tenant_id = b.tenant_id AND b.is_default = TRUE AND q.branch_id IS NULL;

UPDATE tenant_conversations c
SET branch_id = b.id
FROM clinic_branches b
WHERE c.tenant_id = b.tenant_id AND b.is_default = TRUE AND c.branch_id IS NULL;

ALTER TABLE clinic_branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE clinic_branches FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_clinic_branches ON clinic_branches;
CREATE POLICY tenant_isolation_clinic_branches ON clinic_branches
    FOR ALL
    USING (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid)
    WITH CHECK (tenant_id = (NULLIF(current_setting('app.current_tenant_id', true), ''))::uuid);

GRANT USAGE ON SCHEMA public TO bizflow_runtime;
GRANT ALL ON ALL TABLES IN SCHEMA public TO bizflow_runtime;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO bizflow_runtime;
