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
