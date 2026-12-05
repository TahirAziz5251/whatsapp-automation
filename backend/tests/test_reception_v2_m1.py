import uuid
import pytest
from starlette.testclient import TestClient
from sqlalchemy import text

from app.main import app
from app.core.database import SessionLocal
from app.models.clinic import ClinicAppointment, ClinicLiveQueue
from app.models.contact import PlatformContact
from app.models.communication import TenantOutboxMessage, TenantAuditEvent

ALPHA_TENANT_ID = "11111111-1111-1111-1111-111111111111"
CITY_DENTAL_TENANT_ID = "33333333-3333-3333-3333-333333333333"


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def _cleanup_phone_records(tenant_id: str, phone_digits: str):
    db = SessionLocal()
    try:
        db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
        tid = uuid.UUID(tenant_id)
        contacts = db.query(PlatformContact).filter(
            PlatformContact.tenant_id == tid,
            PlatformContact.customer_phone == phone_digits,
        ).all()
        contact_ids = [c.id for c in contacts]
        if contact_ids:
            apts = db.query(ClinicAppointment).filter(
                ClinicAppointment.tenant_id == tid,
                ClinicAppointment.contact_id.in_(contact_ids),
            ).all()
            apt_ids = [a.id for a in apts]
            if apt_ids:
                db.query(ClinicLiveQueue).filter(
                    ClinicLiveQueue.tenant_id == tid,
                    ClinicLiveQueue.current_serving_appointment_id.in_(apt_ids),
                ).update({"current_serving_appointment_id": None}, synchronize_session=False)
                db.query(ClinicAppointment).filter(
                    ClinicAppointment.tenant_id == tid,
                    ClinicAppointment.id.in_(apt_ids),
                ).delete(synchronize_session=False)
            db.query(PlatformContact).filter(
                PlatformContact.tenant_id == tid,
                PlatformContact.id.in_(contact_ids),
            ).delete(synchronize_session=False)
        db.query(TenantOutboxMessage).filter(
            TenantOutboxMessage.tenant_id == tid,
            TenantOutboxMessage.recipient_phone == phone_digits,
        ).delete(synchronize_session=False)
        db.commit()
    finally:
        db.close()


def test_clinic_context_single_branch_and_kb(client):
    res = client.get("/api/v1/clinic/context", headers={"X-Tenant-ID": ALPHA_TENANT_ID})
    assert res.status_code == 200
    data = res.json()

    assert data["tenant"]["id"] == ALPHA_TENANT_ID
    assert data["tenant"]["name"] == "Alpha Heart & Medical Centre"
    assert data["mode"] == "single"
    assert data["features"]["multi_branch_ui"] is False
    assert data["active_branch"]["code"] == "LHR"
    assert data["active_branch"]["name"] == "Main Branch"
    assert data["active_branch"]["connection"]["status"] == "CONNECTED"
    assert data["active_branch"]["connection"]["display_phone_number"].startswith("+")
    assert len(data["active_branch"]["connection"]["masked_phone"]) > 5
    assert "kb_policy" in data
    assert isinstance(data["kb_policy"]["arrival_minutes"], int)
    assert isinstance(data["kb_policy"]["documents"], list)
    assert "staff_user" in data
    assert data["staff_user"]["full_name"] and data["staff_user"]["role"]


def test_clinic_context_cross_tenant_isolation(client):
    res = client.get("/api/v1/clinic/context", headers={"X-Tenant-ID": CITY_DENTAL_TENANT_ID})
    assert res.status_code == 200
    data = res.json()
    assert data["tenant"]["id"] == CITY_DENTAL_TENANT_ID
    assert data["active_branch"]["code"] == "KHI"
    assert data["active_branch"]["name"] == "Main Branch"


def test_appointments_include_phone_and_metadata(client):
    test_phone = "923009998811"
    _cleanup_phone_records(ALPHA_TENANT_ID, test_phone)
    try:
        docs = client.get("/api/v1/clinic/doctors", headers={"X-Tenant-ID": ALPHA_TENANT_ID}).json()
        doc_id = docs[0]["id"]

        w_res = client.post(
            "/api/v1/clinic/walk-in",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={
                "patient_name": "M1 Verify Walkin",
                "patient_phone": test_phone,
                "doctor_id": doc_id,
                "symptoms": "Checkup M1",
            },
        )
        assert w_res.status_code == 200

        apts_res = client.get(
            "/api/v1/clinic/appointments",
            params={"date_scope": "today"},
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
        )
        assert apts_res.status_code == 200
        rows = apts_res.json()
        matched = [r for r in rows if r["customer_phone"] == test_phone]
        assert len(matched) == 1
        row = matched[0]
        assert row["patient_name"] == "M1 Verify Walkin"
        assert row["visit_type"] == "WALK_IN"
        assert row["doctor_name"] == docs[0]["name"]
        assert "masked_phone" in row and row["masked_phone"].startswith("+92")
        assert "waited_minutes" in row
    finally:
        _cleanup_phone_records(ALPHA_TENANT_ID, test_phone)


def test_dashboard_summary_and_queue_board_real_reconciliation(client):
    test_phone = "923009998822"
    _cleanup_phone_records(ALPHA_TENANT_ID, test_phone)
    try:
        docs = client.get("/api/v1/clinic/doctors", headers={"X-Tenant-ID": ALPHA_TENANT_ID}).json()
        doc_id = docs[0]["id"]

        w_res = client.post(
            "/api/v1/clinic/walk-in",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={
                "patient_name": "Board Test Patient",
                "patient_phone": test_phone,
                "doctor_id": doc_id,
                "symptoms": "Chest pain triage",
            },
        )
        assert w_res.status_code == 200
        apt_id = w_res.json()["appointment_id"]

        # 1. Dashboard Summary
        sum_res = client.get("/api/v1/clinic/dashboard-summary", headers={"X-Tenant-ID": ALPHA_TENANT_ID})
        assert sum_res.status_code == 200
        s = sum_res.json()
        assert len(s["doctors_on_duty"]) == 3
        k = s["kpis"]
        assert k["appointments_today"]["total"] == k["appointments_today"]["booked_count"] + k["appointments_today"]["walkin_count"]
        assert k["waiting_now"]["total"] >= 1
        assert s["sidebar_badges"]["live_queue"] == k["waiting_now"]["total"]

        # 2. Multi-Doctor Live Queue Board (no clinical notes leaked)
        board_res = client.get("/api/v1/clinic/queue/board", headers={"X-Tenant-ID": ALPHA_TENANT_ID})
        assert board_res.status_code == 200
        b = board_res.json()
        assert len(b["doctors"]) == 3
        doc0_col = next(col for col in b["doctors"] if col["doctor"]["id"] == doc_id)
        waiting_ids = [w["id"] for w in doc0_col["waiting_queue"]]
        assert apt_id in waiting_ids
        sample_item = next(w for w in doc0_col["waiting_queue"] if w["id"] == apt_id)
        assert "notes" not in sample_item

        # 3. Call Next -> Defer -> Call Next -> Mark Arrived -> Complete or No-Show lifecycle
        defer_res = client.post(
            f"/api/v1/clinic/appointments/{apt_id}/defer",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={"reason": "Lab test pending"},
        )
        assert defer_res.status_code == 200
        assert defer_res.json()["deferred"] is True

        noshow_res = client.post(
            f"/api/v1/clinic/appointments/{apt_id}/mark-no-show",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={"reason": "Did not return"},
        )
        assert noshow_res.status_code == 200
        assert noshow_res.json()["status"] == "NO_SHOW"
    finally:
        _cleanup_phone_records(ALPHA_TENANT_ID, test_phone)


def test_m3_queue_board_kb_grounding_stat_transfer_pause_and_page(client):
    normal_phone = "923009998833"
    stat_phone = "923009998844"
    _cleanup_phone_records(ALPHA_TENANT_ID, normal_phone)
    _cleanup_phone_records(ALPHA_TENANT_ID, stat_phone)
    docs = client.get("/api/v1/clinic/doctors", headers={"X-Tenant-ID": ALPHA_TENANT_ID}).json()
    doc0 = docs[0]["id"]
    doc1 = docs[1]["id"]
    try:
        # 1. Pause walk-ins on doc0 -> normal walk-in blocked (400), STAT walk-in succeeds
        p_res = client.post(
            "/api/v1/clinic/doctor/toggle-walk-ins",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={"doctor_id": doc0, "paused": True},
        )
        assert p_res.status_code == 200
        assert p_res.json()["walk_ins_paused"] is True

        blocked = client.post(
            "/api/v1/clinic/walk-in",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={
                "patient_name": "Paused Walkin Patient",
                "patient_phone": normal_phone,
                "doctor_id": doc0,
                "symptoms": "General cough",
                "priority": "NORMAL",
            },
        )
        assert blocked.status_code == 400

        # Resume walk-ins & insert Normal first, then STAT with ECG symptom (matches KB #3)
        client.post(
            "/api/v1/clinic/doctor/toggle-walk-ins",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={"doctor_id": doc0, "paused": False},
        )
        n_res = client.post(
            "/api/v1/clinic/walk-in",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={
                "patient_name": "Normal Queue Patient",
                "patient_phone": normal_phone,
                "doctor_id": doc0,
                "symptoms": "Routine consultation",
                "priority": "NORMAL",
            },
        )
        assert n_res.status_code == 200
        normal_apt_id = n_res.json()["appointment_id"]

        s_res = client.post(
            "/api/v1/clinic/walk-in",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={
                "patient_name": "STAT ECG Patient",
                "patient_phone": stat_phone,
                "doctor_id": doc0,
                "symptoms": "Chest tightness needs ECG",
                "priority": "STAT",
            },
        )
        assert s_res.status_code == 200
        stat_apt_id = s_res.json()["appointment_id"]
        assert s_res.json()["queue_token"].startswith("S-")

        # 2. Board returns STAT ahead of NORMAL, KB hints on ECG, kb_policy, yesterday_completed, recent_events
        b_res = client.get("/api/v1/clinic/queue/board", headers={"X-Tenant-ID": ALPHA_TENANT_ID})
        assert b_res.status_code == 200
        board = b_res.json()
        assert "yesterday_completed" in board["summary"]
        assert "completed_delta_vs_yesterday" in board["summary"]
        assert "kb_policy" in board and len(board["kb_policy"]["active_documents"]) >= 1
        assert isinstance(board["recent_events"], list) and len(board["recent_events"]) >= 1

        col0 = next(c for c in board["doctors"] if c["doctor"]["id"] == doc0)
        wait_ids = [w["id"] for w in col0["waiting_queue"]]
        assert wait_ids.index(stat_apt_id) < wait_ids.index(normal_apt_id)
        stat_item = next(w for w in col0["waiting_queue"] if w["id"] == stat_apt_id)
        assert stat_item["priority"] == "STAT"
        assert len(stat_item["kb_prep_hints"]) >= 1

        # 3. Transfer normal patient to doc1 & Page doc1
        t_res = client.post(
            f"/api/v1/clinic/appointments/{normal_apt_id}/transfer-doctor",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={"target_doctor_id": doc1, "reason": "Load balancing"},
        )
        assert t_res.status_code == 200
        assert t_res.json()["status"] == "TRANSFERRED"

        pg_res = client.post(
            "/api/v1/clinic/doctor/page",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={"doctor_id": doc1, "message": "Transferred patient waiting"},
        )
        assert pg_res.status_code == 200
        assert pg_res.json()["status"] == "PAGED"
    finally:
        client.post(
            "/api/v1/clinic/doctor/toggle-walk-ins",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={"doctor_id": doc0, "paused": False},
        )
        _cleanup_phone_records(ALPHA_TENANT_ID, normal_phone)
        _cleanup_phone_records(ALPHA_TENANT_ID, stat_phone)


def test_m4_appointments_schedule_book_reschedule_and_cancel(client):
    from datetime import date, timedelta
    test_phone = "923009998855"
    _cleanup_phone_records(ALPHA_TENANT_ID, test_phone)
    try:
        # Pick next weekday (Monday-Friday) so Dr. Tariq's schedule has open DB slots
        target_d = date.today() + timedelta(days=1)
        while target_d.weekday() > 4:
            target_d += timedelta(days=1)
        target_iso = target_d.isoformat()

        docs = client.get("/api/v1/clinic/doctors", headers={"X-Tenant-ID": ALPHA_TENANT_ID}).json()
        doc_id = docs[0]["id"]

        slots_res = client.get(
            "/api/v1/clinic/schedules/slots",
            params={"doctor": doc_id, "date_str": target_iso},
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
        )
        assert slots_res.status_code == 200
        s_data = slots_res.json()
        open_slots = s_data["doctors"][0]["open_slots"]
        assert len(open_slots) >= 2

        # 1. Book slot[0] from Reception Desk
        book_res = client.post(
            "/api/v1/clinic/appointments/book",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={
                "patient_name": "M4 Desk Patient",
                "patient_phone": test_phone,
                "doctor_id": doc_id,
                "appointment_date": target_iso,
                "slot_time": open_slots[0],
                "symptoms": "Chest tightness and ECG check",
            },
        )
        assert book_res.status_code == 200
        apt_id = book_res.json()["appointment_id"]

        # 2. Verify Schedule Grid (Day & Week) returns real DB + KB data
        sched_res = client.get(
            "/api/v1/clinic/appointments/schedule",
            params={"date_str": target_iso, "view": "day"},
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
        )
        assert sched_res.status_code == 200
        sched = sched_res.json()
        matched = next(a for a in sched["appointments"] if a["id"] == apt_id)
        assert matched["booking_source"] == "Front Desk Scheduled"
        assert matched["customer_phone"] == test_phone
        assert len(matched["kb_prep_hints"]) >= 1
        assert len(matched["audit_history"]) >= 1
        assert len(sched["time_grid"]) >= 1

        # 3. Reschedule to slot[1] and then Cancel cleanly
        resched = client.post(
            f"/api/v1/clinic/appointments/{apt_id}/reschedule",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={"appointment_date": target_iso, "slot_time": open_slots[1]},
        )
        assert resched.status_code == 200
        assert resched.json()["status"] == "RESCHEDULED"
        assert resched.json()["slot_time"] == open_slots[1]

        cancel_res = client.post(
            f"/api/v1/clinic/appointments/{apt_id}/cancel",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={"reason": "M4 test verification"},
        )
        assert cancel_res.status_code == 200
        assert cancel_res.json()["status"] == "CANCELLED"
    finally:
        _cleanup_phone_records(ALPHA_TENANT_ID, test_phone)


def test_m5a_walkins_preview_lookup_and_registration(client):
    test_phone = "923009998866"
    _cleanup_phone_records(ALPHA_TENANT_ID, test_phone)
    try:
        # 1. Live Preview returns shortest_wait_doctor_id, preview_token, queue_position, estimated_wait_minutes
        prev_res = client.get(
            "/api/v1/clinic/walk-ins/preview",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
        )
        assert prev_res.status_code == 200
        pv = prev_res.json()
        assert pv["shortest_wait_doctor_id"]
        assert pv["selected_preview"]["preview_token"].startswith("W-")
        assert pv["selected_preview"]["queue_position"] >= 1
        assert isinstance(pv["selected_preview"]["estimated_wait_minutes"], int)
        assert "kb_policy" in pv

        doc_id = pv["shortest_wait_doctor_id"]
        expected_token = pv["selected_preview"]["preview_token"]

        # 2. Register walk-in -> matches exact preview token & creates platform_contacts row
        w_res = client.post(
            "/api/v1/clinic/walk-in",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={
                "patient_name": "M5A Existing Lookup Patient",
                "patient_phone": test_phone,
                "doctor_id": doc_id,
                "symptoms": "Skin rash walk-in",
                "priority": "NORMAL",
            },
        )
        assert w_res.status_code == 200
        assert w_res.json()["queue_token"] == expected_token

        # 3. Existing-patient detection in platform_contacts finds the patient with >=1 visit
        lk_res = client.get(
            "/api/v1/clinic/contacts/lookup",
            params={"phone": test_phone},
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
        )
        assert lk_res.status_code == 200
        lk = lk_res.json()
        assert lk["found"] is True
        assert lk["matches"][0]["full_name"] == "M5A Existing Lookup Patient"
        assert lk["matches"][0]["total_visits"] >= 1
    finally:
        _cleanup_phone_records(ALPHA_TENANT_ID, test_phone)


def test_m6_patients_directory_reveal_consent_open_inbox_and_merge_request():
    """Verifies M6 /clinic/patients directory, audited phone reveal, consent filtering, duplicate merge request, and open-inbox."""
    client = TestClient(app)
    phone1 = "+923009911223"
    phone2 = "+923009911224"
    dup_name = "M6 Duplicate Patient"
    try:
        # 1. Create two patients sharing full_name so real duplicate detector flags them
        r1 = client.post(
            "/api/v1/clinic/patients",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={
                "full_name": dup_name,
                "patient_phone": phone1,
                "age": 31,
                "gender": "Female",
                "whatsapp_consent": "OPTED_IN",
            },
        )
        assert r1.status_code == 200
        cid1 = r1.json()["contact_id"]

        r2 = client.post(
            "/api/v1/clinic/patients",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={
                "full_name": dup_name,
                "patient_phone": phone2,
                "age": 31,
                "gender": "Female",
                "whatsapp_consent": "NO_REPLY",
            },
        )
        assert r2.status_code == 200
        cid2 = r2.json()["contact_id"]

        # 2. List with filter_mode=duplicates -> verifies masked phone & zero raw phone leak
        list_res = client.get(
            "/api/v1/clinic/patients",
            params={"filter_mode": "duplicates", "search": dup_name},
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
        )
        assert list_res.status_code == 200
        data = list_res.json()
        assert data["total_active_patients"] >= 2
        assert "No clinical notes or results appear here" in data["kb_policy"]["privacy_notice"]
        match1 = next((p for p in data["patients"] if p["id"] == cid1), None)
        assert match1 is not None
        assert match1["is_duplicate"] is True
        assert cid2 in match1["duplicate_candidate_ids"]
        assert "***" in match1["masked_phone"]
        assert "customer_phone" not in match1

        # 3. Audited phone reveal writes PATIENT_PHONE_REVEALED
        rev_res = client.post(
            f"/api/v1/clinic/patients/{cid1}/reveal-phone",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
        )
        assert rev_res.status_code == 200
        assert rev_res.json()["customer_phone"] == phone1
        assert rev_res.json()["audited"] is True

        audit_res = client.get(
            "/api/v1/crm/audit-events",
            params={"action": "PATIENT_PHONE_REVEALED"},
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
        )
        assert audit_res.status_code == 200
        assert any(e["resource_id"] == cid1 for e in audit_res.json())

        # 4. Update consent -> OPTED_OUT appears under no_consent filter
        con_res = client.patch(
            f"/api/v1/clinic/patients/{cid1}/consent",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={"consent_status": "OPTED_OUT"},
        )
        assert con_res.status_code == 200
        nc_res = client.get(
            "/api/v1/clinic/patients",
            params={"filter_mode": "no_consent", "search": dup_name},
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
        )
        assert nc_res.status_code == 200
        assert any(p["id"] == cid1 and p["consent"]["code"] == "OPTED_OUT" for p in nc_res.json()["patients"])

        # 5. Request duplicate merge -> PENDING_ADMIN_APPROVAL
        m_res = client.post(
            f"/api/v1/clinic/patients/{cid1}/request-merge",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={"duplicate_contact_id": cid2, "reason": "Same person and DOB"},
        )
        assert m_res.status_code == 200
        assert m_res.json()["status"] == "PENDING_ADMIN_APPROVAL"

        # 6. Open-inbox returns valid conversation_id
        inb_res = client.post(
            f"/api/v1/clinic/patients/{cid1}/open-inbox",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
        )
        assert inb_res.status_code == 200
        assert inb_res.json()["conversation_id"]
    finally:
        _cleanup_phone_records(ALPHA_TENANT_ID, phone1)
        _cleanup_phone_records(ALPHA_TENANT_ID, phone2)


def test_m7_followups_tasks_noshows_whatsapp_outreach_and_badge_sync():
    """Verifies M7 /clinic/follow-ups DB+KB sources, opt-out guard, WhatsApp outreach, status completion, and sidebar badge sync."""
    from app.models.clinic import ClinicDoctor
    from datetime import date, time as dt_time, timedelta

    client = TestClient(app)
    phone = "+923009977665"
    apt_id = None
    try:
        # 1. Create test patient & completed appointment
        p_res = client.post(
            "/api/v1/clinic/patients",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={
                "full_name": "M7 Followup Patient",
                "patient_phone": phone,
                "whatsapp_consent": "OPTED_IN",
            },
        )
        assert p_res.status_code == 200
        contact_id = p_res.json()["contact_id"]

        db = SessionLocal()
        try:
            db.execute(text(f"SET app.current_tenant_id = '{ALPHA_TENANT_ID}'"))
            doc = db.query(ClinicDoctor).filter(ClinicDoctor.tenant_id == uuid.UUID(ALPHA_TENANT_ID)).first()
            assert doc is not None
            apt = ClinicAppointment(
                tenant_id=uuid.UUID(ALPHA_TENANT_ID),
                branch_id=doc.branch_id,
                appointment_number=f"APT-M7-{uuid.uuid4().hex[:6].upper()}",
                contact_id=uuid.UUID(contact_id),
                doctor_id=doc.id,
                appointment_date=date.today() - timedelta(days=1),
                slot_time=dt_time(11, 0),
                symptoms="Routine cardiac follow-up",
                status="COMPLETED",
                queue_token="T-M701",
            )
            db.add(apt)
            db.commit()
            apt_id = str(apt.id)
        finally:
            db.close()

        # 2. Attach non-clinical follow-up task via POST /clinic/follow-ups
        task_text = "ECG report collection after 7 days"
        c_res = client.post(
            "/api/v1/clinic/follow-ups",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={"contact_id": contact_id, "appointment_id": apt_id, "task": task_text},
        )
        assert c_res.status_code == 200
        item_id = c_res.json()["item_id"]

        # 3. Verify GET /clinic/follow-ups & dashboard badge reconciliation
        f_res = client.get(
            "/api/v1/clinic/follow-ups",
            params={"filter_mode": "tasks", "search": "M7 Followup Patient"},
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
        )
        assert f_res.status_code == 200
        f_data = f_res.json()
        assert len(f_data["kb_templates"]) >= 3
        hit = next((x for x in f_data["items"] if x["id"] == item_id), None)
        assert hit is not None
        assert hit["title"] == task_text
        assert hit["status"] == "PENDING"

        s_res1 = client.get("/api/v1/clinic/dashboard-summary", headers={"X-Tenant-ID": ALPHA_TENANT_ID})
        assert s_res1.status_code == 200
        badge_before = s_res1.json()["sidebar_badges"]["follow_ups"]
        assert badge_before >= 1

        # 4. Send WhatsApp follow-up outreach -> becomes CONTACTED
        w_res = client.post(
            f"/api/v1/clinic/follow-ups/{item_id}/send-whatsapp",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={"message": f_data["kb_templates"][0]["text"]},
        )
        assert w_res.status_code == 200
        assert w_res.json()["followup_status"] == "CONTACTED"

        # 5. Mark COMPLETED -> decrements dashboard badge and moves to completed tab
        d_res = client.post(
            f"/api/v1/clinic/follow-ups/{item_id}/status",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={"status": "COMPLETED", "note": "Patient confirmed next week"},
        )
        assert d_res.status_code == 200

        s_res2 = client.get("/api/v1/clinic/dashboard-summary", headers={"X-Tenant-ID": ALPHA_TENANT_ID})
        assert s_res2.status_code == 200
        assert s_res2.json()["sidebar_badges"]["follow_ups"] == badge_before - 1

        comp_res = client.get(
            "/api/v1/clinic/follow-ups",
            params={"filter_mode": "completed", "search": "M7 Followup Patient"},
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
        )
        assert comp_res.status_code == 200
        assert any(x["id"] == item_id and x["status"] == "COMPLETED" for x in comp_res.json()["items"])

        # 6. Opt-out guard blocks manual WhatsApp send
        client.patch(
            f"/api/v1/clinic/patients/{contact_id}/consent",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={"consent_status": "OPTED_OUT"},
        )
        blocked_res = client.post(
            f"/api/v1/clinic/follow-ups/{item_id}/send-whatsapp",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={"message": "Follow up message"},
        )
        assert blocked_res.status_code == 400
    finally:
        _cleanup_phone_records(ALPHA_TENANT_ID, phone)


def test_whatsapp_pairing_code_endpoint_and_adapter_mock(client, monkeypatch):
    from app.adapters.evolution import EvolutionGoAdapter
    from app.models.communication import TenantAuditEvent
    from app.models.tenant import ChannelConnection

    db = SessionLocal()
    conn = (
        db.query(ChannelConnection)
        .filter(
            ChannelConnection.tenant_id == uuid.UUID(ALPHA_TENANT_ID),
            ChannelConnection.channel_type == "EVOLUTION_GO",
            ChannelConnection.phone_number_id == "alpha-clinic",
        )
        .first()
    )
    assert conn is not None, "Expected alpha-clinic ChannelConnection for alpha tenant"
    orig_status = conn.status
    orig_phone = conn.display_phone_number
    created_audit_ids = []

    try:
        # 1. Mocked live status endpoint
        monkeypatch.setattr(
            EvolutionGoAdapter,
            "get_instance_overview",
            lambda self: {
                "found": True,
                "online": True,
                "id": "mock-id",
                "name": self.instance_name,
                "connected": False,
                "jid": "923127118485:68@s.whatsapp.net",
                "disconnect_reason": "Reconnecting",
                "webhook": "http://backend:8000/api/v1/channels/whatsapp/evolution",
                "events": "MESSAGE",
            },
        )
        monkeypatch.setattr(
            EvolutionGoAdapter,
            "get_connection_status",
            lambda self: {
                "online": True,
                "connected": False,
                "logged_in": False,
                "status_code": 200,
                "data": {"Connected": False, "LoggedIn": False},
            },
        )

        st_res = client.get(
            "/api/v1/clinic/whatsapp/status",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
        )
        assert st_res.status_code == 200, st_res.text
        st_data = st_res.json()
        assert st_data["found"] is True
        assert st_data["instance_name"] == conn.phone_number_id
        assert st_data["online"] is True
        assert st_data["connected"] is False
        assert st_data["db_status"] == "DISCONNECTED"

        # 2. Test EvolutionGoAdapter.request_pairing_code HTTP sequence directly (mocked httpx.Client)
        calls = []

        class _FakeResp:
            def __init__(self, status_code, payload):
                self.status_code = status_code
                self.is_success = 200 <= status_code < 300
                self._payload = payload
                self.text = str(payload)

            def json(self):
                return self._payload

        class _FakeHttpxClient:
            def __init__(self, *args, **kwargs):
                pass

            def __enter__(self):
                return self

            def __exit__(self, exc_type, exc, tb):
                return False

            def delete(self, url, **kwargs):
                calls.append(("DELETE", url, kwargs.get("json")))
                if url.endswith("/instance/logout"):
                    return _FakeResp(200, {"message": "success"})
                return _FakeResp(404, {})

            def get(self, url, **kwargs):
                calls.append(("GET", url, kwargs.get("json")))
                if url.endswith("/instance/status"):
                    return _FakeResp(200, {"data": {"Connected": False, "LoggedIn": False}})
                return _FakeResp(404, {})

            def post(self, url, **kwargs):
                calls.append(("POST", url, kwargs.get("json")))
                if url.endswith("/instance/connect"):
                    return _FakeResp(200, {"message": "success"})
                if url.endswith("/instance/pair"):
                    return _FakeResp(200, {"message": "success", "data": {"PairingCode": "ABCD-1234"}})
                return _FakeResp(404, {})

        monkeypatch.setattr("app.adapters.evolution.httpx.Client", _FakeHttpxClient)
        monkeypatch.setattr("app.adapters.evolution.time.sleep", lambda _s: None)
        monkeypatch.setattr(EvolutionGoAdapter, "get_instance_token", lambda self: "mock-inst-token")

        adapter = EvolutionGoAdapter(instance_name="alpha-clinic", api_url="http://mock-evo:4000")
        pair_out = adapter.request_pairing_code(
            phone_number="+92 312-7118485",
            subscribe=["MESSAGE"],
            reset_stale_session=True,
        )
        assert pair_out["success"] is True
        assert pair_out["pairing_code"] == "ABCD-1234"
        assert pair_out["phone"] == "+923127118485"
        assert [c[1].rsplit("/", 1)[-1] for c in calls] == ["logout", "status", "connect", "pair"]

        # 3. Test POST /api/v1/clinic/whatsapp/pair-code endpoint
        monkeypatch.setattr(
            EvolutionGoAdapter,
            "request_pairing_code",
            lambda self, phone_number, subscribe=None, webhook_url=None, reset_stale_session=False: {
                "success": True,
                "already_connected": False,
                "instance_name": self.instance_name,
                "phone": phone_number,
                "pairing_code": "WXYZ-5678",
            },
        )
        pair_res = client.post(
            "/api/v1/clinic/whatsapp/pair-code",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={
                "phone_number": orig_phone or "+923127118485",
                "gateway_url": "http://192.168.1.31:4000",
                "reset_stale_session": True,
            },
        )
        assert pair_res.status_code == 200, pair_res.text
        pdata = pair_res.json()
        assert pdata["success"] is True
        assert pdata["pairing_code"] == "WXYZ-5678"
        assert pdata["instance_name"] == "alpha-clinic"
        assert pdata["db_status"] == "PENDING_ONBOARDING"

        created_audit_ids = [
            row.id
            for row in db.query(TenantAuditEvent)
            .filter(
                TenantAuditEvent.tenant_id == uuid.UUID(ALPHA_TENANT_ID),
                TenantAuditEvent.action == "WHATSAPP_PAIRING_CODE_REQUESTED",
                TenantAuditEvent.resource_id == str(conn.id),
            )
            .all()
        ]
    finally:
        db.expire_all()
        if created_audit_ids:
            db.query(TenantAuditEvent).filter(TenantAuditEvent.id.in_(created_audit_ids)).delete(
                synchronize_session=False
            )
        restore_conn = db.query(ChannelConnection).filter(ChannelConnection.id == conn.id).first()
        if restore_conn:
            restore_conn.status = orig_status
            restore_conn.display_phone_number = orig_phone
        db.commit()
        db.close()


def test_m8_doctors_availability_late_break_and_matrix(client):
    from app.models.clinic import ClinicDoctor
    from app.models.communication import TenantAuditEvent

    phone = "+923009998877"
    db = SessionLocal()
    db.execute(text(f"SET app.current_tenant_id = '{ALPHA_TENANT_ID}'"))
    tariq = (
        db.query(ClinicDoctor)
        .filter(
            ClinicDoctor.tenant_id == uuid.UUID(ALPHA_TENANT_ID),
            ClinicDoctor.name.ilike("%Tariq%"),
        )
        .first()
    )
    assert tariq is not None
    orig_break = bool(tariq.is_on_break)
    orig_break_reason = tariq.break_reason

    try:
        # 1. Fetch overall Doctors & Availability payload
        res = client.get(
            "/api/v1/clinic/doctors/availability",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
        )
        assert res.status_code == 200, res.text
        data = res.json()
        assert data["total_doctors_count"] >= 3
        names = {d["name"] for d in data["doctors"]}
        assert "Dr. Tariq Mahmood" in names
        assert "Dr. Ayesha Malik" in names
        assert "Dr. Bilal Asghar" in names

        # Weekly matrix must have 7 Mon..Sun columns and dynamic hours covering schedules
        matrix = data["weekly_matrix"]
        assert [c["day_short"] for c in matrix["columns"]] == ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
        assert len(matrix["rows"]) >= 1
        hours_labels = [r["hour_label"] for r in matrix["rows"]]
        assert "10 AM" in hours_labels
        assert "4 PM" in hours_labels

        # KB grounding documents present
        assert len(data["kb_policy"]["documents"]) >= 1
        assert any("OPD Clinic Timings" in d["title"] for d in data["kb_policy"]["documents"])

        # 2. Doctor filter for Dr. Tariq (10 AM - 2 PM Mon-Fri; 6 PM is OFF)
        f_res = client.get(
            "/api/v1/clinic/doctors/availability",
            params={"doctor_id": str(tariq.id)},
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
        )
        assert f_res.status_code == 200, f_res.text
        f_matrix = f_res.json()["weekly_matrix"]
        assert f_matrix["filter_doctor_id"] == str(tariq.id)
        row_10am = next(r for r in f_matrix["rows"] if r["hour"] == 10)
        mon_10am = next(c for c in row_10am["cells"] if c["day_short"] == "Mon")
        assert mon_10am["capacity_slots"] > 0
        assert mon_10am["load_level"] in ("LIGHT", "BUSY", "BOOKED", "BREAK")
        row_6pm = next(r for r in f_matrix["rows"] if r["hour"] == 18)
        mon_6pm = next(c for c in row_6pm["cells"] if c["day_short"] == "Mon")
        assert mon_6pm["capacity_slots"] == 0
        assert mon_6pm["load_level"] == "OFF"

        # 3. Walk-in / patient booking for Dr. Tariq + Flag Late with notify_patients=True
        w_res = client.post(
            "/api/v1/clinic/walk-in",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={
                "patient_phone": phone,
                "patient_name": "M8 Delay Check Patient",
                "doctor_id": str(tariq.id),
                "symptoms": "Chest follow up",
                "priority": "NORMAL",
            },
        )
        assert w_res.status_code == 200, w_res.text

        late_res = client.post(
            f"/api/v1/clinic/doctors/{tariq.id}/late",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={
                "is_late": True,
                "delay_minutes": 30,
                "reason": "Delayed in CCU round",
                "notify_patients": True,
            },
        )
        assert late_res.status_code == 200, late_res.text
        l_data = late_res.json()
        assert l_data["is_late"] is True
        assert l_data["late_minutes"] == 30
        assert l_data["patients_notified_count"] >= 1

        avail_after_late = client.get(
            "/api/v1/clinic/doctors/availability",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
        ).json()
        tariq_card = next(d for d in avail_after_late["doctors"] if d["id"] == str(tariq.id))
        assert tariq_card["is_late"] is True
        assert tariq_card["late_minutes"] == 30
        assert tariq_card["booked_today"] >= 1
        assert tariq_card["kb_grounded"] is True
        assert len(tariq_card["kb_matched_docs"]) >= 1

        # Verify contiguous hour rows in weekly matrix
        row_hours = [r["hour"] for r in avail_after_late["weekly_matrix"]["rows"]]
        assert row_hours == list(range(min(row_hours), max(row_hours) + 1))

        # Verify sidebar_badges & needs_attention surface DOCTOR_LATE cleanly
        sum_after_late = client.get(
            "/api/v1/clinic/dashboard-summary",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
        ).json()
        assert sum_after_late["sidebar_badges"]["doctors_total"] >= 3
        assert sum_after_late["sidebar_badges"]["doctors_alerts"] >= 1
        assert any(
            n["type"] == "DOCTOR_LATE" and n.get("doctor_id") == str(tariq.id)
            for n in sum_after_late["needs_attention"]
        )

        # Clear late flag
        clr_res = client.post(
            f"/api/v1/clinic/doctors/{tariq.id}/late",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={"is_late": False, "delay_minutes": 0},
        )
        assert clr_res.status_code == 200
        assert clr_res.json()["is_late"] is False

        # 4. Break toggle sets BREAK + clears free_remaining/next_free_slot, then resumes
        b_on = client.post(
            "/api/v1/clinic/doctor/toggle-break",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={"doctor_id": str(tariq.id), "on_break": True, "reason": "10 min break"},
        )
        assert b_on.status_code == 200
        avail_break = client.get(
            "/api/v1/clinic/doctors/availability",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
        ).json()
        tariq_break = next(d for d in avail_break["doctors"] if d["id"] == str(tariq.id))
        assert tariq_break["duty_status"] == "BREAK"
        assert tariq_break["free_remaining"] == 0
        assert tariq_break["next_free_slot"] is None

        b_off = client.post(
            "/api/v1/clinic/doctor/toggle-break",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={"doctor_id": str(tariq.id), "on_break": False},
        )
        assert b_off.status_code == 200
    finally:
        _cleanup_phone_records(ALPHA_TENANT_ID, phone)
        db.expire_all()
        db.execute(text(f"SET app.current_tenant_id = '{ALPHA_TENANT_ID}'"))
        db.query(TenantAuditEvent).filter(
            TenantAuditEvent.tenant_id == uuid.UUID(ALPHA_TENANT_ID),
            TenantAuditEvent.resource_id == str(tariq.id),
            TenantAuditEvent.action.in_(["DOCTOR_LATE_UPDATED", "DOCTOR_BREAK_TOGGLED"]),
        ).delete(synchronize_session=False)
        restore_doc = db.query(ClinicDoctor).filter(ClinicDoctor.id == tariq.id).first()
        if restore_doc:
            restore_doc.is_on_break = orig_break
            restore_doc.break_reason = orig_break_reason
        try:
            db.execute(
                text(
                    "UPDATE clinic_doctors SET is_late = FALSE, late_minutes = 0, "
                    "late_reason = NULL, late_marked_at = NULL "
                    "WHERE id = :did"
                ),
                {"did": tariq.id},
            )
        except Exception:
            pass
        db.commit()
        db.close()


def test_m9_services_fees_kb_and_whatsapp_sync(client):
    """Milestone 9: Dynamic DB consultation fees, zero-hallucination KB diagnostics, CRUD + AI get_fees sync."""
    from copy import deepcopy
    from sqlalchemy.orm.attributes import flag_modified
    from app.models.clinic import ClinicDoctor
    from app.models.tenant import PlatformTenant
    from app.services.clinic_service import get_fees_db

    db = SessionLocal()
    db.execute(text(f"SET app.current_tenant_id = '{ALPHA_TENANT_ID}'"))
    tid = uuid.UUID(ALPHA_TENANT_ID)
    tenant = db.query(PlatformTenant).filter(PlatformTenant.id == tid).first()
    orig_settings = deepcopy(tenant.settings or {})

    doc = (
        db.query(ClinicDoctor)
        .filter(ClinicDoctor.tenant_id == tid, ClinicDoctor.is_active == True)
        .order_by(ClinicDoctor.name.asc())
        .first()
    )
    assert doc is not None
    orig_doc_fee = float(doc.fee_pkr)
    test_code = f"SRV-TEST-{uuid.uuid4().hex[:4].upper()}"
    created_service_id = None

    try:
        # 1. Verify baseline GET /api/v1/clinic/services returns DB doctors + KB diagnostics with NO hallucinated prices
        res = client.get("/api/v1/clinic/services", headers={"X-Tenant-ID": ALPHA_TENANT_ID})
        assert res.status_code == 200
        data = res.json()
        assert data["currency"] == "PKR"
        assert data["kpis"]["avg_consultation_fee_pkr"] == 2100
        assert data["kpis"]["opd_departments_count"] >= 3
        assert len(data["kb_policy"]["payment_methods"]) >= 3

        consult_rows = [s for s in data["services"] if s["category"] == "Consultations"]
        assert len(consult_rows) >= 3
        ayesha = next((s for s in consult_rows if "Ayesha" in s["doctor_or_dept"]), None)
        assert ayesha is not None
        assert ayesha["standard_fee_pkr"] == 1800.0
        assert ayesha["duration_minutes"] == 15

        # KB-discovered diagnostics must preserve NULL standard_fee_pkr instead of inventing fake fees
        kb_diags = [s for s in data["services"] if s.get("source_type") == "KB_DISCOVERED"]
        assert any("CBC" in s["name"] for s in kb_diags)
        for kd in kb_diags:
            assert kd["standard_fee_pkr"] is None
            assert kd["whatsapp_booking_mode"] == "UNPRICED"

        # 2. Create a real service via POST /api/v1/clinic/services and confirm WhatsApp AI get_fees_db sync
        create_res = client.post(
            "/api/v1/clinic/services",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={
                "name": "M9 Verification Echo Test",
                "service_code": test_code,
                "category": "Diagnostics",
                "department_label": "Cardiology Lab",
                "duration_minutes": 25,
                "standard_fee_pkr": 4200,
                "follow_up_fee_pkr": 0,
                "whatsapp_booking_mode": "REQUIRES_SLOT",
                "preparation_notes": "Bring prior ECG report if available",
                "is_active": True,
            },
        )
        assert create_res.status_code == 201
        created_service_id = create_res.json()["service"]["id"]

        fees_snapshot = get_fees_db(db, ALPHA_TENANT_ID)
        assert any(
            cs["service_code"] == test_code and cs["standard_fee_pkr"] == 4200.0
            for cs in fees_snapshot.get("catalog_services", [])
        )

        # 3. Update Doctor Consultation fee via PATCH and confirm clinic_doctors & get_fees_db update live
        patch_doc = client.patch(
            f"/api/v1/clinic/services/doc-{doc.id}",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={
                "standard_fee_pkr": orig_doc_fee + 200,
                "follow_up_fee_pkr": 900,
                "admin_approved": True,
            },
        )
        assert patch_doc.status_code == 200

        db.expire_all()
        fees_after = get_fees_db(db, ALPHA_TENANT_ID)
        matched_doc_fee = next(f for f in fees_after["fees"] if f["doctor_id"] == str(doc.id))
        assert matched_doc_fee["fee_amount"] == orig_doc_fee + 200
        assert matched_doc_fee["follow_up_fee_pkr"] == 900.0

        # 4. Update walk-in surcharge policy via PATCH /api/v1/clinic/services/policy
        pol_res = client.patch(
            "/api/v1/clinic/services/policy",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
            json={"walk_in_surcharge_pkr": 300, "walk_in_surcharge_note": "Priority counter surcharge"},
        )
        assert pol_res.status_code == 200
        assert pol_res.json()["walk_in_surcharge_pkr"] == 300.0
    finally:
        db.expire_all()
        db.execute(text(f"SET app.current_tenant_id = '{ALPHA_TENANT_ID}'"))
        restore_doc = db.query(ClinicDoctor).filter(ClinicDoctor.tenant_id == tid, ClinicDoctor.id == doc.id).first()
        if restore_doc:
            restore_doc.fee_pkr = orig_doc_fee
        restore_tenant = db.query(PlatformTenant).filter(PlatformTenant.id == tid).first()
        if restore_tenant:
            restore_tenant.settings = orig_settings
            flag_modified(restore_tenant, "settings")
        try:
            db.execute(
                text(
                    "DELETE FROM clinic_services WHERE tenant_id = :tid "
                    "AND (service_code = :code OR source_ref = :sref)"
                ),
                {"tid": tid, "code": test_code, "sref": f"doctor:{doc.id}"},
            )
        except Exception:
            pass
        resource_ids = [str(doc.id), str(tid)]
        if created_service_id:
            resource_ids.append(created_service_id)
        db.query(TenantAuditEvent).filter(
            TenantAuditEvent.tenant_id == tid,
            TenantAuditEvent.resource_id.in_(resource_ids),
            TenantAuditEvent.action.in_(["SERVICE_CREATED", "SERVICE_FEE_UPDATED", "TARIFF_POLICY_UPDATED"]),
        ).delete(synchronize_session=False)
        db.commit()
        db.close()


def test_m10_reports_analytics_zero_dummy_and_sql_reconciliation(client):
    """Milestone 10: /clinic/reports reconciles strictly from PostgreSQL without static dummy data."""
    from datetime import datetime, time, timedelta, timezone
    from app.models.clinic import ClinicDoctor
    from app.services.clinic_service import _get_tenant_timezone_and_now

    db = SessionLocal()
    db.execute(text(f"SET app.current_tenant_id = '{ALPHA_TENANT_ID}'"))
    tid = uuid.UUID(ALPHA_TENANT_ID)
    _, now_local = _get_tenant_timezone_and_now(db, ALPHA_TENANT_ID)
    today_date = now_local.date()

    doc = (
        db.query(ClinicDoctor)
        .filter(ClinicDoctor.tenant_id == tid, ClinicDoctor.is_active == True)
        .order_by(ClinicDoctor.name.asc())
        .first()
    )
    assert doc is not None
    phone = f"92300{uuid.uuid4().int % 10000000:07d}"
    created_audit_ids = []

    try:
        # Baseline report before adding test appointments
        base_res = client.get("/api/v1/clinic/reports?period=7d", headers={"X-Tenant-ID": ALPHA_TENANT_ID})
        assert base_res.status_code == 200
        base = base_res.json()
        assert len(base["daily_volume"]) == 7
        assert base["outcome_breakdown"]["total_visits"] == base["kpis"]["total_visits"]

        # Create real contact + 2 test appointments (1 completed walk-in with timed wait, 1 booked no-show)
        contact = PlatformContact(
            tenant_id=tid,
            customer_phone=phone,
            full_name="M10 Reports Patient",
        )
        db.add(contact)
        db.flush()

        now_utc = datetime.now(timezone.utc)
        apt_walkin = ClinicAppointment(
            tenant_id=tid,
            appointment_number=f"APT-W-M10-{uuid.uuid4().hex[:5].upper()}",
            contact_id=contact.id,
            doctor_id=doc.id,
            appointment_date=today_date,
            slot_time=time(10, 0),
            status="COMPLETED",
            queue_token="W-910",
            consultation_started_at=now_utc,
            consultation_ended_at=now_utc + timedelta(minutes=15),
            consultation_duration_seconds=900,
            follow_up_task="Lipid review in 7 days",
        )
        apt_noshow = ClinicAppointment(
            tenant_id=tid,
            appointment_number=f"APT-B-M10-{uuid.uuid4().hex[:5].upper()}",
            contact_id=contact.id,
            doctor_id=doc.id,
            appointment_date=today_date,
            slot_time=time(10, 30),
            status="NO_SHOW",
            queue_token="T-911",
        )
        db.add_all([apt_walkin, apt_noshow])
        db.flush()

        ev_checkin = TenantAuditEvent(
            tenant_id=tid,
            actor_type="USER",
            actor_id="reception_desk",
            action="WALK_IN_ADDED",
            resource_type="clinic_appointment",
            resource_id=str(apt_walkin.id),
            details={"queue_token": "W-910"},
            created_at=now_utc - timedelta(minutes=10),
        )
        db.add(ev_checkin)
        db.flush()
        created_audit_ids.append(ev_checkin.id)
        db.commit()

        after_res = client.get("/api/v1/clinic/reports?period=7d", headers={"X-Tenant-ID": ALPHA_TENANT_ID})
        assert after_res.status_code == 200
        after = after_res.json()

        # Verify exact SQL deltas
        assert after["kpis"]["total_visits"] == base["kpis"]["total_visits"] + 2
        assert after["kpis"]["completed_count"] == base["kpis"]["completed_count"] + 1
        assert after["kpis"]["no_show_count"] == base["kpis"]["no_show_count"] + 1
        assert after["kpis"]["walk_in_count"] == base["kpis"]["walk_in_count"] + 1
        assert after["kpis"]["booked_count"] == base["kpis"]["booked_count"] + 1
        assert after["kpis"]["avg_wait_minutes"] is not None

        # Verify daily volume bar sum matches SQL counts
        assert sum(d["booked"] for d in after["daily_volume"]) == after["kpis"]["booked_count"]
        assert sum(d["walk_in"] for d in after["daily_volume"]) == after["kpis"]["walk_in_count"]

        # Verify doctor table increments accurately
        base_doc = next(d for d in base["doctor_performance"] if d["doctor_id"] == str(doc.id))
        after_doc = next(d for d in after["doctor_performance"] if d["doctor_id"] == str(doc.id))
        assert after_doc["total_visits"] == base_doc["total_visits"] + 2
        assert after_doc["completed_visits"] == base_doc["completed_visits"] + 1
        assert after_doc["no_shows"] == base_doc["no_shows"] + 1
        assert after_doc["follow_ups"] == base_doc["follow_ups"] + 1

        # Verify custom range + validation
        today_iso = today_date.isoformat()
        cust_res = client.get(
            f"/api/v1/clinic/reports?period=custom&start_date={today_iso}&end_date={today_iso}",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
        )
        assert cust_res.status_code == 200
        assert len(cust_res.json()["daily_volume"]) == 1

        bad_res = client.get(
            "/api/v1/clinic/reports?period=custom&start_date=2026-12-10&end_date=2026-12-01",
            headers={"X-Tenant-ID": ALPHA_TENANT_ID},
        )
        assert bad_res.status_code == 400
    finally:
        _cleanup_phone_records(ALPHA_TENANT_ID, phone)
        db.expire_all()
        db.execute(text(f"SET app.current_tenant_id = '{ALPHA_TENANT_ID}'"))
        if created_audit_ids:
            db.query(TenantAuditEvent).filter(
                TenantAuditEvent.tenant_id == tid,
                TenantAuditEvent.id.in_(created_audit_ids),
            ).delete(synchronize_session=False)
        db.commit()
        db.close()
