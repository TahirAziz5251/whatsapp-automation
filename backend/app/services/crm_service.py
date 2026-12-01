import uuid
from datetime import datetime, timezone, timedelta
from typing import Dict, Any, List, Optional
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified
from sqlalchemy import text, desc

from app.models.communication import TenantConversation, TenantMessage, TenantOutboxMessage, TenantAuditEvent
from app.models.contact import PlatformContact
from app.models.tenant import ChannelConnection, PlatformTenant
from app.models.clinic import ClinicBranch, ClinicDoctor, ClinicAppointment
from app.models.user import PlatformUser, TenantMembership
from app.services.clinic_service import (
    _get_tenant_timezone_and_now,
    _load_active_kb_docs_for_tenant,
    _mask_phone_display,
)

def record_audit_event_db(
    db: Session,
    tenant_id: str,
    actor_type: str,
    action: str,
    actor_id: Optional[str] = None,
    resource_type: Optional[str] = None,
    resource_id: Optional[str] = None,
    details: Optional[Dict[str, Any]] = None,
    ip_address: Optional[str] = None
) -> TenantAuditEvent:
    """Records an immutable audit event under tenant RLS."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))

    audit = TenantAuditEvent(
        tenant_id=tenant_uuid,
        actor_type=actor_type,
        actor_id=actor_id,
        action=action,
        resource_type=resource_type,
        resource_id=resource_id,
        details=details or {},
        ip_address=ip_address
    )
    db.add(audit)
    db.flush()
    return audit


def _resolve_branch_row(
    db: Session,
    tenant_uuid: uuid.UUID,
    branch_id: Optional[str] = None,
) -> Optional[ClinicBranch]:
    if not branch_id:
        return None
    branches = db.query(ClinicBranch).filter(ClinicBranch.tenant_id == tenant_uuid).all()
    if not branches:
        return None
    val = str(branch_id).strip()
    for b in branches:
        if str(b.id) == val or b.slug == val or b.code.lower() == val.lower():
            return b
    return None


def _count_trailing_customer_messages(
    db: Session,
    tenant_uuid: uuid.UUID,
    conv_id: uuid.UUID,
) -> int:
    """Counts consecutive recent CUSTOMER messages not yet answered by AI or staff."""
    recent_msgs = (
        db.query(TenantMessage.sender_type)
        .filter(
            TenantMessage.tenant_id == tenant_uuid,
            TenantMessage.conversation_id == conv_id,
        )
        .order_by(desc(TenantMessage.created_at))
        .limit(20)
        .all()
    )
    count = 0
    for (sender_type,) in recent_msgs:
        if sender_type == "CUSTOMER":
            count += 1
        elif sender_type in ("AI_AGENT", "HUMAN_STAFF"):
            break
    return count


def _compute_24h_window(
    last_customer_at: Optional[datetime],
    now_utc: datetime,
) -> Dict[str, Any]:
    if not last_customer_at:
        return {
            "window_open": False,
            "last_customer_message_at": None,
            "window_expires_at": None,
            "seconds_remaining": 0,
        }
    dt = last_customer_at if last_customer_at.tzinfo else last_customer_at.replace(tzinfo=timezone.utc)
    expires_at = dt + timedelta(hours=24)
    remaining = max(0, int((expires_at - now_utc).total_seconds()))
    return {
        "window_open": remaining > 0,
        "last_customer_message_at": dt.isoformat(),
        "window_expires_at": expires_at.isoformat(),
        "seconds_remaining": remaining,
    }


def _build_patient_appointment_context(
    db: Session,
    tenant_uuid: uuid.UUID,
    contact_id: uuid.UUID,
    now_local: datetime,
    arrival_minutes: int = 15,
) -> Dict[str, Any]:
    """Queries PostgreSQL clinic_appointments & clinic_doctors for live right-pane patient context."""
    today = now_local.date()
    upcoming = (
        db.query(ClinicAppointment, ClinicDoctor)
        .join(
            ClinicDoctor,
            (ClinicAppointment.tenant_id == ClinicDoctor.tenant_id)
            & (ClinicAppointment.doctor_id == ClinicDoctor.id),
        )
        .filter(
            ClinicAppointment.tenant_id == tenant_uuid,
            ClinicAppointment.contact_id == contact_id,
            ClinicAppointment.appointment_date >= today,
            ClinicAppointment.status.in_(["BOOKED", "CONFIRMED", "CHECKED_IN", "CALLED", "IN_CONSULTATION"]),
        )
        .order_by(ClinicAppointment.appointment_date.asc(), ClinicAppointment.slot_time.asc())
        .first()
    )

    next_appt_dto: Optional[Dict[str, Any]] = None
    if upcoming:
        appt, doc = upcoming
        slot_str = appt.slot_time.strftime("%H:%M")
        slot_disp = appt.slot_time.strftime("%I:%M %p").lstrip("0")
        is_late = (
            appt.appointment_date == today
            and appt.status in ("BOOKED", "CONFIRMED")
            and now_local.time() > appt.slot_time
        )
        next_appt_dto = {
            "id": str(appt.id),
            "appointment_number": appt.appointment_number,
            "queue_token": appt.queue_token,
            "doctor_id": str(doc.id),
            "doctor_name": doc.name,
            "specialty": doc.specialty,
            "room_number": doc.room_number,
            "appointment_date": appt.appointment_date.isoformat(),
            "slot_time": slot_str,
            "slot_time_display": slot_disp,
            "status": appt.status,
            "symptoms": appt.symptoms,
            "is_today": appt.appointment_date == today,
            "is_late": is_late,
            "arrival_minutes": arrival_minutes,
        }

    completed = (
        db.query(ClinicAppointment, ClinicDoctor)
        .join(
            ClinicDoctor,
            (ClinicAppointment.tenant_id == ClinicDoctor.tenant_id)
            & (ClinicAppointment.doctor_id == ClinicDoctor.id),
        )
        .filter(
            ClinicAppointment.tenant_id == tenant_uuid,
            ClinicAppointment.contact_id == contact_id,
            ClinicAppointment.status == "COMPLETED",
        )
        .order_by(desc(ClinicAppointment.appointment_date), desc(ClinicAppointment.slot_time))
        .first()
    )
    last_visit_dto: Optional[Dict[str, Any]] = None
    if completed:
        c_appt, c_doc = completed
        last_visit_dto = {
            "id": str(c_appt.id),
            "appointment_number": c_appt.appointment_number,
            "queue_token": c_appt.queue_token,
            "doctor_name": c_doc.name,
            "appointment_date": c_appt.appointment_date.isoformat(),
        }

    return {
        "next_appointment": next_appt_dto,
        "last_visit": last_visit_dto,
    }


def list_conversations_db(
    db: Session,
    tenant_id: str,
    status: Optional[str] = None,
    ai_paused: Optional[bool] = None,
    search: Optional[str] = None,
    branch_id: Optional[str] = None,
    filter_mode: Optional[str] = None,
    staff_user_id: Optional[str] = None,
    limit: int = 50,
    offset: int = 0
) -> List[Dict[str, Any]]:
    """Lists conversations in the staff CRM inbox with contact metadata, real trailing unread count, and appointment context."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))

    tenant = db.query(PlatformTenant).filter(PlatformTenant.id == tenant_uuid).first()
    arrival_minutes = int(((tenant.settings or {}).get("arrival_minutes") if tenant else None) or 15)
    _, now_local = _get_tenant_timezone_and_now(db, tenant_id)

    query = db.query(TenantConversation, PlatformContact).join(
        PlatformContact,
        (TenantConversation.tenant_id == PlatformContact.tenant_id) &
        (TenantConversation.contact_id == PlatformContact.id)
    ).filter(TenantConversation.tenant_id == tenant_uuid)

    branch_row = _resolve_branch_row(db, tenant_uuid, branch_id)
    if branch_row is not None:
        if branch_row.is_default:
            query = query.filter(
                (TenantConversation.branch_id == branch_row.id) | (TenantConversation.branch_id.is_(None))
            )
        else:
            query = query.filter(TenantConversation.branch_id == branch_row.id)

    if status:
        query = query.filter(TenantConversation.status == status)
    if ai_paused is not None:
        query = query.filter(TenantConversation.ai_paused == ai_paused)

    mode = (filter_mode or "").strip().lower()
    if mode == "human":
        query = query.filter(
            (TenantConversation.ai_paused.is_(True)) | (TenantConversation.status == "PAUSED_FOR_HUMAN")
        )
    elif mode == "unassigned":
        query = query.filter(TenantConversation.assigned_user_id.is_(None))
    elif mode == "mine":
        if staff_user_id:
            try:
                query = query.filter(TenantConversation.assigned_user_id == uuid.UUID(str(staff_user_id)))
            except ValueError:
                return []
        else:
            return []

    if search:
        s = f"%{search.strip()}%"
        query = query.filter(
            (PlatformContact.customer_phone.ilike(s)) |
            (PlatformContact.full_name.ilike(s)) |
            (PlatformContact.push_name.ilike(s))
        )

    results = query.order_by(desc(TenantConversation.last_message_at)).offset(offset).limit(limit).all()

    staff_users = {
        str(u.id): u.full_name
        for u in db.query(PlatformUser)
        .join(TenantMembership, TenantMembership.user_id == PlatformUser.id)
        .filter(TenantMembership.tenant_id == tenant_uuid)
        .all()
    }

    inbox = []
    for conv, contact in results:
        last_msg = db.query(TenantMessage).filter(
            TenantMessage.tenant_id == tenant_uuid,
            TenantMessage.conversation_id == conv.id
        ).order_by(desc(TenantMessage.created_at)).first()

        pending_customer_count = _count_trailing_customer_messages(db, tenant_uuid, conv.id)
        appt_ctx = _build_patient_appointment_context(
            db, tenant_uuid, contact.id, now_local, arrival_minutes=arrival_minutes
        )
        next_appt = appt_ctx.get("next_appointment")
        meta = contact.metadata_ if isinstance(contact.metadata_, dict) else {}
        assigned_id_str = str(conv.assigned_user_id) if conv.assigned_user_id else None

        inbox.append({
            "id": str(conv.id),
            "branch_id": str(conv.branch_id) if conv.branch_id else None,
            "session_key": conv.session_key,
            "status": conv.status,
            "ai_paused": conv.ai_paused,
            "assigned_user_id": assigned_id_str,
            "assigned_user_name": staff_users.get(assigned_id_str) if assigned_id_str else None,
            "last_message_at": conv.last_message_at.isoformat() if conv.last_message_at else None,
            "pending_customer_count": pending_customer_count,
            "has_late_appointment": bool(next_appt and next_appt.get("is_late")),
            "next_appointment_summary": next_appt,
            "contact": {
                "id": str(contact.id),
                "customer_phone": contact.customer_phone,
                "masked_phone": _mask_phone_display(contact.customer_phone),
                "full_name": contact.full_name or contact.push_name or "WhatsApp User",
                "push_name": contact.push_name,
                "tags": contact.tags or [],
                "internal_notes": meta.get("internal_notes") or [],
            },
            "last_message": {
                "content": last_msg.content if last_msg else None,
                "sender_type": last_msg.sender_type if last_msg else None,
                "created_at": last_msg.created_at.isoformat() if last_msg else None
            } if last_msg else None
        })

    return inbox


def get_conversation_thread_db(
    db: Session,
    tenant_id: str,
    conversation_id: str
) -> Optional[Dict[str, Any]]:
    """Retrieves full conversation details, chronological thread, 24h window status, and appointment context."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    conv_uuid = uuid.UUID(str(conversation_id))

    row = db.query(TenantConversation, PlatformContact).join(
        PlatformContact,
        (TenantConversation.tenant_id == PlatformContact.tenant_id) &
        (TenantConversation.contact_id == PlatformContact.id)
    ).filter(
        TenantConversation.tenant_id == tenant_uuid,
        TenantConversation.id == conv_uuid
    ).first()

    if not row:
        return None

    conv, contact = row

    messages = db.query(TenantMessage).filter(
        TenantMessage.tenant_id == tenant_uuid,
        TenantMessage.conversation_id == conv.id
    ).order_by(TenantMessage.created_at.asc()).all()

    tenant = db.query(PlatformTenant).filter(PlatformTenant.id == tenant_uuid).first()
    arrival_minutes = int(((tenant.settings or {}).get("arrival_minutes") if tenant else None) or 15)
    _, now_local = _get_tenant_timezone_and_now(db, tenant_id)
    now_utc = datetime.now(timezone.utc)

    last_customer_at = next(
        (m.created_at for m in reversed(messages) if m.sender_type == "CUSTOMER"),
        None,
    )
    window_24h = _compute_24h_window(last_customer_at, now_utc)
    appt_ctx = _build_patient_appointment_context(
        db, tenant_uuid, contact.id, now_local, arrival_minutes=arrival_minutes
    )

    assigned_user_name: Optional[str] = None
    if conv.assigned_user_id:
        u = db.query(PlatformUser).filter(PlatformUser.id == conv.assigned_user_id).first()
        if u:
            assigned_user_name = u.full_name

    meta = contact.metadata_ if isinstance(contact.metadata_, dict) else {}

    return {
        "id": str(conv.id),
        "branch_id": str(conv.branch_id) if conv.branch_id else None,
        "session_key": conv.session_key,
        "status": conv.status,
        "ai_paused": conv.ai_paused,
        "assigned_user_id": str(conv.assigned_user_id) if conv.assigned_user_id else None,
        "assigned_user_name": assigned_user_name,
        "last_message_at": conv.last_message_at.isoformat() if conv.last_message_at else None,
        "window_24h": window_24h,
        "patient_context": {
            "next_appointment": appt_ctx.get("next_appointment"),
            "last_visit": appt_ctx.get("last_visit"),
            "consent_whatsapp": True,
            "internal_notes": meta.get("internal_notes") or [],
            "clinical_notes_hidden": True,
        },
        "contact": {
            "id": str(contact.id),
            "customer_phone": contact.customer_phone,
            "masked_phone": _mask_phone_display(contact.customer_phone),
            "full_name": contact.full_name or contact.push_name or "WhatsApp User",
            "push_name": contact.push_name,
            "email": contact.email,
            "tags": contact.tags or [],
            "metadata": meta,
        },
        "messages": [
            {
                "id": str(m.id),
                "sender_type": m.sender_type,
                "message_type": m.message_type,
                "content": m.content,
                "media_url": m.media_url,
                "delivery_status": m.delivery_status,
                "metadata": m.metadata_ or {},
                "created_at": m.created_at.isoformat()
            }
            for m in messages
        ]
    }


def toggle_ai_pause_db(
    db: Session,
    tenant_id: str,
    conversation_id: str,
    pause_ai: bool,
    staff_user_id: Optional[str] = None
) -> Dict[str, Any]:
    """Toggles human takeover mode (ai_paused) and records audit trail."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    conv_uuid = uuid.UUID(str(conversation_id))

    conv = db.query(TenantConversation).filter(
        TenantConversation.tenant_id == tenant_uuid,
        TenantConversation.id == conv_uuid
    ).first()

    if not conv:
        return {"status": "ERROR", "message": "Conversation not found"}

    conv.ai_paused = pause_ai
    conv.status = "PAUSED_FOR_HUMAN" if pause_ai else "ACTIVE"
    if pause_ai and staff_user_id:
        try:
            conv.assigned_user_id = uuid.UUID(str(staff_user_id))
        except ValueError:
            pass
    conv.updated_at = datetime.now(timezone.utc)

    # Record Audit Event
    action = "CONVERSATION_AI_PAUSED" if pause_ai else "CONVERSATION_AI_RESUMED"
    record_audit_event_db(
        db=db,
        tenant_id=tenant_id,
        actor_type="USER",
        actor_id=staff_user_id or "staff",
        action=action,
        resource_type="CONVERSATION",
        resource_id=str(conv.id),
        details={"ai_paused": pause_ai, "status": conv.status}
    )

    db.commit()

    return {
        "status": "SUCCESS",
        "conversation_id": str(conv.id),
        "ai_paused": conv.ai_paused,
        "conversation_status": conv.status
    }


def staff_send_message_db(
    db: Session,
    tenant_id: str,
    conversation_id: str,
    staff_user_id: str,
    text_content: str
) -> Dict[str, Any]:
    """Staff sends a manual WhatsApp message to patient/customer."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    conv_uuid = uuid.UUID(str(conversation_id))

    conv = db.query(TenantConversation).filter(
        TenantConversation.tenant_id == tenant_uuid,
        TenantConversation.id == conv_uuid
    ).first()

    if not conv:
        return {"status": "ERROR", "message": "Conversation not found"}

    contact = db.query(PlatformContact).filter(
        PlatformContact.tenant_id == tenant_uuid,
        PlatformContact.id == conv.contact_id
    ).first()

    if not contact:
        return {"status": "ERROR", "message": "Contact not found"}

    # 1. Persist in tenant_messages as HUMAN_STAFF
    staff_msg = TenantMessage(
        tenant_id=tenant_uuid,
        conversation_id=conv.id,
        sender_type="HUMAN_STAFF",
        message_type="text",
        content=text_content,
        delivery_status="SENT",
        metadata_={"staff_user_id": str(staff_user_id)}
    )
    db.add(staff_msg)

    # 2. Enqueue in tenant_outbox_messages for WhatsApp dispatch
    conn = db.query(ChannelConnection).filter(
        ChannelConnection.tenant_id == tenant_uuid,
        ChannelConnection.status == "CONNECTED"
    ).first()

    outbox_entry = None
    if conn:
        outbox_entry = TenantOutboxMessage(
            tenant_id=tenant_uuid,
            channel_connection_id=conn.id,
            recipient_phone=contact.customer_phone,
            message_type="text",
            payload={"text": text_content},
            status="PENDING"
        )
        db.add(outbox_entry)

    conv.last_message_at = datetime.now(timezone.utc)

    # 3. Record Audit Event
    record_audit_event_db(
        db=db,
        tenant_id=tenant_id,
        actor_type="USER",
        actor_id=str(staff_user_id),
        action="STAFF_MANUAL_MESSAGE_SENT",
        resource_type="MESSAGE",
        resource_id=str(staff_msg.id),
        details={"recipient_phone": contact.customer_phone, "text_length": len(text_content)}
    )

    db.commit()

    return {
        "status": "SUCCESS",
        "message_id": str(staff_msg.id),
        "conversation_id": str(conv.id),
        "recipient_phone": contact.customer_phone,
        "content": text_content,
        "outbox_enqueued": bool(outbox_entry)
    }


def update_contact_crm_db(
    db: Session,
    tenant_id: str,
    contact_id: str,
    full_name: Optional[str] = None,
    email: Optional[str] = None,
    tags: Optional[List[str]] = None,
    metadata: Optional[Dict[str, Any]] = None,
    internal_note: Optional[str] = None,
    staff_user_id: Optional[str] = None
) -> Dict[str, Any]:
    """Updates customer/patient profile tags, non-clinical internal desk notes, and metadata."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    contact_uuid = uuid.UUID(str(contact_id))

    contact = db.query(PlatformContact).filter(
        PlatformContact.tenant_id == tenant_uuid,
        PlatformContact.id == contact_uuid
    ).first()

    if not contact:
        return {"status": "ERROR", "message": "Contact not found"}

    updated_fields: List[str] = []
    if full_name is not None:
        contact.full_name = full_name
        updated_fields.append("full_name")
    if email is not None:
        contact.email = email
        updated_fields.append("email")
    if tags is not None:
        contact.tags = list(tags)
        updated_fields.append("tags")

    curr_meta = dict(contact.metadata_ or {})
    meta_changed = False
    if metadata is not None:
        curr_meta.update(metadata)
        meta_changed = True
        updated_fields.append("metadata")

    note_clean = (internal_note or "").strip()
    if note_clean:
        author_name = "Reception Staff"
        if staff_user_id:
            try:
                u = db.query(PlatformUser).filter(PlatformUser.id == uuid.UUID(str(staff_user_id))).first()
                if u:
                    author_name = u.full_name
            except ValueError:
                pass
        notes_list = list(curr_meta.get("internal_notes") or [])
        notes_list.insert(
            0,
            {
                "id": str(uuid.uuid4()),
                "text": note_clean,
                "author": author_name,
                "created_at": datetime.now(timezone.utc).isoformat(),
            },
        )
        curr_meta["internal_notes"] = notes_list[:50]
        meta_changed = True
        updated_fields.append("internal_notes")

    if meta_changed:
        contact.metadata_ = curr_meta
        flag_modified(contact, "metadata_")

    contact.updated_at = datetime.now(timezone.utc)

    # Record Audit Event
    record_audit_event_db(
        db=db,
        tenant_id=tenant_id,
        actor_type="USER",
        actor_id=staff_user_id or "staff",
        action="CONTACT_INTERNAL_NOTE_ADDED" if note_clean else "CONTACT_UPDATED",
        resource_type="CONTACT",
        resource_id=str(contact.id),
        details={"tags": contact.tags, "updated_fields": updated_fields or ["profile"]}
    )

    db.commit()

    return {
        "status": "SUCCESS",
        "contact_id": str(contact.id),
        "customer_phone": contact.customer_phone,
        "full_name": contact.full_name,
        "tags": contact.tags,
        "metadata": contact.metadata_,
        "internal_notes": (contact.metadata_ or {}).get("internal_notes") or [],
    }


def list_audit_events_db(
    db: Session,
    tenant_id: str,
    action: Optional[str] = None,
    actor_type: Optional[str] = None,
    limit: int = 50,
    offset: int = 0
) -> List[Dict[str, Any]]:
    """Lists tenant audit events chronologically."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))

    query = db.query(TenantAuditEvent).filter(TenantAuditEvent.tenant_id == tenant_uuid)

    if action:
        query = query.filter(TenantAuditEvent.action == action)
    if actor_type:
        query = query.filter(TenantAuditEvent.actor_type == actor_type)

    events = query.order_by(desc(TenantAuditEvent.created_at)).offset(offset).limit(limit).all()

    return [
        {
            "id": str(e.id),
            "actor_type": e.actor_type,
            "actor_id": e.actor_id,
            "action": e.action,
            "resource_type": e.resource_type,
            "resource_id": e.resource_id,
            "details": e.details or {},
            "ip_address": e.ip_address,
            "created_at": e.created_at.isoformat()
        }
        for e in events
    ]


def list_clinic_staff_db(db: Session, tenant_id: str) -> List[Dict[str, Any]]:
    """Lists active staff/reception/manager/doctor members of a tenant for conversation assignment."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))

    rows = (
        db.query(TenantMembership, PlatformUser)
        .join(PlatformUser, TenantMembership.user_id == PlatformUser.id)
        .filter(
            TenantMembership.tenant_id == tenant_uuid,
            TenantMembership.is_active.is_(True),
            PlatformUser.is_active.is_(True),
        )
        .order_by(PlatformUser.full_name.asc())
        .all()
    )

    return [
        {
            "user_id": str(user.id),
            "full_name": user.full_name,
            "email": user.email,
            "role": membership.role,
        }
        for membership, user in rows
    ]


def assign_conversation_db(
    db: Session,
    tenant_id: str,
    conversation_id: str,
    assignee_user_id: Optional[str] = None,
    actor_user_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Assigns or unassigns a WhatsApp conversation to a tenant colleague and writes an audit trail."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    conv_uuid = uuid.UUID(str(conversation_id))

    conv = db.query(TenantConversation).filter(
        TenantConversation.tenant_id == tenant_uuid,
        TenantConversation.id == conv_uuid,
    ).first()
    if not conv:
        return {"status": "ERROR", "message": "Conversation not found"}

    assigned_uuid: Optional[uuid.UUID] = None
    assigned_name: Optional[str] = None

    if assignee_user_id:
        try:
            candidate_uuid = uuid.UUID(str(assignee_user_id))
        except ValueError:
            return {"status": "ERROR", "message": "Invalid staff user ID"}

        member_row = (
            db.query(TenantMembership, PlatformUser)
            .join(PlatformUser, TenantMembership.user_id == PlatformUser.id)
            .filter(
                TenantMembership.tenant_id == tenant_uuid,
                TenantMembership.user_id == candidate_uuid,
                TenantMembership.is_active.is_(True),
            )
            .first()
        )
        if not member_row:
            return {"status": "ERROR", "message": "Staff user does not belong to this tenant"}
        _, user_obj = member_row
        assigned_uuid = user_obj.id
        assigned_name = user_obj.full_name

    conv.assigned_user_id = assigned_uuid
    conv.updated_at = datetime.now(timezone.utc)

    record_audit_event_db(
        db=db,
        tenant_id=tenant_id,
        actor_type="USER",
        actor_id=actor_user_id or "staff",
        action="CONVERSATION_ASSIGNED",
        resource_type="CONVERSATION",
        resource_id=str(conv.id),
        details={
            "assigned_user_id": str(assigned_uuid) if assigned_uuid else None,
            "assigned_user_name": assigned_name,
        },
    )
    db.commit()

    return {
        "status": "SUCCESS",
        "conversation_id": str(conv.id),
        "assigned_user_id": str(assigned_uuid) if assigned_uuid else None,
        "assigned_user_name": assigned_name,
    }


def _extract_clean_kb_snippet(content: str, max_len: int = 210) -> str:
    lines = []
    for raw_line in (content or "").splitlines():
        cleaned = raw_line.strip().lstrip("#*- ").strip()
        if cleaned:
            lines.append(cleaned)
        if len(" ".join(lines)) >= max_len:
            break
    joined = " ".join(lines).strip()
    if len(joined) <= max_len:
        return joined
    cut = joined[:max_len].rsplit(" ", 1)[0].strip()
    return f"{cut}..." if cut else joined[:max_len]


def get_inbox_quick_replies_db(
    db: Session,
    tenant_id: str,
    branch_id: Optional[str] = None,
    doctor_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Builds receptionist WhatsApp quick-reply templates strictly from tenant DB + active Knowledge Base docs."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))

    tenant = db.query(PlatformTenant).filter(PlatformTenant.id == tenant_uuid).first()
    if not tenant:
        return {"templates": [], "kb_sources": []}

    settings_dict = tenant.settings or {}
    arrival_minutes = int(settings_dict.get("arrival_minutes") or 15)
    templates: List[Dict[str, str]] = [
        {
            "id": "policy-arrival",
            "label": f"Arrive {arrival_minutes} min early",
            "text": f"Please arrive {arrival_minutes} minutes prior to your scheduled appointment time for check-in.",
            "source": "Clinic Policy",
        }
    ]

    branch_row = _resolve_branch_row(db, tenant_uuid, branch_id)
    if not branch_row:
        branch_row = (
            db.query(ClinicBranch)
            .filter(ClinicBranch.tenant_id == tenant_uuid, ClinicBranch.status == "ACTIVE")
            .order_by(ClinicBranch.is_default.desc(), ClinicBranch.created_at.asc())
            .first()
        )
    if branch_row:
        addr_part = f" Address: {branch_row.address}." if branch_row.address else ""
        templates.append(
            {
                "id": f"branch-{branch_row.code.lower()}",
                "label": f"{branch_row.code} Hours & Address",
                "text": f"{branch_row.name} hours: {branch_row.hours_label}.{addr_part}",
                "source": f"Branch ({branch_row.code})",
            }
        )

    doc_row: Optional[ClinicDoctor] = None
    if doctor_id:
        try:
            doc_row = (
                db.query(ClinicDoctor)
                .filter(
                    ClinicDoctor.tenant_id == tenant_uuid,
                    ClinicDoctor.id == uuid.UUID(str(doctor_id)),
                    ClinicDoctor.is_active.is_(True),
                )
                .first()
            )
        except ValueError:
            doc_row = None

    if not doc_row:
        doc_row = (
            db.query(ClinicDoctor)
            .filter(
                ClinicDoctor.tenant_id == tenant_uuid,
                ClinicDoctor.is_active.is_(True),
                ClinicDoctor.is_on_break.is_(True),
            )
            .first()
        )

    if doc_row:
        if doc_row.is_on_break:
            reason_txt = f" ({doc_row.break_reason})" if doc_row.break_reason else ""
            templates.append(
                {
                    "id": f"doc-break-{doc_row.id}",
                    "label": f"{doc_row.name} break update",
                    "text": f"{doc_row.name} is currently on a brief clinic break{reason_txt}. Thank you for your patience; we will call you shortly.",
                    "source": "Live Doctor Roster",
                }
            )
        room_txt = f"Room {doc_row.room_number}" if doc_row.room_number else "OPD"
        templates.append(
            {
                "id": f"doc-info-{doc_row.id}",
                "label": f"{doc_row.name} room & fee",
                "text": f"{doc_row.name} ({doc_row.specialty}) — {room_txt}. Consultation fee is PKR {int(float(doc_row.fee_pkr or 0)):,}.",
                "source": "Doctor Roster",
            }
        )

    kb_docs = _load_active_kb_docs_for_tenant(db, tenant)
    kb_sources: List[Dict[str, Any]] = []
    for doc in kb_docs[:4]:
        snippet = _extract_clean_kb_snippet(doc.get("content") or "")
        if not snippet:
            continue
        title = str(doc.get("title") or "Clinic FAQ").strip()
        templates.append(
            {
                "id": f"kb-{doc['id']}",
                "label": title if len(title) <= 28 else f"{title[:26]}..",
                "text": snippet,
                "source": f"KB: {title}",
            }
        )
        kb_sources.append(
            {
                "id": int(doc["id"]),
                "title": title,
                "doc_type": doc.get("doc_type"),
                "version": doc.get("version"),
            }
        )

    return {"templates": templates, "kb_sources": kb_sources}
