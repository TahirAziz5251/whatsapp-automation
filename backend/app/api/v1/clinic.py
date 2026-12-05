from fastapi import APIRouter, Depends, HTTPException, Header, Query, status
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session
from sqlalchemy import text
from typing import List, Optional, Dict, Any
import uuid
from pydantic import BaseModel, Field

from app.core.database import get_db
from app.models.clinic import ClinicDoctor, ClinicDoctorSchedule, ClinicAppointment, ClinicLiveQueue
from app.services.clinic_service import (
    check_in_patient_db,
    get_queue_status_db,
    walk_in_entry_db,
    call_next_patient_db,
    start_consultation_db,
    complete_consultation_db,
    assign_follow_up_task_db,
    toggle_doctor_break_db,
    delay_broadcast_db,
    get_patient_ticket_db,
    cancel_appointment_db,
    reschedule_appointment_db,
    get_owner_analytics_db,
    get_clinic_context_db,
    list_appointments_db,
    get_reception_dashboard_summary_db,
    get_live_queue_board_db,
    mark_arrived_db,
    mark_no_show_db,
    defer_appointment_db,
    toggle_walk_ins_db,
    page_doctor_db,
    transfer_appointment_doctor_db,
    get_doctor_schedule_db,
    cancel_appointment_db,
    reschedule_appointment_db,
    get_appointments_schedule_db,
    book_desk_appointment_db,
    lookup_patient_contact_db,
    get_walk_in_preview_db,
    list_patients_directory_db,
    create_patient_db,
    reveal_patient_phone_db,
    update_patient_consent_db,
    open_patient_inbox_db,
    request_duplicate_merge_db,
    list_followups_db,
    update_followup_status_db,
    send_followup_whatsapp_db,
    create_followup_task_for_contact_db,
    get_whatsapp_channel_status_db,
    request_whatsapp_pairing_code_db,
    get_doctors_availability_db,
    flag_doctor_late_db,
    get_clinic_services_db,
    create_clinic_service_db,
    update_clinic_service_db,
    update_tariff_policy_db,
    get_clinic_reports_db,
)
from app.services.clinic_event_broadcaster import broadcaster

router = APIRouter(prefix="/clinic", tags=["Clinic & Hospital OPD"])

def get_tenant_db(x_tenant_id: str = Header(..., alias="X-Tenant-ID"), db: Session = Depends(get_db)) -> Session:
    try:
        uuid.UUID(x_tenant_id)
    except ValueError:
        raise HTTPException(status_code=400, detail="Invalid X-Tenant-ID UUID format")
    db.execute(text(f"SET app.current_tenant_id = '{x_tenant_id}'"))
    return db

# Request Models
class WalkInRequest(BaseModel):
    patient_name: str = Field(..., min_length=2)
    patient_phone: Optional[str] = ""
    doctor_id: str = Field(...)
    symptoms: Optional[str] = "Walk-in Urgent Consultation"
    priority: str = Field("NORMAL", description="NORMAL or STAT")

class CallNextRequest(BaseModel):
    doctor_id: str = Field(...)
    appointment_id: Optional[str] = None

class WalkInPauseRequest(BaseModel):
    doctor_id: str = Field(...)
    paused: bool = Field(...)

class PageDoctorRequest(BaseModel):
    doctor_id: str = Field(...)
    message: Optional[str] = "Front desk requires cabin attention"

class TransferDoctorRequest(BaseModel):
    target_doctor_id: str = Field(...)
    reason: Optional[str] = None

class DeskBookRequest(BaseModel):
    patient_name: str = Field(..., min_length=2)
    patient_phone: Optional[str] = Field(None)
    contact_id: Optional[str] = Field(None, description="Optional existing contact UUID when booking with masked phone")
    doctor_id: str = Field(...)
    appointment_date: str = Field(..., description="YYYY-MM-DD")
    slot_time: str = Field(..., description="e.g. 10:30 AM")
    symptoms: Optional[str] = "General Consultation"


class CreatePatientRequest(BaseModel):
    full_name: str = Field(..., min_length=2)
    patient_phone: str = Field(..., min_length=7)
    age: Optional[int] = Field(None, ge=0, le=130)
    gender: Optional[str] = Field(None, max_length=24)
    email: Optional[str] = None
    whatsapp_consent: Optional[str] = "NEW"
    staff_user_id: Optional[str] = None


class PatientConsentRequest(BaseModel):
    consent_status: str = Field(..., description="OPTED_IN, OPTED_OUT, or NO_REPLY")
    staff_user_id: Optional[str] = None


class DuplicateMergeRequest(BaseModel):
    duplicate_contact_id: str = Field(...)
    reason: Optional[str] = None
    staff_user_id: Optional[str] = None


class FollowUpCreateRequest(BaseModel):
    contact_id: str = Field(...)
    task: str = Field(..., min_length=2, max_length=250)
    appointment_id: Optional[str] = None
    staff_user_id: Optional[str] = None


class FollowUpStatusUpdateRequest(BaseModel):
    status: str = Field(..., description="PENDING, CONTACTED, COMPLETED, or DISMISSED")
    note: Optional[str] = None
    staff_user_id: Optional[str] = None


class FollowUpSendWhatsappRequest(BaseModel):
    message: str = Field(..., min_length=2, max_length=1500)
    staff_user_id: Optional[str] = None

class WhatsAppPairCodeRequest(BaseModel):
    phone_number: Optional[str] = Field(
        None,
        description="WhatsApp phone number in international format without spaces (e.g. 923127118485). Defaults to branch channel phone.",
    )
    branch_id: Optional[str] = None
    gateway_url: Optional[str] = Field(
        None,
        description="Optional Evolution GO base URL override (e.g. http://192.168.1.31:4000).",
    )
    reset_stale_session: bool = False
    staff_user_id: Optional[str] = None

class ConsultationActionRequest(BaseModel):
    appointment_id: str = Field(...)
    notes: Optional[str] = None
    follow_up_task: Optional[str] = None

class FollowUpTaskRequest(BaseModel):
    appointment_id: str = Field(...)
    task: str = Field(..., min_length=2, max_length=255)

class DoctorBreakRequest(BaseModel):
    doctor_id: str = Field(...)
    on_break: bool = Field(...)
    reason: Optional[str] = "Rest / Administrative break"


class DoctorLateRequest(BaseModel):
    is_late: bool = True
    delay_minutes: int = Field(15, ge=0, le=180)
    reason: Optional[str] = None
    notify_patients: bool = False
    staff_user_id: Optional[str] = None


class ClinicServiceCreateRequest(BaseModel):
    name: str = Field(..., min_length=2, max_length=150)
    service_code: Optional[str] = Field(None, max_length=40)
    category: str = Field("Diagnostics")
    doctor_id: Optional[str] = None
    department_label: Optional[str] = Field(None, max_length=120)
    branch_id: Optional[str] = None
    duration_minutes: Optional[int] = Field(None, ge=1, le=480)
    standard_fee_pkr: Optional[float] = Field(None, ge=0)
    follow_up_fee_pkr: Optional[float] = Field(None, ge=0)
    whatsapp_booking_mode: Optional[str] = None
    preparation_notes: Optional[str] = Field(None, max_length=1000)
    is_active: bool = True
    staff_user_id: Optional[str] = None


class ClinicServiceUpdateRequest(BaseModel):
    name: Optional[str] = Field(None, min_length=2, max_length=150)
    service_code: Optional[str] = Field(None, max_length=40)
    category: Optional[str] = None
    department_label: Optional[str] = Field(None, max_length=120)
    duration_minutes: Optional[int] = Field(None, ge=1, le=480)
    standard_fee_pkr: Optional[float] = Field(None, ge=0)
    follow_up_fee_pkr: Optional[float] = Field(None, ge=0)
    whatsapp_booking_mode: Optional[str] = None
    preparation_notes: Optional[str] = Field(None, max_length=1000)
    is_active: Optional[bool] = None
    admin_approved: bool = False
    staff_user_id: Optional[str] = None


class TariffPolicyUpdateRequest(BaseModel):
    walk_in_surcharge_pkr: float = Field(0, ge=0)
    walk_in_surcharge_note: Optional[str] = Field(None, max_length=200)
    staff_user_id: Optional[str] = None

class DelayBroadcastRequest(BaseModel):
    doctor_id: str = Field(...)
    delay_minutes: int = Field(..., ge=5, le=180)
    reason: Optional[str] = "Emergency clinical procedure"

class TicketCancelRequest(BaseModel):
    reason: Optional[str] = "Customer requested cancellation via live link"

class TicketRescheduleRequest(BaseModel):
    appointment_date: str = Field(..., description="YYYY-MM-DD")
    slot_time: str = Field(..., description="e.g. 11:30 AM")

class DeferOrNoShowRequest(BaseModel):
    reason: Optional[str] = None

# Endpoints
@router.get("/context")
def get_clinic_context(
    branch_id: Optional[str] = Query(None, description="Optional branch UUID, code, or slug"),
    scope: Optional[str] = Query(None, description="'all' for all-branches mode when allowed"),
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db)
):
    """Returns tenant, active branch, channel connection, and KB policy context for Reception UI."""
    result = get_clinic_context_db(db, x_tenant_id, branch_id=branch_id, scope=scope)
    if result.get("status") == "NOT_FOUND":
        raise HTTPException(status_code=404, detail=result.get("message"))
    return result

@router.get("/dashboard-summary")
def get_reception_dashboard_summary(
    branch_id: Optional[str] = Query(None),
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db)
):
    """Real PostgreSQL summary for Reception Dashboard: badges, doctors on duty, KPIs, and alerts."""
    return get_reception_dashboard_summary_db(db, x_tenant_id, branch_id=branch_id)

@router.get("/queue/board")
def get_live_queue_board(
    branch_id: Optional[str] = Query(None),
    doctor_id: Optional[str] = Query(None),
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db)
):
    """Multi-doctor Live Patient Queue Board endpoint."""
    return get_live_queue_board_db(db, x_tenant_id, branch_id=branch_id, doctor_id=doctor_id)

@router.get("/doctors")
def list_doctors(
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db)
):
    """Lists doctors for the authenticated clinic tenant."""
    tenant_uuid = uuid.UUID(x_tenant_id)
    doctors = db.query(ClinicDoctor).filter(
        ClinicDoctor.tenant_id == tenant_uuid,
        ClinicDoctor.is_active == True
    ).all()

    return [
        {
            "id": str(d.id),
            "name": d.name,
            "specialty": d.specialty,
            "qualification": d.qualification,
            "fee_pkr": float(d.fee_pkr),
            "room_number": d.room_number,
            "is_on_break": bool(getattr(d, "is_on_break", False)),
            "break_reason": getattr(d, "break_reason", None)
        }
        for d in doctors
    ]

@router.get("/contacts/lookup")
def lookup_patient_contact(
    phone: str = Query(..., description="Patient phone digits to check against platform_contacts"),
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db),
):
    """Walk-ins & Check-in: Detects existing patient in platform_contacts."""
    return lookup_patient_contact_db(db=db, tenant_id=x_tenant_id, phone_query=phone)


@router.get("/patients")
def list_patients_directory(
    branch_id: Optional[str] = Query(None),
    filter_mode: str = Query("all", description="all, today, upcoming, no_consent, duplicates"),
    search: Optional[str] = Query(None),
    limit: int = Query(120, ge=1, le=300),
    offset: int = Query(0, ge=0),
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db),
):
    """Patients Directory (Front Desk): Returns masked contacts, consent status, duplicate flags, and date-only visits."""
    return list_patients_directory_db(
        db=db,
        tenant_id=x_tenant_id,
        branch_id=branch_id,
        filter_mode=filter_mode,
        search=search,
        limit=limit,
        offset=offset,
    )


@router.post("/patients")
async def create_patient_record(
    payload: CreatePatientRequest,
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db),
):
    """Adds or updates a front-desk patient contact record in platform_contacts."""
    res = create_patient_db(
        db=db,
        tenant_id=x_tenant_id,
        full_name=payload.full_name,
        patient_phone=payload.patient_phone,
        age=payload.age,
        gender=payload.gender,
        email=payload.email,
        whatsapp_consent=payload.whatsapp_consent or "NEW",
        staff_user_id=payload.staff_user_id,
    )
    if res.get("status") == "ERROR":
        raise HTTPException(status_code=400, detail=res.get("message"))
    await broadcaster.broadcast(tenant_id=x_tenant_id, event_type="PATIENT_UPDATED", data=res)
    return res


@router.post("/patients/{contact_id}/reveal-phone")
def reveal_patient_phone(
    contact_id: str,
    staff_user_id: Optional[str] = Query(None),
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db),
):
    """Audited PII reveal: logs PATIENT_PHONE_REVEALED in tenant_audit_events before returning unmasked phone."""
    res = reveal_patient_phone_db(
        db=db,
        tenant_id=x_tenant_id,
        contact_id=contact_id,
        staff_user_id=staff_user_id,
    )
    if res.get("status") == "ERROR":
        raise HTTPException(status_code=404, detail=res.get("message"))
    return res


@router.patch("/patients/{contact_id}/consent")
async def update_patient_consent(
    contact_id: str,
    payload: PatientConsentRequest,
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db),
):
    """Updates WhatsApp consent status (OPTED_IN / OPTED_OUT / NO_REPLY) with audit logging."""
    res = update_patient_consent_db(
        db=db,
        tenant_id=x_tenant_id,
        contact_id=contact_id,
        consent_status=payload.consent_status,
        staff_user_id=payload.staff_user_id,
    )
    if res.get("status") == "ERROR":
        raise HTTPException(status_code=400, detail=res.get("message"))
    await broadcaster.broadcast(tenant_id=x_tenant_id, event_type="PATIENT_UPDATED", data=res)
    return res


@router.post("/patients/{contact_id}/open-inbox")
def open_patient_whatsapp_inbox(
    contact_id: str,
    branch_id: Optional[str] = Query(None),
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db),
):
    """Ensures a conversation thread exists for this patient and returns its conversation_id for /reception/inbox."""
    res = open_patient_inbox_db(db=db, tenant_id=x_tenant_id, contact_id=contact_id, branch_id=branch_id)
    if res.get("status") == "ERROR":
        raise HTTPException(status_code=400, detail=res.get("message"))
    return res


@router.post("/patients/{contact_id}/request-merge")
async def request_patient_duplicate_merge(
    contact_id: str,
    payload: DuplicateMergeRequest,
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db),
):
    """Logs a non-destructive duplicate-patient merge request requiring admin approval."""
    res = request_duplicate_merge_db(
        db=db,
        tenant_id=x_tenant_id,
        contact_id=contact_id,
        duplicate_contact_id=payload.duplicate_contact_id,
        reason=payload.reason,
        staff_user_id=payload.staff_user_id,
    )
    if res.get("status") == "ERROR":
        raise HTTPException(status_code=400, detail=res.get("message"))
    await broadcaster.broadcast(tenant_id=x_tenant_id, event_type="PATIENT_UPDATED", data=res)
    return res


@router.get("/follow-ups")
def list_followups(
    branch_id: Optional[str] = Query(None),
    filter_mode: str = Query("all", description="all, tasks, no_shows, reminders, failed, completed"),
    search: Optional[str] = Query(None),
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db),
):
    """Follow-ups Queue: Lists real DB post-visit tasks, no-show recalls, due reminders, and failed alerts + KB templates."""
    return list_followups_db(
        db=db,
        tenant_id=x_tenant_id,
        branch_id=branch_id,
        filter_mode=filter_mode,
        search=search,
    )


@router.post("/follow-ups")
async def create_followup_task_item(
    payload: FollowUpCreateRequest,
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db),
):
    """Front Desk: Attaches a non-clinical follow-up task onto a patient's appointment."""
    res = create_followup_task_for_contact_db(
        db=db,
        tenant_id=x_tenant_id,
        contact_id=payload.contact_id,
        task=payload.task,
        appointment_id=payload.appointment_id,
        staff_user_id=payload.staff_user_id,
    )
    if res.get("status") == "ERROR":
        raise HTTPException(status_code=400, detail=res.get("message"))
    await broadcaster.broadcast(tenant_id=x_tenant_id, event_type="FOLLOWUP_UPDATED", data=res)
    return res


@router.post("/follow-ups/{item_id}/status")
async def update_followup_item_status(
    item_id: str,
    payload: FollowUpStatusUpdateRequest,
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db),
):
    """Updates follow-up outreach status (PENDING, CONTACTED, COMPLETED, DISMISSED) or retries a failed outbox alert."""
    res = update_followup_status_db(
        db=db,
        tenant_id=x_tenant_id,
        item_id=item_id,
        next_status=payload.status,
        note=payload.note,
        staff_user_id=payload.staff_user_id,
    )
    if res.get("status") == "ERROR":
        raise HTTPException(status_code=400, detail=res.get("message"))
    await broadcaster.broadcast(tenant_id=x_tenant_id, event_type="FOLLOWUP_UPDATED", data=res)
    return res


@router.post("/follow-ups/{item_id}/send-whatsapp")
async def send_followup_whatsapp_outreach(
    item_id: str,
    payload: FollowUpSendWhatsappRequest,
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db),
):
    """Sends a manual KB-grounded WhatsApp follow-up message (respects opt-out) and logs conversation/outbox."""
    res = send_followup_whatsapp_db(
        db=db,
        tenant_id=x_tenant_id,
        item_id=item_id,
        message_text=payload.message,
        staff_user_id=payload.staff_user_id,
    )
    if res.get("status") == "ERROR":
        raise HTTPException(status_code=400, detail=res.get("message"))
    await broadcaster.broadcast(tenant_id=x_tenant_id, event_type="FOLLOWUP_UPDATED", data=res)
    await broadcaster.broadcast(tenant_id=x_tenant_id, event_type="INBOX_UPDATED", data=res)
    return res

@router.get("/walk-ins/preview")
def preview_walk_in_queue(
    doctor_id: Optional[str] = Query(None),
    priority: str = Query("NORMAL"),
    branch_id: Optional[str] = Query(None),
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db),
):
    """Walk-ins & Check-in: Live token preview, shortest-wait doctor suggestion, and clinic_live_queues ETA."""
    return get_walk_in_preview_db(
        db=db,
        tenant_id=x_tenant_id,
        doctor_id=doctor_id,
        priority=priority,
        branch_id=branch_id,
    )

@router.get("/appointments/schedule")
def get_appointments_schedule(
    date_str: Optional[str] = Query(None, description="YYYY-MM-DD"),
    view: str = Query("day", description="day or week"),
    branch_id: Optional[str] = Query(None),
    doctor_id: Optional[str] = Query(None),
    status_filter: Optional[str] = Query(None, alias="status"),
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db),
):
    """Reception Schedule Grid: Day/Week/List view backed by PostgreSQL schedules & KB."""
    return get_appointments_schedule_db(
        db=db,
        tenant_id=x_tenant_id,
        date_str=date_str,
        view=view,
        branch_id=branch_id,
        doctor_id=doctor_id,
        status_filter=status_filter,
    )

@router.get("/schedules/slots")
def get_open_schedule_slots(
    doctor: Optional[str] = Query(None, description="Doctor ID, name, or specialty"),
    date_str: Optional[str] = Query(None, description="YYYY-MM-DD"),
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db),
):
    """Returns genuinely open future time slots for a doctor & date from PostgreSQL schedules."""
    return get_doctor_schedule_db(
        db=db,
        tenant_id=x_tenant_id,
        doctor_name_or_specialty=doctor,
        date_str=date_str,
    )

@router.post("/appointments/book")
async def desk_book_appointment(
    payload: DeskBookRequest,
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db),
):
    """Reception Desk: Books a scheduled appointment slot with conflict checks and broadcasts SSE."""
    result = book_desk_appointment_db(
        db=db,
        tenant_id=x_tenant_id,
        patient_name=payload.patient_name,
        patient_phone=payload.patient_phone,
        doctor_id=payload.doctor_id,
        appointment_date=payload.appointment_date,
        slot_time=payload.slot_time,
        symptoms=payload.symptoms,
        contact_id=payload.contact_id,
    )
    if result.get("status") != "CONFIRMED":
        raise HTTPException(status_code=400, detail=result.get("message") or "Unable to book slot")

    await broadcaster.broadcast(
        tenant_id=x_tenant_id,
        event_type="BOOKING_CREATED",
        data=result,
    )
    return result

@router.post("/appointments/{appointment_id}/reschedule")
async def desk_reschedule_appointment(
    appointment_id: str,
    payload: TicketRescheduleRequest,
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db),
):
    """Reception Desk: Reschedules an appointment slot and broadcasts QUEUE_UPDATED via SSE."""
    result = reschedule_appointment_db(
        db=db,
        tenant_id=x_tenant_id,
        appointment_identifier=appointment_id,
        new_date_str=payload.appointment_date,
        new_slot_str=payload.slot_time,
        enforce_checks=False,
        confirmed=True,
    )
    if result.get("status") == "NOT_FOUND":
        raise HTTPException(status_code=404, detail=result.get("message"))
    if result.get("status") in ("ERROR", "INVALID_INPUT", "SLOT_CONFLICT"):
        raise HTTPException(status_code=400, detail=result.get("message"))

    await broadcaster.broadcast(
        tenant_id=x_tenant_id,
        event_type="QUEUE_UPDATED",
        data=result,
    )
    return result

@router.post("/appointments/{appointment_id}/cancel")
async def desk_cancel_appointment(
    appointment_id: str,
    payload: Optional[TicketCancelRequest] = None,
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db),
):
    """Reception Desk: Cancels an appointment with reason and broadcasts QUEUE_UPDATED via SSE."""
    result = cancel_appointment_db(
        db=db,
        tenant_id=x_tenant_id,
        appointment_identifier=appointment_id,
        reason=(payload.reason if payload else None) or "Cancelled at reception desk",
        enforce_checks=False,
        confirmed=True,
    )
    if result.get("status") == "NOT_FOUND":
        raise HTTPException(status_code=404, detail=result.get("message"))
    if result.get("status") == "ERROR":
        raise HTTPException(status_code=400, detail=result.get("message"))

    await broadcaster.broadcast(
        tenant_id=x_tenant_id,
        event_type="QUEUE_UPDATED",
        data=result,
    )
    return result

@router.get("/appointments")
def list_appointments(
    date_scope: Optional[str] = Query(None, description="'today', 'all', or YYYY-MM-DD"),
    branch_id: Optional[str] = Query(None),
    doctor_id: Optional[str] = Query(None),
    status_filter: Optional[str] = Query(None, alias="status"),
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db)
):
    """Reception Dashboard: Lists appointments with customer_phone, visit_type, and optional date/branch filters."""
    return list_appointments_db(
        db=db,
        tenant_id=x_tenant_id,
        date_scope=date_scope,
        branch_id=branch_id,
        doctor_id=doctor_id,
        status_filter=status_filter,
    )

@router.post("/appointments/{appointment_id}/mark-arrived")
async def mark_appointment_arrived(
    appointment_id: str,
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db)
):
    """Reception Queue Board: Marks a CALLED patient arrived in cabin or checks in a BOOKED patient."""
    result = mark_arrived_db(db, x_tenant_id, appointment_id)
    if result.get("status") == "NOT_FOUND":
        raise HTTPException(status_code=404, detail=result.get("message"))
    await broadcaster.broadcast(
        tenant_id=x_tenant_id,
        event_type="QUEUE_UPDATED",
        data=result
    )
    return result

@router.post("/appointments/{appointment_id}/mark-no-show")
async def mark_appointment_no_show(
    appointment_id: str,
    payload: Optional[DeferOrNoShowRequest] = None,
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db)
):
    """Reception Desk: Marks unarrived patient as NO_SHOW with audit trail."""
    result = mark_no_show_db(db, x_tenant_id, appointment_id, reason=payload.reason if payload else None)
    if result.get("status") == "NOT_FOUND":
        raise HTTPException(status_code=404, detail=result.get("message"))
    if result.get("status") == "ERROR":
        raise HTTPException(status_code=400, detail=result.get("message"))
    await broadcaster.broadcast(
        tenant_id=x_tenant_id,
        event_type="QUEUE_UPDATED",
        data=result
    )
    return result

@router.post("/appointments/{appointment_id}/defer")
async def defer_appointment(
    appointment_id: str,
    payload: Optional[DeferOrNoShowRequest] = None,
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db)
):
    """Reception Desk: Defers a late/waiting appointment and records audit trail."""
    result = defer_appointment_db(db, x_tenant_id, appointment_id, reason=payload.reason if payload else None)
    if result.get("status") == "NOT_FOUND":
        raise HTTPException(status_code=404, detail=result.get("message"))
    if result.get("status") == "ERROR":
        raise HTTPException(status_code=400, detail=result.get("message"))
    await broadcaster.broadcast(
        tenant_id=x_tenant_id,
        event_type="QUEUE_UPDATED",
        data=result
    )
    return result

@router.post("/appointments/{appointment_id}/check-in")
async def check_in_appointment(
    appointment_id: str,
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db)
):
    """Reception Dashboard: 1-Click Check-In updating queue and broadcasting SSE event."""
    result = check_in_patient_db(db, x_tenant_id, appointment_id)
    if result.get("status") == "NOT_FOUND":
        raise HTTPException(status_code=404, detail=result.get("message"))

    # Broadcast real-time SSE event to Doctor screen
    await broadcaster.broadcast(
        tenant_id=x_tenant_id,
        event_type="PATIENT_CHECKED_IN",
        data=result
    )
    return result

@router.post("/walk-in")
async def create_walk_in_entry(
    payload: WalkInRequest,
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db)
):
    """Reception Dashboard: Instant walk-in registration with immediate queue token."""
    result = walk_in_entry_db(
        db=db,
        tenant_id=x_tenant_id,
        patient_name=payload.patient_name,
        patient_phone=payload.patient_phone,
        doctor_id=payload.doctor_id,
        symptoms=payload.symptoms,
        priority=payload.priority,
    )
    if result.get("status") == "ERROR":
        raise HTTPException(status_code=400, detail=result.get("message"))

    # Broadcast real-time event to Doctor & Waiting monitors
    await broadcaster.broadcast(
        tenant_id=x_tenant_id,
        event_type="WALK_IN_ADDED",
        data=result
    )
    return result

@router.post("/doctor/call-next")
async def call_next_patient(
    payload: CallNextRequest,
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db)
):
    """Doctor/Reception Queue: Call Next waiting patient (or targeted CHECKED_IN patient) into consultation room."""
    result = call_next_patient_db(db, x_tenant_id, payload.doctor_id, appointment_id=payload.appointment_id)

    if result.get("status") == "PATIENT_CALLED":
        # Broadcast real-time event to Reception & Patient screens
        await broadcaster.broadcast(
            tenant_id=x_tenant_id,
            event_type="PATIENT_CALLED",
            data=result
        )
    return result

@router.post("/doctor/start-consultation")
async def start_consultation(
    payload: ConsultationActionRequest,
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db)
):
    """Doctor Dashboard: Marks visit in consultation."""
    result = start_consultation_db(db, x_tenant_id, payload.appointment_id)
    if result.get("status") == "ERROR":
        raise HTTPException(status_code=404, detail=result.get("message"))

    await broadcaster.broadcast(
        tenant_id=x_tenant_id,
        event_type="CONSULTATION_STARTED",
        data=result
    )
    return result

@router.post("/doctor/complete-consultation")
async def complete_consultation(
    payload: ConsultationActionRequest,
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db)
):
    """Doctor Dashboard: Completes visit, persists duration, and records audit log."""
    task = payload.follow_up_task or payload.notes
    result = complete_consultation_db(db, x_tenant_id, payload.appointment_id, task)
    if result.get("status") == "ERROR":
        raise HTTPException(status_code=404, detail=result.get("message"))

    await broadcaster.broadcast(
        tenant_id=x_tenant_id,
        event_type="CONSULTATION_COMPLETED",
        data=result
    )
    return result

@router.post("/doctor/follow-up-task")
async def assign_follow_up_task(
    payload: FollowUpTaskRequest,
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db)
):
    """Doctor Dashboard: Assigns non-clinical follow-up task."""
    result = assign_follow_up_task_db(db, x_tenant_id, payload.appointment_id, payload.task)
    if result.get("status") == "ERROR":
        raise HTTPException(status_code=404, detail=result.get("message"))

    await broadcaster.broadcast(
        tenant_id=x_tenant_id,
        event_type="FOLLOW_UP_TASK_ASSIGNED",
        data=result
    )
    return result

@router.post("/doctor/toggle-break")
async def toggle_doctor_break(
    payload: DoctorBreakRequest,
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db)
):
    """Doctor Dashboard: Toggles break / defers queue order with documented reason."""
    result = toggle_doctor_break_db(db, x_tenant_id, payload.doctor_id, payload.on_break, payload.reason)
    if result.get("status") == "ERROR":
        raise HTTPException(status_code=404, detail=result.get("message"))

    await broadcaster.broadcast(
        tenant_id=x_tenant_id,
        event_type="DOCTOR_BREAK_TOGGLED",
        data=result
    )
    return result

@router.post("/doctor/toggle-walk-ins")
async def toggle_doctor_walk_ins(
    payload: WalkInPauseRequest,
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db),
):
    """Reception Queue Board: Pause/Resume regular walk-in intake per doctor."""
    result = toggle_walk_ins_db(db, x_tenant_id, payload.doctor_id, payload.paused)
    if result.get("status") == "ERROR":
        raise HTTPException(status_code=404, detail=result.get("message"))

    await broadcaster.broadcast(
        tenant_id=x_tenant_id,
        event_type="QUEUE_UPDATED",
        data=result,
    )
    return result

@router.post("/doctor/page")
async def page_doctor_cabin(
    payload: PageDoctorRequest,
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db),
):
    """Reception Queue Board: Pages doctor cabin and logs real audit/SSE alert."""
    result = page_doctor_db(db, x_tenant_id, payload.doctor_id, message=payload.message)
    if result.get("status") == "ERROR":
        raise HTTPException(status_code=404, detail=result.get("message"))

    await broadcaster.broadcast(
        tenant_id=x_tenant_id,
        event_type="DOCTOR_PAGED",
        data=result,
    )
    return result

@router.post("/appointments/{appointment_id}/transfer-doctor")
async def transfer_appointment_doctor(
    appointment_id: str,
    payload: TransferDoctorRequest,
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db),
):
    """Reception Queue Board: Transfers an active/waiting appointment to another doctor."""
    result = transfer_appointment_doctor_db(
        db=db,
        tenant_id=x_tenant_id,
        appointment_id=appointment_id,
        target_doctor_id=payload.target_doctor_id,
        reason=payload.reason,
    )
    if result.get("status") == "NOT_FOUND":
        raise HTTPException(status_code=404, detail=result.get("message"))
    if result.get("status") == "ERROR":
        raise HTTPException(status_code=400, detail=result.get("message"))

    await broadcaster.broadcast(
        tenant_id=x_tenant_id,
        event_type="QUEUE_UPDATED",
        data=result,
    )
    return result

@router.post("/queue/delay-broadcast")
async def broadcast_delay(
    payload: DelayBroadcastRequest,
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db)
):
    """Reception/Doctor: Broadcasts emergency delay alert to waiting patients via WhatsApp."""
    result = delay_broadcast_db(
        db=db,
        tenant_id=x_tenant_id,
        doctor_id=payload.doctor_id,
        delay_minutes=payload.delay_minutes,
        reason=payload.reason
    )
    if result.get("status") == "ERROR":
        raise HTTPException(status_code=400, detail=result.get("message"))

    await broadcaster.broadcast(
        tenant_id=x_tenant_id,
        event_type="DELAY_BROADCASTED",
        data=result
    )
    return result

@router.get("/queue/live")
def get_live_queue(
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db)
):
    """Live Queue Status for public/OPD waiting area screens."""
    return get_queue_status_db(db, x_tenant_id)

@router.get("/patient/ticket/{identifier}")
def get_patient_secure_ticket(
    identifier: str,
    x_tenant_id: Optional[str] = Header(None, alias="X-Tenant-ID"),
    db: Session = Depends(get_db)
):
    """Patient / Client Secure Link: Mobile web view showing branded live ticket, queue ETA, and self-service options."""
    ticket = get_patient_ticket_db(db, x_tenant_id or "auto", identifier)
    if not ticket:
        raise HTTPException(status_code=404, detail="Appointment ticket not found")
    return ticket


@router.post("/patient/ticket/{identifier}/cancel")
async def cancel_patient_ticket(
    identifier: str,
    payload: TicketCancelRequest,
    x_tenant_id: Optional[str] = Header(None, alias="X-Tenant-ID"),
    db: Session = Depends(get_db)
):
    """Customer Self-Service: Cancels an appointment from the digital ticket link and syncs dashboards via SSE."""
    ticket = get_patient_ticket_db(db, x_tenant_id or "auto", identifier)
    if not ticket:
        raise HTTPException(status_code=404, detail="Appointment ticket not found")

    result = cancel_appointment_db(db, ticket["tenant_id"], ticket["appointment_number"], reason=payload.reason)
    if result.get("status") in ("NOT_FOUND", "ERROR"):
        raise HTTPException(status_code=400, detail=result.get("message", "Unable to cancel"))

    await broadcaster.broadcast(
        tenant_id=ticket["tenant_id"],
        event_type="QUEUE_UPDATED",
        data=result
    )
    return result


@router.post("/patient/ticket/{identifier}/reschedule")
async def reschedule_patient_ticket(
    identifier: str,
    payload: TicketRescheduleRequest,
    x_tenant_id: Optional[str] = Header(None, alias="X-Tenant-ID"),
    db: Session = Depends(get_db)
):
    """Customer Self-Service: Reschedules an appointment slot from the digital ticket link and notifies via WhatsApp."""
    ticket = get_patient_ticket_db(db, x_tenant_id or "auto", identifier)
    if not ticket:
        raise HTTPException(status_code=404, detail="Appointment ticket not found")

    result = reschedule_appointment_db(
        db,
        ticket["tenant_id"],
        ticket["appointment_number"],
        new_date_str=payload.appointment_date,
        new_slot_str=payload.slot_time
    )
    if result.get("status") in ("NOT_FOUND", "ERROR"):
        raise HTTPException(status_code=400, detail=result.get("message", "Unable to reschedule"))

    await broadcaster.broadcast(
        tenant_id=ticket["tenant_id"],
        event_type="QUEUE_UPDATED",
        data=result
    )
    return result

@router.get("/events/stream")
async def stream_clinic_events(
    x_tenant_id: str = Query(..., description="Tenant UUID to subscribe to"),

):
    """Server-Sent Events (SSE) stream for real-time synchronization (<500ms latency)."""
    return StreamingResponse(
        broadcaster.event_generator(x_tenant_id),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no"
        }
    )

@router.post("/reminders/dispatch")
def dispatch_automated_reminders(
    reminder_type: str = Query("ALL", description="Reminder type: ALL, 24H, 30M (legacy alias: 2H)"),
    x_tenant_id: Optional[str] = Header(None, alias="X-Tenant-ID"),
    db: Session = Depends(get_db)
):
    """Automated Appointment Reminders: Dispatches 24-hour and 30-minute WhatsApp alerts with ticket tracking link."""
    from app.workers.reminder_worker import (
        run_full_reminder_cycle,
        process_24h_reminders_db,
        process_30m_reminders_db,
    )

    rtype = (reminder_type or "ALL").strip().upper()
    if rtype == "24H":
        return process_24h_reminders_db(db, tenant_id=x_tenant_id)
    elif rtype in ("30M", "2H"):
        return process_30m_reminders_db(db, tenant_id=x_tenant_id)
    else:
        return run_full_reminder_cycle(db, tenant_id=x_tenant_id)

@router.get("/owner/analytics")
def get_owner_executive_analytics(
    period: str = Query("today", description="Period: today, yesterday, week, month, custom"),
    start_date: Optional[str] = Query(None, description="Start date YYYY-MM-DD for custom period"),
    end_date: Optional[str] = Query(None, description="End date YYYY-MM-DD for custom period"),
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db)
):
    """Clinic Owner Executive Analytics: Reconciled SQL metrics, provider telemetry, outbox health, and non-clinical bookings."""
    return get_owner_analytics_db(
        db=db,
        tenant_id=x_tenant_id,
        period=period,
        start_date_str=start_date,
        end_date_str=end_date
    )


@router.get("/whatsapp/status")
def get_clinic_whatsapp_status(
    branch_id: Optional[str] = Query(None),
    gateway_url: Optional[str] = Query(None),
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db),
):
    """Live Evolution GO WhatsApp instance status and DB channel binding."""
    try:
        return get_whatsapp_channel_status_db(
            db=db,
            tenant_id=x_tenant_id,
            branch_id=branch_id,
            gateway_url=gateway_url,
        )
    except ValueError as e:
        code = str(e)
        if code in ("TENANT_NOT_FOUND", "WHATSAPP_CHANNEL_NOT_FOUND"):
            raise HTTPException(status_code=404, detail=code)
        raise HTTPException(status_code=400, detail=code)


@router.post("/whatsapp/pair-code")
async def generate_clinic_whatsapp_pairing_code(
    payload: WhatsAppPairCodeRequest,
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db),
):
    """Requests an 8-digit WhatsApp Link-with-Phone-Number pairing code from Evolution GO."""
    try:
        result = request_whatsapp_pairing_code_db(
            db=db,
            tenant_id=x_tenant_id,
            branch_id=payload.branch_id,
            phone_number=payload.phone_number,
            gateway_url=payload.gateway_url,
            reset_stale_session=payload.reset_stale_session,
            staff_user_id=payload.staff_user_id,
        )
    except ValueError as e:
        code = str(e)
        if code in ("TENANT_NOT_FOUND", "WHATSAPP_CHANNEL_NOT_FOUND"):
            raise HTTPException(status_code=404, detail=code)
        if code in ("INVALID_WHATSAPP_PHONE", "INVALID_GATEWAY_URL"):
            raise HTTPException(status_code=400, detail=code)
        raise HTTPException(status_code=400, detail=code)

    if result.get("status_changed"):
        await broadcaster.broadcast(
            tenant_id=x_tenant_id,
            event_type="CHANNEL_UPDATED",
            data={
                "instance_name": result.get("instance_name"),
                "status": result.get("db_status"),
            },
        )
    return result


@router.get("/doctors/availability")
def get_clinic_doctors_availability(
    branch_id: Optional[str] = Query(None),
    doctor_id: Optional[str] = Query(None),
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db),
):
    """Milestone 8: Dynamic DB doctor status cards, next free slots, weekly availability matrix, and KB grounding."""
    return get_doctors_availability_db(
        db=db,
        tenant_id=x_tenant_id,
        branch_id=branch_id,
        doctor_id=doctor_id,
    )


@router.post("/doctors/{doctor_id}/late")
async def flag_clinic_doctor_late(
    doctor_id: str,
    payload: DoctorLateRequest,
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db),
):
    """Milestone 8: Flags or clears a doctor's running-late state with optional patient WhatsApp alert & SSE broadcast."""
    try:
        result = flag_doctor_late_db(
            db=db,
            tenant_id=x_tenant_id,
            doctor_id=doctor_id,
            is_late=payload.is_late,
            delay_minutes=payload.delay_minutes,
            reason=payload.reason,
            notify_patients=payload.notify_patients,
            staff_user_id=payload.staff_user_id,
        )
    except ValueError as e:
        code = str(e)
        if code == "DOCTOR_NOT_FOUND":
            raise HTTPException(status_code=404, detail=code)
        raise HTTPException(status_code=400, detail=code)

    await broadcaster.broadcast(
        tenant_id=x_tenant_id,
        event_type="DOCTOR_STATUS_UPDATED",
        data=result,
    )
    return result


@router.get("/services")
def get_clinic_services(
    branch_id: Optional[str] = Query(None),
    category: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    include_inactive: bool = Query(False),
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db),
):
    """Milestone 9: Dynamic clinic service catalog, consultation tariffs, KB diagnostics, and payment policies."""
    try:
        return get_clinic_services_db(
            db=db,
            tenant_id=x_tenant_id,
            branch_id=branch_id,
            category=category,
            search=search,
            include_inactive=include_inactive,
        )
    except ValueError as e:
        code = str(e)
        if code == "TENANT_NOT_FOUND":
            raise HTTPException(status_code=404, detail=code)
        raise HTTPException(status_code=400, detail=code)


@router.post("/services", status_code=201)
async def create_clinic_service(
    payload: ClinicServiceCreateRequest,
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db),
):
    """Milestone 9: Creates a persisted clinic service tariff synced to WhatsApp AI quotes."""
    try:
        result = create_clinic_service_db(
            db=db,
            tenant_id=x_tenant_id,
            payload=payload.model_dump(),
            staff_user_id=payload.staff_user_id,
        )
    except ValueError as e:
        code = str(e)
        if code in ("TENANT_NOT_FOUND", "DOCTOR_NOT_FOUND"):
            raise HTTPException(status_code=404, detail=code)
        if code == "DUPLICATE_SERVICE_CODE":
            raise HTTPException(status_code=409, detail=code)
        raise HTTPException(status_code=400, detail=code)

    await broadcaster.broadcast(
        tenant_id=x_tenant_id,
        event_type="SERVICES_UPDATED",
        data=result.get("service") or result,
    )
    return result


@router.patch("/services/policy")
async def update_clinic_tariff_policy(
    payload: TariffPolicyUpdateRequest,
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db),
):
    """Milestone 9: Updates walk-in surcharge policy inside PostgreSQL tenant settings."""
    try:
        result = update_tariff_policy_db(
            db=db,
            tenant_id=x_tenant_id,
            walk_in_surcharge_pkr=payload.walk_in_surcharge_pkr,
            walk_in_surcharge_note=payload.walk_in_surcharge_note,
            staff_user_id=payload.staff_user_id,
        )
    except ValueError as e:
        code = str(e)
        if code == "TENANT_NOT_FOUND":
            raise HTTPException(status_code=404, detail=code)
        raise HTTPException(status_code=400, detail=code)

    await broadcaster.broadcast(
        tenant_id=x_tenant_id,
        event_type="SERVICES_UPDATED",
        data=result,
    )
    return result


@router.patch("/services/{service_id}")
async def update_clinic_service(
    service_id: str,
    payload: ClinicServiceUpdateRequest,
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db),
):
    """Milestone 9: Updates consultation/catalog service fees and WhatsApp AI booking rules in PostgreSQL."""
    try:
        result = update_clinic_service_db(
            db=db,
            tenant_id=x_tenant_id,
            service_id=service_id,
            payload=payload.model_dump(exclude_unset=True),
            staff_user_id=payload.staff_user_id,
        )
    except ValueError as e:
        code = str(e)
        if code in ("TENANT_NOT_FOUND", "SERVICE_NOT_FOUND", "DOCTOR_NOT_FOUND"):
            raise HTTPException(status_code=404, detail=code)
        raise HTTPException(status_code=400, detail=code)

    await broadcaster.broadcast(
        tenant_id=x_tenant_id,
        event_type="SERVICES_UPDATED",
        data=result,
    )
    if result.get("doctor_updated"):
        await broadcaster.broadcast(
            tenant_id=x_tenant_id,
            event_type="DOCTOR_STATUS_UPDATED",
            data=result,
        )
    return result


@router.get("/reports")
def get_clinic_reports(
    period: str = Query("7d", description="Period: today, 7d, 30d, custom"),
    start_date: Optional[str] = Query(None, description="Custom start YYYY-MM-DD"),
    end_date: Optional[str] = Query(None, description="Custom end YYYY-MM-DD"),
    branch_id: Optional[str] = Query(None),
    x_tenant_id: str = Header(..., alias="X-Tenant-ID"),
    db: Session = Depends(get_tenant_db),
):
    """Milestone 10: Reception Reports & Analytics backed strictly by PostgreSQL and Knowledge Base."""
    try:
        return get_clinic_reports_db(
            db=db,
            tenant_id=x_tenant_id,
            period=period,
            start_date_str=start_date,
            end_date_str=end_date,
            branch_id=branch_id,
        )
    except ValueError as e:
        code = str(e)
        if code == "TENANT_NOT_FOUND":
            raise HTTPException(status_code=404, detail=code)
        raise HTTPException(status_code=400, detail=code)

