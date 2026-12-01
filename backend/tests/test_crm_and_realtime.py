import pytest
import uuid
import asyncio
from datetime import date, time
from starlette.testclient import TestClient
from sqlalchemy import text

from app.main import app
from app.core.database import SessionLocal
from app.models.clinic import ClinicDoctor, ClinicAppointment, ClinicLiveQueue
from app.models.communication import (
    TenantConversation, 
    TenantMessage, 
    TenantOutboxMessage, 
    TenantAuditEvent
)
from app.models.tenant import ChannelConnection
from app.models.contact import PlatformContact
from app.services.clinic_event_broadcaster import broadcaster
from app.services.crm_service import (
    record_audit_event_db,
    list_conversations_db,
    get_conversation_thread_db,
    toggle_ai_pause_db,
    staff_send_message_db,
    update_contact_crm_db,
    list_audit_events_db
)
from app.services.clinic_service import (
    walk_in_entry_db,
    call_next_patient_db,
    start_consultation_db,
    complete_consultation_db,
    delay_broadcast_db,
    get_patient_ticket_db
)

@pytest.fixture(scope="module")
def client():
    with TestClient(app) as test_client:
        yield test_client

CLINIC_TENANT_ID = "11111111-1111-1111-1111-111111111111" # Alpha Clinic
BAKERY_TENANT_ID = "22222222-2222-2222-2222-222222222222" # Beta Bakery


# ------------------------------------------------------------------------------
# 1. CRM CONVERSATION INBOX & UNREAD TRACKING
# ------------------------------------------------------------------------------
def test_crm_conversations_listing(client):
    """Verifies that Alpha Clinic can list its conversations with contact info."""
    res = client.get("/api/v1/crm/conversations", headers={"X-Tenant-ID": CLINIC_TENANT_ID})
    assert res.status_code == 200
    convs = res.json()
    assert isinstance(convs, list)
    if len(convs) > 0:
        c = convs[0]
        assert "id" in c
        assert "contact" in c
        assert "ai_paused" in c
        assert "status" in c


def test_crm_cross_tenant_conversations_isolation(client):
    """Verifies that Beta Bakery cannot access Alpha Clinic's conversations."""
    res_clinic = client.get("/api/v1/crm/conversations", headers={"X-Tenant-ID": CLINIC_TENANT_ID})
    assert res_clinic.status_code == 200
    clinic_convs = res_clinic.json()

    res_bakery = client.get("/api/v1/crm/conversations", headers={"X-Tenant-ID": BAKERY_TENANT_ID})
    assert res_bakery.status_code == 200
    bakery_convs = res_bakery.json()

    clinic_ids = {c["id"] for c in clinic_convs}
    bakery_ids = {c["id"] for c in bakery_convs}
    # No overlap
    assert len(clinic_ids.intersection(bakery_ids)) == 0


# ------------------------------------------------------------------------------
# 2. HUMAN TAKEOVER & AI PAUSE/RESUME TOGGLE
# ------------------------------------------------------------------------------
def test_crm_ai_pause_and_resume_lifecycle(client):
    """Tests staff pausing and resuming AI on an active conversation with audit logging."""
    db = SessionLocal()
    try:
        db.execute(text(f"SET app.current_tenant_id = '{CLINIC_TENANT_ID}'"))
        conn = db.query(ChannelConnection).filter(
            ChannelConnection.tenant_id == uuid.UUID(CLINIC_TENANT_ID)
        ).first()

        contact_id = uuid.uuid4()
        conv_id = uuid.uuid4()
        phone = f"92399{uuid.uuid4().hex[:7]}"

        contact = PlatformContact(
            id=contact_id,
            tenant_id=uuid.UUID(CLINIC_TENANT_ID),
            customer_phone=phone,
            full_name="CRM Test Patient",
            tags=["VIP"],
            metadata_={"category": "OPD"}
        )
        db.add(contact)
        db.flush()

        conv = TenantConversation(
            id=conv_id,
            tenant_id=uuid.UUID(CLINIC_TENANT_ID),
            contact_id=contact_id,
            channel_connection_id=conn.id,
            session_key=f"{CLINIC_TENANT_ID}:{phone}",
            status="ACTIVE",
            ai_paused=False
        )
        db.add(conv)
        db.commit()

        # Step 1: Pause AI via API
        pause_res = client.post(
            f"/api/v1/crm/conversations/{conv_id}/pause-ai?staff_user_id=reception_staff_1",
            headers={"X-Tenant-ID": CLINIC_TENANT_ID}
        )
        assert pause_res.status_code == 200
        p_data = pause_res.json()
        assert p_data["ai_paused"] is True
        assert p_data["conversation_id"] == str(conv_id)

        # Verify DB reflection
        db.expire_all()
        check_conv = db.query(TenantConversation).filter(
            TenantConversation.tenant_id == uuid.UUID(CLINIC_TENANT_ID),
            TenantConversation.id == conv_id
        ).first()
        assert check_conv.ai_paused is True

        # Step 2: Resume AI via API
        resume_res = client.post(
            f"/api/v1/crm/conversations/{conv_id}/resume-ai?staff_user_id=reception_staff_1",
            headers={"X-Tenant-ID": CLINIC_TENANT_ID}
        )
        assert resume_res.status_code == 200
        r_data = resume_res.json()
        assert r_data["ai_paused"] is False

        db.expire_all()
        check_conv = db.query(TenantConversation).filter(
            TenantConversation.tenant_id == uuid.UUID(CLINIC_TENANT_ID),
            TenantConversation.id == conv_id
        ).first()
        assert check_conv.ai_paused is False

        # Step 3: Verify Audit Logs were recorded
        audit_res = client.get("/api/v1/crm/audit-events", headers={"X-Tenant-ID": CLINIC_TENANT_ID})
        assert audit_res.status_code == 200
        audit_events = audit_res.json()
        actions = [e["action"] for e in audit_events]
        assert "CONVERSATION_AI_PAUSED" in actions
        assert "CONVERSATION_AI_RESUMED" in actions
    finally:
        db.close()


# ------------------------------------------------------------------------------
# 3. STAFF MANUAL MESSAGE DISPATCH & OUTBOX ENQUEUEING
# ------------------------------------------------------------------------------
def test_crm_staff_send_message_dispatches_to_outbox(client):
    """Tests staff manually dispatching a message to a customer, enqueued in outbox."""
    db = SessionLocal()
    try:
        db.execute(text(f"SET app.current_tenant_id = '{CLINIC_TENANT_ID}'"))
        conn = db.query(ChannelConnection).filter(
            ChannelConnection.tenant_id == uuid.UUID(CLINIC_TENANT_ID)
        ).first()

        contact_id = uuid.uuid4()
        conv_id = uuid.uuid4()
        phone = f"92388{uuid.uuid4().hex[:7]}"

        contact = PlatformContact(
            id=contact_id,
            tenant_id=uuid.UUID(CLINIC_TENANT_ID),
            customer_phone=phone,
            full_name="Manual Message Patient"
        )
        db.add(contact)
        db.flush()

        conv = TenantConversation(
            id=conv_id,
            tenant_id=uuid.UUID(CLINIC_TENANT_ID),
            contact_id=contact_id,
            channel_connection_id=conn.id,
            session_key=f"{CLINIC_TENANT_ID}:{phone}",
            status="PAUSED_FOR_HUMAN",
            ai_paused=True
        )
        db.add(conv)
        db.commit()

        # Send staff message via API
        msg_payload = {
            "message": "Assalam-o-Alaikum! Dr. Tariq is ready to see you now in Room 101.",
            "staff_user_id": "dr_tariq_assistant"
        }
        res = client.post(
            f"/api/v1/crm/conversations/{conv_id}/messages",
            headers={"X-Tenant-ID": CLINIC_TENANT_ID},
            json=msg_payload
        )
        assert res.status_code == 200
        data = res.json()
        assert data["status"] == "SUCCESS"
        assert "message_id" in data
        assert data["outbox_enqueued"] is True

        # Verify message exists in tenant_messages as HUMAN_STAFF
        db.expire_all()
        msg = db.query(TenantMessage).filter(
            TenantMessage.tenant_id == uuid.UUID(CLINIC_TENANT_ID),
            TenantMessage.id == uuid.UUID(data["message_id"])
        ).first()
        assert msg is not None
        assert msg.sender_type == "HUMAN_STAFF"
        assert msg.content == msg_payload["message"]

        # Verify outbox message is queued for WhatsApp dispatch
        outbox = db.query(TenantOutboxMessage).filter(
            TenantOutboxMessage.tenant_id == uuid.UUID(CLINIC_TENANT_ID),
            TenantOutboxMessage.recipient_phone == phone
        ).first()
        assert outbox is not None
        assert outbox.status == "PENDING"
        assert outbox.payload["text"] == msg_payload["message"]
    finally:
        db.close()


# ------------------------------------------------------------------------------
# 4. CUSTOMER CONTACT TAGGING & CRM NOTES
# ------------------------------------------------------------------------------
def test_crm_contact_update_notes_and_tags(client):
    """Tests updating contact tags and CRM notes via API."""
    db = SessionLocal()
    try:
        db.execute(text(f"SET app.current_tenant_id = '{CLINIC_TENANT_ID}'"))
        contact_id = uuid.uuid4()
        phone = f"92377{uuid.uuid4().hex[:7]}"

        contact = PlatformContact(
            id=contact_id,
            tenant_id=uuid.UUID(CLINIC_TENANT_ID),
            customer_phone=phone,
            full_name="Tag Test Patient"
        )
        db.add(contact)
        db.commit()

        update_payload = {
            "full_name": "Tag Test Patient Updated",
            "tags": ["ALLERGY", "PRIORITY"],
            "metadata": {"notes": "Patient has severe dust allergy. High priority."}
        }
        res = client.patch(
            f"/api/v1/crm/contacts/{contact_id}",
            headers={"X-Tenant-ID": CLINIC_TENANT_ID},
            json=update_payload
        )
        assert res.status_code == 200
        data = res.json()
        assert data["status"] == "SUCCESS"
        assert "ALLERGY" in data["tags"]
        assert "PRIORITY" in data["tags"]
        assert data["metadata"]["notes"] == update_payload["metadata"]["notes"]

        # Verify cross-tenant isolation: Bakery cannot update Clinic's contact
        res_cross = client.patch(
            f"/api/v1/crm/contacts/{contact_id}",
            headers={"X-Tenant-ID": BAKERY_TENANT_ID},
            json={"full_name": "Hacked Name"}
        )
        assert res_cross.status_code == 404
    finally:
        db.close()


# ------------------------------------------------------------------------------
# 5. RECEPTION WALK-IN ENTRY & CHECK-IN
# ------------------------------------------------------------------------------
def test_clinic_walk_in_entry_creates_appointment_and_queue(client):
    """Tests Reception walk-in entry generating an appointment, live token, and queue entry."""
    res_docs = client.get("/api/v1/clinic/doctors", headers={"X-Tenant-ID": CLINIC_TENANT_ID})
    doctor_id = res_docs.json()[0]["id"]

    walk_in_payload = {
        "patient_name": "Walkin Asad Khan",
        "patient_phone": f"92366{uuid.uuid4().hex[:7]}",
        "doctor_id": doctor_id,
        "symptoms": "Severe headache and fever"
    }

    res = client.post(
        "/api/v1/clinic/walk-in",
        headers={"X-Tenant-ID": CLINIC_TENANT_ID},
        json=walk_in_payload
    )
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "CHECKED_IN"
    assert "queue_token" in data
    assert "appointment_id" in data
    assert "is_walk_in" in data
    assert data["patient_name"] == walk_in_payload["patient_name"]

    # Verify patient ticket can be queried immediately using the appointment_id
    t_res = client.get(
        f"/api/v1/clinic/patient/ticket/{data['appointment_id']}",
        headers={"X-Tenant-ID": CLINIC_TENANT_ID}
    )
    assert t_res.status_code == 200
    ticket = t_res.json()
    assert ticket["queue_token"] == data["queue_token"]
    assert ticket["status"] == "CHECKED_IN"
    assert "estimated_wait_minutes" in ticket


# ------------------------------------------------------------------------------
# 6. DOCTOR QUEUE WORKFLOW: CALL NEXT, START, COMPLETE
# ------------------------------------------------------------------------------
def test_clinic_doctor_queue_lifecycle(client):
    """Tests Doctor's workflow: Call Next -> Start Consultation -> Complete Consultation."""
    res_docs = client.get("/api/v1/clinic/doctors", headers={"X-Tenant-ID": CLINIC_TENANT_ID})
    doctor_id = res_docs.json()[0]["id"]

    # Add a walk-in patient to ensure queue has someone waiting
    walk_in = client.post(
        "/api/v1/clinic/walk-in",
        headers={"X-Tenant-ID": CLINIC_TENANT_ID},
        json={
            "patient_name": "Doctor Queue Test",
            "patient_phone": f"92355{uuid.uuid4().hex[:7]}",
            "doctor_id": doctor_id
        }
    ).json()
    app_id = walk_in["appointment_id"]

    # 1. Doctor calls next patient
    call_res = client.post(
        "/api/v1/clinic/doctor/call-next",
        headers={"X-Tenant-ID": CLINIC_TENANT_ID},
        json={"doctor_id": doctor_id}
    )
    assert call_res.status_code == 200
    called = call_res.json()
    assert called["status"] == "PATIENT_CALLED"
    called_app_id = called["appointment_id"]

    # 2. Doctor starts consultation
    start_res = client.post(
        "/api/v1/clinic/doctor/start-consultation",
        headers={"X-Tenant-ID": CLINIC_TENANT_ID},
        json={"appointment_id": called_app_id}
    )
    assert start_res.status_code == 200
    started = start_res.json()
    assert started["status"] == "IN_CONSULTATION"

    # 3. Doctor completes consultation
    comp_res = client.post(
        "/api/v1/clinic/doctor/complete-consultation",
        headers={"X-Tenant-ID": CLINIC_TENANT_ID},
        json={
            "appointment_id": called_app_id,
            "notes": "Prescribed Panadol 500mg TDS for 3 days. Advised complete rest."
        }
    )
    assert comp_res.status_code == 200
    completed = comp_res.json()
    assert completed["status"] == "COMPLETED"


# ------------------------------------------------------------------------------
# 7. DELAY BROADCAST NOTIFICATIONS
# ------------------------------------------------------------------------------
def test_clinic_delay_broadcast(client):
    """Tests broadcasting a delay to patients waiting for a doctor."""
    res_docs = client.get("/api/v1/clinic/doctors", headers={"X-Tenant-ID": CLINIC_TENANT_ID})
    doctor_id = res_docs.json()[0]["id"]

    delay_payload = {
        "doctor_id": doctor_id,
        "delay_minutes": 25,
        "reason": "Emergency surgery in progress"
    }

    res = client.post(
        "/api/v1/clinic/queue/delay-broadcast",
        headers={"X-Tenant-ID": CLINIC_TENANT_ID},
        json=delay_payload
    )
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "DELAY_BROADCASTED"
    assert data["delay_minutes"] == 25
    assert "patients_notified_count" in data


# ------------------------------------------------------------------------------
# 8. REAL-TIME EVENT BROADCASTER
# ------------------------------------------------------------------------------
def test_realtime_clinic_broadcaster():
    """Verifies that broadcaster registers queues and streams events."""
    async def _run():
        queue = broadcaster.subscribe(CLINIC_TENANT_ID)
        try:
            # Broadcast test event
            test_payload = {"action": "TEST_BROADCAST", "timestamp": "2026-11-23T12:00:00Z"}
            await broadcaster.broadcast(CLINIC_TENANT_ID, "TEST_EVENT", test_payload)

            # Retrieve message from queue
            event = await queue.get()
            assert event["event"] == "TEST_EVENT"
            assert event["data"]["action"] == "TEST_BROADCAST"
        finally:
            broadcaster.unsubscribe(CLINIC_TENANT_ID, queue)

    asyncio.run(_run())


def test_realtime_clinic_sse_keepalive_and_event_delivery():
    """Verifies SSE generator emits CONNECTED, keepalive heartbeats on idle, and broadcast events."""
    async def _run():
        gen = broadcaster.event_generator(CLINIC_TENANT_ID, keepalive_interval=0.05)
        try:
            first_frame = await gen.__anext__()
            assert first_frame.startswith("event: CONNECTED\n")

            keepalive_frame = await gen.__anext__()
            assert keepalive_frame == ": keepalive\n\n"

            await broadcaster.broadcast(CLINIC_TENANT_ID, "QUEUE_UPDATED", {"ticket_number": "A-001"})
            event_frame = await gen.__anext__()
            assert event_frame.startswith("event: QUEUE_UPDATED\n")
            assert '"A-001"' in event_frame
        finally:
            await gen.aclose()

    asyncio.run(_run())


# ------------------------------------------------------------------------------
# 9. MILESTONE 5B: WHATSAPP INBOX FILTERS, QUICK REPLIES, ASSIGN & INTERNAL NOTES
# ------------------------------------------------------------------------------
def test_m5b_inbox_filters_quick_replies_assign_and_internal_notes(client):
    """Tests M5B /crm/conversations filters, /crm/quick-replies KB sources, /crm/staff, assign, and JSONB internal notes."""
    db = SessionLocal()
    test_phone = "+923009955441"
    contact_id = None
    conv_id = None
    temp_user_id = None
    try:
        db.execute(text(f"SET app.current_tenant_id = '{CLINIC_TENANT_ID}'"))
        from app.models.user import PlatformUser, TenantMembership
        conn = db.query(ChannelConnection).filter(
            ChannelConnection.tenant_id == uuid.UUID(CLINIC_TENANT_ID)
        ).first()
        assert conn is not None

        contact = db.query(PlatformContact).filter(
            PlatformContact.tenant_id == uuid.UUID(CLINIC_TENANT_ID),
            PlatformContact.customer_phone == test_phone,
        ).first()
        if not contact:
            contact = PlatformContact(
                tenant_id=uuid.UUID(CLINIC_TENANT_ID),
                customer_phone=test_phone,
                full_name="M5B Test Patient",
                tags=["M5B"],
                metadata_={},
            )
            db.add(contact)
            db.flush()
        contact_id = contact.id

        conv = TenantConversation(
            tenant_id=uuid.UUID(CLINIC_TENANT_ID),
            contact_id=contact.id,
            channel_connection_id=conn.id,
            session_key=f"m5b-test-{uuid.uuid4()}",
            status="PAUSED_FOR_HUMAN",
            ai_paused=True,
        )
        db.add(conv)
        db.flush()
        conv_id = conv.id

        db.add(
            TenantMessage(
                tenant_id=uuid.UUID(CLINIC_TENANT_ID),
                conversation_id=conv.id,
                sender_type="CUSTOMER",
                message_type="text",
                content="Hello, I need help at reception",
                delivery_status="DELIVERED",
            )
        )
        db.add(
            TenantMessage(
                tenant_id=uuid.UUID(CLINIC_TENANT_ID),
                conversation_id=conv.id,
                sender_type="CUSTOMER",
                message_type="text",
                content="Please reply when free",
                delivery_status="DELIVERED",
            )
        )
        db.commit()

        # 1. filter_mode=human & unassigned + real trailing customer count = 2
        res_human = client.get(
            "/api/v1/crm/conversations?filter_mode=human",
            headers={"X-Tenant-ID": CLINIC_TENANT_ID},
        )
        assert res_human.status_code == 200
        match_human = next((c for c in res_human.json() if c["id"] == str(conv_id)), None)
        assert match_human is not None
        assert match_human["pending_customer_count"] == 2
        assert match_human["contact"]["masked_phone"].endswith("5441")

        # 2. Staff listing + assign + filter_mode=mine
        res_staff = client.get("/api/v1/crm/staff", headers={"X-Tenant-ID": CLINIC_TENANT_ID})
        assert res_staff.status_code == 200
        staff_list = res_staff.json()
        if not staff_list:
            temp_user = PlatformUser(
                email=f"m5b-staff-{uuid.uuid4().hex[:6]}@clinic.local",
                password_hash="test-hash",
                full_name="M5B Receptionist",
                is_active=True,
            )
            db.add(temp_user)
            db.flush()
            temp_user_id = temp_user.id
            db.add(
                TenantMembership(
                    tenant_id=uuid.UUID(CLINIC_TENANT_ID),
                    user_id=temp_user.id,
                    role="STAFF",
                    is_active=True,
                )
            )
            db.commit()
            res_staff = client.get("/api/v1/crm/staff", headers={"X-Tenant-ID": CLINIC_TENANT_ID})
            assert res_staff.status_code == 200
            staff_list = res_staff.json()
        assert len(staff_list) >= 1
        assignee_id = staff_list[0]["user_id"]

        res_assign = client.post(
            f"/api/v1/crm/conversations/{conv_id}/assign",
            headers={"X-Tenant-ID": CLINIC_TENANT_ID},
            json={"assignee_user_id": assignee_id, "staff_user_id": assignee_id},
        )
        assert res_assign.status_code == 200
        assert res_assign.json()["assigned_user_id"] == assignee_id

        res_mine = client.get(
            f"/api/v1/crm/conversations?filter_mode=mine&staff_user_id={assignee_id}",
            headers={"X-Tenant-ID": CLINIC_TENANT_ID},
        )
        assert res_mine.status_code == 200
        assert any(c["id"] == str(conv_id) for c in res_mine.json())

        # 3. Quick replies sourced from tenant DB + KB
        res_qr = client.get("/api/v1/crm/quick-replies", headers={"X-Tenant-ID": CLINIC_TENANT_ID})
        assert res_qr.status_code == 200
        qr_data = res_qr.json()
        assert len(qr_data["templates"]) >= 2
        assert isinstance(qr_data["kb_sources"], list)

        # 4. Internal non-clinical note persistence (JSONB flag_modified fix)
        note_text = f"Patient prefers Urdu callback #{uuid.uuid4().hex[:6]}"
        res_note = client.patch(
            f"/api/v1/crm/contacts/{contact_id}",
            headers={"X-Tenant-ID": CLINIC_TENANT_ID},
            json={"internal_note": note_text, "staff_user_id": assignee_id},
        )
        assert res_note.status_code == 200
        assert any(n["text"] == note_text for n in res_note.json()["internal_notes"])

        # Confirm persisted in fresh GET thread & 24h window open
        res_thread = client.get(
            f"/api/v1/crm/conversations/{conv_id}",
            headers={"X-Tenant-ID": CLINIC_TENANT_ID},
        )
        assert res_thread.status_code == 200
        thread = res_thread.json()
        assert thread["window_24h"]["window_open"] is True
        assert thread["window_24h"]["seconds_remaining"] > 0
        assert any(n["text"] == note_text for n in thread["patient_context"]["internal_notes"])
    finally:
        # Clean up temporary test artifacts cleanly
        try:
            db.execute(text(f"SET app.current_tenant_id = '{CLINIC_TENANT_ID}'"))
            if conv_id:
                db.query(TenantMessage).filter(TenantMessage.conversation_id == conv_id).delete()
                db.query(TenantConversation).filter(TenantConversation.id == conv_id).delete()
            if contact_id:
                db.query(PlatformContact).filter(PlatformContact.id == contact_id).delete()
            if temp_user_id:
                db.query(TenantMembership).filter(
                    TenantMembership.tenant_id == uuid.UUID(CLINIC_TENANT_ID),
                    TenantMembership.user_id == temp_user_id,
                ).delete()
                db.query(PlatformUser).filter(PlatformUser.id == temp_user_id).delete()
            db.commit()
        except Exception:
            db.rollback()
        db.close()
