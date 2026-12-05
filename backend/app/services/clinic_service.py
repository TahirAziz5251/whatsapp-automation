import uuid
import re
from datetime import datetime, date, time, timezone, timedelta
from typing import Dict, Any, List, Optional
from zoneinfo import ZoneInfo
from sqlalchemy.orm import Session
from sqlalchemy import text

from app.models.clinic import ClinicBranch, ClinicDoctor, ClinicDoctorSchedule, ClinicAppointment, ClinicLiveQueue
from app.models.contact import PlatformContact
from app.models.tenant import PlatformTenant, ChannelConnection


def _normalize_phone_digits(phone: Optional[str]) -> str:
    return "".join(filter(str.isdigit, str(phone or "")))


def _get_tenant_timezone_and_now(db: Session, tenant_id: str) -> tuple[str, datetime]:
    tenant = db.query(PlatformTenant).filter(PlatformTenant.id == uuid.UUID(str(tenant_id))).first()
    tz_name = (tenant.timezone if tenant and tenant.timezone else "Asia/Karachi")
    try:
        tz = ZoneInfo(tz_name)
    except Exception:
        # Windows hosts without tzdata fall back cleanly to PKT (UTC+5)
        tz = timezone(timedelta(hours=5))
    return tz_name, datetime.now(tz)


def _parse_local_date(date_str: Optional[str], base_date: date) -> Optional[date]:
    """Parses Today, Tomorrow, weekday names, or ISO/DMY dates without guessing invalid strings."""
    if not date_str or not str(date_str).strip():
        return base_date
    raw = str(date_str).strip().lower()
    if raw in ("today", "aaj", "aj"):
        return base_date
    if raw in ("tomorrow", "kal"):
        return base_date + timedelta(days=1)
    if raw in ("day after tomorrow", "parson"):
        return base_date + timedelta(days=2)

    weekdays = {
        "monday": 0, "mon": 0, "tuesday": 1, "tue": 1, "wednesday": 2, "wed": 2,
        "thursday": 3, "thu": 3, "friday": 4, "fri": 4, "saturday": 5, "sat": 5,
        "sunday": 6, "sun": 6,
    }
    clean_wd = raw.replace("next ", "").strip()
    if clean_wd in weekdays:
        target_wd = weekdays[clean_wd]
        delta = (target_wd - base_date.weekday()) % 7
        if "next " in raw and delta == 0:
            delta = 7
        return base_date + timedelta(days=delta)

    for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y"):
        try:
            return datetime.strptime(raw[:10], fmt).date()
        except ValueError:
            continue
    return None


def _parse_slot_time(slot_str: Optional[str]) -> Optional[time]:
    """Parses '11:00 AM', '4:30 PM', '16:30', or '5 PM' strictly (returns None if invalid)."""
    if not slot_str or not str(slot_str).strip():
        return None
    raw = re.sub(r"\s+", " ", str(slot_str).strip().upper())
    for fmt in ("%I:%M %p", "%I %p", "%H:%M"):
        try:
            return datetime.strptime(raw, fmt).time()
        except ValueError:
            continue
    if len(raw) >= 5:
        try:
            return datetime.strptime(raw[:5], "%H:%M").time()
        except ValueError:
            pass
    return None


def _compute_slots_for_day(
    db: Session,
    tenant_uuid: uuid.UUID,
    doctor_id: uuid.UUID,
    schedules: List[ClinicDoctorSchedule],
    target_date: date,
    now_local: datetime,
    exclude_appointment_id: Optional[uuid.UUID] = None,
) -> tuple[List[str], List[ClinicDoctorSchedule]]:
    """Generates genuinely open, non-past, non-booked time slots for target_date from DB schedules."""
    day_name = target_date.strftime("%A").lower()
    day_schedules = [s for s in schedules if (s.day_of_week or "").strip().lower() == day_name]
    if not day_schedules:
        return [], []

    booked_query = db.query(ClinicAppointment).filter(
        ClinicAppointment.tenant_id == tenant_uuid,
        ClinicAppointment.doctor_id == doctor_id,
        ClinicAppointment.appointment_date == target_date,
        ClinicAppointment.status.notin_(["CANCELLED", "NO_SHOW"]),
    )
    if exclude_appointment_id is not None:
        booked_query = booked_query.filter(ClinicAppointment.id != exclude_appointment_id)

    booked_times = {a.slot_time.strftime("%H:%M") for a in booked_query.all() if a.slot_time}
    min_cutoff_time = (now_local + timedelta(minutes=15)).time() if target_date == now_local.date() else None

    open_slots: List[str] = []
    seen = set()
    for sched in sorted(day_schedules, key=lambda x: x.start_time):
        step_min = max(5, int(sched.slot_duration_minutes or 15))
        cap = max(1, int(sched.max_patients_per_session or 40))
        cur_dt = datetime.combine(target_date, sched.start_time)
        end_dt = datetime.combine(target_date, sched.end_time)
        generated_in_sched = 0
        while cur_dt < end_dt and generated_in_sched < cap:
            t_val = cur_dt.time()
            hhmm = t_val.strftime("%H:%M")
            is_future_enough = (min_cutoff_time is None) or (t_val > min_cutoff_time)
            if hhmm not in booked_times and hhmm not in seen and is_future_enough:
                open_slots.append(t_val.strftime("%I:%M %p"))
                seen.add(hhmm)
            generated_in_sched += 1
            cur_dt += timedelta(minutes=step_min)

    return open_slots, day_schedules


SPECIALTY_SYNONYM_MAP: Dict[str, str] = {
    "child": "Pediatrics",
    "children": "Pediatrics",
    "kid": "Pediatrics",
    "kids": "Pediatrics",
    "baby": "Pediatrics",
    "bacha": "Pediatrics",
    "bachay": "Pediatrics",
    "bachon": "Pediatrics",
    "infant": "Pediatrics",
    "pediatric": "Pediatrics",
    "pediatrician": "Pediatrics",
    "heart": "Cardiology",
    "cardio": "Cardiology",
    "dil": "Cardiology",
    "bp": "Cardiology",
    "hypertension": "Cardiology",
    "cardiologist": "Cardiology",
    "physician": "General Medicine",
    "general physician": "General Medicine",
    "medicine": "General Medicine",
    "general": "General Medicine",
    "fever": "General Medicine",
    "flu": "General Medicine",
    "bukhar": "General Medicine",
}


def _resolve_doctor_strict(
    db: Session,
    tenant_uuid: uuid.UUID,
    doctor_name_or_id: str,
) -> Dict[str, Any]:
    """Resolves a doctor without silent cross-doctor fallbacks."""
    doc_query = db.query(ClinicDoctor).filter(
        ClinicDoctor.tenant_id == tenant_uuid,
        ClinicDoctor.is_active == True,
    )
    raw = (doctor_name_or_id or "").strip()
    if not raw:
        return {"status": "NOT_FOUND", "doctors": []}

    parsed = _safe_parse_uuid(raw)
    if parsed is not None:
        doc = doc_query.filter(ClinicDoctor.id == parsed).first()
        return {"status": "MATCHED", "doctor": doc} if doc else {"status": "NOT_FOUND", "doctors": []}

    q = f"%{raw}%"
    by_name = doc_query.filter(ClinicDoctor.name.ilike(q)).all()
    if len(by_name) == 1:
        return {"status": "MATCHED", "doctor": by_name[0]}
    if len(by_name) > 1:
        return {"status": "AMBIGUOUS", "doctors": by_name}

    by_spec = doc_query.filter(ClinicDoctor.specialty.ilike(q)).all()
    if not by_spec:
        raw_lower = raw.lower()
        for syn_k, syn_v in SPECIALTY_SYNONYM_MAP.items():
            if syn_k in raw_lower:
                by_spec = doc_query.filter(ClinicDoctor.specialty.ilike(f"%{syn_v}%")).all()
                break

    if len(by_spec) == 1:
        return {"status": "MATCHED", "doctor": by_spec[0]}
    if len(by_spec) > 1:
        return {"status": "AMBIGUOUS", "doctors": by_spec}

    return {"status": "NOT_FOUND", "doctors": []}


def get_doctor_schedule_db(
    db: Session,
    tenant_id: str,
    doctor_name_or_specialty: Optional[str] = None,
    date_str: Optional[str] = None,
    preferred_time: Optional[str] = None,
) -> Dict[str, Any]:
    """Retrieves active doctors and genuinely open DB slots for target date (empty means empty)."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    _, now_local = _get_tenant_timezone_and_now(db, tenant_id)

    target_date = _parse_local_date(date_str, now_local.date())
    if target_date is None:
        return {
            "status": "INVALID_DATE",
            "message": f"Could not understand date '{date_str}'. Please provide a clear date such as Today, Tomorrow, or YYYY-MM-DD.",
            "doctors": [],
        }

    if target_date < now_local.date():
        return {
            "status": "INVALID_DATE",
            "message": f"Date '{target_date.isoformat()}' is in the past. Please choose today ({now_local.date().isoformat()}) or a future date.",
            "doctors": [],
        }

    query = db.query(ClinicDoctor).filter(
        ClinicDoctor.tenant_id == tenant_uuid,
        ClinicDoctor.is_active == True,
    )

    if doctor_name_or_specialty:
        raw_doc = doctor_name_or_specialty.strip()
        parsed_doc_uuid = None
        try:
            parsed_doc_uuid = uuid.UUID(raw_doc)
        except ValueError:
            parsed_doc_uuid = None

        if parsed_doc_uuid:
            query = query.filter(ClinicDoctor.id == parsed_doc_uuid)
        else:
            q = f"%{raw_doc}%"
            raw_lower = raw_doc.lower()
            mapped_spec = None
            for syn_k, syn_v in SPECIALTY_SYNONYM_MAP.items():
                if syn_k in raw_lower:
                    mapped_spec = syn_v
                    break
            if mapped_spec:
                query = query.filter(
                    (ClinicDoctor.name.ilike(q)) |
                    (ClinicDoctor.specialty.ilike(q)) |
                    (ClinicDoctor.specialty.ilike(f"%{mapped_spec}%"))
                )
            else:
                query = query.filter((ClinicDoctor.name.ilike(q)) | (ClinicDoctor.specialty.ilike(q)))

    doctors = query.order_by(ClinicDoctor.name.asc()).all()

    if not doctors:
        all_specs = [
            r[0]
            for r in db.query(ClinicDoctor.specialty)
            .filter(ClinicDoctor.tenant_id == tenant_uuid, ClinicDoctor.is_active == True)
            .distinct()
            .all()
        ]
        return {
            "status": "NOT_FOUND",
            "message": f"No active doctor found matching '{doctor_name_or_specialty}'.",
            "available_specialties": all_specs,
            "doctors": [],
        }

    pref_parsed = _parse_slot_time(preferred_time) if preferred_time else None
    pref_formatted = pref_parsed.strftime("%I:%M %p") if pref_parsed else None

    results = []
    total_open_slots = 0
    for doc in doctors:
        schedules = db.query(ClinicDoctorSchedule).filter(
            ClinicDoctorSchedule.tenant_id == tenant_uuid,
            ClinicDoctorSchedule.doctor_id == doc.id,
            ClinicDoctorSchedule.is_active == True,
        ).all()

        seen_days: List[str] = []
        for s in schedules:
            if s.day_of_week not in seen_days:
                seen_days.append(s.day_of_week)

        if bool(getattr(doc, "is_on_break", False)):
            open_slots: List[str] = []
            day_scheds: List[ClinicDoctorSchedule] = []
        else:
            open_slots, day_scheds = _compute_slots_for_day(
                db=db,
                tenant_uuid=tenant_uuid,
                doctor_id=doc.id,
                schedules=schedules,
                target_date=target_date,
                now_local=now_local,
            )

        if day_scheds:
            timings = f"{day_scheds[0].start_time.strftime('%I:%M %p')} - {day_scheds[0].end_time.strftime('%I:%M %p')}"
        elif schedules:
            timings = f"{schedules[0].start_time.strftime('%I:%M %p')} - {schedules[0].end_time.strftime('%I:%M %p')} ({', '.join(seen_days)})"
        else:
            timings = "Schedule not published"

        next_avail_date = None
        next_avail_slots: List[str] = []
        if not open_slots and not bool(getattr(doc, "is_on_break", False)):
            for offset in range(1, 8):
                cand_date = target_date + timedelta(days=offset)
                cand_slots, _ = _compute_slots_for_day(
                    db=db,
                    tenant_uuid=tenant_uuid,
                    doctor_id=doc.id,
                    schedules=schedules,
                    target_date=cand_date,
                    now_local=now_local,
                )
                if cand_slots:
                    next_avail_date = cand_date.isoformat()
                    next_avail_slots = cand_slots[:5]
                    break

        nearest_slots = list(open_slots)
        if pref_parsed and open_slots:
            pref_min = pref_parsed.hour * 60 + pref_parsed.minute
            nearest_slots = sorted(
                open_slots,
                key=lambda s: abs(
                    (datetime.strptime(s, "%I:%M %p").hour * 60 + datetime.strptime(s, "%I:%M %p").minute) - pref_min
                ),
            )

        total_open_slots += len(open_slots)
        results.append({
            "doctor_id": str(doc.id),
            "name": doc.name,
            "specialty": doc.specialty,
            "qualification": doc.qualification,
            "fee_pkr": float(doc.fee_pkr),
            "fee": f"PKR {doc.fee_pkr:0.0f}",
            "room_number": doc.room_number,
            "on_break": bool(getattr(doc, "is_on_break", False)),
            "break_reason": getattr(doc, "break_reason", None),
            "consulting_hours": timings,
            "available_days": seen_days,
            "query_date": target_date.isoformat(),
            "open_slots": nearest_slots[:11],
            "total_open_slots": len(open_slots),
            "preferred_time_available": (pref_formatted in open_slots) if pref_formatted else None,
            "next_available_date": next_avail_date,
            "next_available_slots": next_avail_slots,
        })

    return {
        "status": "SUCCESS",
        "query_date": target_date.isoformat(),
        "day_of_week": target_date.strftime("%A"),
        "matched_count": len(results),
        "total_open_slots": total_open_slots,
        "empty_availability": total_open_slots == 0,
        "doctors": results,
    }


def book_appointment_db(
    db: Session,
    tenant_id: str,
    patient_phone: str,
    patient_name: str,
    doctor_name_or_id: str,
    appointment_date_str: str,
    slot_time_str: str,
    symptoms: Optional[str] = None,
    confirmed: Optional[bool] = None,
    enforce_slot_check: bool = False,
    idempotency_key: Optional[str] = None,
    patient_age: Optional[int] = None,
    appointment_type: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Books a clinic appointment with strict doctor/slot verification, advisory lock
    conflict checking, idempotency replay, and explicit confirmation gating.
    """
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))

    clean_phone = _normalize_phone_digits(patient_phone)
    tenant_uuid = uuid.UUID(str(tenant_id))

    if len(clean_phone) < 10 or not (patient_name or "").strip():
        return {
            "status": "INVALID_INPUT",
            "message": "Patient full name and valid WhatsApp phone number are required before booking.",
        }

    # 1. Idempotency replay guard
    if idempotency_key:
        tag = f"[IDEMP:{idempotency_key.strip()}]"
        existing_idemp = (
            db.query(ClinicAppointment, ClinicDoctor, PlatformContact)
            .join(
                ClinicDoctor,
                (ClinicAppointment.tenant_id == ClinicDoctor.tenant_id)
                & (ClinicAppointment.doctor_id == ClinicDoctor.id),
            )
            .join(
                PlatformContact,
                (ClinicAppointment.tenant_id == PlatformContact.tenant_id)
                & (ClinicAppointment.contact_id == PlatformContact.id),
            )
            .filter(
                ClinicAppointment.tenant_id == tenant_uuid,
                ClinicAppointment.notes.ilike(f"%{tag}%"),
                ClinicAppointment.status != "CANCELLED",
            )
            .first()
        )
        if existing_idemp:
            apt, doctor, contact = existing_idemp
            return {
                "status": "CONFIRMED",
                "idempotent_replay": True,
                "appointment_id": str(apt.id),
                "appointment_number": apt.appointment_number,
                "queue_token": apt.queue_token,
                "patient_name": contact.full_name or patient_name,
                "patient_phone": contact.customer_phone,
                "doctor_id": str(doctor.id),
                "doctor_name": doctor.name,
                "specialty": doctor.specialty,
                "room_number": doctor.room_number,
                "fee_pkr": float(doctor.fee_pkr),
                "appointment_date": apt.appointment_date.strftime("%Y-%m-%d"),
                "slot_time": apt.slot_time.strftime("%I:%M %p"),
                "symptoms": apt.symptoms,
                "instructions": f"Please arrive at {doctor.room_number} 10 minutes prior to your slot. Present Token {apt.queue_token}.",
            }

    # 2. Resolve Doctor strictly
    resolved = _resolve_doctor_strict(db, tenant_uuid, doctor_name_or_id)
    if resolved["status"] == "AMBIGUOUS":
        return {
            "status": "AMBIGUOUS_DOCTOR",
            "message": f"Multiple doctors matched '{doctor_name_or_id}'. Please ask the patient which doctor they prefer.",
            "candidates": [
                {"doctor_id": str(d.id), "name": d.name, "specialty": d.specialty, "fee_pkr": float(d.fee_pkr)}
                for d in resolved["doctors"]
            ],
        }
    if resolved["status"] == "NOT_FOUND":
        if enforce_slot_check:
            all_docs = db.query(ClinicDoctor).filter(ClinicDoctor.tenant_id == tenant_uuid, ClinicDoctor.is_active == True).all()
            return {
                "status": "DOCTOR_NOT_FOUND",
                "message": f"No active doctor matched '{doctor_name_or_id}'.",
                "available_doctors": [
                    {"doctor_id": str(d.id), "name": d.name, "specialty": d.specialty, "fee_pkr": float(d.fee_pkr)}
                    for d in all_docs
                ],
            }
        doctor = db.query(ClinicDoctor).filter(ClinicDoctor.tenant_id == tenant_uuid, ClinicDoctor.is_active == True).first()
        if not doctor:
            return {"status": "ERROR", "message": "No active doctors available in clinic."}
    else:
        doctor = resolved["doctor"]

    # 3. Parse Appointment Date & Time strictly when enforce_slot_check=True
    _, now_local = _get_tenant_timezone_and_now(db, tenant_id)
    apt_date = _parse_local_date(appointment_date_str, now_local.date())
    apt_time = _parse_slot_time(slot_time_str)

    if enforce_slot_check:
        if apt_date is None:
            return {"status": "INVALID_INPUT", "message": f"Invalid appointment date '{appointment_date_str}'."}
        if apt_date < now_local.date():
            return {"status": "INVALID_INPUT", "message": f"Cannot book an appointment in the past ({apt_date.isoformat()})."}
        if apt_time is None:
            return {"status": "INVALID_INPUT", "message": f"Invalid slot time '{slot_time_str}'."}
    else:
        apt_date = apt_date or date.today()
        apt_time = apt_time or time(11, 0)

    visit_type = (appointment_type or "NEW_VISIT").strip().upper()

    # 4. Explicit 2-Step Confirmation Gate (when confirmed is False or enforce_slot_check without confirmed=True)
    if confirmed is False or (enforce_slot_check and confirmed is not True):
        return {
            "status": "CONFIRMATION_REQUIRED",
            "message": "Patient confirmation is required before writing booking to database. Present this summary and ask for 'Confirm'.",
            "summary": {
                "patient_name": patient_name.strip(),
                "patient_phone": clean_phone,
                "patient_age": patient_age,
                "appointment_type": visit_type,
                "doctor_id": str(doctor.id),
                "doctor_name": doctor.name,
                "specialty": doctor.specialty,
                "room_number": doctor.room_number,
                "appointment_date": apt_date.strftime("%Y-%m-%d"),
                "slot_time": apt_time.strftime("%I:%M %p"),
                "fee_pkr": float(doctor.fee_pkr),
                "symptoms": symptoms or "General Consultation",
            },
        }

    # 5. Upsert Platform Contact (persisting full_name & patient_profile cleanly in metadata JSONB)
    contact = db.query(PlatformContact).filter(
        PlatformContact.tenant_id == tenant_uuid,
        PlatformContact.customer_phone == clean_phone,
    ).first()

    profile_patch = {
        "full_name": patient_name.strip(),
        "full_name_confirmed": True,
        "preferred_department": doctor.specialty,
        "preferred_doctor": doctor.name,
        "preferred_time": apt_time.strftime("%I:%M %p"),
        "appointment_type": visit_type,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    if patient_age is not None:
        profile_patch["age"] = patient_age

    if not contact:
        contact_meta = {"patient_profile": profile_patch}
        if patient_age is not None:
            contact_meta["age"] = patient_age
        contact = PlatformContact(
            tenant_id=tenant_uuid,
            customer_phone=clean_phone,
            full_name=patient_name.strip(),
            push_name=patient_name.strip(),
            metadata_=contact_meta,
        )
        db.add(contact)
        db.flush()
    else:
        if patient_name.strip() and (not contact.full_name or contact.full_name in ("Test Patient", "Valued Patient", "Customer")):
            contact.full_name = patient_name.strip()
        elif patient_name.strip():
            contact.full_name = patient_name.strip()
        meta = dict(contact.metadata_ or {})
        existing_prof = dict(meta.get("patient_profile") or {})
        existing_prof.update(profile_patch)
        meta["patient_profile"] = existing_prof
        if patient_age is not None:
            meta["age"] = patient_age
        contact.metadata_ = meta

    # 6. Advisory lock per doctor to serialize slot checks & queue token assignment
    lock_key = int(doctor.id.int % (2**31 - 1))
    db.execute(text("SELECT pg_advisory_xact_lock(:lock_key)"), {"lock_key": lock_key})

    if enforce_slot_check:
        if bool(getattr(doctor, "is_on_break", False)):
            return {
                "status": "DOCTOR_ON_BREAK",
                "message": f"{doctor.name} is currently unavailable/on break ({doctor.break_reason or 'Scheduled break'}).",
            }

        schedules = db.query(ClinicDoctorSchedule).filter(
            ClinicDoctorSchedule.tenant_id == tenant_uuid,
            ClinicDoctorSchedule.doctor_id == doctor.id,
            ClinicDoctorSchedule.is_active == True,
        ).all()
        open_slots, _ = _compute_slots_for_day(
            db=db,
            tenant_uuid=tenant_uuid,
            doctor_id=doctor.id,
            schedules=schedules,
            target_date=apt_date,
            now_local=now_local,
        )
        requested_label = apt_time.strftime("%I:%M %p")
        if requested_label not in open_slots:
            return {
                "status": "SLOT_CONFLICT",
                "message": f"Slot {requested_label} on {apt_date.isoformat()} with {doctor.name} is unavailable or already booked.",
                "doctor_id": str(doctor.id),
                "doctor_name": doctor.name,
                "query_date": apt_date.isoformat(),
                "open_slots": open_slots[:6],
            }

    apt_num = f"APT-{datetime.now().strftime('%Y%m')}-{uuid.uuid4().hex[:6].upper()}"

    count_today = db.query(ClinicAppointment).filter(
        ClinicAppointment.tenant_id == tenant_uuid,
        ClinicAppointment.doctor_id == doctor.id,
        ClinicAppointment.appointment_date == apt_date,
    ).count()

    token_prefix = doctor.name.split()[-1][0].upper() if doctor.name else "T"
    queue_token = f"T-{token_prefix}{str(count_today + 1).zfill(2)}"

    notes_parts = [f"[TYPE:{visit_type}]"]
    if patient_age is not None:
        notes_parts.append(f"[AGE:{patient_age}]")
    if idempotency_key:
        notes_parts.append(f"[IDEMP:{idempotency_key.strip()}]")

    # 7. Create Appointment Record
    appointment = ClinicAppointment(
        tenant_id=tenant_uuid,
        branch_id=getattr(doctor, "branch_id", None),
        appointment_number=apt_num,
        contact_id=contact.id,
        doctor_id=doctor.id,
        appointment_date=apt_date,
        slot_time=apt_time,
        symptoms=symptoms or "General Consultation",
        status="BOOKED",
        queue_token=queue_token,
        notes=" ".join(notes_parts),
    )
    db.add(appointment)
    db.flush()

    # 6. Update or Create Live Queue Tracker (Concurrency-Safe)
    try:
        queue = db.query(ClinicLiveQueue).filter(
            ClinicLiveQueue.tenant_id == tenant_uuid,
            ClinicLiveQueue.doctor_id == doctor.id,
            ClinicLiveQueue.queue_date == apt_date
        ).first()

        if not queue:
            queue = ClinicLiveQueue(
                tenant_id=tenant_uuid,
                branch_id=getattr(doctor, "branch_id", None),
                doctor_id=doctor.id,
                queue_date=apt_date,
                current_serving_token=queue_token,
                current_serving_appointment_id=appointment.id,
                total_booked=1,
                total_checked_in=0,
                status="ACTIVE"
            )
            db.add(queue)
            db.commit()
        else:
            queue.total_booked += 1
            db.commit()
    except Exception:
        db.rollback()
        # Concurrently initialized by another thread: safely increment total_booked
        db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
        db.execute(text("""
            UPDATE clinic_live_queues 
            SET total_booked = total_booked + 1, updated_at = NOW()
            WHERE tenant_id = :tid AND doctor_id = :did AND queue_date = :qdate
        """), {"tid": tenant_uuid, "did": doctor.id, "qdate": apt_date})
        db.commit()

    return {
        "status": "CONFIRMED",
        "appointment_id": str(appointment.id),
        "appointment_number": apt_num,
        "queue_token": queue_token,
        "patient_name": patient_name,
        "patient_phone": clean_phone,
        "doctor_id": str(doctor.id),
        "doctor_name": doctor.name,
        "specialty": doctor.specialty,
        "room_number": doctor.room_number,
        "fee_pkr": float(doctor.fee_pkr),
        "appointment_date": apt_date.strftime("%Y-%m-%d"),
        "slot_time": apt_time.strftime("%I:%M %p"),
        "symptoms": symptoms or "General Consultation",
        "instructions": f"Please arrive at {doctor.room_number} 15 minutes prior to your slot. Present Token {queue_token}."
    }


def get_queue_status_db(
    db: Session,
    tenant_id: str,
    appointment_number_or_token: Optional[str] = None,
    doctor_name: Optional[str] = None,
    patient_phone: Optional[str] = None,
) -> Dict[str, Any]:
    """Fetches real-time live OPD queue status from PostgreSQL platform_db (zero fake defaults)."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    _, now_local = _get_tenant_timezone_and_now(db, tenant_id)
    today_local = now_local.date()

    target_row = None
    if appointment_number_or_token:
        target_row = _find_appointment_join_row(db, tenant_uuid, appointment_number_or_token.strip())
    elif patient_phone:
        clean_ph = _normalize_phone_digits(patient_phone)
        if clean_ph:
            target_row = (
                db.query(ClinicAppointment, ClinicDoctor, PlatformContact)
                .join(
                    ClinicDoctor,
                    (ClinicAppointment.tenant_id == ClinicDoctor.tenant_id)
                    & (ClinicAppointment.doctor_id == ClinicDoctor.id),
                )
                .join(
                    PlatformContact,
                    (ClinicAppointment.tenant_id == PlatformContact.tenant_id)
                    & (ClinicAppointment.contact_id == PlatformContact.id),
                )
                .filter(
                    ClinicAppointment.tenant_id == tenant_uuid,
                    PlatformContact.customer_phone == clean_ph,
                    ClinicAppointment.appointment_date == today_local,
                    ClinicAppointment.status.notin_(["CANCELLED", "NO_SHOW"]),
                )
                .order_by(ClinicAppointment.created_at.desc())
                .first()
            )

    if target_row:
        apt, doctor, _ = target_row
        queue = db.query(ClinicLiveQueue).filter(
            ClinicLiveQueue.tenant_id == tenant_uuid,
            ClinicLiveQueue.doctor_id == doctor.id,
            ClinicLiveQueue.queue_date == apt.appointment_date,
        ).first()
        current_token = queue.current_serving_token if queue and queue.current_serving_token else "Not started"
        wait_per_pt = queue.estimated_wait_minutes_per_patient if queue else 15

        if apt.status == "BOOKED":
            return {
                "status": "NOT_CHECKED_IN",
                "appointment_number": apt.appointment_number,
                "doctor_name": doctor.name,
                "room_number": doctor.room_number,
                "appointment_date": apt.appointment_date.strftime("%Y-%m-%d"),
                "slot_time": apt.slot_time.strftime("%I:%M %p"),
                "current_token_serving": current_token,
                "message": "You are booked, but not checked in yet. Please check in when you arrive at the clinic.",
            }

        tokens_ahead = db.query(ClinicAppointment).filter(
            ClinicAppointment.tenant_id == tenant_uuid,
            ClinicAppointment.doctor_id == doctor.id,
            ClinicAppointment.appointment_date == apt.appointment_date,
            ClinicAppointment.status.in_(["CHECKED_IN", "CALLED"]),
            ClinicAppointment.created_at < apt.created_at,
        ).count()
        if apt.status in ("IN_CONSULTATION", "COMPLETED"):
            tokens_ahead = 0
            wait_time = 0
        else:
            wait_time = max(5, tokens_ahead * wait_per_pt)

        return {
            "status": "ACTIVE_QUEUE",
            "appointment_number": apt.appointment_number,
            "appointment_status": apt.status,
            "doctor_name": doctor.name,
            "room_number": doctor.room_number,
            "current_token_serving": current_token,
            "your_token": apt.queue_token,
            "tokens_ahead": tokens_ahead,
            "queue_position": tokens_ahead + 1,
            "estimated_wait_minutes": wait_time,
            "eta_disclaimer": "Estimate, not a guarantee",
            "queue_health": "PAUSED" if getattr(doctor, "is_on_break", False) else "ON_SCHEDULE",
        }

    # Doctor-level queue lookup without a specific patient token
    q_query = db.query(ClinicLiveQueue).filter(
        ClinicLiveQueue.tenant_id == tenant_uuid,
        ClinicLiveQueue.queue_date == today_local,
    )
    resolved_doc = None
    if doctor_name:
        res = _resolve_doctor_strict(db, tenant_uuid, doctor_name)
        if res["status"] == "MATCHED":
            resolved_doc = res["doctor"]
            q_query = q_query.filter(ClinicLiveQueue.doctor_id == resolved_doc.id)

    queue = q_query.first()
    if not queue:
        return {
            "status": "NO_ACTIVE_QUEUE",
            "message": "No active OPD queue session is running right now for the requested date/doctor.",
        }

    waiting_count = db.query(ClinicAppointment).filter(
        ClinicAppointment.tenant_id == tenant_uuid,
        ClinicAppointment.doctor_id == queue.doctor_id,
        ClinicAppointment.appointment_date == today_local,
        ClinicAppointment.status.in_(["CHECKED_IN", "CALLED"]),
    ).count()
    wait_time = waiting_count * (queue.estimated_wait_minutes_per_patient or 15)

    return {
        "status": "ACTIVE_QUEUE",
        "doctor_name": resolved_doc.name if resolved_doc else (doctor_name or "OPD Queue"),
        "current_token_serving": queue.current_serving_token or "Not started",
        "total_booked": queue.total_booked,
        "total_checked_in": queue.total_checked_in,
        "tokens_ahead": waiting_count,
        "estimated_wait_minutes": wait_time,
        "eta_disclaimer": "Estimate, not a guarantee",
        "queue_health": queue.status or "ACTIVE",
    }


def check_in_patient_db(
    db: Session,
    tenant_id: str,
    appointment_identifier: str,
    caller_phone: Optional[str] = None,
    enforce_checks: bool = False,
) -> Dict[str, Any]:
    """Marks patient as arrived, verifies ownership/date when enforced, and returns token, position, and ETA."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))

    row = _find_appointment_join_row(db, tenant_uuid, appointment_identifier)
    if not row:
        return {"status": "NOT_FOUND", "message": f"Appointment '{appointment_identifier}' not found."}

    apt, doctor, contact = row
    if caller_phone:
        req_digits = _normalize_phone_digits(caller_phone)
        own_digits = _normalize_phone_digits(contact.customer_phone)
        if req_digits and own_digits and req_digits[-10:] != own_digits[-10:]:
            return {"status": "PRIVACY_VIOLATION", "message": "Appointment belongs to another patient and cannot be checked in from this number."}

    if apt.status in ("CANCELLED", "NO_SHOW", "COMPLETED", "IN_CONSULTATION"):
        return {"status": "ERROR", "message": f"Cannot check in an appointment with status '{apt.status}'."}

    _, now_local = _get_tenant_timezone_and_now(db, tenant_id)
    if enforce_checks and apt.appointment_date != now_local.date():
        return {
            "status": "NOT_TODAY",
            "appointment_number": apt.appointment_number,
            "appointment_date": apt.appointment_date.strftime("%Y-%m-%d"),
            "message": f"Check-in is only open on your appointment date ({apt.appointment_date.strftime('%Y-%m-%d')}).",
        }

    already_checked_in = apt.status in ("CHECKED_IN", "CALLED")
    if not already_checked_in:
        apt.status = "CHECKED_IN"
        apt.updated_at = datetime.now(timezone.utc)

    queue = db.query(ClinicLiveQueue).filter(
        ClinicLiveQueue.tenant_id == tenant_uuid,
        ClinicLiveQueue.doctor_id == apt.doctor_id,
        ClinicLiveQueue.queue_date == apt.appointment_date
    ).first()

    if queue and not already_checked_in:
        queue.total_checked_in = (queue.total_checked_in or 0) + 1

    db.commit()

    wait_per_pt = queue.estimated_wait_minutes_per_patient if queue else 15
    tokens_ahead = db.query(ClinicAppointment).filter(
        ClinicAppointment.tenant_id == tenant_uuid,
        ClinicAppointment.doctor_id == apt.doctor_id,
        ClinicAppointment.appointment_date == apt.appointment_date,
        ClinicAppointment.status.in_(["CHECKED_IN", "CALLED"]),
        ClinicAppointment.created_at < apt.created_at,
    ).count()
    eta_minutes = max(5, tokens_ahead * wait_per_pt) if tokens_ahead > 0 else 5

    return {
        "status": "CHECKED_IN",
        "appointment_number": apt.appointment_number,
        "queue_token": apt.queue_token,
        "doctor_name": doctor.name,
        "room_number": doctor.room_number,
        "queue_position": tokens_ahead + 1,
        "tokens_ahead": tokens_ahead,
        "estimated_wait_minutes": eta_minutes,
        "eta_disclaimer": "Estimate, not a guarantee",
        "check_in_time": now_local.strftime("%I:%M %p"),
        "message": f"Checked in! Token {apt.queue_token} | Queue position #{tokens_ahead + 1} | Est. wait ~{eta_minutes} min (Estimate, not a guarantee)."
    }


def _safe_parse_uuid(val: str) -> Optional[uuid.UUID]:
    try:
        return uuid.UUID(str(val))
    except (ValueError, TypeError, AttributeError):
        return None


def _find_appointment_join_row(db: Session, tenant_uuid: uuid.UUID, identifier: str):
    """Finds (ClinicAppointment, ClinicDoctor, PlatformContact) by appointment_number, queue_token, or UUID."""
    parsed_uuid = _safe_parse_uuid(identifier)
    filter_expr = (ClinicAppointment.appointment_number == identifier) | (ClinicAppointment.queue_token == identifier)
    if parsed_uuid is not None:
        filter_expr = filter_expr | (ClinicAppointment.id == parsed_uuid)

    return db.query(ClinicAppointment, ClinicDoctor, PlatformContact).join(
        ClinicDoctor,
        (ClinicAppointment.tenant_id == ClinicDoctor.tenant_id) &
        (ClinicAppointment.doctor_id == ClinicDoctor.id)
    ).join(
        PlatformContact,
        (ClinicAppointment.tenant_id == PlatformContact.tenant_id) &
        (ClinicAppointment.contact_id == PlatformContact.id)
    ).filter(
        ClinicAppointment.tenant_id == tenant_uuid,
        filter_expr
    ).first()


def _get_connected_channel(db: Session, tenant_uuid: uuid.UUID):
    from app.models.tenant import ChannelConnection
    return db.query(ChannelConnection).filter(
        ChannelConnection.tenant_id == tenant_uuid,
        ChannelConnection.phone_number_id == "alpha-clinic",
        ChannelConnection.status == "CONNECTED"
    ).first() or db.query(ChannelConnection).filter(
        ChannelConnection.tenant_id == tenant_uuid,
        ChannelConnection.status == "CONNECTED"
    ).first()


def _enforce_policy_window(
    db: Session,
    tenant_uuid: uuid.UUID,
    apt: ClinicAppointment,
    now_local: datetime,
    action_label: str,
) -> Optional[Dict[str, Any]]:
    """Checks tenant cancellation_window_hours cutoff when modifying existing appointments."""
    tenant = db.query(PlatformTenant).filter(PlatformTenant.id == tenant_uuid).first()
    t_settings = (tenant.settings or {}) if tenant else {}
    window_hours = float(t_settings.get("cancellation_window_hours") or 2)
    if window_hours <= 0:
        return None
    apt_local_dt = datetime.combine(apt.appointment_date, apt.slot_time, tzinfo=now_local.tzinfo)
    diff_hours = (apt_local_dt - now_local).total_seconds() / 3600.0
    if diff_hours < window_hours:
        rec_phone = t_settings.get("phone") or "Clinic Reception"
        return {
            "status": "POLICY_WINDOW_EXPIRED",
            "appointment_number": apt.appointment_number,
            "window_hours": window_hours,
            "reception_phone": rec_phone,
            "handoff_recommended": True,
            "message": f"Online/WhatsApp {action_label} requires at least {window_hours:g} hours advance notice. Please contact Reception ({rec_phone}) or talk to a human coordinator.",
        }
    return None


def cancel_appointment_db(
    db: Session,
    tenant_id: str,
    appointment_identifier: str,
    reason: Optional[str] = None,
    customer_phone: Optional[str] = None,
    confirmed: Optional[bool] = None,
    enforce_checks: bool = False,
) -> Dict[str, Any]:
    """Cancels a booked appointment, enforces patient ownership & policy window, logs audit event, and enqueues WhatsApp notification."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))

    row = _find_appointment_join_row(db, tenant_uuid, appointment_identifier)
    if not row:
        return {"status": "NOT_FOUND", "message": f"Appointment '{appointment_identifier}' not found."}

    apt, doctor, contact = row
    if customer_phone:
        req_digits = _normalize_phone_digits(customer_phone)
        own_digits = _normalize_phone_digits(contact.customer_phone)
        if req_digits and own_digits and req_digits[-10:] != own_digits[-10:]:
            return {"status": "PRIVACY_VIOLATION", "message": "Appointment belongs to another patient and cannot be cancelled from this number."}

    if apt.status == "COMPLETED":
        return {"status": "ERROR", "message": "Completed consultations cannot be cancelled."}
    if apt.status == "CANCELLED":
        return {"status": "CANCELLED", "appointment_number": apt.appointment_number, "message": "Appointment is already cancelled."}

    if enforce_checks:
        _, now_local = _get_tenant_timezone_and_now(db, tenant_id)
        policy_err = _enforce_policy_window(db, tenant_uuid, apt, now_local, "cancellation")
        if policy_err:
            return policy_err

    if confirmed is False or (enforce_checks and confirmed is not True):
        return {
            "status": "CONFIRMATION_REQUIRED",
            "message": "Please confirm cancellation with the patient before modifying the database.",
            "summary": {
                "appointment_number": apt.appointment_number,
                "doctor_name": doctor.name,
                "appointment_date": apt.appointment_date.strftime("%Y-%m-%d"),
                "slot_time": apt.slot_time.strftime("%I:%M %p"),
            },
        }

    apt.status = "CANCELLED"
    apt.cancellation_reason = reason or "Customer requested cancellation"
    apt.updated_at = datetime.now(timezone.utc)

    from app.models.communication import TenantAuditEvent, TenantOutboxMessage
    audit = TenantAuditEvent(
        tenant_id=tenant_uuid,
        actor_type="CUSTOMER",
        actor_id=contact.customer_phone,
        action="APPOINTMENT_CANCELLED",
        resource_type="clinic_appointment",
        resource_id=str(apt.id),
        details={"appointment_number": apt.appointment_number, "reason": apt.cancellation_reason}
    )
    db.add(audit)

    conn = _get_connected_channel(db, tenant_uuid)
    tenant_obj = db.query(PlatformTenant).filter(PlatformTenant.id == tenant_uuid).first()
    biz_name = tenant_obj.name if tenant_obj else "Clinic"
    if conn and contact.customer_phone:
        p_name = (contact.full_name or contact.push_name or "Patient").strip()
        msg_text = (
            f"❌ *Booking Cancelled — {biz_name}*\n\n"
            f"🧑 Patient Name: *{p_name}*\n"
            f"🆔 Booking ID: *{apt.appointment_number}* (Token: *{apt.queue_token}*)\n"
            f"👤 Doctor: *{doctor.name}*\n"
            f"📝 Reason: {apt.cancellation_reason}\n\n"
            f"Whenever you would like to book again, just send us a message here on WhatsApp."
        )
        db.add(TenantOutboxMessage(
            tenant_id=tenant_uuid,
            channel_connection_id=conn.id,
            recipient_phone=contact.customer_phone,
            message_type="text",
            payload={"text": msg_text, "appointment_id": str(apt.id)},
            status="PENDING"
        ))

    db.commit()

    return {
        "status": "CANCELLED",
        "tenant_id": str(tenant_uuid),
        "appointment_number": apt.appointment_number,
        "queue_token": apt.queue_token,
        "cancellation_time": datetime.now(timezone.utc).isoformat(),
        "reason": apt.cancellation_reason,
        "message": "Appointment successfully cancelled."
    }


def reschedule_appointment_db(
    db: Session,
    tenant_id: str,
    appointment_identifier: str,
    new_date_str: str,
    new_slot_str: str,
    customer_phone: Optional[str] = None,
    enforce_checks: bool = False,
    confirmed: Optional[bool] = None,
) -> Dict[str, Any]:
    """Reschedules an active appointment with slot conflict locking and notifies customer via WhatsApp outbox."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))

    row = _find_appointment_join_row(db, tenant_uuid, appointment_identifier)
    if not row:
        return {"status": "NOT_FOUND", "message": f"Appointment '{appointment_identifier}' not found."}

    apt, doctor, contact = row
    if customer_phone:
        req_digits = _normalize_phone_digits(customer_phone)
        own_digits = _normalize_phone_digits(contact.customer_phone)
        if req_digits and own_digits and req_digits[-10:] != own_digits[-10:]:
            return {"status": "PRIVACY_VIOLATION", "message": "Appointment belongs to another patient and cannot be rescheduled from this number."}

    if apt.status in ("COMPLETED", "CANCELLED", "IN_CONSULTATION"):
        return {"status": "ERROR", "message": f"Cannot reschedule an appointment with status '{apt.status}'."}

    _, now_local = _get_tenant_timezone_and_now(db, tenant_id)
    if enforce_checks:
        policy_err = _enforce_policy_window(db, tenant_uuid, apt, now_local, "rescheduling")
        if policy_err:
            return policy_err

    new_date = _parse_local_date(new_date_str, now_local.date())
    new_time = _parse_slot_time(new_slot_str)

    if enforce_checks:
        if new_date is None:
            return {"status": "INVALID_INPUT", "message": f"Invalid target date '{new_date_str}'."}
        if new_date < now_local.date():
            return {"status": "INVALID_INPUT", "message": f"Cannot reschedule to a past date ({new_date.isoformat()})."}
        if new_time is None:
            return {"status": "INVALID_INPUT", "message": f"Invalid slot time format: '{new_slot_str}'."}
    else:
        new_date = new_date or apt.appointment_date
        if new_time is None:
            return {"status": "ERROR", "message": f"Invalid slot time format: '{new_slot_str}'."}

    if confirmed is False or (enforce_checks and confirmed is not True):
        return {
            "status": "CONFIRMATION_REQUIRED",
            "message": "Patient confirmation required before rescheduling.",
            "summary": {
                "appointment_number": apt.appointment_number,
                "doctor_name": doctor.name,
                "old_date": apt.appointment_date.strftime("%Y-%m-%d"),
                "old_slot": apt.slot_time.strftime("%I:%M %p"),
                "new_date": new_date.strftime("%Y-%m-%d"),
                "new_slot": new_time.strftime("%I:%M %p"),
            },
        }

    lock_key = int(doctor.id.int % (2**31 - 1))
    db.execute(text("SELECT pg_advisory_xact_lock(:lock_key)"), {"lock_key": lock_key})

    if enforce_checks:
        schedules = db.query(ClinicDoctorSchedule).filter(
            ClinicDoctorSchedule.tenant_id == tenant_uuid,
            ClinicDoctorSchedule.doctor_id == doctor.id,
            ClinicDoctorSchedule.is_active == True,
        ).all()
        open_slots, _ = _compute_slots_for_day(
            db=db,
            tenant_uuid=tenant_uuid,
            doctor_id=doctor.id,
            schedules=schedules,
            target_date=new_date,
            now_local=now_local,
            exclude_appointment_id=apt.id,
        )
        req_label = new_time.strftime("%I:%M %p")
        if req_label not in open_slots:
            return {
                "status": "SLOT_CONFLICT",
                "message": f"Requested slot {req_label} on {new_date.isoformat()} is not available for {doctor.name}.",
                "open_slots": open_slots[:6],
            }

    old_date = apt.appointment_date.strftime("%Y-%m-%d")
    old_slot = apt.slot_time.strftime("%I:%M %p")
    apt.appointment_date = new_date
    apt.slot_time = new_time
    apt.reminder_24h_sent = False
    apt.reminder_24h_sent_at = None
    apt.reminder_30m_sent = False
    apt.reminder_30m_sent_at = None
    apt.reminder_2h_sent = False
    apt.reminder_2h_sent_at = None
    apt.updated_at = datetime.now(timezone.utc)

    from app.models.communication import TenantAuditEvent, TenantOutboxMessage
    from app.services.template_formatter import format_booking_confirmation

    db.add(TenantAuditEvent(
        tenant_id=tenant_uuid,
        actor_type="CUSTOMER",
        actor_id=contact.customer_phone,
        action="APPOINTMENT_RESCHEDULED",
        resource_type="clinic_appointment",
        resource_id=str(apt.id),
        details={"old_date": old_date, "old_slot": old_slot, "new_date": new_date.strftime("%Y-%m-%d"), "new_slot": new_time.strftime("%I:%M %p")}
    ))

    tenant_obj = db.query(PlatformTenant).filter(PlatformTenant.id == tenant_uuid).first()
    t_settings = (tenant_obj.settings or {}) if tenant_obj else {}
    conn = _get_connected_channel(db, tenant_uuid)
    if conn and contact.customer_phone:
        msg_text = format_booking_confirmation(
            booking_data={
                "patient_name": contact.full_name or contact.push_name or "",
                "appointment_number": apt.appointment_number,
                "queue_token": apt.queue_token,
                "doctor_name": doctor.name,
                "specialty": doctor.specialty,
                "room_number": doctor.room_number,
                "appointment_date": new_date.strftime("%Y-%m-%d"),
                "slot_time": new_time.strftime("%I:%M %p"),
                "fee_pkr": float(doctor.fee_pkr),
                "map_url": t_settings.get("map_url", ""),
            },
            language="ENGLISH",
            business_name=tenant_obj.name if tenant_obj else "Clinic",
            template_id=tenant_obj.business_template_id if tenant_obj else "CLINIC_OPD",
            currency=tenant_obj.currency if tenant_obj else "PKR",
            business_address=t_settings.get("address"),
            business_phone=t_settings.get("phone"),
        )
        db.add(TenantOutboxMessage(
            tenant_id=tenant_uuid,
            channel_connection_id=conn.id,
            recipient_phone=contact.customer_phone,
            message_type="text",
            payload={"text": f"🔄 *Reschedule Confirmed*\n\n{msg_text}", "appointment_id": str(apt.id)},
            status="PENDING"
        ))

    db.commit()

    return {
        "status": "RESCHEDULED",
        "tenant_id": str(tenant_uuid),
        "appointment_number": apt.appointment_number,
        "queue_token": apt.queue_token,
        "doctor_name": doctor.name,
        "old_date": old_date,
        "old_slot": old_slot,
        "appointment_date": new_date.strftime("%Y-%m-%d"),
        "slot_time": new_time.strftime("%I:%M %p"),
        "message": f"Rescheduled to {new_date.strftime('%Y-%m-%d')}, {new_time.strftime('%I:%M %p')}. Your previous slot ({old_date} {old_slot}) has been released."
    }


def get_departments_db(db: Session, tenant_id: str) -> Dict[str, Any]:
    """Lists active departments/specialties backed by at least one active clinic doctor."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    doctors = (
        db.query(ClinicDoctor)
        .filter(ClinicDoctor.tenant_id == tenant_uuid, ClinicDoctor.is_active == True)
        .order_by(ClinicDoctor.specialty.asc(), ClinicDoctor.name.asc())
        .all()
    )
    grouped: Dict[str, Dict[str, Any]] = {}
    for d in doctors:
        spec = (d.specialty or "General").strip()
        if spec not in grouped:
            grouped[spec] = {
                "department_id": spec.lower().replace(" ", "_"),
                "name": spec,
                "doctor_count": 0,
                "min_fee_pkr": float(d.fee_pkr),
                "doctors": [],
            }
        grouped[spec]["doctor_count"] += 1
        grouped[spec]["min_fee_pkr"] = min(grouped[spec]["min_fee_pkr"], float(d.fee_pkr))
        grouped[spec]["doctors"].append(d.name)

    return {
        "status": "SUCCESS" if grouped else "EMPTY",
        "departments": list(grouped.values()),
    }


def get_fees_db(
    db: Session,
    tenant_id: str,
    doctor_name_or_specialty: Optional[str] = None,
) -> Dict[str, Any]:
    """Returns published consultation fees directly from clinic_doctors."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    tenant = db.query(PlatformTenant).filter(PlatformTenant.id == tenant_uuid).first()
    currency = (tenant.currency if tenant and tenant.currency else "PKR")

    q_obj = db.query(ClinicDoctor).filter(ClinicDoctor.tenant_id == tenant_uuid, ClinicDoctor.is_active == True)
    if doctor_name_or_specialty:
        pat = f"%{doctor_name_or_specialty.strip()}%"
        raw_lower = doctor_name_or_specialty.strip().lower()
        mapped_spec = None
        for syn_k, syn_v in SPECIALTY_SYNONYM_MAP.items():
            if syn_k in raw_lower:
                mapped_spec = syn_v
                break
        if mapped_spec:
            q_obj = q_obj.filter(
                (ClinicDoctor.name.ilike(pat)) |
                (ClinicDoctor.specialty.ilike(pat)) |
                (ClinicDoctor.specialty.ilike(f"%{mapped_spec}%"))
            )
        else:
            q_obj = q_obj.filter((ClinicDoctor.name.ilike(pat)) | (ClinicDoctor.specialty.ilike(pat)))
    docs = q_obj.order_by(ClinicDoctor.name.asc()).all()
    if not docs:
        return {"status": "NOT_FOUND", "message": f"No published fee found matching '{doctor_name_or_specialty}'.", "fees": []}

    service_snapshot = get_clinic_services_db(db, tenant_id, include_inactive=False)
    catalog_services = [
        {
            "service_id": item["id"],
            "service_code": item["service_code"],
            "name": item["name"],
            "category": item["category"],
            "doctor_or_dept": item["doctor_or_dept"],
            "duration_minutes": item["duration_minutes"],
            "standard_fee_pkr": item["standard_fee_pkr"],
            "follow_up_fee_pkr": item["follow_up_fee_pkr"],
            "whatsapp_booking_mode": item["whatsapp_booking_mode"],
            "preparation_notes": item["preparation_notes"],
        }
        for item in service_snapshot.get("services", [])
        if item.get("category") != "Consultations"
    ]
    doctor_meta_by_id = {
        item.get("doctor_id"): item
        for item in service_snapshot.get("services", [])
        if item.get("doctor_id")
    }

    return {
        "status": "SUCCESS",
        "currency": currency,
        "walk_in_surcharge_pkr": service_snapshot.get("kpis", {}).get("walk_in_surcharge_pkr", 0.0),
        "payment_methods": service_snapshot.get("kb_policy", {}).get("payment_methods", []),
        "fees": [
            {
                "doctor_id": str(d.id),
                "doctor_name": d.name,
                "specialty": d.specialty,
                "qualification": d.qualification,
                "room_number": d.room_number,
                "fee_amount": float(d.fee_pkr),
                "fee_display": f"{currency} {float(d.fee_pkr):,.0f}",
                "follow_up_fee_pkr": (doctor_meta_by_id.get(str(d.id)) or {}).get("follow_up_fee_pkr"),
                "service_code": (doctor_meta_by_id.get(str(d.id)) or {}).get("service_code"),
                "whatsapp_booking_mode": (doctor_meta_by_id.get(str(d.id)) or {}).get("whatsapp_booking_mode", "ENABLED"),
            }
            for d in docs
        ],
        "catalog_services": catalog_services,
    }


def get_appointments_db(db: Session, tenant_id: str, patient_phone: str) -> Dict[str, Any]:
    """Lists upcoming/active appointments strictly for the authenticated sender phone."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    clean_ph = _normalize_phone_digits(patient_phone)
    if len(clean_ph) < 10:
        return {"status": "INVALID_INPUT", "appointments": [], "message": "Valid patient phone number required."}

    suffix = clean_ph[-10:]
    contacts = (
        db.query(PlatformContact)
        .filter(
            PlatformContact.tenant_id == tenant_uuid,
            PlatformContact.customer_phone.like(f"%{suffix}"),
        )
        .all()
    )
    if not contacts:
        return {"status": "EMPTY", "appointments": [], "message": "No appointments found for your WhatsApp number."}

    contact_ids = [c.id for c in contacts]
    _, now_local = _get_tenant_timezone_and_now(db, tenant_id)

    rows = (
        db.query(ClinicAppointment, ClinicDoctor, PlatformContact)
        .join(
            ClinicDoctor,
            (ClinicAppointment.tenant_id == ClinicDoctor.tenant_id)
            & (ClinicAppointment.doctor_id == ClinicDoctor.id),
        )
        .join(
            PlatformContact,
            (ClinicAppointment.tenant_id == PlatformContact.tenant_id)
            & (ClinicAppointment.contact_id == PlatformContact.id),
        )
        .filter(
            ClinicAppointment.tenant_id == tenant_uuid,
            ClinicAppointment.contact_id.in_(contact_ids),
            ClinicAppointment.appointment_date >= now_local.date(),
            ClinicAppointment.status.notin_(["CANCELLED", "NO_SHOW"]),
        )
        .order_by(ClinicAppointment.appointment_date.asc(), ClinicAppointment.slot_time.asc())
        .all()
    )

    return {
        "status": "SUCCESS" if rows else "EMPTY",
        "appointments": [
            {
                "appointment_id": str(apt.id),
                "appointment_number": apt.appointment_number,
                "queue_token": apt.queue_token,
                "patient_name": ct.full_name or ct.push_name or "Patient",
                "doctor_name": doc.name,
                "specialty": doc.specialty,
                "room_number": doc.room_number,
                "appointment_date": apt.appointment_date.strftime("%Y-%m-%d"),
                "slot_time": apt.slot_time.strftime("%I:%M %p"),
                "status": apt.status,
                "fee_pkr": float(doc.fee_pkr),
            }
            for apt, doc, ct in rows
        ],
    }


def get_clinic_info_db(db: Session, tenant_id: str, topic: Optional[str] = None) -> Dict[str, Any]:
    """Returns published clinic address, phones, timings, and Google Maps link from tenant settings."""
    tenant_uuid = uuid.UUID(str(tenant_id))
    tenant = db.query(PlatformTenant).filter(PlatformTenant.id == tenant_uuid).first()
    if not tenant:
        return {"status": "NOT_FOUND", "message": "Clinic profile not found."}

    s = tenant.settings or {}
    return {
        "status": "SUCCESS",
        "topic": topic or "clinic_overview",
        "business_name": tenant.name,
        "timezone": tenant.timezone or "Asia/Karachi",
        "currency": tenant.currency or "PKR",
        "address": s.get("address") or "Address not published — please contact Reception.",
        "phone": s.get("phone") or "Direct WhatsApp",
        "map_url": s.get("map_url") or "",
        "timings": s.get("timings") or "Monday - Saturday, 09:00 AM - 09:00 PM (Emergency 24/7)",
        "emergency_number": s.get("emergency_number") or "1122",
        "arrival_minutes": int(s.get("arrival_minutes") or 15),
        "cancellation_window_hours": int(s.get("cancellation_window_hours") or 2),
    }


def get_patient_profile_db(db: Session, tenant_id: str, patient_phone: str) -> Optional[Dict[str, Any]]:
    """
    Returns persisted patient profile (full_name, preferred_department, preferred_time,
    appointment_type) so the assistant confirms stored fields instead of re-asking.
    """
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    clean_ph = _normalize_phone_digits(patient_phone)
    if len(clean_ph) < 7:
        return None

    contact = (
        db.query(PlatformContact)
        .filter(
            PlatformContact.tenant_id == tenant_uuid,
            PlatformContact.customer_phone.like(f"%{clean_ph[-10:]}"),
        )
        .first()
    )
    if not contact:
        return None

    meta = contact.metadata_ or {}
    prof = dict(meta.get("patient_profile") or {})
    full_name = prof.get("full_name") or contact.full_name
    confirmed = bool(prof.get("full_name_confirmed", False))

    # Infer FOLLOW_UP automatically if patient has any past visit in DB
    past_visit_count = (
        db.query(ClinicAppointment)
        .filter(
            ClinicAppointment.tenant_id == tenant_uuid,
            ClinicAppointment.contact_id == contact.id,
            ClinicAppointment.status != "CANCELLED",
        )
        .count()
    )
    inferred_type = prof.get("appointment_type") or ("FOLLOW_UP" if past_visit_count > 0 else None)

    return {
        "patient_phone": contact.customer_phone,
        "full_name": full_name,
        "full_name_confirmed": confirmed,
        "preferred_department": prof.get("preferred_department"),
        "preferred_doctor": prof.get("preferred_doctor"),
        "preferred_time": prof.get("preferred_time"),
        "appointment_type": inferred_type,
        "prior_visits": past_visit_count,
    }


def update_patient_profile_db(
    db: Session,
    tenant_id: str,
    patient_phone: str,
    full_name: Optional[str] = None,
    preferred_department: Optional[str] = None,
    preferred_doctor: Optional[str] = None,
    preferred_time: Optional[str] = None,
    appointment_type: Optional[str] = None,
    confirm_name: bool = True,
) -> Dict[str, Any]:
    """Persists known patient booking preferences inside PlatformContact.metadata JSONB."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    clean_ph = _normalize_phone_digits(patient_phone)
    if len(clean_ph) < 7:
        return {"status": "INVALID_INPUT", "message": "Valid patient phone required."}

    contact = (
        db.query(PlatformContact)
        .filter(PlatformContact.tenant_id == tenant_uuid, PlatformContact.customer_phone == clean_ph)
        .first()
    )
    if not contact:
        contact = PlatformContact(
            tenant_id=tenant_uuid,
            customer_phone=clean_ph,
            full_name=(full_name or "").strip() or None,
            push_name=(full_name or "").strip() or None,
            metadata_={},
        )
        db.add(contact)
        db.flush()

    meta = dict(contact.metadata_ or {})
    prof = dict(meta.get("patient_profile") or {})
    if full_name and full_name.strip():
        clean_name = full_name.strip()
        contact.full_name = clean_name
        prof["full_name"] = clean_name
        prof["full_name_confirmed"] = confirm_name
    if preferred_department and preferred_department.strip():
        prof["preferred_department"] = preferred_department.strip()
    if preferred_doctor and preferred_doctor.strip():
        prof["preferred_doctor"] = preferred_doctor.strip()
    if preferred_time and preferred_time.strip():
        prof["preferred_time"] = preferred_time.strip()
    if appointment_type and appointment_type.strip():
        prof["appointment_type"] = appointment_type.strip().upper()
    prof["updated_at"] = datetime.now(timezone.utc).isoformat()
    meta["patient_profile"] = prof
    contact.metadata_ = meta
    db.commit()

    return {"status": "SUCCESS", "patient_profile": prof}


def get_conversation_state_db(db: Session, tenant_id: str, patient_phone: str) -> Dict[str, Any]:
    """Loads persisted conversation_state (draft_booking, issued_options, idempotency_key) cleanly."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    clean_ph = _normalize_phone_digits(patient_phone)
    if len(clean_ph) < 7:
        return {"step": "IDLE", "issued_options": {}}

    contact = (
        db.query(PlatformContact)
        .filter(
            PlatformContact.tenant_id == tenant_uuid,
            PlatformContact.customer_phone.like(f"%{clean_ph[-10:]}"),
        )
        .first()
    )
    if not contact:
        return {"step": "IDLE", "issued_options": {}}
    meta = contact.metadata_ or {}
    state = dict(meta.get("conversation_state") or {})
    state.setdefault("step", "IDLE")
    state.setdefault("issued_options", {})
    return state


def save_conversation_state_db(
    db: Session,
    tenant_id: str,
    patient_phone: str,
    state: Dict[str, Any],
) -> None:
    """Persists conversation_state into PlatformContact.metadata JSONB cleanly."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    clean_ph = _normalize_phone_digits(patient_phone)
    if len(clean_ph) < 7:
        return

    contact = (
        db.query(PlatformContact)
        .filter(
            PlatformContact.tenant_id == tenant_uuid,
            PlatformContact.customer_phone.like(f"%{clean_ph[-10:]}"),
        )
        .first()
    )
    if not contact:
        return
    meta = dict(contact.metadata_ or {})
    clean_state = dict(state or {})
    clean_state["updated_at"] = datetime.now(timezone.utc).isoformat()
    meta["conversation_state"] = clean_state
    contact.metadata_ = meta
    db.flush()


def handoff_to_human_db(
    db: Session,
    tenant_id: str,
    patient_phone: str,
    reason: str,
    priority: str = "normal",
) -> Dict[str, Any]:
    """Pauses AI on the patient's active conversation and records a Reception escalation event."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    clean_ph = _normalize_phone_digits(patient_phone)

    from app.models.communication import TenantConversation, TenantAuditEvent

    paused_conv_id = None
    if clean_ph:
        session_key = f"{tenant_uuid}:{clean_ph}"
        conv = (
            db.query(TenantConversation)
            .filter(
                TenantConversation.tenant_id == tenant_uuid,
                TenantConversation.session_key == session_key,
            )
            .order_by(TenantConversation.last_message_at.desc())
            .first()
        )
        if conv:
            conv.ai_paused = True
            conv.status = "PAUSED_FOR_HUMAN"
            conv.updated_at = datetime.now(timezone.utc)
            paused_conv_id = str(conv.id)

    ticket_id = f"ESC-{uuid.uuid4().hex[:6].upper()}"
    prio = (priority or "normal").lower()
    action_name = "HUMAN_HANDOFF_URGENT" if prio == "urgent" else "HUMAN_HANDOFF_REQUESTED"

    db.add(
        TenantAuditEvent(
            tenant_id=tenant_uuid,
            actor_type="SYSTEM",
            actor_id=clean_ph or "UNKNOWN",
            action=action_name,
            resource_type="conversation",
            resource_id=paused_conv_id or clean_ph or ticket_id,
            details={"ticket_id": ticket_id, "reason": reason, "priority": prio, "ai_paused": bool(paused_conv_id)},
        )
    )
    db.commit()

    tenant = db.query(PlatformTenant).filter(PlatformTenant.id == tenant_uuid).first()
    reception_phone = ((tenant.settings or {}).get("phone") if tenant else None) or "Clinic Reception"

    return {
        "status": "HANDOFF_ACTIVE",
        "ticket_id": ticket_id,
        "priority": prio,
        "patient_phone": clean_ph,
        "conversation_id": paused_conv_id,
        "ai_paused": True,
        "reception_phone": reception_phone,
        "reason": reason,
        "message": "Conversation escalated to clinic reception staff. AI auto-replies are now paused until staff reply.",
    }


def walk_in_entry_db(
    db: Session,
    tenant_id: str,
    patient_name: str,
    patient_phone: Optional[str],
    doctor_id: str,
    symptoms: Optional[str] = None,
    priority: str = "NORMAL",
) -> Dict[str, Any]:
    """Registers a walk-in patient immediately at reception and marks them as CHECKED_IN."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    clean_phone = "".join(filter(str.isdigit, patient_phone or ""))
    has_phone = len(clean_phone) >= 7
    contact_lookup_phone = clean_phone if has_phone else f"WALKIN-{uuid.uuid4().hex[:8].upper()}"
    norm_priority = "STAT" if str(priority or "").strip().upper() == "STAT" else "NORMAL"

    # 1. Upsert Contact
    contact = (
        db.query(PlatformContact)
        .filter(
            PlatformContact.tenant_id == tenant_uuid,
            PlatformContact.customer_phone == contact_lookup_phone,
        )
        .first()
        if has_phone
        else None
    )

    if not contact:
        contact = PlatformContact(
            tenant_id=tenant_uuid,
            customer_phone=contact_lookup_phone,
            full_name=patient_name,
            push_name=patient_name
        )
        db.add(contact)
        db.flush()
    elif patient_name.strip() and not contact.full_name:
        contact.full_name = patient_name.strip()

    # 2. Resolve Doctor
    try:
        doc_uuid = uuid.UUID(doctor_id)
        doctor = db.query(ClinicDoctor).filter(ClinicDoctor.tenant_id == tenant_uuid, ClinicDoctor.id == doc_uuid).first()
    except ValueError:
        q = f"%{doctor_id.strip()}%"
        doctor = db.query(ClinicDoctor).filter(ClinicDoctor.tenant_id == tenant_uuid, ClinicDoctor.name.ilike(q)).first()

    if not doctor:
        doctor = db.query(ClinicDoctor).filter(ClinicDoctor.tenant_id == tenant_uuid, ClinicDoctor.is_active == True).first()

    if not doctor:
        return {"status": "ERROR", "message": "No active doctor found."}

    if getattr(doctor, "walk_ins_paused", False) and norm_priority != "STAT":
        return {
            "status": "ERROR",
            "message": f"Walk-ins are currently paused for {doctor.name}. Use Emergency / STAT priority if urgent.",
        }

    # 3. Create Appointment marked as CHECKED_IN (Atomic with Advisory Lock)
    _, now_local = _get_tenant_timezone_and_now(db, tenant_id)
    apt_num = f"APT-W-{now_local.strftime('%Y%m')}-{uuid.uuid4().hex[:5].upper()}"
    today = now_local.date()

    lock_key = int(doctor.id.int % (2**31 - 1))
    db.execute(text("SELECT pg_advisory_xact_lock(:lock_key)"), {"lock_key": lock_key})

    count_today = db.query(ClinicAppointment).filter(
        ClinicAppointment.tenant_id == tenant_uuid,
        ClinicAppointment.doctor_id == doctor.id,
        ClinicAppointment.appointment_date == today
    ).count()

    token_prefix = doctor.name.split()[-1][0].upper() if doctor.name else "W"
    series_prefix = "S" if norm_priority == "STAT" else "W"
    queue_token = f"{series_prefix}-{token_prefix}{str(count_today + 1).zfill(2)}"

    apt = ClinicAppointment(
        tenant_id=tenant_uuid,
        branch_id=getattr(doctor, "branch_id", None),
        appointment_number=apt_num,
        contact_id=contact.id,
        doctor_id=doctor.id,
        appointment_date=today,
        slot_time=now_local.time(),
        symptoms=symptoms or ("Emergency STAT Consultation" if norm_priority == "STAT" else "Walk-in Urgent Consultation"),
        status="CHECKED_IN",
        priority=norm_priority,
        queue_token=queue_token
    )
    db.add(apt)
    db.flush()

    # 4. Update Live Queue
    queue = db.query(ClinicLiveQueue).filter(
        ClinicLiveQueue.tenant_id == tenant_uuid,
        ClinicLiveQueue.doctor_id == doctor.id,
        ClinicLiveQueue.queue_date == today
    ).first()

    if not queue:
        queue = ClinicLiveQueue(
            tenant_id=tenant_uuid,
            branch_id=getattr(doctor, "branch_id", None),
            doctor_id=doctor.id,
            queue_date=today,
            current_serving_token=queue_token,
            current_serving_appointment_id=apt.id,
            total_booked=1,
            total_checked_in=1,
            status="ACTIVE"
        )
        db.add(queue)
    else:
        queue.total_booked += 1
        queue.total_checked_in += 1

    from app.models.communication import TenantAuditEvent
    db.add(
        TenantAuditEvent(
            tenant_id=tenant_uuid,
            actor_type="USER",
            actor_id="reception",
            action="VIP_WALK_IN_ADDED" if norm_priority == "STAT" else "WALK_IN_ADDED",
            resource_type="clinic_appointment",
            resource_id=str(apt.id),
            details={
                "queue_token": queue_token,
                "patient_name": patient_name,
                "doctor_id": str(doctor.id),
                "doctor_name": doctor.name,
                "room_number": doctor.room_number,
                "priority": norm_priority,
            },
        )
    )

    db.commit()

    return {
        "status": "CHECKED_IN",
        "appointment_id": str(apt.id),
        "appointment_number": apt_num,
        "queue_token": queue_token,
        "patient_name": patient_name,
        "patient_phone": clean_phone,
        "doctor_id": str(doctor.id),
        "doctor_name": doctor.name,
        "room_number": doctor.room_number,
        "symptoms": apt.symptoms,
        "priority": norm_priority,
        "is_walk_in": True
    }


def call_next_patient_db(
    db: Session,
    tenant_id: str,
    doctor_id: str,
    appointment_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Doctor/Reception Queue: Calls next STAT/waiting patient or a targeted CHECKED_IN appointment.
    Exactly one waiting visit is called per doctor; repeated taps never duplicate calls or notifications.
    """
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))

    try:
        doc_uuid = uuid.UUID(doctor_id)
        doctor = db.query(ClinicDoctor).filter(ClinicDoctor.tenant_id == tenant_uuid, ClinicDoctor.id == doc_uuid).first()
    except ValueError:
        q = f"%{doctor_id.strip()}%"
        doctor = db.query(ClinicDoctor).filter(ClinicDoctor.tenant_id == tenant_uuid, ClinicDoctor.name.ilike(q)).first()

    if not doctor:
        return {"status": "ERROR", "message": "Doctor not found"}

    _, now_local = _get_tenant_timezone_and_now(db, tenant_id)
    today = now_local.date()

    # 1. Idempotency Check: Is a patient already in CALLED status?
    existing_called = db.query(ClinicAppointment, PlatformContact).join(
        PlatformContact,
        (ClinicAppointment.tenant_id == PlatformContact.tenant_id) &
        (ClinicAppointment.contact_id == PlatformContact.id)
    ).filter(
        ClinicAppointment.tenant_id == tenant_uuid,
        ClinicAppointment.doctor_id == doctor.id,
        ClinicAppointment.appointment_date == today,
        ClinicAppointment.status == "CALLED"
    ).first()

    if existing_called:
        apt, contact = existing_called
        return {
            "status": "ALREADY_CALLED",
            "message": f"Token {apt.queue_token} is already called and awaiting entry. Repeat taps do not duplicate notifications.",
            "appointment_id": str(apt.id),
            "appointment_number": apt.appointment_number,
            "queue_token": apt.queue_token,
            "patient_name": contact.full_name or contact.push_name or "Patient",
            "patient_phone": contact.customer_phone,
            "doctor_name": doctor.name,
            "room_number": doctor.room_number,
            "symptoms": apt.symptoms,
            "consultation_started_at": apt.consultation_started_at.isoformat() if apt.consultation_started_at else None
        }

    # 2. Check if a patient is actively IN_CONSULTATION
    active_consulting = db.query(ClinicAppointment, PlatformContact).join(
        PlatformContact,
        (ClinicAppointment.tenant_id == PlatformContact.tenant_id) &
        (ClinicAppointment.contact_id == PlatformContact.id)
    ).filter(
        ClinicAppointment.tenant_id == tenant_uuid,
        ClinicAppointment.doctor_id == doctor.id,
        ClinicAppointment.appointment_date == today,
        ClinicAppointment.status == "IN_CONSULTATION"
    ).first()

    if active_consulting:
        apt, contact = active_consulting
        return {
            "status": "CONSULTATION_IN_PROGRESS",
            "message": f"Token {apt.queue_token} ({contact.full_name or 'Patient'}) is currently in consultation. Please complete visit before calling next.",
            "appointment_id": str(apt.id),
            "queue_token": apt.queue_token
        }

    # 3. Find targeted CHECKED_IN patient (if provided) or earliest STAT-prioritized CHECKED_IN patient
    base_q = db.query(ClinicAppointment, PlatformContact).join(
        PlatformContact,
        (ClinicAppointment.tenant_id == PlatformContact.tenant_id) &
        (ClinicAppointment.contact_id == PlatformContact.id)
    ).filter(
        ClinicAppointment.tenant_id == tenant_uuid,
        ClinicAppointment.doctor_id == doctor.id,
        ClinicAppointment.appointment_date == today,
        ClinicAppointment.status == "CHECKED_IN"
    )
    if appointment_id:
        try:
            target_apt_uuid = uuid.UUID(str(appointment_id))
            next_apt = base_q.filter(ClinicAppointment.id == target_apt_uuid).first()
        except ValueError:
            next_apt = None
    else:
        next_apt = base_q.order_by(
            (ClinicAppointment.priority == "STAT").desc(),
            ClinicAppointment.created_at.asc()
        ).first()

    if not next_apt:
        return {
            "status": "NO_PATIENTS_WAITING",
            "doctor_name": doctor.name,
            "message": "No checked-in patients currently waiting in queue."
        }

    apt, contact = next_apt
    apt.status = "CALLED"
    apt.updated_at = datetime.now(timezone.utc)

    # Update Live Queue
    queue = db.query(ClinicLiveQueue).filter(
        ClinicLiveQueue.tenant_id == tenant_uuid,
        ClinicLiveQueue.doctor_id == doctor.id,
        ClinicLiveQueue.queue_date == today
    ).first()

    if queue:
        queue.current_serving_token = apt.queue_token
        queue.current_serving_appointment_id = apt.id

    # 4. Notify patient ONCE via WhatsApp outbox
    from app.models.tenant import ChannelConnection
    conn = db.query(ChannelConnection).filter(
        ChannelConnection.tenant_id == tenant_uuid,
        ChannelConnection.status == "CONNECTED"
    ).first()

    if conn and contact.customer_phone:
        from app.models.communication import TenantOutboxMessage
        p_name = (contact.full_name or contact.push_name or "Patient").strip()
        loc_name = (doctor.room_number or "Room").strip()
        outbox = TenantOutboxMessage(
            tenant_id=tenant_uuid,
            channel_connection_id=conn.id,
            recipient_phone=contact.customer_phone,
            message_type="text",
            payload={
                "text": (
                    f"📢 Assalam-o-Alaikum *{p_name}*!\n"
                    f"Your Token Number *{apt.queue_token}* has been called.\n"
                    f"Please proceed to *{doctor.name}* at *{loc_name}*."
                ),
                "queue_call": True,
                "token": apt.queue_token
            },
            status="PENDING"
        )
        db.add(outbox)

    # 5. Persist Audit Event
    from app.models.communication import TenantAuditEvent
    audit = TenantAuditEvent(
        tenant_id=tenant_uuid,
        actor_type="USER",
        actor_id=str(doctor.id),
        action="PATIENT_CALLED",
        resource_type="clinic_appointment",
        resource_id=str(apt.id),
        details={
            "queue_token": apt.queue_token,
            "patient_name": contact.full_name or contact.push_name or "Patient",
            "doctor_name": doctor.name,
            "room_number": doctor.room_number,
            "priority": getattr(apt, "priority", "NORMAL"),
        }
    )
    db.add(audit)

    db.commit()

    return {
        "status": "PATIENT_CALLED",
        "appointment_id": str(apt.id),
        "appointment_number": apt.appointment_number,
        "queue_token": apt.queue_token,
        "patient_name": contact.full_name or contact.push_name or "Patient",
        "patient_phone": contact.customer_phone,
        "doctor_name": doctor.name,
        "room_number": doctor.room_number,
        "symptoms": apt.symptoms,
        "called_at": datetime.now(timezone.utc).isoformat()
    }


def start_consultation_db(
    db: Session,
    tenant_id: str,
    appointment_id: str
) -> Dict[str, Any]:
    """Doctor Dashboard: Starts consultation, marks visit in consultation and persists start timestamp."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    apt_uuid = uuid.UUID(str(appointment_id))

    apt = db.query(ClinicAppointment).filter(
        ClinicAppointment.tenant_id == tenant_uuid,
        ClinicAppointment.id == apt_uuid
    ).first()

    if not apt:
        return {"status": "ERROR", "message": "Appointment not found"}

    now_utc = datetime.now(timezone.utc)
    apt.status = "IN_CONSULTATION"
    if not apt.consultation_started_at:
        apt.consultation_started_at = now_utc
    apt.updated_at = now_utc

    # Update queue
    queue = db.query(ClinicLiveQueue).filter(
        ClinicLiveQueue.tenant_id == tenant_uuid,
        ClinicLiveQueue.doctor_id == apt.doctor_id,
        ClinicLiveQueue.queue_date == apt.appointment_date
    ).first()
    if queue:
        queue.current_serving_token = apt.queue_token
        queue.current_serving_appointment_id = apt.id

    from app.models.communication import TenantAuditEvent
    audit = TenantAuditEvent(
        tenant_id=tenant_uuid,
        actor_type="USER",
        actor_id=str(apt.doctor_id),
        action="CONSULTATION_STARTED",
        resource_type="clinic_appointment",
        resource_id=str(apt.id),
        details={"queue_token": apt.queue_token, "consultation_started_at": apt.consultation_started_at.isoformat()}
    )
    db.add(audit)

    db.commit()

    return {
        "status": "IN_CONSULTATION",
        "appointment_id": str(apt.id),
        "queue_token": apt.queue_token,
        "consultation_started_at": apt.consultation_started_at.isoformat()
    }


def complete_consultation_db(
    db: Session,
    tenant_id: str,
    appointment_id: str,
    follow_up_task: Optional[str] = None
) -> Dict[str, Any]:
    """Doctor Dashboard: Ends consultation, updates queue, persists duration and creates audit log.
    Strictly non-clinical: no diagnoses, prescriptions, lab orders or free-text clinical notes.
    """
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    apt_uuid = uuid.UUID(str(appointment_id))

    apt = db.query(ClinicAppointment).filter(
        ClinicAppointment.tenant_id == tenant_uuid,
        ClinicAppointment.id == apt_uuid
    ).first()

    if not apt:
        return {"status": "ERROR", "message": "Appointment not found"}

    now_utc = datetime.now(timezone.utc)
    apt.status = "COMPLETED"
    apt.consultation_ended_at = now_utc
    if apt.consultation_started_at:
        duration = int((now_utc - apt.consultation_started_at).total_seconds())
    else:
        duration = 0
    apt.consultation_duration_seconds = max(0, duration)
    if follow_up_task:
        apt.follow_up_task = follow_up_task.strip()
    apt.updated_at = now_utc

    # Increment total_completed in Queue
    queue = db.query(ClinicLiveQueue).filter(
        ClinicLiveQueue.tenant_id == tenant_uuid,
        ClinicLiveQueue.doctor_id == apt.doctor_id,
        ClinicLiveQueue.queue_date == apt.appointment_date
    ).first()

    if queue:
        queue.total_completed += 1
        if queue.current_serving_appointment_id == apt.id:
            queue.current_serving_appointment_id = None

    from app.models.communication import TenantAuditEvent
    audit = TenantAuditEvent(
        tenant_id=tenant_uuid,
        actor_type="USER",
        actor_id=str(apt.doctor_id),
        action="CONSULTATION_COMPLETED",
        resource_type="clinic_appointment",
        resource_id=str(apt.id),
        details={
            "queue_token": apt.queue_token,
            "duration_seconds": apt.consultation_duration_seconds,
            "follow_up_task": apt.follow_up_task
        }
    )
    db.add(audit)

    db.commit()

    return {
        "status": "COMPLETED",
        "appointment_id": str(apt.id),
        "appointment_number": apt.appointment_number,
        "queue_token": apt.queue_token,
        "completed_at": now_utc.isoformat(),
        "duration_seconds": apt.consultation_duration_seconds,
        "follow_up_task": apt.follow_up_task,
        "total_completed": queue.total_completed if queue else 1
    }


def assign_follow_up_task_db(
    db: Session,
    tenant_id: str,
    appointment_id: str,
    task: str
) -> Dict[str, Any]:
    """Doctor Dashboard: Assign non-clinical follow-up task (e.g. 2-week checkup, report collection)."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    apt_uuid = uuid.UUID(str(appointment_id))

    apt = db.query(ClinicAppointment).filter(
        ClinicAppointment.tenant_id == tenant_uuid,
        ClinicAppointment.id == apt_uuid
    ).first()

    if not apt:
        return {"status": "ERROR", "message": "Appointment not found"}

    apt.follow_up_task = task.strip()
    apt.updated_at = datetime.now(timezone.utc)

    from app.models.communication import TenantAuditEvent
    audit = TenantAuditEvent(
        tenant_id=tenant_uuid,
        actor_type="USER",
        actor_id=str(apt.doctor_id),
        action="FOLLOW_UP_TASK_ASSIGNED",
        resource_type="clinic_appointment",
        resource_id=str(apt.id),
        details={"follow_up_task": apt.follow_up_task, "queue_token": apt.queue_token}
    )
    db.add(audit)
    db.commit()

    return {
        "status": "SUCCESS",
        "appointment_id": str(apt.id),
        "queue_token": apt.queue_token,
        "follow_up_task": apt.follow_up_task
    }


def toggle_doctor_break_db(
    db: Session,
    tenant_id: str,
    doctor_id: str,
    on_break: bool,
    reason: Optional[str] = None
) -> Dict[str, Any]:
    """Doctor Dashboard: Defers queue order / takes break with documented reason."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))

    try:
        doc_uuid = uuid.UUID(doctor_id)
        doctor = db.query(ClinicDoctor).filter(ClinicDoctor.tenant_id == tenant_uuid, ClinicDoctor.id == doc_uuid).first()
    except ValueError:
        doctor = db.query(ClinicDoctor).filter(ClinicDoctor.tenant_id == tenant_uuid, ClinicDoctor.name.ilike(f"%{doctor_id}%")).first()

    if not doctor:
        return {"status": "ERROR", "message": "Doctor not found"}

    doctor.is_on_break = on_break
    doctor.break_reason = reason if on_break else None
    doctor.break_started_at = datetime.now(timezone.utc) if on_break else None
    doctor.updated_at = datetime.now(timezone.utc)

    # Update Live Queue status if on break
    _, now_local = _get_tenant_timezone_and_now(db, tenant_id)
    today = now_local.date()
    queue = db.query(ClinicLiveQueue).filter(
        ClinicLiveQueue.tenant_id == tenant_uuid,
        ClinicLiveQueue.doctor_id == doctor.id,
        ClinicLiveQueue.queue_date == today
    ).first()
    if queue:
        queue.status = "PAUSED" if on_break else "ACTIVE"

    from app.models.communication import TenantAuditEvent
    audit = TenantAuditEvent(
        tenant_id=tenant_uuid,
        actor_type="USER",
        actor_id=str(doctor.id),
        action="DOCTOR_BREAK_TOGGLED",
        resource_type="clinic_doctor",
        resource_id=str(doctor.id),
        details={
            "doctor_name": doctor.name,
            "room_number": doctor.room_number,
            "is_on_break": on_break,
            "break_reason": doctor.break_reason,
        }
    )
    db.add(audit)
    db.commit()

    return {
        "status": "SUCCESS",
        "doctor_id": str(doctor.id),
        "doctor_name": doctor.name,
        "is_on_break": doctor.is_on_break,
        "break_reason": doctor.break_reason
    }


def delay_broadcast_db(
    db: Session,
    tenant_id: str,
    doctor_id: str,
    delay_minutes: int,
    reason: Optional[str] = None
) -> Dict[str, Any]:
    """Broadcasts delay alert to all today's active waiting patients via outbox."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))

    try:
        doc_uuid = uuid.UUID(doctor_id)
        doctor = db.query(ClinicDoctor).filter(ClinicDoctor.tenant_id == tenant_uuid, ClinicDoctor.id == doc_uuid).first()
    except ValueError:
        doctor = db.query(ClinicDoctor).filter(ClinicDoctor.tenant_id == tenant_uuid, ClinicDoctor.is_active == True).first()

    if not doctor:
        return {"status": "ERROR", "message": "Doctor not found"}

    _, now_local = _get_tenant_timezone_and_now(db, tenant_id)
    today = now_local.date()

    # Find all patients booked or checked in today for this doctor
    active_apts = db.query(ClinicAppointment, PlatformContact).join(
        PlatformContact,
        (ClinicAppointment.tenant_id == PlatformContact.tenant_id) &
        (ClinicAppointment.contact_id == PlatformContact.id)
    ).filter(
        ClinicAppointment.tenant_id == tenant_uuid,
        ClinicAppointment.doctor_id == doctor.id,
        ClinicAppointment.appointment_date == today,
        ClinicAppointment.status.in_(["BOOKED", "CHECKED_IN"])
    ).all()

    # Get active WhatsApp connection
    from app.models.tenant import ChannelConnection
    conn = db.query(ChannelConnection).filter(
        ChannelConnection.tenant_id == tenant_uuid,
        ChannelConnection.status == "CONNECTED"
    ).first()

    enqueued_count = 0
    broadcast_reason = reason or "Unforeseen clinical emergency"

    for apt, contact in active_apts:
        p_name = (contact.full_name or contact.push_name or "Patient").strip()
        msg_text = (
            f"⏳ Assalam-o-Alaikum *{p_name}*,\n"
            f"*{doctor.name}* is experiencing a delay of approximately *{delay_minutes} minutes* ({broadcast_reason}).\n"
            f"🎫 Your Token Number is *{apt.queue_token}*. Thank you for your patience."
        )

        if conn:
            from app.models.communication import TenantOutboxMessage
            outbox = TenantOutboxMessage(
                tenant_id=tenant_uuid,
                channel_connection_id=conn.id,
                recipient_phone=contact.customer_phone,
                message_type="text",
                payload={"text": msg_text, "delay_alert": True},
                status="PENDING"
            )
            db.add(outbox)
            enqueued_count += 1

    db.commit()

    return {
        "status": "DELAY_BROADCASTED",
        "doctor_name": doctor.name,
        "delay_minutes": delay_minutes,
        "reason": broadcast_reason,
        "patients_notified_count": enqueued_count
    }


def get_patient_ticket_db(
    db: Session,
    tenant_id: Optional[str],
    identifier: str
) -> Optional[Dict[str, Any]]:
    """
    Patient / Client Secure Link: Returns white-labeled live ticket number,
    vertical branding metadata, queue status, dynamic ETA, and reschedule slots.
    Supports explicit tenant_id or automatic cross-tenant resolution by unique identifier.
    """
    row = None
    resolved_tenant = None

    if tenant_id and tenant_id != "auto":
        parsed_tid = _safe_parse_uuid(tenant_id)
        if parsed_tid:
            db.execute(text(f"SET app.current_tenant_id = '{parsed_tid}'"))
            row = _find_appointment_join_row(db, parsed_tid, identifier)
            if row:
                resolved_tenant = db.query(PlatformTenant).filter(PlatformTenant.id == parsed_tid).first()

    if not row:
        for t in db.query(PlatformTenant).filter(PlatformTenant.status.in_(["ACTIVE", "TRIAL"])).all():
            db.execute(text(f"SET app.current_tenant_id = '{t.id}'"))
            candidate = _find_appointment_join_row(db, t.id, identifier)
            if candidate:
                row = candidate
                resolved_tenant = t
                break

    if not row or not resolved_tenant:
        return None

    apt, doctor, contact = row
    tenant_uuid = resolved_tenant.id
    t_settings = resolved_tenant.settings or {}
    conn = _get_connected_channel(db, tenant_uuid)

    # Get Queue State
    queue = db.query(ClinicLiveQueue).filter(
        ClinicLiveQueue.tenant_id == tenant_uuid,
        ClinicLiveQueue.doctor_id == doctor.id,
        ClinicLiveQueue.queue_date == apt.appointment_date
    ).first()

    serving_token = queue.current_serving_token if queue else "T-01"
    wait_per_pt = queue.estimated_wait_minutes_per_patient if queue else 15

    # Compute tokens ahead: count how many CHECKED_IN or BOOKED appointments have earlier created_at
    tokens_ahead = db.query(ClinicAppointment).filter(
        ClinicAppointment.tenant_id == tenant_uuid,
        ClinicAppointment.doctor_id == doctor.id,
        ClinicAppointment.appointment_date == apt.appointment_date,
        ClinicAppointment.status.in_(["CHECKED_IN", "BOOKED"]),
        ClinicAppointment.created_at < apt.created_at
    ).count()

    if apt.status in ("IN_CONSULTATION", "COMPLETED", "CANCELLED"):
        tokens_ahead = 0
        eta_minutes = 0
    else:
        eta_minutes = max(5, tokens_ahead * wait_per_pt)

    # Fetch real open DB slots for self-service rescheduling
    schedules = db.query(ClinicDoctorSchedule).filter(
        ClinicDoctorSchedule.tenant_id == tenant_uuid,
        ClinicDoctorSchedule.doctor_id == doctor.id,
        ClinicDoctorSchedule.is_active == True
    ).all()
    available_days: List[str] = []
    for s in schedules:
        if s.day_of_week not in available_days:
            available_days.append(s.day_of_week)

    _, now_local = _get_tenant_timezone_and_now(db, str(tenant_uuid))
    open_slots, _ = _compute_slots_for_day(
        db=db,
        tenant_uuid=tenant_uuid,
        doctor_id=doctor.id,
        schedules=schedules,
        target_date=apt.appointment_date,
        now_local=now_local,
        exclude_appointment_id=apt.id,
    )
    if not open_slots:
        for offset in range(1, 8):
            cand_date = now_local.date() + timedelta(days=offset)
            cand_slots, _ = _compute_slots_for_day(
                db=db,
                tenant_uuid=tenant_uuid,
                doctor_id=doctor.id,
                schedules=schedules,
                target_date=cand_date,
                now_local=now_local,
            )
            if cand_slots:
                open_slots = cand_slots[:6]
                break

    raw_wa = conn.display_phone_number if conn else "+923127118485"
    clean_wa = "".join(filter(str.isdigit, raw_wa or ""))

    return {
        "tenant_id": str(tenant_uuid),
        "business_template_id": resolved_tenant.business_template_id,
        "business_name": resolved_tenant.name,
        "clinic_name": resolved_tenant.name,
        "business_address": t_settings.get("address", "Main Reception Desk"),
        "clinic_address": t_settings.get("address", "Main Reception Desk"),
        "business_phone": t_settings.get("phone", raw_wa),
        "map_url": t_settings.get("map_url", ""),
        "whatsapp_number": clean_wa,
        "currency": resolved_tenant.currency or "PKR",
        "bot_name": t_settings.get("bot_name", "AI Assistant"),
        "appointment_id": str(apt.id),
        "appointment_number": apt.appointment_number,
        "queue_token": apt.queue_token,
        "patient_name": contact.full_name or contact.push_name or "Patient",
        "patient_phone": contact.customer_phone,
        "doctor_id": str(doctor.id),
        "doctor_name": doctor.name,
        "specialty": doctor.specialty,
        "qualification": doctor.qualification,
        "room_number": doctor.room_number,
        "fee_pkr": float(doctor.fee_pkr),
        "appointment_date": apt.appointment_date.strftime("%Y-%m-%d"),
        "slot_time": apt.slot_time.strftime("%I:%M %p"),
        "symptoms": apt.symptoms,
        "status": apt.status,
        "follow_up_task": apt.follow_up_task,
        "current_serving_token": serving_token,
        "tokens_ahead": tokens_ahead,
        "estimated_wait_minutes": eta_minutes,
        "delay_minutes": 0,
        "available_days": available_days,
        "available_slots": open_slots,
        "instructions": "Track your live status below. Use Reschedule, Cancel, or WhatsApp Chat anytime."
    }


def get_owner_analytics_db(
    db: Session,
    tenant_id: str,
    period: str = "today",
    start_date_str: Optional[str] = None,
    end_date_str: Optional[str] = None
) -> Dict[str, Any]:
    """Executive Owner Analytics: Reconciled SQL aggregates, telemetry, and non-clinical booking ledger."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))

    tenant = db.query(PlatformTenant).filter(PlatformTenant.id == tenant_uuid).first()
    tz_name = tenant.timezone if tenant and tenant.timezone else "Asia/Karachi"

    # Compute current date in tenant timezone
    try:
        from zoneinfo import ZoneInfo
        now_tz = datetime.now(ZoneInfo(tz_name))
    except Exception:
        # Fallback for Asia/Karachi (UTC+5)
        now_tz = datetime.now(timezone(timedelta(hours=5)))

    today_date = now_tz.date()

    # Determine date range based on period
    if period == "yesterday":
        start_date = today_date - timedelta(days=1)
        end_date = start_date
    elif period == "week":
        start_date = today_date - timedelta(days=6)
        end_date = today_date
    elif period == "month":
        start_date = today_date - timedelta(days=29)
        end_date = today_date
    elif period == "custom" and start_date_str and end_date_str:
        try:
            start_date = datetime.strptime(start_date_str[:10], "%Y-%m-%d").date()
            end_date = datetime.strptime(end_date_str[:10], "%Y-%m-%d").date()
        except Exception:
            start_date = today_date
            end_date = today_date
    else:  # today
        start_date = today_date
        end_date = today_date

    # 1. Query appointments in period with tenant isolation
    rows = db.query(ClinicAppointment, ClinicDoctor, PlatformContact).join(
        ClinicDoctor,
        (ClinicAppointment.tenant_id == ClinicDoctor.tenant_id) &
        (ClinicAppointment.doctor_id == ClinicDoctor.id)
    ).join(
        PlatformContact,
        (ClinicAppointment.tenant_id == PlatformContact.tenant_id) &
        (ClinicAppointment.contact_id == PlatformContact.id)
    ).filter(
        ClinicAppointment.tenant_id == tenant_uuid,
        ClinicAppointment.appointment_date >= start_date,
        ClinicAppointment.appointment_date <= end_date
    ).order_by(ClinicAppointment.appointment_date.desc(), ClinicAppointment.slot_time.asc()).all()

    # 2. KPI Calculations
    total_bookings = len(rows)
    completed_visits = [r for r in rows if r[0].status == "COMPLETED"]
    completed_count = len(completed_visits)
    checked_in_count = len([r for r in rows if r[0].status in ["CHECKED_IN", "CALLED"]])
    in_consultation_count = len([r for r in rows if r[0].status == "IN_CONSULTATION"])
    booked_count = len([r for r in rows if r[0].status == "BOOKED"])
    cancelled_count = len([r for r in rows if r[0].status == "CANCELLED"])
    no_show_count = len([r for r in rows if r[0].status == "NO_SHOW"])

    gross_revenue_pkr = sum(float(doc.fee_pkr) for apt, doc, _ in completed_visits)
    potential_revenue_pkr = sum(float(doc.fee_pkr) for apt, doc, _ in rows)

    durations = [apt.consultation_duration_seconds for apt, _, _ in completed_visits if apt.consultation_duration_seconds]
    avg_duration_minutes = round((sum(durations) / len(durations)) / 60, 1) if durations else 0.0

    no_show_rate_percent = round((no_show_count / total_bookings) * 100, 1) if total_bookings > 0 else 0.0

    # 3. Doctor-wise Breakdown
    all_doctors = db.query(ClinicDoctor).filter(ClinicDoctor.tenant_id == tenant_uuid, ClinicDoctor.is_active == True).all()
    doctor_stats = []
    for doc in all_doctors:
        doc_rows = [r for r in rows if r[0].doctor_id == doc.id]
        doc_completed = [r for r in doc_rows if r[0].status == "COMPLETED"]
        doc_revenue = sum(float(doc.fee_pkr) for _ in doc_completed)
        doc_durations = [r[0].consultation_duration_seconds for r in doc_completed if r[0].consultation_duration_seconds]
        avg_doc_dur = round((sum(doc_durations) / len(doc_durations)) / 60, 1) if doc_durations else 0.0

        doctor_stats.append({
            "doctor_id": str(doc.id),
            "name": doc.name,
            "specialty": doc.specialty,
            "room_number": doc.room_number,
            "fee_pkr": float(doc.fee_pkr),
            "is_on_break": bool(getattr(doc, "is_on_break", False)),
            "break_reason": getattr(doc, "break_reason", None),
            "total_bookings": len(doc_rows),
            "completed_visits": len(doc_completed),
            "revenue_pkr": doc_revenue,
            "avg_duration_minutes": avg_doc_dur
        })

    # 4. Authorized Booking List (Strictly Operational, NO clinical details/symptoms/diagnoses)
    bookings_ledger = [
        {
            "id": str(apt.id),
            "appointment_number": apt.appointment_number,
            "queue_token": apt.queue_token,
            "appointment_date": apt.appointment_date.strftime("%Y-%m-%d"),
            "slot_time": apt.slot_time.strftime("%I:%M %p"),
            "status": apt.status,
            "patient_name": contact.full_name or contact.push_name or "Patient",
            "patient_phone": contact.customer_phone,
            "doctor_name": doc.name,
            "doctor_specialty": doc.specialty,
            "room_number": doc.room_number,
            "fee_pkr": float(doc.fee_pkr),
            "duration_seconds": apt.consultation_duration_seconds,
            "follow_up_task": apt.follow_up_task,
            "reminder_24h_sent": bool(apt.reminder_24h_sent),
            "reminder_30m_sent": bool(getattr(apt, "reminder_30m_sent", False) or apt.reminder_2h_sent),
            "reminder_2h_sent": bool(apt.reminder_2h_sent)
        }
        for apt, doc, contact in rows
    ]

    # 5. Real Provider & Infrastructure Telemetry (Never Fake Success Indicators)
    from app.models.tenant import ChannelConnection
    from app.models.communication import TenantOutboxMessage
    conn = db.query(ChannelConnection).filter(
        ChannelConnection.tenant_id == tenant_uuid,
        ChannelConnection.phone_number_id == "alpha-clinic"
    ).first() or db.query(ChannelConnection).filter(
        ChannelConnection.tenant_id == tenant_uuid
    ).first()

    outbox_q = db.query(TenantOutboxMessage).filter(TenantOutboxMessage.tenant_id == tenant_uuid)
    total_outbox = outbox_q.count()
    dispatched_outbox = outbox_q.filter(TenantOutboxMessage.status == "DISPATCHED").count()
    pending_outbox = outbox_q.filter(TenantOutboxMessage.status == "PENDING").count()
    failed_outbox = outbox_q.filter(TenantOutboxMessage.status.in_(["FAILED", "DEAD_LETTER"])).count()

    recent_failed_jobs = [
        {
            "id": str(m.id),
            "recipient_phone": m.recipient_phone,
            "error": m.last_error or "Delivery timeout",
            "retry_count": m.retry_count,
            "max_retries": m.max_retries,
            "created_at": m.created_at.strftime("%I:%M %p • %d %b") if m.created_at else "Recent"
        }
        for m in outbox_q.filter(TenantOutboxMessage.status.in_(["FAILED", "DEAD_LETTER"])).order_by(TenantOutboxMessage.created_at.desc()).limit(5).all()
    ]

    # Walk-in count in period
    walk_in_count = len([r for r in rows if r[0].appointment_number.startswith("APT-W-")])

    # 6. SaaS Plan & Usage Telemetry
    from app.services.billing_service import get_tenant_subscription_db, get_tenant_monthly_usage_db
    subscription = get_tenant_subscription_db(db, tenant_id)
    usage = get_tenant_monthly_usage_db(db, tenant_id)

    return {
        "status": "SUCCESS",
        "tenant_id": str(tenant_uuid),
        "tenant_name": tenant.name if tenant else "Alpha Clinic",
        "timezone": tz_name,
        "currency": tenant.currency if tenant else "PKR",
        "period": {
            "name": period,
            "start_date": start_date.strftime("%Y-%m-%d"),
            "end_date": end_date.strftime("%Y-%m-%d")
        },
        "kpis": {
            "total_bookings": total_bookings,
            "completed_visits": completed_count,
            "checked_in_waiting": checked_in_count,
            "in_consultation": in_consultation_count,
            "booked_unconfirmed": booked_count,
            "cancelled": cancelled_count,
            "no_show": no_show_count,
            "walk_in_count": walk_in_count,
            "gross_revenue_pkr": gross_revenue_pkr,
            "potential_revenue_pkr": potential_revenue_pkr,
            "avg_consultation_duration_minutes": avg_duration_minutes,
            "no_show_rate_percent": no_show_rate_percent,
            "baseline_notice": "Production Baseline Phase: No-show and utilization baselines cannot be treated as proof of business improvement until recorded and compared in production over a 14-day sample."
        },
        "doctor_breakdown": doctor_stats,
        "bookings_ledger": bookings_ledger,
        "telemetry": {
            "provider": {
                "type": conn.channel_type if conn else "NOT_CONNECTED",
                "phone_number_id": conn.phone_number_id if conn else "N/A",
                "display_phone_number": conn.display_phone_number if conn else "N/A",
                "status": conn.status if conn else "DISCONNECTED"
            },
            "outbox": {
                "total": total_outbox,
                "dispatched": dispatched_outbox,
                "pending": pending_outbox,
                "failed": failed_outbox,
                "recent_failed_jobs": recent_failed_jobs
            }
        },
        "saas_subscription": subscription,
        "saas_usage": usage
    }


def _mask_phone_display(phone: Optional[str]) -> str:
    """Formats phone for UI context bar without exposing full raw number when unnecessary."""
    digits = _normalize_phone_digits(phone)
    if not digits:
        return ""
    if len(digits) >= 11 and digits.startswith("92"):
        return f"+92 {digits[2:5]} *** {digits[-4:]}"
    if len(digits) >= 10:
        return f"+{digits[:2]} {digits[2:5]} *** {digits[-4:]}"
    return f"+{digits}"


def _serialize_branch(b: ClinicBranch, conn: Optional[ChannelConnection] = None, waiting_count: int = 0) -> Dict[str, Any]:
    return {
        "id": str(b.id),
        "code": b.code,
        "slug": b.slug,
        "name": b.name,
        "color_token": b.color_token,
        "color_hex": b.color_hex,
        "address": b.address,
        "phone": b.phone,
        "timezone": b.timezone,
        "hours_label": b.hours_label,
        "is_open": bool(b.is_open),
        "is_default": bool(b.is_default),
        "status": b.status,
        "token_prefix": b.token_prefix or "",
        "waiting_count": waiting_count,
        "connection": {
            "id": str(conn.id),
            "channel_type": conn.channel_type,
            "phone_number_id": conn.phone_number_id,
            "display_phone_number": conn.display_phone_number,
            "masked_phone": _mask_phone_display(conn.display_phone_number),
            "status": conn.status,
        } if conn else None,
    }


def _resolve_active_branch(
    db: Session,
    tenant_uuid: uuid.UUID,
    tenant: Optional[PlatformTenant],
    branch_id: Optional[str] = None,
) -> tuple[List[ClinicBranch], Optional[ClinicBranch]]:
    branches = (
        db.query(ClinicBranch)
        .filter(ClinicBranch.tenant_id == tenant_uuid)
        .order_by(ClinicBranch.is_default.desc(), ClinicBranch.created_at.asc())
        .all()
    )
    if not branches:
        return [], None
    active = branches[0]
    if branch_id and branch_id not in ("all", "ALL"):
        try:
            b_uuid = uuid.UUID(str(branch_id))
            matched = next((b for b in branches if b.id == b_uuid), None)
            if matched:
                active = matched
        except ValueError:
            matched = next(
                (b for b in branches if b.slug == branch_id or b.code.lower() == str(branch_id).lower()),
                None,
            )
            if matched:
                active = matched
    return branches, active


def get_clinic_context_db(
    db: Session,
    tenant_id: str,
    branch_id: Optional[str] = None,
    scope: Optional[str] = None,
) -> Dict[str, Any]:
    """Returns real tenant, branch, WhatsApp connection, and KB policy context for the Reception Shell."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    tenant = db.query(PlatformTenant).filter(PlatformTenant.id == tenant_uuid).first()
    if not tenant:
        return {"status": "NOT_FOUND", "message": "Tenant not found"}

    _, now_local = _get_tenant_timezone_and_now(db, tenant_id)
    today = now_local.date()

    branches, active_branch = _resolve_active_branch(db, tenant_uuid, tenant, branch_id)
    conns = db.query(ChannelConnection).filter(ChannelConnection.tenant_id == tenant_uuid).all()
    conn_by_branch = {str(c.branch_id): c for c in conns if c.branch_id}
    fallback_conn = next((c for c in conns if c.status == "CONNECTED"), conns[0] if conns else None)

    waiting_rows = (
        db.query(ClinicAppointment)
        .filter(
            ClinicAppointment.tenant_id == tenant_uuid,
            ClinicAppointment.appointment_date == today,
            ClinicAppointment.status.in_(["CHECKED_IN", "CALLED"]),
        )
        .all()
    )

    branch_dtos: List[Dict[str, Any]] = []
    for b in branches:
        b_wait = sum(1 for a in waiting_rows if str(a.branch_id or b.id) == str(b.id))
        b_conn = conn_by_branch.get(str(b.id)) or (fallback_conn if b.is_default else None)
        branch_dtos.append(_serialize_branch(b, b_conn, b_wait))

    s = tenant.settings or {}
    if not branch_dtos:
        # Safe fallback for isolated test tenants created without clinic_branches rows
        virtual_branch = {
            "id": None,
            "code": (tenant.slug or "MAIN")[:6].upper(),
            "slug": "main",
            "name": "Main Branch",
            "color_token": "--gt-branch-1",
            "color_hex": "#34D399",
            "address": s.get("address") or "",
            "phone": s.get("phone") or "",
            "timezone": tenant.timezone or "Asia/Karachi",
            "hours_label": s.get("timings") or "09:00 AM - 08:00 PM",
            "is_open": True,
            "is_default": True,
            "status": "ACTIVE",
            "token_prefix": "",
            "waiting_count": len(waiting_rows),
            "connection": {
                "id": str(fallback_conn.id),
                "channel_type": fallback_conn.channel_type,
                "phone_number_id": fallback_conn.phone_number_id,
                "display_phone_number": fallback_conn.display_phone_number,
                "masked_phone": _mask_phone_display(fallback_conn.display_phone_number),
                "status": fallback_conn.status,
            } if fallback_conn else None,
        }
        branch_dtos = [virtual_branch]
        active_dto = virtual_branch
    else:
        active_dto = next(
            (x for x in branch_dtos if active_branch and x["id"] == str(active_branch.id)),
            branch_dtos[0],
        )

    multi_branch = len(branches) > 1
    mode = "all" if (multi_branch and str(scope or "").lower() == "all") else ("branch" if multi_branch else "single")

    # Query real Knowledge Base documents linked to this tenant/vertical
    kb_docs = []
    try:
        kb_rows = db.execute(
            text(
                "SELECT id, title, doc_type, version, updated_at "
                "FROM knowledge_documents "
                "WHERE status = 'ACTIVE' AND business_code IN (:slug, :tpl_id, 'HOSP_HEALTH') "
                "ORDER BY id ASC"
            ),
            {"slug": tenant.slug, "tpl_id": tenant.business_template_id},
        ).fetchall()
        kb_docs = [
            {
                "id": int(r[0]),
                "title": r[1],
                "doc_type": r[2],
                "version": r[3],
            }
            for r in kb_rows
        ]
    except Exception:
        kb_docs = []

    # Query real staff user label from TenantMembership + PlatformUser (no fake static names)
    staff_user = {"full_name": "Front Desk", "role": "RECEPTIONIST"}
    try:
        from app.models.user import TenantMembership, PlatformUser
        member_row = (
            db.query(TenantMembership, PlatformUser)
            .join(PlatformUser, TenantMembership.user_id == PlatformUser.id)
            .filter(
                TenantMembership.tenant_id == tenant_uuid,
                TenantMembership.is_active == True,
                PlatformUser.is_active == True,
            )
            .order_by(TenantMembership.created_at.asc())
            .first()
        )
        if member_row:
            mem, usr = member_row
            staff_user = {"id": str(usr.id), "full_name": usr.full_name, "role": mem.role}
    except Exception:
        pass

    return {
        "tenant": {
            "id": str(tenant.id),
            "slug": tenant.slug,
            "name": tenant.name,
            "business_template_id": tenant.business_template_id,
            "timezone": tenant.timezone,
            "currency": tenant.currency,
            "status": tenant.status,
        },
        "staff_user": staff_user,
        "mode": mode,
        "active_branch": active_dto,
        "allowed_branches": branch_dtos,
        "features": {
            "multi_branch_ui": multi_branch,
            "cross_branch_transfer": multi_branch,
        },
        "kb_policy": {
            "arrival_minutes": int(s.get("arrival_minutes") or 15),
            "cancellation_window_hours": int(s.get("cancellation_window_hours") or 2),
            "emergency_number": s.get("emergency_number") or "1122",
            "address": active_dto.get("address") or s.get("address") or "",
            "timings": active_dto.get("hours_label") or s.get("timings") or "",
            "active_documents_count": len(kb_docs),
            "documents": kb_docs,
        },
        "server_time_local": now_local.isoformat(),
    }


def list_appointments_db(
    db: Session,
    tenant_id: str,
    date_scope: Optional[str] = None,
    branch_id: Optional[str] = None,
    doctor_id: Optional[str] = None,
    status_filter: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Lists appointments with real patient phone, doctor info, visit_type, and queue wait duration."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    _, now_local = _get_tenant_timezone_and_now(db, tenant_id)
    now_utc = datetime.now(timezone.utc)

    q = db.query(ClinicAppointment).filter(ClinicAppointment.tenant_id == tenant_uuid)

    if date_scope:
        scope_clean = str(date_scope).strip().lower()
        if scope_clean == "today":
            q = q.filter(ClinicAppointment.appointment_date == now_local.date())
        elif scope_clean != "all":
            try:
                target_d = datetime.strptime(scope_clean[:10], "%Y-%m-%d").date()
                q = q.filter(ClinicAppointment.appointment_date == target_d)
            except ValueError:
                pass

    if branch_id and branch_id not in ("all", "ALL"):
        try:
            b_uuid = uuid.UUID(str(branch_id))
            q = q.filter((ClinicAppointment.branch_id == b_uuid) | (ClinicAppointment.branch_id.is_(None)))
        except ValueError:
            pass

    if doctor_id and doctor_id not in ("all", "ALL"):
        try:
            q = q.filter(ClinicAppointment.doctor_id == uuid.UUID(str(doctor_id)))
        except ValueError:
            pass

    if status_filter and status_filter not in ("all", "ALL"):
        q = q.filter(ClinicAppointment.status == str(status_filter).strip().upper())

    apts = q.order_by(ClinicAppointment.slot_time.asc(), ClinicAppointment.created_at.desc()).all()

    contacts_by_id = {
        str(c.id): c
        for c in db.query(PlatformContact).filter(PlatformContact.tenant_id == tenant_uuid).all()
    }
    doctors_by_id = {
        str(d.id): d
        for d in db.query(ClinicDoctor).filter(ClinicDoctor.tenant_id == tenant_uuid).all()
    }

    rows: List[Dict[str, Any]] = []
    for a in apts:
        c = contacts_by_id.get(str(a.contact_id))
        doc = doctors_by_id.get(str(a.doctor_id))
        is_walkin = str(a.appointment_number or "").startswith("APT-W-") or str(a.queue_token or "").startswith("W-")
        waited_min = 0
        if a.status in ("CHECKED_IN", "CALLED"):
            ref_ts = a.updated_at or a.created_at
            if ref_ts:
                ref_utc = ref_ts if ref_ts.tzinfo else ref_ts.replace(tzinfo=timezone.utc)
                waited_min = max(0, int((now_utc - ref_utc.astimezone(timezone.utc)).total_seconds() // 60))

        late_min = 0
        if a.status in ("BOOKED", "CONFIRMED") and a.appointment_date == now_local.date():
            slot_dt = datetime.combine(a.appointment_date, a.slot_time, tzinfo=now_local.tzinfo)
            diff_min = int((now_local - slot_dt).total_seconds() // 60)
            if diff_min > 0:
                late_min = diff_min

        raw_phone = c.customer_phone if c else ""
        rows.append(
            {
                "id": str(a.id),
                "branch_id": str(a.branch_id) if a.branch_id else None,
                "appointment_number": a.appointment_number,
                "queue_token": a.queue_token,
                "patient_name": (c.full_name or c.push_name or c.customer_phone) if c else "Patient",
                "customer_phone": raw_phone,
                "masked_phone": _mask_phone_display(raw_phone),
                "doctor_id": str(a.doctor_id),
                "doctor_name": doc.name if doc else "",
                "specialty": doc.specialty if doc else "",
                "room_number": doc.room_number if doc else "",
                "appointment_date": a.appointment_date.strftime("%Y-%m-%d"),
                "slot_time": a.slot_time.strftime("%I:%M %p"),
                "status": a.status,
                "visit_type": "WALK_IN" if is_walkin else "BOOKED",
                "symptoms": a.symptoms,
                "waited_minutes": waited_min,
                "late_minutes": late_min,
                "consultation_started_at": a.consultation_started_at.isoformat() if a.consultation_started_at else None,
                "consultation_ended_at": a.consultation_ended_at.isoformat() if a.consultation_ended_at else None,
                "consultation_duration_seconds": a.consultation_duration_seconds,
                "follow_up_task": a.follow_up_task,
            }
        )
    return rows


def get_reception_dashboard_summary_db(
    db: Session,
    tenant_id: str,
    branch_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Computes real DB-only KPIs, Doctors on Duty, Sidebar badges, and Needs Attention feed."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    _, now_local = _get_tenant_timezone_and_now(db, tenant_id)
    today = now_local.date()
    today_weekday = today.strftime("%A").lower()
    now_utc = datetime.now(timezone.utc)

    tenant = db.query(PlatformTenant).filter(PlatformTenant.id == tenant_uuid).first()
    arrival_grace = int((tenant.settings or {}).get("arrival_minutes") or 15) if tenant else 15

    branch_uuid = None
    if branch_id and branch_id not in ("all", "ALL"):
        try:
            branch_uuid = uuid.UUID(str(branch_id))
        except ValueError:
            branch_uuid = None

    doc_q = db.query(ClinicDoctor).filter(ClinicDoctor.tenant_id == tenant_uuid, ClinicDoctor.is_active == True)
    if branch_uuid:
        doc_q = doc_q.filter((ClinicDoctor.branch_id == branch_uuid) | (ClinicDoctor.branch_id.is_(None)))
    doctors = doc_q.order_by(ClinicDoctor.name.asc()).all()

    scheds = db.query(ClinicDoctorSchedule).filter(
        ClinicDoctorSchedule.tenant_id == tenant_uuid,
        ClinicDoctorSchedule.is_active == True,
    ).all()

    apt_q = db.query(ClinicAppointment).filter(
        ClinicAppointment.tenant_id == tenant_uuid,
        ClinicAppointment.appointment_date == today,
    )
    if branch_uuid:
        apt_q = apt_q.filter((ClinicAppointment.branch_id == branch_uuid) | (ClinicAppointment.branch_id.is_(None)))
    today_apts = apt_q.all()

    contacts_by_id = {
        str(c.id): c
        for c in db.query(PlatformContact).filter(PlatformContact.tenant_id == tenant_uuid).all()
    }

    # Sidebar Live Badge Counts (100% real DB)
    from app.models.communication import TenantConversation, TenantMessage, TenantOutboxMessage
    paused_convs = (
        db.query(TenantConversation, PlatformContact)
        .join(
            PlatformContact,
            (TenantConversation.tenant_id == PlatformContact.tenant_id)
            & (TenantConversation.contact_id == PlatformContact.id),
        )
        .filter(
            TenantConversation.tenant_id == tenant_uuid,
            TenantConversation.ai_paused == True,
        )
        .order_by(TenantConversation.last_message_at.desc())
        .all()
    )

    follow_up_count = _count_active_followups_for_badge(db, tenant_uuid, now_local, branch_uuid)

    # KPI Calculations
    active_today = [a for a in today_apts if a.status != "CANCELLED"]
    total_today = len(active_today)
    walkin_count = sum(1 for a in active_today if str(a.appointment_number or "").startswith("APT-W-") or str(a.queue_token or "").startswith("W-"))
    booked_origin_count = total_today - walkin_count

    arrived_statuses = {"CHECKED_IN", "CALLED", "IN_CONSULTATION", "COMPLETED"}
    checked_in_total = sum(1 for a in active_today if a.status in arrived_statuses)
    pending_arrival = sum(1 for a in active_today if a.status in ("BOOKED", "CONFIRMED"))
    checked_in_pct = int(round((checked_in_total / total_today) * 100)) if total_today > 0 else 0

    waiting_apts = [a for a in active_today if a.status in ("CHECKED_IN", "CALLED")]
    wait_durations: List[int] = []
    for a in waiting_apts:
        ref_ts = a.updated_at or a.created_at
        if ref_ts:
            ref_utc = ref_ts if ref_ts.tzinfo else ref_ts.replace(tzinfo=timezone.utc)
            wait_durations.append(max(0, int((now_utc - ref_utc.astimezone(timezone.utc)).total_seconds() // 60)))
    longest_wait_min = max(wait_durations) if wait_durations else 0

    in_consult_apts = [a for a in active_today if a.status == "IN_CONSULTATION"]
    completed_apts = [a for a in active_today if a.status == "COMPLETED"]
    no_show_apts = [a for a in active_today if a.status == "NO_SHOW"]

    # Doctors on Duty Strip
    late_map = _get_doctors_late_state_map(db, tenant_uuid, now_local)
    doctors_on_duty: List[Dict[str, Any]] = []
    for d in doctors:
        d_scheds = [s for s in scheds if s.doctor_id == d.id and (s.day_of_week or "").strip().lower() == today_weekday]
        d_apts = [a for a in active_today if a.doctor_id == d.id]
        d_consult = next((a for a in d_apts if a.status == "IN_CONSULTATION"), None)
        d_called = next((a for a in d_apts if a.status == "CALLED"), None)
        d_wait_cnt = sum(1 for a in d_apts if a.status in ("CHECKED_IN", "CALLED"))
        l_state = late_map.get(str(d.id), {})
        d_is_late = bool(l_state.get("is_late", False))
        mins = int(l_state.get("late_minutes", 0) or 0)
        d_late_reason = l_state.get("late_reason")

        if getattr(d, "is_on_break", False):
            duty_status = "BREAK"
            duty_label = f"Break ({d.break_reason})" if d.break_reason else "On Break"
        elif d_consult:
            duty_status = "IN_CONSULTATION"
            duty_label = "In consultation"
        elif d_is_late:
            duty_status = "LATE"
            duty_label = f"Late +{mins} min" if mins > 0 else "Running late"
        elif d_scheds or d_apts:
            duty_status = "AVAILABLE"
            duty_label = "Available"
        else:
            duty_status = "OFF_TODAY"
            duty_label = "Off today"

        sched_win = ""
        if d_scheds:
            s0 = d_scheds[0]
            sched_win = f"{s0.start_time.strftime('%I:%M %p')} - {s0.end_time.strftime('%I:%M %p')}"

        doctors_on_duty.append(
            {
                "id": str(d.id),
                "name": d.name,
                "specialty": d.specialty,
                "room_number": d.room_number,
                "fee_pkr": float(d.fee_pkr),
                "is_on_break": bool(getattr(d, "is_on_break", False)),
                "break_reason": getattr(d, "break_reason", None),
                "is_late": d_is_late,
                "late_minutes": mins,
                "late_reason": d_late_reason,
                "walk_ins_paused": bool(getattr(d, "walk_ins_paused", False)),
                "duty_status": duty_status,
                "duty_label": duty_label,
                "active_token": (d_consult or d_called).queue_token if (d_consult or d_called) else None,
                "waiting_count": d_wait_cnt,
                "schedule_window": sched_win,
            }
        )

    active_consult_doctors = {str(a.doctor_id) for a in in_consult_apts}
    occupied_rooms = sorted({d["room_number"] for d in doctors_on_duty if d["duty_status"] == "IN_CONSULTATION" and d["room_number"]})

    # Real Needs Attention Feed
    needs_attention: List[Dict[str, Any]] = []

    for conv, contact in paused_convs[:5]:
        last_msg = (
            db.query(TenantMessage)
            .filter(TenantMessage.tenant_id == tenant_uuid, TenantMessage.conversation_id == conv.id)
            .order_by(TenantMessage.created_at.desc())
            .first()
        )
        p_name = contact.full_name or contact.push_name or contact.customer_phone
        preview = (last_msg.content[:80] if last_msg and last_msg.content else "AI auto-replies paused — awaiting staff")
        needs_attention.append(
            {
                "id": f"handoff-{conv.id}",
                "type": "HANDOFF",
                "severity": "info",
                "title": "Patient asked for a human",
                "subtitle": f"{p_name} • {preview}",
                "conversation_id": str(conv.id),
                "patient_phone": contact.customer_phone,
                "action_label": "Resolve & Resume AI",
            }
        )

    failed_outbox = (
        db.query(TenantOutboxMessage)
        .filter(
            TenantOutboxMessage.tenant_id == tenant_uuid,
            TenantOutboxMessage.status.in_(["FAILED", "DEAD_LETTER"]),
        )
        .order_by(TenantOutboxMessage.updated_at.desc())
        .limit(3)
        .all()
    )
    for job in failed_outbox:
        needs_attention.append(
            {
                "id": f"outbox-{job.id}",
                "type": "OUTBOX_FAILED",
                "severity": "danger",
                "title": "WhatsApp delivery failed",
                "subtitle": f"+{job.recipient_phone} • {job.last_error or job.status}",
                "outbox_id": str(job.id),
                "patient_phone": job.recipient_phone,
                "action_label": "Retry / Check",
            }
        )

    for a in active_today:
        if a.status in ("BOOKED", "CONFIRMED"):
            slot_dt = datetime.combine(a.appointment_date, a.slot_time, tzinfo=now_local.tzinfo)
            late_min = int((now_local - slot_dt).total_seconds() // 60)
            if late_min >= arrival_grace:
                c = contacts_by_id.get(str(a.contact_id))
                p_name = (c.full_name or c.push_name or c.customer_phone) if c else "Patient"
                needs_attention.append(
                    {
                        "id": f"late-{a.id}",
                        "type": "LATE_ARRIVAL",
                        "severity": "warn",
                        "title": "Late arrival (past grace)",
                        "subtitle": f"{p_name} ({a.queue_token}), {late_min} min past {a.slot_time.strftime('%I:%M %p')}",
                        "appointment_id": str(a.id),
                        "patient_phone": c.customer_phone if c else "",
                        "action_label": "Mark No-Show",
                    }
                )

    for d in doctors_on_duty:
        if d["is_on_break"]:
            needs_attention.append(
                {
                    "id": f"break-{d['id']}",
                    "type": "DOCTOR_BREAK",
                    "severity": "progress",
                    "title": "Doctor on break",
                    "subtitle": f"{d['name']} — {d['break_reason'] or 'Brief break'} ({d['waiting_count']} waiting)",
                    "doctor_id": d["id"],
                    "action_label": "Broadcast Delay",
                }
            )
        if d.get("is_late"):
            mins = int(d.get("late_minutes") or 0)
            needs_attention.append(
                {
                    "id": f"doc-late-{d['id']}",
                    "type": "DOCTOR_LATE",
                    "severity": "warn",
                    "title": f"Doctor running late (+{mins}m)" if mins > 0 else "Doctor running late",
                    "subtitle": f"{d['name']} — {d.get('late_reason') or 'Delayed'} ({d['waiting_count']} waiting)",
                    "doctor_id": d["id"],
                    "action_label": "Manage Doctors",
                }
            )

    doctors_active_count = sum(
        1 for d in doctors_on_duty if d["duty_status"] in ("AVAILABLE", "IN_CONSULTATION", "LATE")
    )
    doctors_alerts_count = sum(
        1 for d in doctors_on_duty if d.get("is_on_break") or d.get("is_late")
    )

    return {
        "date": today.strftime("%Y-%m-%d"),
        "sidebar_badges": {
            "live_queue": len(waiting_apts),
            "appointments": pending_arrival,
            "whatsapp_inbox": len(paused_convs),
            "follow_ups": follow_up_count,
            "doctors_active": doctors_active_count,
            "doctors_total": len(doctors_on_duty),
            "doctors_alerts": doctors_alerts_count,
        },
        "doctors_on_duty": doctors_on_duty,
        "kpis": {
            "appointments_today": {
                "total": total_today,
                "booked_count": booked_origin_count,
                "walkin_count": walkin_count,
            },
            "checked_in": {
                "total": checked_in_total,
                "pending_arrival": pending_arrival,
                "pct": checked_in_pct,
            },
            "waiting_now": {
                "total": len(waiting_apts),
                "longest_wait_minutes": longest_wait_min,
            },
            "in_consultation": {
                "total": len(in_consult_apts),
                "doctors_count": len(active_consult_doctors),
                "occupied_rooms": occupied_rooms,
            },
            "no_shows": {
                "total": len(no_show_apts),
            },
            "completed_today": {
                "total": len(completed_apts),
            },
        },
        "needs_attention": needs_attention,
    }


def _load_active_kb_docs_for_tenant(db: Session, tenant: Optional[PlatformTenant]) -> List[Dict[str, Any]]:
    """Loads active knowledge_documents rows for the tenant/template for dynamic policy & prep grounding."""
    if not tenant:
        return []
    try:
        rows = db.execute(
            text(
                "SELECT id, title, doc_type, version, content "
                "FROM knowledge_documents "
                "WHERE status = 'ACTIVE' AND business_code IN (:slug, :tpl_id, 'HOSP_HEALTH') "
                "ORDER BY id ASC"
            ),
            {"slug": tenant.slug, "tpl_id": tenant.business_template_id},
        ).fetchall()
        return [
            {
                "id": int(r[0]),
                "title": r[1],
                "doc_type": r[2],
                "version": r[3],
                "content": r[4] or "",
            }
            for r in rows
        ]
    except Exception:
        return []


def _match_kb_prep_hints(symptoms: Optional[str], kb_docs: List[Dict[str, Any]]) -> List[Dict[str, str]]:
    """Matches appointment symptoms against real Knowledge Base documents without hallucinating."""
    sym = (symptoms or "").strip().lower()
    if not sym or not kb_docs:
        return []
    stop = {"walk", "walk-in", "urgent", "consultation", "visit", "checkup", "general", "patient", "pain", "follow", "followup", "follow-up"}
    tokens = [w.strip(".,;:!?()/") for w in sym.split() if len(w.strip(".,;:!?()/")) >= 3 and w.strip(".,;:!?()/") not in stop]
    if not tokens:
        return []
    hints: List[Dict[str, str]] = []
    for doc in kb_docs:
        content = doc.get("content") or ""
        lower_c = content.lower()
        if any(tok in lower_c for tok in tokens):
            # Extract most relevant sentence containing matched token
            matched_sentence = ""
            for sent in content.replace("\n", ". ").split(". "):
                s_clean = sent.strip()
                if s_clean and any(tok in s_clean.lower() for tok in tokens):
                    matched_sentence = s_clean
                    break
            if not matched_sentence:
                matched_sentence = content[:180].strip()
            hints.append(
                {
                    "doc_id": str(doc["id"]),
                    "doc_title": doc["title"],
                    "doc_type": doc["doc_type"],
                    "snippet": matched_sentence[:200],
                }
            )
    return hints[:2]


def _format_audit_event_for_feed(ev: Any, now_utc: datetime) -> Dict[str, Any]:
    """Formats a real TenantAuditEvent row for the Reception Live Queue Feed."""
    d = ev.details if isinstance(getattr(ev, "details", None), dict) else {}
    action = getattr(ev, "action", "QUEUE_UPDATED")
    token = d.get("queue_token") or ""
    p_name = d.get("patient_name") or ""
    doc_name = d.get("doctor_name") or ""
    room = d.get("room_number") or ""

    if action == "PATIENT_CALLED":
        title = f"Token {token} called{f' to {room}' if room else ''}"
        subtitle = f"{p_name or 'Patient'} • {doc_name}".strip(" •")
    elif action in ("VIP_WALK_IN_ADDED", "WALK_IN_ADDED"):
        tag = "STAT Priority" if action == "VIP_WALK_IN_ADDED" else "Walk-in"
        title = f"{tag} {token} checked in"
        subtitle = f"{p_name or 'Patient'} • {doc_name}".strip(" •")
    elif action == "DOCTOR_BREAK_TOGGLED":
        on_b = bool(d.get("is_on_break"))
        title = f"{doc_name or 'Doctor'} {'started break' if on_b else 'resumed cabin'}"
        subtitle = d.get("break_reason") or ("Cabin paused" if on_b else "Accepting patients")
    elif action == "DELAY_BROADCASTED":
        title = f"Delay broadcast (+{d.get('delay_minutes', '')}m) for {doc_name or 'Doctor'}"
        subtitle = d.get("reason") or "Waiting patients notified via WhatsApp"
    elif action == "APPOINTMENT_TRANSFERRED":
        title = f"Token {token} transferred to {d.get('to_doctor_name') or 'another doctor'}"
        reason_txt = d.get("reason")
        subtitle = f"From {d.get('from_doctor_name') or 'previous doctor'}" + (f" • {reason_txt}" if reason_txt else "")
    elif action == "DOCTOR_WALKINS_TOGGLED":
        paused = bool(d.get("walk_ins_paused"))
        title = f"{doc_name or 'Doctor'} {'paused walk-ins' if paused else 'reopened walk-ins'}"
        subtitle = "STAT emergencies still permitted" if paused else "Normal walk-ins active"
    elif action == "DOCTOR_PAGED":
        title = f"Paged {doc_name or 'Doctor'}{f' ({room})' if room else ''}"
        subtitle = d.get("message") or "Desk requested cabin attention"
    elif action == "APPOINTMENT_DEFERRED":
        title = f"Token {token} deferred back to waiting lounge"
        subtitle = d.get("reason") or "Deferred by reception"
    elif action == "APPOINTMENT_MARKED_NO_SHOW":
        title = f"Token {token} marked No-show"
        subtitle = d.get("reason") or "Patient did not arrive"
    elif action == "CONSULTATION_STARTED":
        title = f"Token {token} entered consultation"
        subtitle = f"{doc_name}{f' ({room})' if room else ''}".strip()
    elif action == "CONSULTATION_COMPLETED":
        title = f"Visit completed for Token {token}"
        subtitle = doc_name or "Discharged"
    else:
        title = action.replace("_", " ").title()
        subtitle = token or doc_name or ""

    ts = getattr(ev, "created_at", None)
    minutes_ago = 0
    if ts:
        ts_utc = ts if ts.tzinfo else ts.replace(tzinfo=timezone.utc)
        minutes_ago = max(0, int((now_utc - ts_utc.astimezone(timezone.utc)).total_seconds() // 60))

    return {
        "id": str(ev.id),
        "action": action,
        "title": title,
        "subtitle": subtitle,
        "created_at": ts.isoformat() if ts else None,
        "minutes_ago": minutes_ago,
    }


def get_live_queue_board_db(
    db: Session,
    tenant_id: str,
    branch_id: Optional[str] = None,
    doctor_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Multi-doctor Live Patient Queue Board backed exclusively by PostgreSQL & Knowledge Base records."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    _, now_local = _get_tenant_timezone_and_now(db, tenant_id)
    today = now_local.date()
    yesterday = today - timedelta(days=1)
    today_weekday = today.strftime("%A").lower()
    now_utc = datetime.now(timezone.utc)

    tenant = db.query(PlatformTenant).filter(PlatformTenant.id == tenant_uuid).first()
    tenant_settings = (tenant.settings or {}) if tenant else {}
    arrival_grace_min = int(tenant_settings.get("arrival_minutes") or 15)
    kb_docs = _load_active_kb_docs_for_tenant(db, tenant)

    branch_uuid = None
    if branch_id and branch_id not in ("all", "ALL"):
        try:
            branch_uuid = uuid.UUID(str(branch_id))
        except ValueError:
            branch_uuid = None

    doc_q = db.query(ClinicDoctor).filter(ClinicDoctor.tenant_id == tenant_uuid, ClinicDoctor.is_active == True)
    if branch_uuid:
        doc_q = doc_q.filter((ClinicDoctor.branch_id == branch_uuid) | (ClinicDoctor.branch_id.is_(None)))
    if doctor_id and doctor_id not in ("all", "ALL"):
        try:
            doc_q = doc_q.filter(ClinicDoctor.id == uuid.UUID(str(doctor_id)))
        except ValueError:
            pass
    doctors = doc_q.order_by(ClinicDoctor.name.asc()).all()

    scheds = db.query(ClinicDoctorSchedule).filter(
        ClinicDoctorSchedule.tenant_id == tenant_uuid,
        ClinicDoctorSchedule.is_active == True,
    ).all()
    queues = db.query(ClinicLiveQueue).filter(
        ClinicLiveQueue.tenant_id == tenant_uuid,
        ClinicLiveQueue.queue_date == today,
    ).all()
    queue_by_doc = {str(q.doctor_id): q for q in queues}

    apt_q = db.query(ClinicAppointment).filter(
        ClinicAppointment.tenant_id == tenant_uuid,
        ClinicAppointment.appointment_date == today,
    )
    if branch_uuid:
        apt_q = apt_q.filter((ClinicAppointment.branch_id == branch_uuid) | (ClinicAppointment.branch_id.is_(None)))
    apts = apt_q.order_by(ClinicAppointment.slot_time.asc(), ClinicAppointment.created_at.asc()).all()

    yday_q = db.query(ClinicAppointment).filter(
        ClinicAppointment.tenant_id == tenant_uuid,
        ClinicAppointment.appointment_date == yesterday,
        ClinicAppointment.status == "COMPLETED",
    )
    if branch_uuid:
        yday_q = yday_q.filter((ClinicAppointment.branch_id == branch_uuid) | (ClinicAppointment.branch_id.is_(None)))
    yesterday_completed = yday_q.count()

    contacts_by_id = {
        str(c.id): c
        for c in db.query(PlatformContact).filter(PlatformContact.tenant_id == tenant_uuid).all()
    }

    def _board_item(a: ClinicAppointment) -> Dict[str, Any]:
        c = contacts_by_id.get(str(a.contact_id))
        is_walkin = str(a.appointment_number or "").startswith("APT-W-") or str(a.queue_token or "").startswith(("W-", "S-"))
        ref_ts = a.consultation_started_at if a.status == "IN_CONSULTATION" else (a.updated_at or a.created_at)
        minutes_val = 0
        if ref_ts:
            ref_utc = ref_ts if ref_ts.tzinfo else ref_ts.replace(tzinfo=timezone.utc)
            minutes_val = max(0, int((now_utc - ref_utc.astimezone(timezone.utc)).total_seconds() // 60))
        slot_dt = datetime.combine(a.appointment_date, a.slot_time, tzinfo=now_local.tzinfo)
        late_min = max(0, int((now_local - slot_dt).total_seconds() // 60)) if a.status in ("BOOKED", "CONFIRMED") else 0
        return {
            "id": str(a.id),
            "appointment_number": a.appointment_number,
            "queue_token": a.queue_token,
            "patient_name": (c.full_name or c.push_name or c.customer_phone) if c else "Patient",
            "customer_phone": c.customer_phone if c else "",
            "masked_phone": _mask_phone_display(c.customer_phone if c else ""),
            "slot_time": a.slot_time.strftime("%I:%M %p"),
            "status": a.status,
            "priority": getattr(a, "priority", "NORMAL") or "NORMAL",
            "visit_type": "WALK_IN" if is_walkin else "BOOKED",
            "symptoms": a.symptoms or "",
            "kb_prep_hints": _match_kb_prep_hints(a.symptoms, kb_docs),
            "elapsed_or_waited_minutes": minutes_val,
            "late_minutes": late_min,
            "arrival_grace_minutes": arrival_grace_min,
        }

    doctor_columns: List[Dict[str, Any]] = []
    all_wait_mins: List[int] = []
    all_durations: List[int] = []
    occupied_rooms: List[str] = []
    called_tokens: List[str] = []
    total_in_consult = 0
    total_waiting = 0
    total_called = 0
    total_completed = 0

    for d in doctors:
        d_apts = [a for a in apts if a.doctor_id == d.id and a.status != "CANCELLED"]
        d_scheds = [s for s in scheds if s.doctor_id == d.id and (s.day_of_week or "").strip().lower() == today_weekday]
        q_row = queue_by_doc.get(str(d.id))

        now_serving_raw = next((a for a in d_apts if a.status == "IN_CONSULTATION"), None)
        called_raw = next((a for a in d_apts if a.status == "CALLED"), None)
        waiting_raw = sorted(
            [a for a in d_apts if a.status == "CHECKED_IN"],
            key=lambda a: (0 if (getattr(a, "priority", "NORMAL") == "STAT") else 1, a.created_at or now_utc),
        )
        pending_raw = [a for a in d_apts if a.status in ("BOOKED", "CONFIRMED")]
        completed_raw = [a for a in d_apts if a.status == "COMPLETED"]

        now_serving = _board_item(now_serving_raw) if now_serving_raw else None
        called_patient = _board_item(called_raw) if called_raw else None
        waiting_queue = [_board_item(a) for a in waiting_raw]
        pending_arrivals = [_board_item(a) for a in pending_raw]

        if now_serving:
            total_in_consult += 1
            if d.room_number:
                occupied_rooms.append(d.room_number)
        if called_patient:
            total_called += 1
            called_tokens.append(called_patient["queue_token"])
        total_waiting += len(waiting_queue)
        total_completed += len(completed_raw)
        all_wait_mins.extend([w["elapsed_or_waited_minutes"] for w in waiting_queue])
        all_durations.extend([a.consultation_duration_seconds for a in completed_raw if a.consultation_duration_seconds])

        sched_win = ""
        if d_scheds:
            sched_win = f"{d_scheds[0].start_time.strftime('%I:%M %p')} - {d_scheds[0].end_time.strftime('%I:%M %p')}"

        break_elapsed_minutes = 0
        if getattr(d, "is_on_break", False):
            b_ts = getattr(d, "break_started_at", None) or getattr(d, "updated_at", None)
            if b_ts:
                b_utc = b_ts if b_ts.tzinfo else b_ts.replace(tzinfo=timezone.utc)
                break_elapsed_minutes = max(0, int((now_utc - b_utc.astimezone(timezone.utc)).total_seconds() // 60))

        cabin_state = "BREAK" if getattr(d, "is_on_break", False) else ("IN_CABIN" if now_serving else ("CALLED" if called_patient else ("AVAILABLE" if (d_scheds or d_apts) else "OFF_TODAY")))
        doctor_columns.append(
            {
                "doctor": {
                    "id": str(d.id),
                    "name": d.name,
                    "specialty": d.specialty,
                    "room_number": d.room_number,
                    "fee_pkr": float(d.fee_pkr or 0),
                    "is_on_break": bool(getattr(d, "is_on_break", False)),
                    "break_reason": getattr(d, "break_reason", None),
                    "break_elapsed_minutes": break_elapsed_minutes,
                    "walk_ins_paused": bool(getattr(d, "walk_ins_paused", False)),
                    "on_duty_today": bool(d_scheds or d_apts),
                    "schedule_window": sched_win,
                    "cabin_state": cabin_state,
                    "estimated_wait_per_patient": q_row.estimated_wait_minutes_per_patient if q_row else 15,
                },
                "now_serving": now_serving,
                "called_patient": called_patient,
                "waiting_queue": waiting_queue,
                "pending_arrivals": pending_arrivals,
                "completed_count": len(completed_raw),
                "next_slot": pending_arrivals[0]["slot_time"] if pending_arrivals else None,
            }
        )

    avg_service_minutes = int(round((sum(all_durations) / len(all_durations)) / 60)) if all_durations else None

    from app.models.communication import TenantAuditEvent
    day_start_local = datetime.combine(today, time.min, tzinfo=now_local.tzinfo)
    day_start_utc = day_start_local.astimezone(timezone.utc)
    recent_events: List[Dict[str, Any]] = []
    try:
        ev_rows = (
            db.query(TenantAuditEvent)
            .filter(
                TenantAuditEvent.tenant_id == tenant_uuid,
                TenantAuditEvent.created_at >= day_start_utc,
                TenantAuditEvent.action.in_(
                    [
                        "PATIENT_CALLED",
                        "CONSULTATION_STARTED",
                        "CONSULTATION_COMPLETED",
                        "DELAY_BROADCASTED",
                        "DOCTOR_BREAK_TOGGLED",
                        "DOCTOR_WALKINS_TOGGLED",
                        "DOCTOR_PAGED",
                        "WALK_IN_ADDED",
                        "VIP_WALK_IN_ADDED",
                        "APPOINTMENT_TRANSFERRED",
                        "APPOINTMENT_DEFERRED",
                        "APPOINTMENT_MARKED_NO_SHOW",
                    ]
                ),
            )
            .order_by(TenantAuditEvent.created_at.desc())
            .limit(20)
            .all()
        )
        recent_events = [_format_audit_event_for_feed(ev, now_utc) for ev in ev_rows]
    except Exception:
        recent_events = []

    return {
        "date": today.strftime("%Y-%m-%d"),
        "summary": {
            "in_consultation": total_in_consult,
            "occupied_rooms": occupied_rooms,
            "waiting_lounge": total_waiting,
            "called_walking": total_called,
            "called_tokens": called_tokens,
            "completed_today": total_completed,
            "yesterday_completed": yesterday_completed,
            "completed_delta_vs_yesterday": total_completed - yesterday_completed,
            "avg_service_minutes": avg_service_minutes,
            "longest_wait_minutes": max(all_wait_mins) if all_wait_mins else 0,
            "active_doctors_count": sum(1 for col in doctor_columns if col["doctor"]["on_duty_today"]),
            "total_in_flow": total_in_consult + total_called + total_waiting + sum(len(c["pending_arrivals"]) for c in doctor_columns),
        },
        "kb_policy": {
            "arrival_minutes": arrival_grace_min,
            "cancellation_window_hours": int(tenant_settings.get("cancellation_window_hours") or 2),
            "emergency_number": tenant_settings.get("emergency_number") or "1122",
            "active_documents": [
                {"id": d["id"], "title": d["title"], "doc_type": d["doc_type"], "version": d["version"]}
                for d in kb_docs
            ],
        },
        "recent_events": recent_events,
        "doctors": doctor_columns,
    }


def toggle_walk_ins_db(
    db: Session,
    tenant_id: str,
    doctor_id: str,
    paused: bool,
) -> Dict[str, Any]:
    """Toggles whether a doctor accepts regular walk-ins today (STAT emergencies stay allowed)."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    try:
        doc_uuid = uuid.UUID(str(doctor_id))
    except ValueError:
        return {"status": "ERROR", "message": "Invalid doctor_id"}

    doctor = db.query(ClinicDoctor).filter(
        ClinicDoctor.tenant_id == tenant_uuid,
        ClinicDoctor.id == doc_uuid,
    ).first()
    if not doctor:
        return {"status": "ERROR", "message": "Doctor not found"}

    doctor.walk_ins_paused = bool(paused)
    doctor.updated_at = datetime.now(timezone.utc)

    from app.models.communication import TenantAuditEvent
    db.add(
        TenantAuditEvent(
            tenant_id=tenant_uuid,
            actor_type="USER",
            actor_id="reception",
            action="DOCTOR_WALKINS_TOGGLED",
            resource_type="clinic_doctor",
            resource_id=str(doctor.id),
            details={
                "doctor_name": doctor.name,
                "room_number": doctor.room_number,
                "walk_ins_paused": doctor.walk_ins_paused,
            },
        )
    )
    db.commit()

    return {
        "status": "SUCCESS",
        "doctor_id": str(doctor.id),
        "doctor_name": doctor.name,
        "walk_ins_paused": doctor.walk_ins_paused,
    }


def page_doctor_db(
    db: Session,
    tenant_id: str,
    doctor_id: str,
    message: Optional[str] = None,
) -> Dict[str, Any]:
    """Logs a real desk page alert to a doctor cabin and broadcasts via SSE."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    try:
        doc_uuid = uuid.UUID(str(doctor_id))
    except ValueError:
        return {"status": "ERROR", "message": "Invalid doctor_id"}

    doctor = db.query(ClinicDoctor).filter(
        ClinicDoctor.tenant_id == tenant_uuid,
        ClinicDoctor.id == doc_uuid,
    ).first()
    if not doctor:
        return {"status": "ERROR", "message": "Doctor not found"}

    clean_msg = (message or "Front desk requires cabin attention").strip()
    from app.models.communication import TenantAuditEvent
    db.add(
        TenantAuditEvent(
            tenant_id=tenant_uuid,
            actor_type="USER",
            actor_id="reception",
            action="DOCTOR_PAGED",
            resource_type="clinic_doctor",
            resource_id=str(doctor.id),
            details={
                "doctor_name": doctor.name,
                "room_number": doctor.room_number,
                "message": clean_msg,
            },
        )
    )
    db.commit()

    return {
        "status": "PAGED",
        "doctor_id": str(doctor.id),
        "doctor_name": doctor.name,
        "room_number": doctor.room_number,
        "message": clean_msg,
    }


def transfer_appointment_doctor_db(
    db: Session,
    tenant_id: str,
    appointment_id: str,
    target_doctor_id: str,
    reason: Optional[str] = None,
) -> Dict[str, Any]:
    """Transfers an active waiting/booked/called appointment to another active doctor."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    try:
        apt_uuid = uuid.UUID(str(appointment_id))
        target_doc_uuid = uuid.UUID(str(target_doctor_id))
    except ValueError:
        return {"status": "ERROR", "message": "Invalid UUID supplied"}

    apt = db.query(ClinicAppointment).filter(
        ClinicAppointment.tenant_id == tenant_uuid,
        ClinicAppointment.id == apt_uuid,
    ).first()
    if not apt:
        return {"status": "NOT_FOUND", "message": "Appointment not found"}
    if apt.status in ("COMPLETED", "CANCELLED", "NO_SHOW", "IN_CONSULTATION"):
        return {"status": "ERROR", "message": f"Cannot transfer appointment while status is '{apt.status}'."}
    if apt.doctor_id == target_doc_uuid:
        return {"status": "ERROR", "message": "Patient is already assigned to this doctor."}

    from_doc = db.query(ClinicDoctor).filter(
        ClinicDoctor.tenant_id == tenant_uuid,
        ClinicDoctor.id == apt.doctor_id,
    ).first()
    to_doc = db.query(ClinicDoctor).filter(
        ClinicDoctor.tenant_id == tenant_uuid,
        ClinicDoctor.id == target_doc_uuid,
        ClinicDoctor.is_active == True,
    ).first()
    if not to_doc:
        return {"status": "NOT_FOUND", "message": "Target active doctor not found"}

    prev_status = apt.status
    apt.doctor_id = to_doc.id
    if getattr(to_doc, "branch_id", None):
        apt.branch_id = to_doc.branch_id
    if apt.status == "CALLED":
        apt.status = "CHECKED_IN"
    apt.updated_at = datetime.now(timezone.utc)
    if reason:
        apt.notes = f"{(apt.notes or '').strip()} [TRANSFERRED:{reason.strip()}]".strip()

    from app.models.communication import TenantAuditEvent
    db.add(
        TenantAuditEvent(
            tenant_id=tenant_uuid,
            actor_type="USER",
            actor_id="reception",
            action="APPOINTMENT_TRANSFERRED",
            resource_type="clinic_appointment",
            resource_id=str(apt.id),
            details={
                "queue_token": apt.queue_token,
                "previous_status": prev_status,
                "new_status": apt.status,
                "from_doctor_id": str(from_doc.id) if from_doc else None,
                "from_doctor_name": from_doc.name if from_doc else None,
                "to_doctor_id": str(to_doc.id),
                "to_doctor_name": to_doc.name,
                "reason": reason,
            },
        )
    )
    db.commit()

    return {
        "status": "TRANSFERRED",
        "appointment_id": str(apt.id),
        "queue_token": apt.queue_token,
        "from_doctor_name": from_doc.name if from_doc else None,
        "to_doctor_id": str(to_doc.id),
        "to_doctor_name": to_doc.name,
        "new_status": apt.status,
    }


def mark_arrived_db(
    db: Session,
    tenant_id: str,
    appointment_id: str,
) -> Dict[str, Any]:
    """Transitions CALLED -> IN_CONSULTATION (cabin arrival) or BOOKED/CONFIRMED -> CHECKED_IN."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    apt_uuid = uuid.UUID(str(appointment_id))

    apt = db.query(ClinicAppointment).filter(
        ClinicAppointment.tenant_id == tenant_uuid,
        ClinicAppointment.id == apt_uuid,
    ).first()
    if not apt:
        return {"status": "NOT_FOUND", "message": "Appointment not found"}

    if apt.status == "CALLED":
        return start_consultation_db(db, tenant_id, appointment_id)
    if apt.status in ("BOOKED", "CONFIRMED"):
        return check_in_patient_db(db, tenant_id, appointment_id)
    return {
        "status": apt.status,
        "appointment_id": str(apt.id),
        "queue_token": apt.queue_token,
        "message": f"Appointment is already in status '{apt.status}'.",
    }


def mark_no_show_db(
    db: Session,
    tenant_id: str,
    appointment_id: str,
    reason: Optional[str] = None,
) -> Dict[str, Any]:
    """Marks an unarrived/called patient as NO_SHOW with audit trail."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    apt_uuid = uuid.UUID(str(appointment_id))

    apt = db.query(ClinicAppointment).filter(
        ClinicAppointment.tenant_id == tenant_uuid,
        ClinicAppointment.id == apt_uuid,
    ).first()
    if not apt:
        return {"status": "NOT_FOUND", "message": "Appointment not found"}
    if apt.status in ("COMPLETED", "CANCELLED", "IN_CONSULTATION"):
        return {"status": "ERROR", "message": f"Cannot mark '{apt.status}' appointment as NO_SHOW."}

    prev = apt.status
    apt.status = "NO_SHOW"
    if reason:
        apt.cancellation_reason = reason
    apt.updated_at = datetime.now(timezone.utc)

    from app.models.communication import TenantAuditEvent
    db.add(
        TenantAuditEvent(
            tenant_id=tenant_uuid,
            actor_type="USER",
            actor_id="reception",
            action="APPOINTMENT_MARKED_NO_SHOW",
            resource_type="clinic_appointment",
            resource_id=str(apt.id),
            details={"previous_status": prev, "queue_token": apt.queue_token, "reason": reason},
        )
    )
    db.commit()

    return {
        "status": "NO_SHOW",
        "appointment_id": str(apt.id),
        "appointment_number": apt.appointment_number,
        "queue_token": apt.queue_token,
    }


def defer_appointment_db(
    db: Session,
    tenant_id: str,
    appointment_id: str,
    reason: Optional[str] = None,
) -> Dict[str, Any]:
    """Defers a waiting or called patient cleanly back to CHECKED_IN with audit entry."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    apt_uuid = uuid.UUID(str(appointment_id))

    apt = db.query(ClinicAppointment).filter(
        ClinicAppointment.tenant_id == tenant_uuid,
        ClinicAppointment.id == apt_uuid,
    ).first()
    if not apt:
        return {"status": "NOT_FOUND", "message": "Appointment not found"}
    if apt.status in ("COMPLETED", "CANCELLED", "NO_SHOW"):
        return {"status": "ERROR", "message": f"Cannot defer appointment with status '{apt.status}'."}

    prev = apt.status
    if prev == "CALLED":
        apt.status = "CHECKED_IN"
    apt.updated_at = datetime.now(timezone.utc)
    note_tag = f"[DEFERRED:{reason or 'Patient late / deferred by reception'}]"
    apt.notes = f"{(apt.notes or '').strip()} {note_tag}".strip()

    from app.models.communication import TenantAuditEvent
    db.add(
        TenantAuditEvent(
            tenant_id=tenant_uuid,
            actor_type="USER",
            actor_id="reception",
            action="APPOINTMENT_DEFERRED",
            resource_type="clinic_appointment",
            resource_id=str(apt.id),
            details={"previous_status": prev, "new_status": apt.status, "queue_token": apt.queue_token, "reason": reason},
        )
    )
    db.commit()

    return {
        "status": apt.status,
        "deferred": True,
        "appointment_id": str(apt.id),
        "appointment_number": apt.appointment_number,
        "queue_token": apt.queue_token,
    }


def get_appointments_schedule_db(
    db: Session,
    tenant_id: str,
    date_str: Optional[str] = None,
    view: str = "day",
    branch_id: Optional[str] = None,
    doctor_id: Optional[str] = None,
    status_filter: Optional[str] = None,
) -> Dict[str, Any]:
    """Full Day/Week/List Appointment Schedule backed strictly by PostgreSQL & Knowledge Base."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    _, now_local = _get_tenant_timezone_and_now(db, tenant_id)
    now_utc = datetime.now(timezone.utc)

    target_date = _parse_local_date(date_str, now_local.date()) if date_str else now_local.date()
    if target_date is None:
        target_date = now_local.date()

    clean_view = "week" if str(view or "").strip().lower() == "week" else "day"
    if clean_view == "week":
        week_start = target_date - timedelta(days=target_date.weekday())
        week_end = week_start + timedelta(days=6)
        start_d, end_d = week_start, week_end
    else:
        week_start = target_date - timedelta(days=target_date.weekday())
        week_end = week_start + timedelta(days=6)
        start_d, end_d = target_date, target_date

    target_weekday = target_date.strftime("%A").lower()
    tenant = db.query(PlatformTenant).filter(PlatformTenant.id == tenant_uuid).first()
    tenant_settings = (tenant.settings or {}) if tenant else {}
    arrival_grace_min = int(tenant_settings.get("arrival_minutes") or 15)
    cancel_window_h = int(tenant_settings.get("cancellation_window_hours") or 2)
    kb_docs = _load_active_kb_docs_for_tenant(db, tenant)

    branch_uuid = None
    if branch_id and branch_id not in ("all", "ALL"):
        try:
            branch_uuid = uuid.UUID(str(branch_id))
        except ValueError:
            branch_uuid = None

    doc_q = db.query(ClinicDoctor).filter(ClinicDoctor.tenant_id == tenant_uuid, ClinicDoctor.is_active == True)
    if branch_uuid:
        doc_q = doc_q.filter((ClinicDoctor.branch_id == branch_uuid) | (ClinicDoctor.branch_id.is_(None)))
    if doctor_id and doctor_id not in ("all", "ALL"):
        try:
            doc_q = doc_q.filter(ClinicDoctor.id == uuid.UUID(str(doctor_id)))
        except ValueError:
            pass
    doctors = doc_q.order_by(ClinicDoctor.name.asc()).all()
    doctor_ids = [d.id for d in doctors]
    doctors_by_id = {str(d.id): d for d in doctors}

    scheds = db.query(ClinicDoctorSchedule).filter(
        ClinicDoctorSchedule.tenant_id == tenant_uuid,
        ClinicDoctorSchedule.is_active == True,
    ).all()

    apt_q = db.query(ClinicAppointment).filter(
        ClinicAppointment.tenant_id == tenant_uuid,
        ClinicAppointment.appointment_date >= start_d,
        ClinicAppointment.appointment_date <= end_d,
    )
    if branch_uuid:
        apt_q = apt_q.filter((ClinicAppointment.branch_id == branch_uuid) | (ClinicAppointment.branch_id.is_(None)))
    if doctor_ids and doctor_id and doctor_id not in ("all", "ALL"):
        apt_q = apt_q.filter(ClinicAppointment.doctor_id.in_(doctor_ids))
    if status_filter and status_filter not in ("all", "ALL"):
        apt_q = apt_q.filter(ClinicAppointment.status == str(status_filter).strip().upper())

    apts = apt_q.order_by(
        ClinicAppointment.appointment_date.asc(),
        ClinicAppointment.slot_time.asc(),
        ClinicAppointment.created_at.desc(),
    ).all()

    contacts_by_id = {
        str(c.id): c
        for c in db.query(PlatformContact).filter(PlatformContact.tenant_id == tenant_uuid).all()
    }

    from app.models.communication import TenantAuditEvent, TenantConversation
    conv_by_contact: Dict[str, str] = {}
    try:
        convs = db.query(TenantConversation).filter(TenantConversation.tenant_id == tenant_uuid).all()
        for cv in convs:
            conv_by_contact[str(cv.contact_id)] = str(cv.id)
    except Exception:
        pass

    apt_ids_str = [str(a.id) for a in apts]
    audit_by_apt: Dict[str, List[Dict[str, Any]]] = {}
    if apt_ids_str:
        try:
            ev_rows = (
                db.query(TenantAuditEvent)
                .filter(
                    TenantAuditEvent.tenant_id == tenant_uuid,
                    TenantAuditEvent.resource_type == "clinic_appointment",
                    TenantAuditEvent.resource_id.in_(apt_ids_str),
                )
                .order_by(TenantAuditEvent.created_at.desc())
                .all()
            )
            for ev in ev_rows:
                audit_by_apt.setdefault(str(ev.resource_id), []).append(
                    _format_audit_event_for_feed(ev, now_utc)
                )
        except Exception:
            pass

    slot_labels_set: set[str] = set()
    doctor_dtos: List[Dict[str, Any]] = []
    for d in doctors:
        d_scheds = [s for s in scheds if s.doctor_id == d.id]
        day_scheds = [s for s in d_scheds if (s.day_of_week or "").strip().lower() == target_weekday]

        all_day_slots: List[str] = []
        seen_hhmm = set()
        for sc in sorted(day_scheds, key=lambda x: x.start_time):
            step = max(5, int(sc.slot_duration_minutes or 15))
            cap = max(1, int(sc.max_patients_per_session or 40))
            cur_dt = datetime.combine(target_date, sc.start_time)
            end_dt = datetime.combine(target_date, sc.end_time)
            cnt = 0
            while cur_dt < end_dt and cnt < cap:
                t_val = cur_dt.time()
                hhmm = t_val.strftime("%H:%M")
                if hhmm not in seen_hhmm:
                    lbl = t_val.strftime("%I:%M %p")
                    all_day_slots.append(lbl)
                    slot_labels_set.add(lbl)
                    seen_hhmm.add(hhmm)
                cnt += 1
                cur_dt += timedelta(minutes=step)

        if target_date >= now_local.date() and not bool(getattr(d, "is_on_break", False)):
            open_slots, _ = _compute_slots_for_day(
                db=db,
                tenant_uuid=tenant_uuid,
                doctor_id=d.id,
                schedules=d_scheds,
                target_date=target_date,
                now_local=now_local,
            )
        else:
            open_slots = []

        sched_win = ""
        if day_scheds:
            sched_win = f"{day_scheds[0].start_time.strftime('%I:%M %p')} - {day_scheds[-1].end_time.strftime('%I:%M %p')}"

        doctor_dtos.append(
            {
                "id": str(d.id),
                "name": d.name,
                "specialty": d.specialty,
                "room_number": d.room_number,
                "fee_pkr": float(d.fee_pkr or 0),
                "is_on_break": bool(getattr(d, "is_on_break", False)),
                "break_reason": getattr(d, "break_reason", None),
                "walk_ins_paused": bool(getattr(d, "walk_ins_paused", False)),
                "on_duty_day": bool(day_scheds),
                "schedule_window": sched_win,
                "all_day_slots": all_day_slots,
                "open_slots": open_slots,
            }
        )

    appointment_dtos: List[Dict[str, Any]] = []
    for a in apts:
        c = contacts_by_id.get(str(a.contact_id))
        doc = doctors_by_id.get(str(a.doctor_id))
        if not doc:
            continue
        lbl_slot = a.slot_time.strftime("%I:%M %p")
        if a.appointment_date == target_date:
            slot_labels_set.add(lbl_slot)

        is_walkin = str(a.appointment_number or "").startswith("APT-W-") or str(a.queue_token or "").startswith(("W-", "S-"))
        notes_txt = str(a.notes or "")
        if is_walkin:
            booking_source = "Front Desk Walk-in"
        elif "[SOURCE:DESK]" in notes_txt:
            booking_source = "Front Desk Scheduled"
        else:
            booking_source = "WhatsApp"

        waited_min = 0
        if a.status in ("CHECKED_IN", "CALLED"):
            ref_ts = a.updated_at or a.created_at
            if ref_ts:
                ref_utc = ref_ts if ref_ts.tzinfo else ref_ts.replace(tzinfo=timezone.utc)
                waited_min = max(0, int((now_utc - ref_utc.astimezone(timezone.utc)).total_seconds() // 60))

        late_min = 0
        if a.status in ("BOOKED", "CONFIRMED") and a.appointment_date == now_local.date():
            slot_dt = datetime.combine(a.appointment_date, a.slot_time, tzinfo=now_local.tzinfo)
            diff_min = int((now_local - slot_dt).total_seconds() // 60)
            if diff_min > 0:
                late_min = diff_min

        raw_phone = c.customer_phone if c else ""
        appointment_dtos.append(
            {
                "id": str(a.id),
                "appointment_number": a.appointment_number,
                "queue_token": a.queue_token,
                "patient_name": (c.full_name or c.push_name or c.customer_phone) if c else "Patient",
                "customer_phone": raw_phone,
                "masked_phone": _mask_phone_display(raw_phone),
                "doctor_id": str(a.doctor_id),
                "doctor_name": doc.name,
                "specialty": doc.specialty,
                "room_number": doc.room_number,
                "branch_id": str(a.branch_id) if a.branch_id else None,
                "appointment_date": a.appointment_date.strftime("%Y-%m-%d"),
                "slot_time": lbl_slot,
                "status": a.status,
                "priority": getattr(a, "priority", "NORMAL") or "NORMAL",
                "visit_type": "WALK_IN" if is_walkin else "BOOKED",
                "booking_source": booking_source,
                "symptoms": a.symptoms or "",
                "kb_prep_hints": _match_kb_prep_hints(a.symptoms, kb_docs),
                "reminder_24h_sent": bool(getattr(a, "reminder_24h_sent", False)),
                "reminder_24h_sent_at": a.reminder_24h_sent_at.isoformat() if getattr(a, "reminder_24h_sent_at", None) else None,
                "reminder_30m_sent": bool(getattr(a, "reminder_30m_sent", False)),
                "reminder_30m_sent_at": a.reminder_30m_sent_at.isoformat() if getattr(a, "reminder_30m_sent_at", None) else None,
                "waited_minutes": waited_min,
                "late_minutes": late_min,
                "arrival_grace_minutes": arrival_grace_min,
                "conversation_id": conv_by_contact.get(str(a.contact_id)),
                "created_at": a.created_at.isoformat() if a.created_at else None,
                "updated_at": a.updated_at.isoformat() if a.updated_at else None,
                "audit_history": audit_by_apt.get(str(a.id), []),
            }
        )

    def _slot_sort_key(lbl: str):
        parsed = _parse_slot_time(lbl)
        return parsed if parsed else time(23, 59)

    time_grid = sorted(slot_labels_set, key=_slot_sort_key)

    week_days = []
    for offset in range(7):
        d_day = week_start + timedelta(days=offset)
        d_iso = d_day.strftime("%Y-%m-%d")
        week_days.append(
            {
                "date": d_iso,
                "label": d_day.strftime("%a %d %b"),
                "is_today": d_day == now_local.date(),
                "count": sum(1 for item in appointment_dtos if item["appointment_date"] == d_iso),
            }
        )

    return {
        "date": target_date.strftime("%Y-%m-%d"),
        "today": now_local.date().strftime("%Y-%m-%d"),
        "view": clean_view,
        "week_start": week_start.strftime("%Y-%m-%d"),
        "week_end": week_end.strftime("%Y-%m-%d"),
        "week_days": week_days,
        "doctors": doctor_dtos,
        "time_grid": time_grid,
        "appointments": appointment_dtos,
        "kb_policy": {
            "arrival_minutes": arrival_grace_min,
            "cancellation_window_hours": cancel_window_h,
            "emergency_number": tenant_settings.get("emergency_number") or "1122",
            "active_documents": [
                {"id": d["id"], "title": d["title"], "doc_type": d["doc_type"], "version": d["version"]}
                for d in kb_docs
            ],
        },
    }


def book_desk_appointment_db(
    db: Session,
    tenant_id: str,
    patient_name: str,
    patient_phone: Optional[str],
    doctor_id: str,
    appointment_date: str,
    slot_time: str,
    symptoms: Optional[str] = None,
    contact_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Reception Desk Booking: books an open DB schedule slot, tags [SOURCE:DESK], and audits."""
    resolved_phone = (patient_phone or "").strip()
    if contact_id and (not resolved_phone or "*" in resolved_phone):
        try:
            c_row = db.query(PlatformContact).filter(
                PlatformContact.tenant_id == uuid.UUID(str(tenant_id)),
                PlatformContact.id == uuid.UUID(str(contact_id)),
            ).first()
            if c_row and c_row.customer_phone:
                resolved_phone = c_row.customer_phone
                if not patient_name.strip():
                    patient_name = c_row.full_name or c_row.push_name or "Patient"
        except ValueError:
            pass
    if len(_normalize_phone_digits(resolved_phone)) < 7:
        return {"status": "ERROR", "message": "Valid patient phone number (or existing patient record) is required."}

    res = book_appointment_db(
        db=db,
        tenant_id=tenant_id,
        patient_phone=resolved_phone,
        patient_name=patient_name,
        doctor_name_or_id=doctor_id,
        appointment_date_str=appointment_date,
        slot_time_str=slot_time,
        symptoms=symptoms,
        confirmed=True,
        enforce_slot_check=True,
    )
    if res.get("status") == "CONFIRMED" and res.get("appointment_id"):
        tenant_uuid = uuid.UUID(str(tenant_id))
        apt_uuid = uuid.UUID(str(res["appointment_id"]))
        apt = db.query(ClinicAppointment).filter(
            ClinicAppointment.tenant_id == tenant_uuid,
            ClinicAppointment.id == apt_uuid,
        ).first()
        if apt:
            if "[SOURCE:DESK]" not in (apt.notes or ""):
                apt.notes = f"{(apt.notes or '').strip()} [SOURCE:DESK]".strip()
            from app.models.communication import TenantAuditEvent
            db.add(
                TenantAuditEvent(
                    tenant_id=tenant_uuid,
                    actor_type="USER",
                    actor_id="reception",
                    action="DESK_APPOINTMENT_BOOKED",
                    resource_type="clinic_appointment",
                    resource_id=str(apt.id),
                    details={
                        "appointment_number": apt.appointment_number,
                        "queue_token": apt.queue_token,
                        "doctor_name": res.get("doctor_name"),
                        "appointment_date": res.get("appointment_date"),
                        "slot_time": res.get("slot_time"),
                    },
                )
            )
            db.commit()
    return res


def lookup_patient_contact_db(
    db: Session,
    tenant_id: str,
    phone_query: str,
) -> Dict[str, Any]:
    """Detects an existing patient in platform_contacts by phone digits + recent appointment count."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    digits = "".join(filter(str.isdigit, phone_query or ""))
    if len(digits) < 7:
        return {"found": False, "matches": []}

    suffix = digits[-10:] if len(digits) >= 10 else digits
    rows = (
        db.query(PlatformContact)
        .filter(
            PlatformContact.tenant_id == tenant_uuid,
            (PlatformContact.customer_phone == digits) | (PlatformContact.customer_phone.ilike(f"%{suffix}")),
        )
        .order_by(PlatformContact.updated_at.desc())
        .limit(5)
        .all()
    )
    if not rows:
        return {"found": False, "matches": []}

    matches: List[Dict[str, Any]] = []
    for c in rows:
        total_apts = (
            db.query(ClinicAppointment)
            .filter(
                ClinicAppointment.tenant_id == tenant_uuid,
                ClinicAppointment.contact_id == c.id,
            )
            .count()
        )
        last_apt = (
            db.query(ClinicAppointment, ClinicDoctor)
            .join(
                ClinicDoctor,
                (ClinicAppointment.tenant_id == ClinicDoctor.tenant_id)
                & (ClinicAppointment.doctor_id == ClinicDoctor.id),
            )
            .filter(
                ClinicAppointment.tenant_id == tenant_uuid,
                ClinicAppointment.contact_id == c.id,
            )
            .order_by(ClinicAppointment.appointment_date.desc(), ClinicAppointment.created_at.desc())
            .first()
        )
        matches.append(
            {
                "contact_id": str(c.id),
                "full_name": c.full_name or c.push_name or "Patient",
                "customer_phone": c.customer_phone,
                "masked_phone": _mask_phone_display(c.customer_phone),
                "total_visits": total_apts,
                "last_visit_date": last_apt[0].appointment_date.strftime("%Y-%m-%d") if last_apt else None,
                "last_doctor_id": str(last_apt[1].id) if last_apt else None,
                "last_doctor_name": last_apt[1].name if last_apt else None,
            }
        )

    return {"found": True, "matches": matches}


def get_walk_in_preview_db(
    db: Session,
    tenant_id: str,
    doctor_id: Optional[str] = None,
    priority: str = "NORMAL",
    branch_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Computes live next DB token preview, queue position, ETA from clinic_live_queues, and shortest-wait doctor."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    _, now_local = _get_tenant_timezone_and_now(db, tenant_id)
    today = now_local.date()
    today_weekday = today.strftime("%A").lower()
    norm_priority = "STAT" if str(priority or "").strip().upper() == "STAT" else "NORMAL"

    branch_uuid = None
    if branch_id and branch_id not in ("all", "ALL"):
        try:
            branch_uuid = uuid.UUID(str(branch_id))
        except ValueError:
            branch_uuid = None

    doc_q = db.query(ClinicDoctor).filter(ClinicDoctor.tenant_id == tenant_uuid, ClinicDoctor.is_active == True)
    if branch_uuid:
        doc_q = doc_q.filter((ClinicDoctor.branch_id == branch_uuid) | (ClinicDoctor.branch_id.is_(None)))
    doctors = doc_q.order_by(ClinicDoctor.name.asc()).all()

    scheds = db.query(ClinicDoctorSchedule).filter(
        ClinicDoctorSchedule.tenant_id == tenant_uuid,
        ClinicDoctorSchedule.is_active == True,
    ).all()
    queues = db.query(ClinicLiveQueue).filter(
        ClinicLiveQueue.tenant_id == tenant_uuid,
        ClinicLiveQueue.queue_date == today,
    ).all()
    queue_by_doc = {str(q.doctor_id): q for q in queues}

    today_apts = db.query(ClinicAppointment).filter(
        ClinicAppointment.tenant_id == tenant_uuid,
        ClinicAppointment.appointment_date == today,
    ).all()

    tenant = db.query(PlatformTenant).filter(PlatformTenant.id == tenant_uuid).first()
    tenant_settings = (tenant.settings or {}) if tenant else {}
    kb_docs = _load_active_kb_docs_for_tenant(db, tenant)

    doctor_options: List[Dict[str, Any]] = []
    for d in doctors:
        d_all = [a for a in today_apts if a.doctor_id == d.id]
        d_waiting = [a for a in d_all if a.status == "CHECKED_IN"]
        d_called_or_in = [a for a in d_all if a.status in ("CALLED", "IN_CONSULTATION")]
        d_stat_waiting = [a for a in d_waiting if getattr(a, "priority", "NORMAL") == "STAT"]
        d_scheds = [s for s in scheds if s.doctor_id == d.id and (s.day_of_week or "").strip().lower() == today_weekday]
        q_row = queue_by_doc.get(str(d.id))
        wait_per_pt = int(q_row.estimated_wait_minutes_per_patient) if (q_row and q_row.estimated_wait_minutes_per_patient) else 15

        ahead_count = len(d_stat_waiting) + len(d_called_or_in) if norm_priority == "STAT" else len(d_waiting) + len(d_called_or_in)
        queue_position = ahead_count + 1
        est_wait_minutes = ahead_count * wait_per_pt

        token_prefix = d.name.split()[-1][0].upper() if d.name else "W"
        series_prefix = "S" if norm_priority == "STAT" else "W"
        preview_token = f"{series_prefix}-{token_prefix}{str(len(d_all) + 1).zfill(2)}"

        eligible_normal = not bool(getattr(d, "is_on_break", False)) and not bool(getattr(d, "walk_ins_paused", False))
        doctor_options.append(
            {
                "id": str(d.id),
                "name": d.name,
                "specialty": d.specialty,
                "room_number": d.room_number,
                "fee_pkr": float(d.fee_pkr or 0),
                "is_on_break": bool(getattr(d, "is_on_break", False)),
                "break_reason": getattr(d, "break_reason", None),
                "walk_ins_paused": bool(getattr(d, "walk_ins_paused", False)),
                "on_duty_today": bool(d_scheds or d_all),
                "eligible_for_normal": eligible_normal,
                "waiting_count": len(d_waiting),
                "active_cabin_count": len(d_called_or_in),
                "wait_per_patient_minutes": wait_per_pt,
                "queue_position": queue_position,
                "estimated_wait_minutes": est_wait_minutes,
                "preview_token": preview_token,
                "is_shortest_wait": False,
            }
        )

    # Identify real shortest-wait eligible doctor from DB
    eligible_list = [x for x in doctor_options if x["eligible_for_normal"]] or doctor_options
    shortest_doc_id = None
    if eligible_list:
        shortest_item = min(
            eligible_list,
            key=lambda x: (0 if x["on_duty_today"] else 1, x["estimated_wait_minutes"], x["waiting_count"], x["name"]),
        )
        shortest_doc_id = shortest_item["id"]
        for opt in doctor_options:
            if opt["id"] == shortest_doc_id:
                opt["is_shortest_wait"] = True

    selected = next((x for x in doctor_options if doctor_id and x["id"] == str(doctor_id)), None)
    if not selected:
        selected = next((x for x in doctor_options if x["id"] == shortest_doc_id), doctor_options[0] if doctor_options else None)

    return {
        "date": today.strftime("%Y-%m-%d"),
        "priority": norm_priority,
        "shortest_wait_doctor_id": shortest_doc_id,
        "selected_preview": selected,
        "doctors": doctor_options,
        "kb_policy": {
            "arrival_minutes": int(tenant_settings.get("arrival_minutes") or 15),
            "cancellation_window_hours": int(tenant_settings.get("cancellation_window_hours") or 2),
            "emergency_number": tenant_settings.get("emergency_number") or "1122",
            "active_documents_count": len(kb_docs),
        },
    }


# ---------------------------------------------------------------------------
# MILESTONE 6: PATIENTS DIRECTORY & FRONT-DESK PROFILE DRAWER
# ---------------------------------------------------------------------------

def _patient_short_code(contact: PlatformContact) -> str:
    meta = contact.metadata_ if isinstance(contact.metadata_, dict) else {}
    if meta.get("patient_code"):
        return str(meta["patient_code"])
    return f"P-{str(contact.id).split('-')[0][:6].upper()}"


def _derive_patient_consent_status(
    meta: Dict[str, Any],
    cust_msg_count: int,
    first_cust_at: Optional[datetime],
    outbound_count: int,
    updated_at: Optional[datetime],
) -> Dict[str, str]:
    explicit = str(meta.get("whatsapp_consent") or "").strip().upper()
    explicit_at = meta.get("whatsapp_consent_at")
    dt_label = ""
    if explicit_at:
        try:
            dt_label = datetime.fromisoformat(str(explicit_at).replace("Z", "+00:00")).strftime("%d %b")
        except Exception:
            dt_label = ""

    if explicit == "OPTED_OUT":
        if not dt_label and updated_at:
            dt_label = updated_at.strftime("%d %b")
        return {
            "code": "OPTED_OUT",
            "label": "Opted out",
            "detail": f"Declined on {dt_label}" if dt_label else "Opted out at desk",
        }
    if explicit == "OPTED_IN" or cust_msg_count > 0:
        if not dt_label and first_cust_at:
            dt_label = first_cust_at.strftime("%d %b")
        return {
            "code": "OPTED_IN",
            "label": "Opted in",
            "detail": f"Opted in on {dt_label}" if dt_label else "WhatsApp opted in",
        }
    if explicit == "NO_REPLY" or outbound_count > 0:
        return {
            "code": "NO_REPLY",
            "label": "No reply",
            "detail": "Awaiting WhatsApp confirmation",
        }
    return {
        "code": "NEW",
        "label": "New",
        "detail": "Pending first WhatsApp visit / reply",
    }


def list_patients_directory_db(
    db: Session,
    tenant_id: str,
    branch_id: Optional[str] = None,
    filter_mode: str = "all",
    search: Optional[str] = None,
    limit: int = 120,
    offset: int = 0,
) -> Dict[str, Any]:
    """
    Returns DB-backed front-desk patient directory rows and drawer profiles:
    - Real masked phone (full phone is only returned via audited reveal_patient_phone_db)
    - Real consent state (Opted in / No reply / Opted out / New)
    - Real duplicate detection on normalized last-10 digits or identical patient name
    - Real visit dates & statuses ONLY (strictly zero clinical doctor notes or diagnosis)
    """
    from sqlalchemy.orm.attributes import flag_modified  # noqa: F401
    from app.models.communication import TenantConversation, TenantMessage, TenantOutboxMessage

    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    tenant = db.query(PlatformTenant).filter(PlatformTenant.id == tenant_uuid).first()
    _, now_local = _get_tenant_timezone_and_now(db, tenant_id)
    today = now_local.date()

    branch_uuid = None
    if branch_id and branch_id not in ("all", "ALL"):
        try:
            branch_uuid = uuid.UUID(str(branch_id))
        except ValueError:
            b_match = (
                db.query(ClinicBranch)
                .filter(
                    ClinicBranch.tenant_id == tenant_uuid,
                    (ClinicBranch.slug == branch_id) | (ClinicBranch.code == str(branch_id).upper()),
                )
                .first()
            )
            if b_match:
                branch_uuid = b_match.id

    contacts = (
        db.query(PlatformContact)
        .filter(PlatformContact.tenant_id == tenant_uuid)
        .order_by(PlatformContact.updated_at.desc(), PlatformContact.created_at.desc())
        .all()
    )

    doc_map = {
        str(d.id): d
        for d in db.query(ClinicDoctor).filter(ClinicDoctor.tenant_id == tenant_uuid).all()
    }
    appts_query = db.query(ClinicAppointment).filter(ClinicAppointment.tenant_id == tenant_uuid)
    all_appts = appts_query.order_by(
        ClinicAppointment.appointment_date.desc(), ClinicAppointment.slot_time.desc()
    ).all()

    appts_by_contact: Dict[str, List[ClinicAppointment]] = {}
    for a in all_appts:
        appts_by_contact.setdefault(str(a.contact_id), []).append(a)

    convs = db.query(TenantConversation).filter(TenantConversation.tenant_id == tenant_uuid).all()
    conv_by_contact: Dict[str, TenantConversation] = {}
    for cv in convs:
        cid = str(cv.contact_id)
        if cid not in conv_by_contact or (
            cv.last_message_at and (not conv_by_contact[cid].last_message_at or cv.last_message_at > conv_by_contact[cid].last_message_at)
        ):
            conv_by_contact[cid] = cv

    # Aggregate inbound customer replies by conversation_id
    cust_msgs = (
        db.query(TenantMessage.conversation_id, TenantMessage.created_at)
        .filter(
            TenantMessage.tenant_id == tenant_uuid,
            TenantMessage.sender_type == "CUSTOMER",
        )
        .order_by(TenantMessage.created_at.asc())
        .all()
    )
    cust_msg_stats_by_conv: Dict[str, Dict[str, Any]] = {}
    for m_conv_id, m_created in cust_msgs:
        k = str(m_conv_id)
        entry = cust_msg_stats_by_conv.setdefault(k, {"count": 0, "first_at": m_created})
        entry["count"] += 1

    outbound_rows = (
        db.query(TenantOutboxMessage.recipient_phone)
        .filter(TenantOutboxMessage.tenant_id == tenant_uuid)
        .all()
    )
    outbound_phone_suffixes: Dict[str, int] = {}
    for (r_phone,) in outbound_rows:
        d = _normalize_phone_digits(r_phone)
        if len(d) >= 7:
            suf = d[-10:]
            outbound_phone_suffixes[suf] = outbound_phone_suffixes.get(suf, 0) + 1

    # Detect duplicate records by last-10 digits or identical non-generic name
    phone_groups: Dict[str, List[str]] = {}
    name_groups: Dict[str, List[str]] = {}
    generic_names = {"patient", "unknown", "walk-in patient", "whatsapp user"}
    for c in contacts:
        cid = str(c.id)
        digits = _normalize_phone_digits(c.customer_phone)
        if len(digits) >= 7:
            phone_groups.setdefault(digits[-10:], []).append(cid)
        nm = (c.full_name or c.push_name or "").strip().lower()
        if len(nm) >= 3 and nm not in generic_names:
            name_groups.setdefault(nm, []).append(cid)

    records: List[Dict[str, Any]] = []
    counts = {"all": 0, "today": 0, "upcoming": 0, "no_consent": 0, "duplicates": 0}
    search_norm = (search or "").strip().lower()

    for c in contacts:
        cid = str(c.id)
        c_appts = appts_by_contact.get(cid, [])
        if branch_uuid is not None:
            branch_match = any(str(a.branch_id or branch_uuid) == str(branch_uuid) for a in c_appts)
            cv_match = cid in conv_by_contact and str(conv_by_contact[cid].branch_id or branch_uuid) == str(branch_uuid)
            if not (branch_match or cv_match or not c_appts):
                continue

        meta = c.metadata_ if isinstance(c.metadata_, dict) else {}
        display_name = (c.full_name or c.push_name or "WhatsApp Patient").strip()
        patient_code = _patient_short_code(c)
        digits = _normalize_phone_digits(c.customer_phone)
        masked_phone = _mask_phone_display(c.customer_phone) if len(digits) >= 7 else "Not recorded"

        conv = conv_by_contact.get(cid)
        msg_stat = cust_msg_stats_by_conv.get(str(conv.id)) if conv else None
        out_cnt = outbound_phone_suffixes.get(digits[-10:], 0) if len(digits) >= 7 else 0
        consent = _derive_patient_consent_status(
            meta=meta,
            cust_msg_count=msg_stat["count"] if msg_stat else 0,
            first_cust_at=msg_stat["first_at"] if msg_stat else None,
            outbound_count=out_cnt,
            updated_at=c.updated_at,
        )

        # Upcoming & past visits (strictly non-clinical: dates, doctor name, status only)
        upcoming_appts = sorted(
            [
                a
                for a in c_appts
                if a.appointment_date >= today
                and a.status in ("BOOKED", "CONFIRMED", "CHECKED_IN", "CALLED", "IN_CONSULTATION")
            ],
            key=lambda x: (x.appointment_date, x.slot_time),
        )
        next_appt_obj = upcoming_appts[0] if upcoming_appts else None
        next_doc = doc_map.get(str(next_appt_obj.doctor_id)) if next_appt_obj else None

        past_appts = [
            a
            for a in c_appts
            if a.status in ("COMPLETED", "NO_SHOW", "CANCELLED") or a.appointment_date < today
        ]
        completed_appts = [a for a in c_appts if a.status == "COMPLETED"]
        last_appt_obj = completed_appts[0] if completed_appts else (past_appts[0] if past_appts else None)
        last_doc = doc_map.get(str(last_appt_obj.doctor_id)) if last_appt_obj else None

        has_today = any(a.appointment_date == today and a.status != "CANCELLED" for a in c_appts)
        has_upcoming = bool(next_appt_obj)
        is_no_consent = consent["code"] in ("NO_REPLY", "OPTED_OUT")

        # Duplicate detection
        dup_ids: List[str] = []
        dup_reasons: List[str] = []
        if len(digits) >= 7:
            p_matches = [x for x in phone_groups.get(digits[-10:], []) if x != cid]
            if p_matches:
                dup_ids.extend(p_matches)
                dup_reasons.append("Matching phone digits")
        nm_key = display_name.lower()
        n_matches = [x for x in name_groups.get(nm_key, []) if x != cid and x not in dup_ids]
        if n_matches:
            dup_ids.extend(n_matches)
            dup_reasons.append("Matching patient name")
        is_duplicate = len(dup_ids) > 0

        recent_visits = []
        for va in c_appts[:5]:
            vdoc = doc_map.get(str(va.doctor_id))
            vtype = "Walk-in" if str(va.queue_token or "").startswith("W") else "Consultation"
            recent_visits.append(
                {
                    "id": str(va.id),
                    "date_label": va.appointment_date.strftime("%d %b"),
                    "appointment_date": va.appointment_date.isoformat(),
                    "visit_type": vtype,
                    "status": va.status.lower().replace("_", "-"),
                    "doctor_name": vdoc.name if vdoc else "OPD",
                    "queue_token": va.queue_token,
                }
            )

        next_slot_disp = None
        next_label = None
        if next_appt_obj:
            t_disp = next_appt_obj.slot_time.strftime("%I:%M %p").lstrip("0")
            day_prefix = "Today" if next_appt_obj.appointment_date == today else next_appt_obj.appointment_date.strftime("%d %b")
            next_slot_disp = f"{day_prefix} {t_disp}"
            next_label = f"{day_prefix} {t_disp}" + (f", {next_doc.name}" if next_doc else "")

        last_label = None
        last_short = None
        if last_appt_obj:
            last_short = last_appt_obj.appointment_date.strftime("%d %b")
            last_label = last_short + (f", {last_doc.name}" if last_doc else "")

        merge_req = meta.get("merge_request") if isinstance(meta.get("merge_request"), dict) else None

        dto = {
            "id": cid,
            "patient_code": patient_code,
            "full_name": display_name,
            "age": meta.get("age"),
            "gender": meta.get("gender"),
            "masked_phone": masked_phone,
            "has_phone": len(digits) >= 7,
            "last_visit_short": last_short,
            "last_visit_label": last_label,
            "next_appointment_short": next_slot_disp,
            "next_appointment_label": next_label,
            "next_appointment": (
                {
                    "id": str(next_appt_obj.id),
                    "appointment_number": next_appt_obj.appointment_number,
                    "queue_token": next_appt_obj.queue_token,
                    "doctor_id": str(next_appt_obj.doctor_id),
                    "doctor_name": next_doc.name if next_doc else "OPD",
                    "appointment_date": next_appt_obj.appointment_date.isoformat(),
                    "slot_time": next_appt_obj.slot_time.strftime("%H:%M"),
                    "slot_time_display": next_appt_obj.slot_time.strftime("%I:%M %p").lstrip("0"),
                    "status": next_appt_obj.status,
                }
                if next_appt_obj
                else None
            ),
            "consent": consent,
            "conversation_id": str(conv.id) if conv else None,
            "total_visits": len(c_appts),
            "recent_visits": recent_visits,
            "has_today": has_today,
            "has_upcoming": has_upcoming,
            "is_duplicate": is_duplicate,
            "duplicate_reasons": dup_reasons,
            "duplicate_candidate_ids": dup_ids,
            "merge_request": merge_req,
        }

        if search_norm:
            haystack = " ".join(
                [
                    display_name.lower(),
                    patient_code.lower(),
                    digits.lower(),
                    masked_phone.lower(),
                    " ".join(str(a.queue_token or "").lower() for a in c_appts),
                    " ".join(str(a.appointment_number or "").lower() for a in c_appts),
                ]
            )
            if search_norm not in haystack:
                continue

        counts["all"] += 1
        if has_today:
            counts["today"] += 1
        if has_upcoming:
            counts["upcoming"] += 1
        if is_no_consent:
            counts["no_consent"] += 1
        if is_duplicate:
            counts["duplicates"] += 1

        fm = (filter_mode or "all").strip().lower()
        if fm == "today" and not has_today:
            continue
        if fm == "upcoming" and not has_upcoming:
            continue
        if fm in ("no-consent", "no_consent") and not is_no_consent:
            continue
        if fm == "duplicates" and not is_duplicate:
            continue

        records.append(dto)

    kb_docs = _load_active_kb_docs_for_tenant(db, tenant)
    return {
        "total_active_patients": counts["all"],
        "counts": counts,
        "patients": records[offset : offset + limit],
        "kb_policy": {
            "privacy_notice": "No clinical notes or results appear here. Reception sees visit records only.",
            "active_documents_count": len(kb_docs),
        },
    }


def create_patient_db(
    db: Session,
    tenant_id: str,
    full_name: str,
    patient_phone: str,
    age: Optional[int] = None,
    gender: Optional[str] = None,
    email: Optional[str] = None,
    whatsapp_consent: str = "NEW",
    staff_user_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Creates a front-desk patient record in platform_contacts with audit trail and duplicate detection."""
    from sqlalchemy.orm.attributes import flag_modified
    from app.models.communication import TenantAuditEvent

    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))

    clean_name = (full_name or "").strip()
    digits = _normalize_phone_digits(patient_phone)
    if len(clean_name) < 2:
        return {"status": "ERROR", "message": "Patient full name must be at least 2 characters."}
    if len(digits) < 7:
        return {"status": "ERROR", "message": "Valid full phone number is required."}

    norm_phone = f"+{digits}" if not str(patient_phone).strip().startswith("+") else str(patient_phone).strip()
    suffix = digits[-10:] if len(digits) >= 10 else digits
    existing = (
        db.query(PlatformContact)
        .filter(
            PlatformContact.tenant_id == tenant_uuid,
            (PlatformContact.customer_phone == norm_phone)
            | (PlatformContact.customer_phone == digits)
            | (PlatformContact.customer_phone.ilike(f"%{suffix}")),
        )
        .first()
    )

    now_utc = datetime.now(timezone.utc)
    consent_norm = str(whatsapp_consent or "NEW").strip().upper()
    if consent_norm not in ("OPTED_IN", "OPTED_OUT", "NO_REPLY", "NEW"):
        consent_norm = "NEW"

    duplicate_warning = None
    if existing:
        duplicate_warning = f"Matched existing patient record {existing.full_name or existing.customer_phone}; updated profile fields."
        existing.full_name = clean_name
        if email is not None and email.strip():
            existing.email = email.strip()
        meta = dict(existing.metadata_ or {})
        if age is not None:
            meta["age"] = int(age)
        if gender:
            meta["gender"] = gender.strip()
        if consent_norm != "NEW":
            meta["whatsapp_consent"] = consent_norm
            meta["whatsapp_consent_at"] = now_utc.isoformat()
        existing.metadata_ = meta
        flag_modified(existing, "metadata_")
        existing.updated_at = now_utc
        contact = existing
    else:
        meta: Dict[str, Any] = {}
        if age is not None:
            meta["age"] = int(age)
        if gender:
            meta["gender"] = gender.strip()
        if consent_norm != "NEW":
            meta["whatsapp_consent"] = consent_norm
            meta["whatsapp_consent_at"] = now_utc.isoformat()
        contact = PlatformContact(
            tenant_id=tenant_uuid,
            customer_phone=norm_phone,
            full_name=clean_name,
            email=email.strip() if email and email.strip() else None,
            tags=["PATIENT"],
            metadata_=meta,
        )
        db.add(contact)
        db.flush()

    db.add(
        TenantAuditEvent(
            tenant_id=tenant_uuid,
            actor_type="USER",
            actor_id=staff_user_id or "reception",
            action="PATIENT_CREATED" if not existing else "PATIENT_UPDATED",
            resource_type="CONTACT",
            resource_id=str(contact.id),
            details={"masked_phone": _mask_phone_display(contact.customer_phone), "consent": consent_norm},
        )
    )
    db.commit()

    return {
        "status": "SUCCESS",
        "contact_id": str(contact.id),
        "patient_code": _patient_short_code(contact),
        "full_name": contact.full_name,
        "masked_phone": _mask_phone_display(contact.customer_phone),
        "duplicate_warning": duplicate_warning,
    }


def reveal_patient_phone_db(
    db: Session,
    tenant_id: str,
    contact_id: str,
    staff_user_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Reveals a patient's full phone number for front-desk verification and writes an audit record."""
    from app.models.communication import TenantAuditEvent

    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    try:
        contact_uuid = uuid.UUID(str(contact_id))
    except ValueError:
        return {"status": "ERROR", "message": "Invalid patient ID"}

    contact = db.query(PlatformContact).filter(
        PlatformContact.tenant_id == tenant_uuid,
        PlatformContact.id == contact_uuid,
    ).first()
    if not contact:
        return {"status": "ERROR", "message": "Patient not found"}

    masked = _mask_phone_display(contact.customer_phone)
    db.add(
        TenantAuditEvent(
            tenant_id=tenant_uuid,
            actor_type="USER",
            actor_id=staff_user_id or "reception",
            action="PATIENT_PHONE_REVEALED",
            resource_type="CONTACT",
            resource_id=str(contact.id),
            details={"patient_name": contact.full_name or contact.push_name, "masked_phone": masked},
        )
    )
    db.commit()

    return {
        "status": "SUCCESS",
        "contact_id": str(contact.id),
        "customer_phone": contact.customer_phone,
        "masked_phone": masked,
        "audited": True,
    }


def update_patient_consent_db(
    db: Session,
    tenant_id: str,
    contact_id: str,
    consent_status: str,
    staff_user_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Updates WhatsApp opt-in/opt-out consent on platform_contacts metadata with audit trail."""
    from sqlalchemy.orm.attributes import flag_modified
    from app.models.communication import TenantAuditEvent

    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    try:
        contact_uuid = uuid.UUID(str(contact_id))
    except ValueError:
        return {"status": "ERROR", "message": "Invalid patient ID"}

    norm = str(consent_status or "").strip().upper()
    if norm not in ("OPTED_IN", "OPTED_OUT", "NO_REPLY"):
        return {"status": "ERROR", "message": "Invalid consent status (use OPTED_IN, OPTED_OUT, or NO_REPLY)"}

    contact = db.query(PlatformContact).filter(
        PlatformContact.tenant_id == tenant_uuid,
        PlatformContact.id == contact_uuid,
    ).first()
    if not contact:
        return {"status": "ERROR", "message": "Patient not found"}

    now_utc = datetime.now(timezone.utc)
    meta = dict(contact.metadata_ or {})
    meta["whatsapp_consent"] = norm
    meta["whatsapp_consent_at"] = now_utc.isoformat()
    contact.metadata_ = meta
    flag_modified(contact, "metadata_")
    contact.updated_at = now_utc

    db.add(
        TenantAuditEvent(
            tenant_id=tenant_uuid,
            actor_type="USER",
            actor_id=staff_user_id or "reception",
            action="PATIENT_CONSENT_UPDATED",
            resource_type="CONTACT",
            resource_id=str(contact.id),
            details={"whatsapp_consent": norm},
        )
    )
    db.commit()

    return {"status": "SUCCESS", "contact_id": str(contact.id), "whatsapp_consent": norm}


def open_patient_inbox_db(
    db: Session,
    tenant_id: str,
    contact_id: str,
    branch_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Finds an existing TenantConversation for this patient or creates one linked to the active channel."""
    from app.models.communication import TenantConversation

    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    try:
        contact_uuid = uuid.UUID(str(contact_id))
    except ValueError:
        return {"status": "ERROR", "message": "Invalid patient ID"}

    contact = db.query(PlatformContact).filter(
        PlatformContact.tenant_id == tenant_uuid,
        PlatformContact.id == contact_uuid,
    ).first()
    if not contact:
        return {"status": "ERROR", "message": "Patient not found"}

    existing = (
        db.query(TenantConversation)
        .filter(
            TenantConversation.tenant_id == tenant_uuid,
            TenantConversation.contact_id == contact.id,
        )
        .order_by(TenantConversation.last_message_at.desc())
        .first()
    )
    if existing:
        return {"status": "SUCCESS", "conversation_id": str(existing.id), "created": False}

    conn = (
        db.query(ChannelConnection)
        .filter(ChannelConnection.tenant_id == tenant_uuid, ChannelConnection.status == "CONNECTED")
        .first()
    )
    if not conn:
        conn = db.query(ChannelConnection).filter(ChannelConnection.tenant_id == tenant_uuid).first()
    if not conn:
        return {"status": "ERROR", "message": "No WhatsApp channel connection configured for this tenant."}

    b_uuid = None
    if branch_id and branch_id not in ("all", "ALL"):
        try:
            b_uuid = uuid.UUID(str(branch_id))
        except ValueError:
            b_uuid = conn.branch_id
    else:
        b_uuid = conn.branch_id

    conv = TenantConversation(
        tenant_id=tenant_uuid,
        branch_id=b_uuid,
        contact_id=contact.id,
        channel_connection_id=conn.id,
        session_key=f"desk-{contact.id}",
        status="ACTIVE",
        ai_paused=False,
    )
    db.add(conv)
    db.commit()
    return {"status": "SUCCESS", "conversation_id": str(conv.id), "created": True}


def request_duplicate_merge_db(
    db: Session,
    tenant_id: str,
    contact_id: str,
    duplicate_contact_id: str,
    reason: Optional[str] = None,
    staff_user_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Submits an audited duplicate-patient merge request for clinic admin approval (non-destructive)."""
    from sqlalchemy.orm.attributes import flag_modified
    from app.models.communication import TenantAuditEvent

    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    try:
        primary_uuid = uuid.UUID(str(contact_id))
        dup_uuid = uuid.UUID(str(duplicate_contact_id))
    except ValueError:
        return {"status": "ERROR", "message": "Invalid patient ID"}

    if primary_uuid == dup_uuid:
        return {"status": "ERROR", "message": "Select a different duplicate patient record to merge."}

    primary = db.query(PlatformContact).filter(
        PlatformContact.tenant_id == tenant_uuid,
        PlatformContact.id == primary_uuid,
    ).first()
    duplicate = db.query(PlatformContact).filter(
        PlatformContact.tenant_id == tenant_uuid,
        PlatformContact.id == dup_uuid,
    ).first()
    if not primary or not duplicate:
        return {"status": "ERROR", "message": "One or both patient records were not found."}

    now_utc = datetime.now(timezone.utc)
    merge_info = {
        "status": "PENDING_ADMIN_APPROVAL",
        "target_contact_id": str(primary.id),
        "duplicate_contact_id": str(duplicate.id),
        "duplicate_name": duplicate.full_name or duplicate.push_name or "Patient",
        "duplicate_masked_phone": _mask_phone_display(duplicate.customer_phone),
        "reason": (reason or "Front-desk detected duplicate patient record").strip(),
        "requested_at": now_utc.isoformat(),
        "requested_by": staff_user_id or "reception",
    }

    meta = dict(primary.metadata_ or {})
    meta["merge_request"] = merge_info
    primary.metadata_ = meta
    flag_modified(primary, "metadata_")
    primary.updated_at = now_utc

    db.add(
        TenantAuditEvent(
            tenant_id=tenant_uuid,
            actor_type="USER",
            actor_id=staff_user_id or "reception",
            action="DUPLICATE_MERGE_REQUESTED",
            resource_type="CONTACT",
            resource_id=str(primary.id),
            details=merge_info,
        )
    )
    db.commit()

    return {"status": "PENDING_ADMIN_APPROVAL", "merge_request": merge_info}


# ---------------------------------------------------------------------------
# MILESTONE 7: FOLLOW-UPS & REMINDER OUTREACH WORKSPACE
# ---------------------------------------------------------------------------

def _resolve_branch_uuid_for_followups(
    db: Session,
    tenant_uuid: uuid.UUID,
    branch_id: Optional[str] = None,
) -> Optional[uuid.UUID]:
    if not branch_id or branch_id in ("all", "ALL"):
        return None
    try:
        return uuid.UUID(str(branch_id))
    except ValueError:
        b = (
            db.query(ClinicBranch)
            .filter(
                ClinicBranch.tenant_id == tenant_uuid,
                (ClinicBranch.slug == branch_id) | (ClinicBranch.code == str(branch_id).upper()),
            )
            .first()
        )
        return b.id if b else None


def _build_followup_items(
    db: Session,
    tenant_uuid: uuid.UUID,
    now_local: datetime,
    branch_uuid: Optional[uuid.UUID] = None,
) -> List[Dict[str, Any]]:
    """
    Collects all real DB-backed Follow-up items across 4 sources:
      1) TASK: clinic_appointments with non-empty follow_up_task
      2) NO_SHOW: missed appointments (last 14d) with no newer active/completed appointment
      3) REMINDER: upcoming BOOKED/CONFIRMED visits today/tomorrow with reminder_24h_sent=False
      4) FAILED_ALERT: failed WhatsApp outbox messages in last 7 days
    Zero synthetic data, zero clinical notes exposed.
    """
    from app.models.communication import TenantConversation, TenantMessage, TenantOutboxMessage

    today = now_local.date()
    cutoff_past = today - timedelta(days=14)
    tomorrow = today + timedelta(days=1)
    now_utc = datetime.now(timezone.utc)
    cutoff_outbox = now_utc - timedelta(days=7)

    docs = {
        str(d.id): d
        for d in db.query(ClinicDoctor).filter(ClinicDoctor.tenant_id == tenant_uuid).all()
    }
    branches = {
        str(b.id): b
        for b in db.query(ClinicBranch).filter(ClinicBranch.tenant_id == tenant_uuid).all()
    }
    contacts = db.query(PlatformContact).filter(PlatformContact.tenant_id == tenant_uuid).all()
    contacts_by_id = {str(c.id): c for c in contacts}
    contacts_by_suffix: Dict[str, PlatformContact] = {}
    for c in contacts:
        d = _normalize_phone_digits(c.customer_phone)
        if len(d) >= 7:
            contacts_by_suffix[d[-10:]] = c

    apt_q = db.query(ClinicAppointment).filter(ClinicAppointment.tenant_id == tenant_uuid)
    if branch_uuid:
        apt_q = apt_q.filter((ClinicAppointment.branch_id == branch_uuid) | (ClinicAppointment.branch_id.is_(None)))
    all_apts = apt_q.order_by(ClinicAppointment.appointment_date.desc(), ClinicAppointment.slot_time.desc()).all()

    apts_by_contact: Dict[str, List[ClinicAppointment]] = {}
    for a in all_apts:
        apts_by_contact.setdefault(str(a.contact_id), []).append(a)

    # Conversation + consent stats in bulk
    convs = db.query(TenantConversation).filter(TenantConversation.tenant_id == tenant_uuid).all()
    conv_by_contact: Dict[str, TenantConversation] = {}
    for cv in convs:
        cid = str(cv.contact_id)
        if cid not in conv_by_contact or (
            cv.last_message_at and (not conv_by_contact[cid].last_message_at or cv.last_message_at > conv_by_contact[cid].last_message_at)
        ):
            conv_by_contact[cid] = cv

    cust_msgs = (
        db.query(TenantMessage.conversation_id, TenantMessage.created_at)
        .filter(
            TenantMessage.tenant_id == tenant_uuid,
            TenantMessage.sender_type == "CUSTOMER",
        )
        .order_by(TenantMessage.created_at.asc())
        .all()
    )
    cust_stats_by_conv: Dict[str, Dict[str, Any]] = {}
    for m_cv, m_ts in cust_msgs:
        k = str(m_cv)
        entry = cust_stats_by_conv.setdefault(k, {"count": 0, "first_at": m_ts})
        entry["count"] += 1

    outbox_rows = (
        db.query(TenantOutboxMessage)
        .filter(TenantOutboxMessage.tenant_id == tenant_uuid)
        .order_by(TenantOutboxMessage.created_at.desc())
        .all()
    )
    outbound_counts: Dict[str, int] = {}
    failed_outbox: List[TenantOutboxMessage] = []
    for ob in outbox_rows:
        d = _normalize_phone_digits(ob.recipient_phone)
        if len(d) >= 7:
            suf = d[-10:]
            outbound_counts[suf] = outbound_counts.get(suf, 0) + 1
        ob_ts = ob.created_at if (ob.created_at and ob.created_at.tzinfo) else (ob.created_at.replace(tzinfo=timezone.utc) if ob.created_at else None)
        if ob.status == "FAILED" and ob_ts and ob_ts >= cutoff_outbox:
            failed_outbox.append(ob)

    def _serialize_item(
        *,
        item_id: str,
        category: str,
        category_label: str,
        priority: str,
        title: str,
        subtitle: str,
        due_date: Optional[str],
        due_label: str,
        contact: Optional[PlatformContact],
        apt: Optional[ClinicAppointment] = None,
        outbox: Optional[TenantOutboxMessage] = None,
        error_detail: Optional[str] = None,
    ) -> Dict[str, Any]:
        cid = str(contact.id) if contact else None
        meta = (contact.metadata_ if contact and isinstance(contact.metadata_, dict) else {})
        res_map = meta.get("followup_resolutions") if isinstance(meta.get("followup_resolutions"), dict) else {}
        res_entry = res_map.get(item_id) if isinstance(res_map.get(item_id), dict) else {}

        status_val = str(res_entry.get("status") or "PENDING").upper()
        if status_val not in ("PENDING", "CONTACTED", "COMPLETED", "DISMISSED"):
            status_val = "PENDING"

        raw_phone = contact.customer_phone if contact else (outbox.recipient_phone if outbox else "")
        digits = _normalize_phone_digits(raw_phone)
        masked_phone = _mask_phone_display(raw_phone) if len(digits) >= 7 else "Not recorded"

        conv = conv_by_contact.get(cid) if cid else None
        m_stat = cust_stats_by_conv.get(str(conv.id)) if conv else None
        out_cnt = outbound_counts.get(digits[-10:], 0) if len(digits) >= 7 else 0
        consent = _derive_patient_consent_status(
            meta=meta,
            cust_msg_count=m_stat["count"] if m_stat else 0,
            first_cust_at=m_stat["first_at"] if m_stat else None,
            outbound_count=out_cnt,
            updated_at=contact.updated_at if contact else None,
        )

        doc = docs.get(str(apt.doctor_id)) if apt else None
        br = branches.get(str(apt.branch_id)) if (apt and apt.branch_id) else None

        return {
            "id": item_id,
            "category": category,
            "category_label": category_label,
            "priority": priority,
            "status": status_val,
            "title": title,
            "subtitle": subtitle,
            "due_date": due_date,
            "due_label": due_label,
            "resolution_note": res_entry.get("note"),
            "resolved_at": res_entry.get("updated_at"),
            "last_outreach_at": res_entry.get("last_outreach_at"),
            "contact_id": cid,
            "patient_code": _patient_short_code(contact) if contact else "EXT",
            "patient_name": (contact.full_name or contact.push_name or "WhatsApp Patient").strip() if contact else masked_phone,
            "masked_phone": masked_phone,
            "has_phone": len(digits) >= 7,
            "consent": consent,
            "conversation_id": str(conv.id) if conv else None,
            "appointment_id": str(apt.id) if apt else None,
            "appointment_number": apt.appointment_number if apt else None,
            "queue_token": apt.queue_token if apt else None,
            "appointment_status": apt.status if apt else None,
            "doctor_id": str(doc.id) if doc else None,
            "doctor_name": doc.name if doc else None,
            "branch_code": br.code if br else None,
            "outbox_id": str(outbox.id) if outbox else None,
            "error_detail": error_detail,
        }

    items: List[Dict[str, Any]] = []

    # 1) Doctor-assigned post-visit tasks
    for a in all_apts:
        task_txt = (a.follow_up_task or "").strip()
        if not task_txt:
            continue
        doc = docs.get(str(a.doctor_id))
        c = contacts_by_id.get(str(a.contact_id))
        day_lbl = "Today" if a.appointment_date == today else a.appointment_date.strftime("%d %b")
        items.append(
            _serialize_item(
                item_id=f"task:{a.id}",
                category="TASK",
                category_label="Post-visit task",
                priority="normal",
                title=task_txt,
                subtitle=f"{a.appointment_number} ({a.queue_token}) • {doc.name if doc else 'Doctor'}",
                due_date=a.appointment_date.isoformat(),
                due_label=f"Visit {day_lbl}",
                contact=c,
                apt=a,
            )
        )

    # 2) Missed / NO_SHOW visits in last 14 days not yet rebooked
    for a in all_apts:
        if a.status != "NO_SHOW" or a.appointment_date < cutoff_past:
            continue
        cid = str(a.contact_id)
        has_newer_rebook = any(
            other.id != a.id
            and other.appointment_date >= a.appointment_date
            and other.status in ("BOOKED", "CONFIRMED", "CHECKED_IN", "CALLED", "IN_CONSULTATION", "COMPLETED")
            for other in apts_by_contact.get(cid, [])
        )
        if has_newer_rebook:
            continue
        doc = docs.get(str(a.doctor_id))
        c = contacts_by_id.get(cid)
        slot_disp = a.slot_time.strftime("%I:%M %p").lstrip("0")
        day_lbl = "Today" if a.appointment_date == today else a.appointment_date.strftime("%d %b")
        items.append(
            _serialize_item(
                item_id=f"noshow:{a.id}",
                category="NO_SHOW",
                category_label="No-show recall",
                priority="high",
                title=f"Missed {day_lbl} {slot_disp} visit — call or message to reschedule",
                subtitle=f"{a.appointment_number} • {doc.name if doc else 'Doctor'}",
                due_date=a.appointment_date.isoformat(),
                due_label=f"Missed {day_lbl}",
                contact=c,
                apt=a,
            )
        )

    # 3) Upcoming Booked/Confirmed appointments due for WhatsApp 24h confirmation
    for a in all_apts:
        if a.status not in ("BOOKED", "CONFIRMED"):
            continue
        if a.appointment_date not in (today, tomorrow):
            continue
        if bool(a.reminder_24h_sent):
            continue
        doc = docs.get(str(a.doctor_id))
        c = contacts_by_id.get(str(a.contact_id))
        slot_disp = a.slot_time.strftime("%I:%M %p").lstrip("0")
        day_lbl = "Today" if a.appointment_date == today else "Tomorrow"
        items.append(
            _serialize_item(
                item_id=f"reminder:{a.id}",
                category="REMINDER",
                category_label="Reminder due",
                priority="normal",
                title=f"Confirm {day_lbl} {slot_disp} slot ({a.queue_token})",
                subtitle=f"{a.appointment_number} • {doc.name if doc else 'Doctor'}",
                due_date=a.appointment_date.isoformat(),
                due_label=f"{day_lbl} {slot_disp}",
                contact=c,
                apt=a,
            )
        )

    # 4) Failed WhatsApp Outbox alerts
    for ob in failed_outbox:
        d = _normalize_phone_digits(ob.recipient_phone)
        c = contacts_by_suffix.get(d[-10:]) if len(d) >= 7 else None
        msg_preview = ""
        if isinstance(ob.payload, dict):
            msg_preview = str(ob.payload.get("text") or "").strip()[:80]
        err_txt = str(ob.last_error or "Gateway dispatch failed")[:140]
        items.append(
            _serialize_item(
                item_id=f"outbox:{ob.id}",
                category="FAILED_ALERT",
                category_label="Alert failed",
                priority="high",
                title=f"WhatsApp alert failed: {err_txt}",
                subtitle=msg_preview or f"Message type: {ob.message_type}",
                due_date=ob.created_at.date().isoformat() if ob.created_at else today.isoformat(),
                due_label="Retry needed",
                contact=c,
                outbox=ob,
                error_detail=err_txt,
            )
        )

    return items


def _count_active_followups_for_badge(
    db: Session,
    tenant_uuid: uuid.UUID,
    now_local: datetime,
    branch_uuid: Optional[uuid.UUID] = None,
) -> int:
    try:
        items = _build_followup_items(db, tenant_uuid, now_local, branch_uuid)
        return sum(1 for x in items if x["status"] in ("PENDING", "CONTACTED"))
    except Exception:
        return 0


def _build_followup_kb_templates(
    db: Session,
    tenant: Optional[PlatformTenant],
    branch_id: Optional[str] = None,
) -> List[Dict[str, str]]:
    if not tenant:
        return []
    settings_dict = tenant.settings or {}
    arrival_min = int(settings_dict.get("arrival_minutes") or 15)
    cancel_hrs = int(settings_dict.get("cancellation_window_hours") or 2)

    branch = (
        db.query(ClinicBranch)
        .filter(ClinicBranch.tenant_id == tenant.id, ClinicBranch.status == "ACTIVE")
        .order_by(ClinicBranch.is_default.desc(), ClinicBranch.created_at.asc())
        .first()
    )
    if branch_id and branch_id not in ("all", "ALL"):
        try:
            b_hit = db.query(ClinicBranch).filter(
                ClinicBranch.tenant_id == tenant.id, ClinicBranch.id == uuid.UUID(str(branch_id))
            ).first()
            if b_hit:
                branch = b_hit
        except ValueError:
            pass

    branch_name = branch.name if branch else tenant.name
    hours_txt = branch.hours_label if branch else "9:00 AM - 8:00 PM"
    addr_txt = f" ({branch.address})" if (branch and branch.address) else ""

    templates = [
        {
            "id": "tpl-post-visit",
            "category": "TASK",
            "label": "Post-visit follow-up",
            "text": (
                f"Assalam-o-Alaikum from {branch_name}{addr_txt}. "
                f"This is a gentle reminder regarding your doctor-recommended follow-up visit. "
                f"Clinic hours are {hours_txt}. Reply with your preferred day to book a slot."
            ),
            "source": f"Tenant & Branch ({branch.code if branch else tenant.slug})",
        },
        {
            "id": "tpl-noshow",
            "category": "NO_SHOW",
            "label": "Missed visit reschedule",
            "text": (
                f"Assalam-o-Alaikum from {branch_name}. We missed you at your scheduled appointment today. "
                f"If you would like to reschedule ({hours_txt}), simply reply here with your preferred time."
            ),
            "source": "Clinic Reschedule Policy",
        },
        {
            "id": "tpl-reminder",
            "category": "REMINDER",
            "label": f"Confirm slot (arrive {arrival_min}m early)",
            "text": (
                f"Reminder from {branch_name}{addr_txt}: please arrive {arrival_min} minutes before your slot. "
                f"Notice period for rescheduling is {cancel_hrs} hours. Reply CONFIRM if attending."
            ),
            "source": "Clinic Policy Settings",
        },
    ]

    kb_docs = _load_active_kb_docs_for_tenant(db, tenant)
    for doc in kb_docs[:2]:
        lines = [ln.strip().lstrip("#*- ").strip() for ln in (doc.get("content") or "").splitlines() if ln.strip()]
        snippet = " ".join(lines)[:200].strip()
        if snippet:
            templates.append(
                {
                    "id": f"tpl-kb-{doc['id']}",
                    "category": "ALL",
                    "label": str(doc["title"])[:28],
                    "text": snippet,
                    "source": f"KB v{doc.get('version')} ({doc.get('doc_type')})",
                }
            )
    return templates


def list_followups_db(
    db: Session,
    tenant_id: str,
    branch_id: Optional[str] = None,
    filter_mode: str = "all",
    search: Optional[str] = None,
) -> Dict[str, Any]:
    """Returns real DB-backed Follow-ups, live category counts, and Knowledge Base outreach templates."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    tenant = db.query(PlatformTenant).filter(PlatformTenant.id == tenant_uuid).first()
    _, now_local = _get_tenant_timezone_and_now(db, tenant_id)
    branch_uuid = _resolve_branch_uuid_for_followups(db, tenant_uuid, branch_id)

    all_items = _build_followup_items(db, tenant_uuid, now_local, branch_uuid)
    search_q = (search or "").strip().lower()

    counts = {
        "all_open": 0,
        "tasks": 0,
        "no_shows": 0,
        "reminders": 0,
        "failed_alerts": 0,
        "completed": 0,
    }
    filtered: List[Dict[str, Any]] = []
    fm = (filter_mode or "all").strip().lower()

    for it in all_items:
        if search_q:
            hay = " ".join(
                [
                    str(it.get("patient_name") or ""),
                    str(it.get("patient_code") or ""),
                    str(it.get("masked_phone") or ""),
                    str(it.get("title") or ""),
                    str(it.get("subtitle") or ""),
                    str(it.get("queue_token") or ""),
                    str(it.get("appointment_number") or ""),
                    str(it.get("doctor_name") or ""),
                ]
            ).lower()
            if search_q not in hay:
                continue

        is_done = it["status"] in ("COMPLETED", "DISMISSED")
        if is_done:
            counts["completed"] += 1
        else:
            counts["all_open"] += 1
            if it["category"] == "TASK":
                counts["tasks"] += 1
            elif it["category"] == "NO_SHOW":
                counts["no_shows"] += 1
            elif it["category"] == "REMINDER":
                counts["reminders"] += 1
            elif it["category"] == "FAILED_ALERT":
                counts["failed_alerts"] += 1

        if fm == "completed":
            if not is_done:
                continue
        elif fm == "tasks":
            if is_done or it["category"] != "TASK":
                continue
        elif fm == "no_shows":
            if is_done or it["category"] != "NO_SHOW":
                continue
        elif fm == "reminders":
            if is_done or it["category"] != "REMINDER":
                continue
        elif fm == "failed":
            if is_done or it["category"] != "FAILED_ALERT":
                continue
        elif fm == "all":
            if is_done:
                continue

        filtered.append(it)

    filtered.sort(
        key=lambda x: (
            0 if x["priority"] == "high" else 1,
            0 if x["status"] == "PENDING" else 1,
            x.get("due_date") or "",
        )
    )

    return {
        "counts": counts,
        "items": filtered,
        "kb_templates": _build_followup_kb_templates(db, tenant, branch_id),
        "kb_policy": {
            "privacy_notice": "No clinical consultation notes shown here. Front-desk follow-up tasks & scheduling outreach only.",
        },
    }


def _resolve_followup_target(
    db: Session,
    tenant_uuid: uuid.UUID,
    item_id: str,
) -> tuple[Optional[PlatformContact], Optional[ClinicAppointment], Optional[Any]]:
    from app.models.communication import TenantOutboxMessage

    parts = str(item_id or "").split(":", 1)
    if len(parts) != 2:
        return None, None, None
    kind, raw_id = parts
    try:
        obj_uuid = uuid.UUID(raw_id)
    except ValueError:
        return None, None, None

    if kind in ("task", "noshow", "reminder"):
        apt = db.query(ClinicAppointment).filter(
            ClinicAppointment.tenant_id == tenant_uuid,
            ClinicAppointment.id == obj_uuid,
        ).first()
        if not apt:
            return None, None, None
        contact = db.query(PlatformContact).filter(
            PlatformContact.tenant_id == tenant_uuid,
            PlatformContact.id == apt.contact_id,
        ).first()
        return contact, apt, None

    if kind == "outbox":
        ob = db.query(TenantOutboxMessage).filter(
            TenantOutboxMessage.tenant_id == tenant_uuid,
            TenantOutboxMessage.id == obj_uuid,
        ).first()
        if not ob:
            return None, None, None
        digits = _normalize_phone_digits(ob.recipient_phone)
        contact = None
        if len(digits) >= 7:
            suf = digits[-10:]
            contact = db.query(PlatformContact).filter(
                PlatformContact.tenant_id == tenant_uuid,
                PlatformContact.customer_phone.ilike(f"%{suf}"),
            ).first()
        return contact, None, ob

    return None, None, None


def update_followup_status_db(
    db: Session,
    tenant_id: str,
    item_id: str,
    next_status: str,
    note: Optional[str] = None,
    staff_user_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Persists follow-up resolution state (PENDING, CONTACTED, COMPLETED, DISMISSED) and retries failed alerts."""
    from sqlalchemy.orm.attributes import flag_modified
    from app.models.communication import TenantAuditEvent

    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))

    norm_status = str(next_status or "").strip().upper()
    if norm_status not in ("PENDING", "CONTACTED", "COMPLETED", "DISMISSED"):
        return {"status": "ERROR", "message": "Invalid follow-up status"}

    contact, apt, ob = _resolve_followup_target(db, tenant_uuid, item_id)
    if not contact and not apt and not ob:
        return {"status": "ERROR", "message": "Follow-up item not found"}

    now_utc = datetime.now(timezone.utc)
    if ob and norm_status == "PENDING":
        ob.status = "PENDING"
        ob.next_retry_at = now_utc
        ob.updated_at = now_utc

    if contact:
        meta = dict(contact.metadata_ or {})
        res_map = dict(meta.get("followup_resolutions") or {})
        prev_entry = dict(res_map.get(item_id) or {})
        res_map[item_id] = {
            **prev_entry,
            "status": norm_status,
            "note": (note or "").strip() or prev_entry.get("note"),
            "updated_at": now_utc.isoformat(),
            "updated_by": staff_user_id or "reception",
        }
        meta["followup_resolutions"] = res_map
        contact.metadata_ = meta
        flag_modified(contact, "metadata_")
        contact.updated_at = now_utc

    db.add(
        TenantAuditEvent(
            tenant_id=tenant_uuid,
            actor_type="USER",
            actor_id=staff_user_id or "reception",
            action="OUTBOX_RETRY_QUEUED" if (ob and norm_status == "PENDING") else "FOLLOW_UP_STATUS_UPDATED",
            resource_type="FOLLOW_UP",
            resource_id=item_id,
            details={"status": norm_status, "note": note},
        )
    )
    db.commit()

    return {"status": "SUCCESS", "item_id": item_id, "followup_status": norm_status}


def send_followup_whatsapp_db(
    db: Session,
    tenant_id: str,
    item_id: str,
    message_text: str,
    staff_user_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Queues an audited front-desk follow-up WhatsApp message, respecting opt-out consent, and syncs /reception/inbox."""
    from sqlalchemy.orm.attributes import flag_modified
    from app.models.communication import (
        TenantAuditEvent,
        TenantConversation,
        TenantMessage,
        TenantOutboxMessage,
    )

    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    clean_msg = (message_text or "").strip()
    if len(clean_msg) < 2:
        return {"status": "ERROR", "message": "Message text is required."}

    contact, apt, ob = _resolve_followup_target(db, tenant_uuid, item_id)
    if not contact and not ob:
        return {"status": "ERROR", "message": "Follow-up patient record not found."}

    target_phone = contact.customer_phone if contact else (ob.recipient_phone if ob else "")
    if len(_normalize_phone_digits(target_phone)) < 7:
        return {"status": "ERROR", "message": "Patient does not have a valid WhatsApp number recorded."}

    meta = dict(contact.metadata_ or {}) if contact else {}
    if str(meta.get("whatsapp_consent") or "").upper() == "OPTED_OUT":
        return {
            "status": "ERROR",
            "message": "Patient has opted out of WhatsApp outreach. Use phone call or update consent first.",
        }

    conn = (
        db.query(ChannelConnection)
        .filter(ChannelConnection.tenant_id == tenant_uuid, ChannelConnection.status == "CONNECTED")
        .first()
    )
    if not conn:
        conn = db.query(ChannelConnection).filter(ChannelConnection.tenant_id == tenant_uuid).first()

    now_utc = datetime.now(timezone.utc)
    if conn:
        db.add(
            TenantOutboxMessage(
                tenant_id=tenant_uuid,
                channel_connection_id=conn.id,
                recipient_phone=target_phone,
                message_type="text",
                payload={"text": clean_msg},
                status="PENDING",
            )
        )

    conv_id_str = None
    if contact and conn:
        conv = (
            db.query(TenantConversation)
            .filter(
                TenantConversation.tenant_id == tenant_uuid,
                TenantConversation.contact_id == contact.id,
            )
            .order_by(TenantConversation.last_message_at.desc())
            .first()
        )
        if not conv:
            conv = TenantConversation(
                tenant_id=tenant_uuid,
                branch_id=apt.branch_id if apt else conn.branch_id,
                contact_id=contact.id,
                channel_connection_id=conn.id,
                session_key=f"desk-{contact.id}",
                status="ACTIVE",
                ai_paused=False,
            )
            db.add(conv)
            db.flush()
        db.add(
            TenantMessage(
                tenant_id=tenant_uuid,
                conversation_id=conv.id,
                sender_type="HUMAN_STAFF",
                message_type="text",
                content=clean_msg,
                delivery_status="SENT",
                metadata_={"staff_user_id": staff_user_id or "reception", "source": "follow_up_outreach"},
            )
        )
        conv.last_message_at = now_utc
        conv_id_str = str(conv.id)

    if apt and item_id.startswith("reminder:"):
        apt.reminder_24h_sent = True
        apt.reminder_24h_sent_at = now_utc
        apt.updated_at = now_utc

    if contact:
        res_map = dict(meta.get("followup_resolutions") or {})
        prev_entry = dict(res_map.get(item_id) or {})
        res_map[item_id] = {
            **prev_entry,
            "status": "CONTACTED",
            "last_outreach_at": now_utc.isoformat(),
            "updated_at": now_utc.isoformat(),
            "updated_by": staff_user_id or "reception",
        }
        meta["followup_resolutions"] = res_map
        contact.metadata_ = meta
        flag_modified(contact, "metadata_")
        contact.updated_at = now_utc

    db.add(
        TenantAuditEvent(
            tenant_id=tenant_uuid,
            actor_type="USER",
            actor_id=staff_user_id or "reception",
            action="FOLLOW_UP_OUTREACH_SENT",
            resource_type="FOLLOW_UP",
            resource_id=item_id,
            details={"masked_phone": _mask_phone_display(target_phone), "text_length": len(clean_msg)},
        )
    )
    db.commit()

    return {
        "status": "SUCCESS",
        "item_id": item_id,
        "followup_status": "CONTACTED",
        "conversation_id": conv_id_str,
        "outbox_enqueued": bool(conn),
    }


def create_followup_task_for_contact_db(
    db: Session,
    tenant_id: str,
    contact_id: str,
    task: str,
    appointment_id: Optional[str] = None,
    staff_user_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Attaches a non-clinical front-desk follow-up task onto a patient's appointment."""
    from sqlalchemy.orm.attributes import flag_modified
    from app.models.communication import TenantAuditEvent

    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    clean_task = (task or "").strip()
    if len(clean_task) < 2:
        return {"status": "ERROR", "message": "Follow-up task description is required."}

    try:
        c_uuid = uuid.UUID(str(contact_id))
    except ValueError:
        return {"status": "ERROR", "message": "Invalid patient ID."}

    contact = db.query(PlatformContact).filter(
        PlatformContact.tenant_id == tenant_uuid,
        PlatformContact.id == c_uuid,
    ).first()
    if not contact:
        return {"status": "ERROR", "message": "Patient not found."}

    apt = None
    if appointment_id:
        try:
            apt_uuid = uuid.UUID(str(appointment_id))
            apt = db.query(ClinicAppointment).filter(
                ClinicAppointment.tenant_id == tenant_uuid,
                ClinicAppointment.id == apt_uuid,
            ).first()
        except ValueError:
            apt = None

    if not apt:
        apt = (
            db.query(ClinicAppointment)
            .filter(
                ClinicAppointment.tenant_id == tenant_uuid,
                ClinicAppointment.contact_id == c_uuid,
            )
            .order_by(ClinicAppointment.appointment_date.desc(), ClinicAppointment.created_at.desc())
            .first()
        )

    if not apt:
        return {
            "status": "ERROR",
            "message": "Patient has no prior or upcoming appointment to attach a follow-up task to.",
        }

    apt.follow_up_task = clean_task[:250]
    apt.updated_at = datetime.now(timezone.utc)

    # Clear any old resolution for this appointment so it appears pending again
    item_key = f"task:{apt.id}"
    meta = dict(contact.metadata_ or {})
    res_map = dict(meta.get("followup_resolutions") or {})
    if item_key in res_map:
        res_map.pop(item_key, None)
        meta["followup_resolutions"] = res_map
        contact.metadata_ = meta
        flag_modified(contact, "metadata_")

    db.add(
        TenantAuditEvent(
            tenant_id=tenant_uuid,
            actor_type="USER",
            actor_id=staff_user_id or "reception",
            action="FOLLOW_UP_TASK_ASSIGNED",
            resource_type="clinic_appointment",
            resource_id=str(apt.id),
            details={"follow_up_task": apt.follow_up_task, "queue_token": apt.queue_token},
        )
    )
    db.commit()

    return {
        "status": "SUCCESS",
        "item_id": item_key,
        "appointment_id": str(apt.id),
        "follow_up_task": apt.follow_up_task,
    }


def _resolve_clinic_whatsapp_channel(
    db: Session,
    tenant_id: Optional[str] = None,
    branch_id: Optional[str] = None,
) -> tuple[Optional[PlatformTenant], Optional[ClinicBranch], Optional[ChannelConnection]]:
    tenant_query = db.query(PlatformTenant)
    tenant = (
        tenant_query.filter(PlatformTenant.id == uuid.UUID(str(tenant_id))).first()
        if tenant_id
        else tenant_query.first()
    )
    if not tenant:
        return None, None, None

    branch = None
    if branch_id:
        branch = (
            db.query(ClinicBranch)
            .filter(
                ClinicBranch.id == uuid.UUID(str(branch_id)),
                ClinicBranch.tenant_id == tenant.id,
            )
            .first()
        )
    if not branch:
        branch = (
            db.query(ClinicBranch)
            .filter(ClinicBranch.tenant_id == tenant.id)
            .order_by(ClinicBranch.is_default.desc(), ClinicBranch.created_at.asc())
            .first()
        )

    from sqlalchemy import case

    priority_order = case((ChannelConnection.phone_number_id == "alpha-clinic", 0), else_=1)
    conn = None
    if branch:
        conn = (
            db.query(ChannelConnection)
            .filter(
                ChannelConnection.tenant_id == tenant.id,
                ChannelConnection.branch_id == branch.id,
                ChannelConnection.channel_type == "EVOLUTION_GO",
            )
            .order_by(priority_order, ChannelConnection.created_at.desc())
            .first()
        )
    if not conn:
        conn = (
            db.query(ChannelConnection)
            .filter(
                ChannelConnection.tenant_id == tenant.id,
                ChannelConnection.channel_type == "EVOLUTION_GO",
            )
            .order_by(priority_order, ChannelConnection.created_at.desc())
            .first()
        )
    return tenant, branch, conn


def _sanitize_gateway_url(gateway_url: Optional[str]) -> Optional[str]:
    if not gateway_url or not str(gateway_url).strip():
        return None
    raw = str(gateway_url).strip().rstrip("/")
    from urllib.parse import urlparse

    parsed = urlparse(raw)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("INVALID_GATEWAY_URL")
    return f"{parsed.scheme}://{parsed.netloc}"


def get_whatsapp_channel_status_db(
    db: Session,
    tenant_id: Optional[str] = None,
    branch_id: Optional[str] = None,
    gateway_url: Optional[str] = None,
) -> dict[str, Any]:
    from app.adapters.evolution import EvolutionGoAdapter
    from app.core.config import settings

    tenant, branch, conn = _resolve_clinic_whatsapp_channel(
        db, tenant_id=tenant_id, branch_id=branch_id
    )
    if not tenant:
        raise ValueError("TENANT_NOT_FOUND")
    if not conn:
        return {
            "found": False,
            "instance_name": None,
            "db_status": "UNLINKED",
            "phone": None,
            "masked_phone": None,
            "gateway_url": _sanitize_gateway_url(gateway_url) or settings.EVOLUTION_API_URL,
            "online": False,
            "connected": False,
            "logged_in": False,
            "jid": None,
            "disconnect_reason": "Channel not linked",
            "webhook": None,
        }

    resolved_gateway = _sanitize_gateway_url(gateway_url) or settings.EVOLUTION_API_URL
    adapter = EvolutionGoAdapter(
        instance_name=conn.phone_number_id,
        api_url=resolved_gateway,
    )
    overview = adapter.get_instance_overview()
    status_info = adapter.get_connection_status()

    online = bool(overview.get("online") or status_info.get("online"))
    connected = bool(
        status_info.get("connected")
        or overview.get("connected")
        or status_info.get("logged_in")
    )
    logged_in = bool(status_info.get("logged_in"))

    if online:
        new_db_status = (
            "CONNECTED"
            if connected
            else ("PENDING_ONBOARDING" if conn.status == "PENDING_ONBOARDING" else "DISCONNECTED")
        )
        if conn.status != new_db_status:
            conn.status = new_db_status
            db.commit()
            db.refresh(conn)

    raw_phone = conn.display_phone_number or ""
    return {
        "found": True,
        "branch_id": str(branch.id) if branch else None,
        "branch_name": branch.name if branch else None,
        "channel_id": str(conn.id),
        "instance_name": conn.phone_number_id,
        "db_status": conn.status,
        "phone": raw_phone,
        "masked_phone": _mask_phone_display(raw_phone),
        "gateway_url": resolved_gateway,
        "online": online,
        "connected": connected,
        "logged_in": logged_in,
        "jid": overview.get("jid") or None,
        "disconnect_reason": overview.get("disconnect_reason")
        or status_info.get("error")
        or overview.get("error")
        or "",
        "webhook": overview.get("webhook") or None,
    }


def request_whatsapp_pairing_code_db(
    db: Session,
    tenant_id: Optional[str] = None,
    branch_id: Optional[str] = None,
    phone_number: Optional[str] = None,
    gateway_url: Optional[str] = None,
    reset_stale_session: bool = False,
    staff_user_id: Optional[str] = None,
) -> dict[str, Any]:
    from app.adapters.evolution import EvolutionGoAdapter
    from app.core.config import settings
    from app.models.communication import TenantAuditEvent

    tenant, branch, conn = _resolve_clinic_whatsapp_channel(
        db, tenant_id=tenant_id, branch_id=branch_id
    )
    if not tenant:
        raise ValueError("TENANT_NOT_FOUND")
    if not conn or not conn.phone_number_id:
        raise ValueError("WHATSAPP_CHANNEL_NOT_FOUND")

    target_phone_raw = (phone_number or conn.display_phone_number or "").strip()
    target_digits = _normalize_phone_digits(target_phone_raw)
    if len(target_digits) < 8:
        raise ValueError("INVALID_WHATSAPP_PHONE")

    resolved_gateway = _sanitize_gateway_url(gateway_url) or settings.EVOLUTION_API_URL
    adapter = EvolutionGoAdapter(
        instance_name=conn.phone_number_id,
        api_url=resolved_gateway,
    )
    result = adapter.request_pairing_code(
        phone_number=target_digits,
        subscribe=["MESSAGE"],
        reset_stale_session=bool(reset_stale_session),
    )

    if result.get("already_connected"):
        if conn.status != "CONNECTED":
            conn.status = "CONNECTED"
            db.commit()
        return {
            "success": True,
            "already_connected": True,
            "connected": True,
            "instance_name": conn.phone_number_id,
            "phone": f"+{target_digits}",
            "masked_phone": _mask_phone_display(target_digits),
            "pairing_code": None,
            "gateway_url": resolved_gateway,
            "db_status": conn.status,
            "status_changed": False,
        }

    if not result.get("success") or not result.get("pairing_code"):
        raise ValueError(result.get("error") or "PAIRING_CODE_FAILED")

    previous_status = conn.status
    conn.status = "PENDING_ONBOARDING"
    if phone_number and target_digits:
        formatted_phone = f"+{target_digits}"
        if conn.display_phone_number != formatted_phone:
            conn.display_phone_number = formatted_phone

    audit = TenantAuditEvent(
        tenant_id=tenant.id,
        actor_type="STAFF" if staff_user_id else "SYSTEM",
        actor_id=str(staff_user_id) if staff_user_id else "reception_desk",
        action="WHATSAPP_PAIRING_CODE_REQUESTED",
        resource_type="channel_connection",
        resource_id=str(conn.id),
        details={
            "instance_name": conn.phone_number_id,
            "masked_phone": _mask_phone_display(target_digits),
            "reset_stale_session": bool(reset_stale_session),
            "gateway_url": resolved_gateway,
        },
    )
    db.add(audit)
    db.commit()

    return {
        "success": True,
        "already_connected": False,
        "connected": False,
        "instance_name": conn.phone_number_id,
        "phone": f"+{target_digits}",
        "masked_phone": _mask_phone_display(target_digits),
        "pairing_code": result["pairing_code"],
        "gateway_url": resolved_gateway,
        "db_status": conn.status,
        "status_changed": previous_status != conn.status,
    }


def _get_doctors_late_state_map(
    db: Session,
    tenant_uuid: uuid.UUID,
    now_local: datetime,
) -> Dict[str, Dict[str, Any]]:
    """
    Loads today's running-late state per doctor from tenant_audit_events (DOCTOR_LATE_UPDATED),
    with optional fallback to clinic_doctors.is_late if that column exists. Works without
    requiring DDL ownership on clinic_doctors.
    """
    from app.models.communication import TenantAuditEvent

    local_midnight = now_local.replace(hour=0, minute=0, second=0, microsecond=0)
    if local_midnight.tzinfo is not None:
        midnight_utc = local_midnight.astimezone(timezone.utc)
    else:
        midnight_utc = local_midnight.replace(tzinfo=timezone.utc)

    late_map: Dict[str, Dict[str, Any]] = {}
    events = (
        db.query(TenantAuditEvent)
        .filter(
            TenantAuditEvent.tenant_id == tenant_uuid,
            TenantAuditEvent.action == "DOCTOR_LATE_UPDATED",
            TenantAuditEvent.resource_type == "clinic_doctor",
            TenantAuditEvent.created_at >= midnight_utc,
        )
        .order_by(TenantAuditEvent.created_at.desc())
        .all()
    )
    for ev in events:
        doc_key = str(ev.resource_id or "")
        if not doc_key or doc_key in late_map:
            continue
        det = ev.details or {}
        late_map[doc_key] = {
            "is_late": bool(det.get("is_late", False)),
            "late_minutes": int(det.get("late_minutes") or 0),
            "late_reason": det.get("reason"),
        }
    return late_map


def _count_schedule_slots_in_hour(sched: ClinicDoctorSchedule, target_date: date, hour: int) -> int:
    """Counts discrete slot start times falling within [hour:00, hour+1:00) for one schedule block."""
    step_min = max(5, int(sched.slot_duration_minutes or 15))
    cap = max(1, int(sched.max_patients_per_session or 40))
    cur_dt = datetime.combine(target_date, sched.start_time)
    end_dt = datetime.combine(target_date, sched.end_time)
    generated = 0
    in_hour = 0
    while cur_dt < end_dt and generated < cap:
        if cur_dt.hour == hour:
            in_hour += 1
        generated += 1
        cur_dt += timedelta(minutes=step_min)
    return in_hour


def get_doctors_availability_db(
    db: Session,
    tenant_id: str,
    branch_id: Optional[str] = None,
    doctor_id: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Milestone 8: Returns live DB doctor duty cards, remaining free slots, next free time,
    Mon-Sun hourly weekly availability matrix, and Knowledge Base timing/directory grounding.
    Zero hallucinated or static dummy metrics.
    """
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    _, now_local = _get_tenant_timezone_and_now(db, tenant_id)
    today = now_local.date()
    week_start = today - timedelta(days=today.weekday())
    week_end = week_start + timedelta(days=6)

    tenant = db.query(PlatformTenant).filter(PlatformTenant.id == tenant_uuid).first()
    branch_uuid = _safe_parse_uuid(branch_id) if branch_id and branch_id not in ("all", "ALL") else None

    branch = None
    if branch_uuid:
        branch = (
            db.query(ClinicBranch)
            .filter(ClinicBranch.tenant_id == tenant_uuid, ClinicBranch.id == branch_uuid)
            .first()
        )
    if not branch:
        branch = (
            db.query(ClinicBranch)
            .filter(ClinicBranch.tenant_id == tenant_uuid)
            .order_by(ClinicBranch.is_default.desc(), ClinicBranch.created_at.asc())
            .first()
        )
    branches_by_id = {
        str(b.id): b
        for b in db.query(ClinicBranch).filter(ClinicBranch.tenant_id == tenant_uuid).all()
    }

    doc_q = db.query(ClinicDoctor).filter(
        ClinicDoctor.tenant_id == tenant_uuid,
        ClinicDoctor.is_active == True,
    )
    if branch_uuid:
        doc_q = doc_q.filter((ClinicDoctor.branch_id == branch_uuid) | (ClinicDoctor.branch_id.is_(None)))
    doctors = doc_q.order_by(ClinicDoctor.name.asc()).all()
    doctor_ids = [d.id for d in doctors]

    scheds = (
        db.query(ClinicDoctorSchedule)
        .filter(
            ClinicDoctorSchedule.tenant_id == tenant_uuid,
            ClinicDoctorSchedule.is_active == True,
            ClinicDoctorSchedule.doctor_id.in_(doctor_ids) if doctor_ids else text("1=0"),
        )
        .order_by(ClinicDoctorSchedule.start_time.asc())
        .all()
    )

    week_apts = (
        db.query(ClinicAppointment)
        .filter(
            ClinicAppointment.tenant_id == tenant_uuid,
            ClinicAppointment.appointment_date >= week_start,
            ClinicAppointment.appointment_date <= week_end,
            ClinicAppointment.status.notin_(["CANCELLED", "NO_SHOW"]),
            ClinicAppointment.doctor_id.in_(doctor_ids) if doctor_ids else text("1=0"),
        )
        .all()
    )

    today_queues = {
        str(q.doctor_id): q
        for q in db.query(ClinicLiveQueue)
        .filter(
            ClinicLiveQueue.tenant_id == tenant_uuid,
            ClinicLiveQueue.queue_date == today,
        )
        .all()
    }

    day_names_ordered = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
    day_abbr = {"Monday": "Mon", "Tuesday": "Tue", "Wednesday": "Wed", "Thursday": "Thu", "Friday": "Fri", "Saturday": "Sat", "Sunday": "Sun"}
    today_weekday = today.strftime("%A").lower()
    late_map = _get_doctors_late_state_map(db, tenant_uuid, now_local)
    kb_docs = _load_active_kb_docs_for_tenant(db, tenant)

    doctor_cards: List[Dict[str, Any]] = []
    for d in doctors:
        d_scheds = [s for s in scheds if s.doctor_id == d.id]
        d_today_apts = [a for a in week_apts if a.doctor_id == d.id and a.appointment_date == today]
        open_slots_today, d_today_scheds = _compute_slots_for_day(
            db, tenant_uuid, d.id, d_scheds, today, now_local
        )

        d_consult = next((a for a in d_today_apts if a.status == "IN_CONSULTATION"), None)
        d_called = next((a for a in d_today_apts if a.status == "CALLED"), None)
        waiting_today = sum(1 for a in d_today_apts if a.status in ("CHECKED_IN", "CALLED"))
        booked_today = len(d_today_apts)
        completed_today = sum(1 for a in d_today_apts if a.status == "COMPLETED")
        is_on_break = bool(getattr(d, "is_on_break", False))
        l_state = late_map.get(str(d.id), {})
        is_late = bool(l_state.get("is_late", False))
        late_minutes = int(l_state.get("late_minutes", 0) or 0)
        late_reason = l_state.get("late_reason")

        if is_on_break:
            duty_status = "BREAK"
            duty_label = f"Break ({d.break_reason})" if d.break_reason else "On break"
        elif d_consult:
            duty_status = "IN_CONSULTATION"
            duty_label = "In consultation"
        elif is_late:
            duty_status = "LATE"
            duty_label = f"Late +{late_minutes} min" if late_minutes > 0 else "Running late"
        elif d_today_scheds or d_today_apts:
            duty_status = "AVAILABLE"
            duty_label = "Available"
        else:
            duty_status = "OFF_TODAY"
            duty_label = "Off today"

        sched_win = "Off today"
        if d_today_scheds:
            first_start = min(s.start_time for s in d_today_scheds)
            last_end = max(s.end_time for s in d_today_scheds)
            sched_win = f"{first_start.strftime('%I:%M %p')} - {last_end.strftime('%I:%M %p')}"

        weekly_days: List[Dict[str, Any]] = []
        seen_day_order = {dn.lower(): idx for idx, dn in enumerate(day_names_ordered)}
        for s in sorted(d_scheds, key=lambda x: (seen_day_order.get((x.day_of_week or "").strip().lower(), 99), x.start_time)):
            dn = (s.day_of_week or "").strip().capitalize()
            weekly_days.append(
                {
                    "day": dn,
                    "day_short": day_abbr.get(dn, dn[:3]),
                    "window": f"{s.start_time.strftime('%I:%M %p')} - {s.end_time.strftime('%I:%M %p')}",
                    "slot_minutes": int(s.slot_duration_minutes or 15),
                }
            )

        next_future_day_short = None
        next_future_slot = None
        if not open_slots_today and d_scheds:
            for offset in range(1, 8):
                fut_date = today + timedelta(days=offset)
                fut_slots, _ = _compute_slots_for_day(
                    db, tenant_uuid, d.id, d_scheds, fut_date, now_local
                )
                if fut_slots:
                    next_future_day_short = fut_date.strftime("%a")
                    next_future_slot = fut_slots[0]
                    break

        doc_branch = branches_by_id.get(str(d.branch_id)) if d.branch_id else branch
        q_row = today_queues.get(str(d.id))
        doc_name_low = (d.name or "").strip().lower()
        doc_spec_low = (d.specialty or "").strip().lower()
        matched_kb = [
            {"id": kd["id"], "title": kd["title"], "doc_type": kd["doc_type"]}
            for kd in kb_docs
            if (doc_name_low and doc_name_low in f"{kd['title']} {kd['content']}".lower())
            or (doc_spec_low and doc_spec_low in f"{kd['title']} {kd['content']}".lower())
        ]
        doctor_cards.append(
            {
                "id": str(d.id),
                "name": d.name,
                "specialty": d.specialty,
                "qualification": d.qualification or "",
                "room_number": d.room_number or "",
                "fee_pkr": float(d.fee_pkr or 0),
                "branch_id": str(d.branch_id) if d.branch_id else (str(branch.id) if branch else None),
                "branch_code": doc_branch.code if doc_branch else "",
                "branch_color": doc_branch.color_hex if doc_branch else "#34D399",
                "duty_status": duty_status,
                "duty_label": duty_label,
                "is_on_break": is_on_break,
                "break_reason": getattr(d, "break_reason", None),
                "is_late": is_late,
                "late_minutes": late_minutes,
                "late_reason": late_reason,
                "walk_ins_paused": bool(getattr(d, "walk_ins_paused", False)),
                "booked_today": booked_today,
                "free_remaining": 0 if is_on_break else len(open_slots_today),
                "open_slots_unpaused": len(open_slots_today),
                "next_free_slot": None if is_on_break else (open_slots_today[0] if open_slots_today else None),
                "next_scheduled_day": next_future_day_short,
                "next_scheduled_slot": next_future_slot,
                "waiting_today": waiting_today,
                "completed_today": completed_today,
                "active_token": (d_consult or d_called).queue_token if (d_consult or d_called) else (q_row.current_serving_token if q_row else None),
                "schedule_window": sched_win,
                "scheduled_today": bool(d_today_scheds),
                "weekly_days": weekly_days,
                "kb_grounded": len(matched_kb) > 0,
                "kb_matched_docs": matched_kb,
            }
        )

    # Filter doctors for weekly heatmap if doctor_id query filter is provided
    filter_doc_uuid = _safe_parse_uuid(doctor_id) if doctor_id else None
    matrix_doctors = [d for d in doctors if not filter_doc_uuid or d.id == filter_doc_uuid]
    matrix_doc_ids = {d.id for d in matrix_doctors}
    matrix_doc_by_id = {d.id: d for d in matrix_doctors}

    # Contiguous dynamic hour rows derived from ALL active schedules & week bookings
    hours_set = set()
    for s in scheds:
        start_h = s.start_time.hour
        end_h = s.end_time.hour if s.end_time.minute > 0 else max(s.start_time.hour, s.end_time.hour - 1)
        for h in range(start_h, end_h + 1):
            hours_set.add(h)
    for a in week_apts:
        if a.slot_time:
            hours_set.add(a.slot_time.hour)
    sorted_hours = list(range(min(hours_set), max(hours_set) + 1)) if hours_set else []

    columns = []
    for idx, dn in enumerate(day_names_ordered):
        col_date = week_start + timedelta(days=idx)
        columns.append(
            {
                "day_index": idx,
                "day_name": dn,
                "day_short": day_abbr[dn],
                "date": col_date.isoformat(),
                "date_label": col_date.strftime("%d %b"),
                "is_today": col_date == today,
            }
        )

    rows = []
    for hour in sorted_hours:
        hour_label = datetime.combine(today, time(hour=hour, minute=0)).strftime("%I %p").lstrip("0")
        cells = []
        for col in columns:
            col_date = date.fromisoformat(col["date"])
            dn_lower = col["day_name"].lower()
            matching_scheds = [
                s
                for s in scheds
                if s.doctor_id in matrix_doc_ids
                and (s.day_of_week or "").strip().lower() == dn_lower
                and _count_schedule_slots_in_hour(s, col_date, hour) > 0
            ]
            col_hour_apts = [
                a
                for a in week_apts
                if a.doctor_id in matrix_doc_ids
                and a.appointment_date == col_date
                and a.slot_time
                and a.slot_time.hour == hour
            ]

            doc_breakdown = []
            total_capacity = 0
            all_on_break_today = col["is_today"] and len(matching_scheds) > 0
            seen_docs_in_cell = set()
            for s in matching_scheds:
                cap_h = _count_schedule_slots_in_hour(s, col_date, hour)
                total_capacity += cap_h
                doc_obj = matrix_doc_by_id.get(s.doctor_id)
                if not doc_obj:
                    continue
                if not bool(getattr(doc_obj, "is_on_break", False)):
                    all_on_break_today = False
                if doc_obj.id not in seen_docs_in_cell:
                    seen_docs_in_cell.add(doc_obj.id)
                    doc_l_state = late_map.get(str(doc_obj.id), {})
                    doc_booked = sum(1 for a in col_hour_apts if a.doctor_id == doc_obj.id)
                    doc_breakdown.append(
                        {
                            "doctor_id": str(doc_obj.id),
                            "doctor_name": doc_obj.name,
                            "specialty": doc_obj.specialty,
                            "room_number": doc_obj.room_number or "Cabin",
                            "booked_count": doc_booked,
                            "capacity_slots": cap_h,
                            "is_on_break": bool(getattr(doc_obj, "is_on_break", False)) if col["is_today"] else False,
                            "is_late": bool(doc_l_state.get("is_late", False)) if col["is_today"] else False,
                            "late_minutes": int(doc_l_state.get("late_minutes", 0) or 0) if col["is_today"] else 0,
                        }
                    )

            booked_count = len(col_hour_apts)
            outside_schedule = total_capacity == 0 and booked_count > 0
            if total_capacity == 0 and booked_count == 0:
                load_level = "OFF"
                cell_label = "Off"
            elif outside_schedule:
                load_level = "BUSY"
                cell_label = "Walk-in"
            elif all_on_break_today:
                load_level = "BREAK"
                cell_label = "Break"
            else:
                pct = booked_count / max(1, total_capacity)
                if pct >= 0.75:
                    load_level = "BOOKED"
                    cell_label = "Booked"
                elif pct >= 0.35 or (booked_count >= 1 and total_capacity <= 2):
                    load_level = "BUSY"
                    cell_label = "Busy"
                else:
                    load_level = "LIGHT"
                    cell_label = "Light"

            cells.append(
                {
                    "day_short": col["day_short"],
                    "day_name": col["day_name"],
                    "date": col["date"],
                    "hour": hour,
                    "hour_label": hour_label,
                    "load_level": load_level,
                    "label": cell_label,
                    "booked_count": booked_count,
                    "capacity_slots": total_capacity,
                    "outside_schedule": outside_schedule,
                    "doctors": doc_breakdown,
                }
            )
        rows.append({"hour": hour, "hour_label": hour_label, "cells": cells})

    t_settings = (tenant.settings or {}) if tenant else {}
    active_on_duty_count = sum(
        1 for dc in doctor_cards if dc["duty_status"] in ("AVAILABLE", "IN_CONSULTATION", "LATE")
    )

    return {
        "date": today.isoformat(),
        "date_label": now_local.strftime("%a, %d %b %Y"),
        "week_range_label": f"{week_start.strftime('%d %b')} - {week_end.strftime('%d %b %Y')}",
        "branch": {
            "id": str(branch.id) if branch else None,
            "name": branch.name if branch else (tenant.name if tenant else ""),
            "code": branch.code if branch else "",
            "hours_label": branch.hours_label if branch else "",
        },
        "active_on_duty_count": active_on_duty_count,
        "total_doctors_count": len(doctor_cards),
        "doctors": doctor_cards,
        "weekly_matrix": {
            "filter_doctor_id": str(filter_doc_uuid) if filter_doc_uuid else None,
            "columns": columns,
            "rows": rows,
        },
        "kb_policy": {
            "arrival_minutes": int(t_settings.get("arrival_minutes") or 15),
            "cancellation_window_hours": int(t_settings.get("cancellation_window_hours") or 2),
            "documents": [
                {"id": kd["id"], "title": kd["title"], "doc_type": kd["doc_type"], "content": kd["content"]}
                for kd in kb_docs
            ],
        },
    }


def flag_doctor_late_db(
    db: Session,
    tenant_id: str,
    doctor_id: str,
    is_late: bool = True,
    delay_minutes: int = 15,
    reason: Optional[str] = None,
    notify_patients: bool = False,
    staff_user_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Reception Desk: Flags or clears a doctor's running-late state with optional WhatsApp alert & audit trail."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))

    doc_uuid = _safe_parse_uuid(doctor_id)
    if not doc_uuid:
        raise ValueError("INVALID_DOCTOR_ID")
    doctor = (
        db.query(ClinicDoctor)
        .filter(ClinicDoctor.tenant_id == tenant_uuid, ClinicDoctor.id == doc_uuid)
        .first()
    )
    if not doctor:
        raise ValueError("DOCTOR_NOT_FOUND")

    clean_mins = max(5, min(180, int(delay_minutes or 15))) if is_late else 0
    clean_reason = (reason or "").strip()[:250] or ("Running late" if is_late else None)

    now_utc = datetime.now(timezone.utc)
    doctor.updated_at = now_utc
    try:
        has_late_col = db.execute(
            text(
                "SELECT 1 FROM information_schema.columns "
                "WHERE table_name = 'clinic_doctors' AND column_name = 'is_late'"
            )
        ).first()
        if has_late_col:
            db.execute(
                text(
                    "UPDATE clinic_doctors "
                    "SET is_late = :is_late, late_minutes = :late_minutes, "
                    "late_reason = :late_reason, late_marked_at = :late_marked_at "
                    "WHERE tenant_id = :tid AND id = :did"
                ),
                {
                    "is_late": bool(is_late),
                    "late_minutes": clean_mins,
                    "late_reason": clean_reason if is_late else None,
                    "late_marked_at": now_utc if is_late else None,
                    "tid": tenant_uuid,
                    "did": doctor.id,
                },
            )
    except Exception:
        pass

    notified_count = 0
    if is_late and notify_patients:
        _, now_local = _get_tenant_timezone_and_now(db, tenant_id)
        today = now_local.date()
        active_apts = (
            db.query(ClinicAppointment, PlatformContact)
            .join(
                PlatformContact,
                (ClinicAppointment.tenant_id == PlatformContact.tenant_id)
                & (ClinicAppointment.contact_id == PlatformContact.id),
            )
            .filter(
                ClinicAppointment.tenant_id == tenant_uuid,
                ClinicAppointment.doctor_id == doctor.id,
                ClinicAppointment.appointment_date == today,
                ClinicAppointment.status.in_(["BOOKED", "CONFIRMED", "CHECKED_IN"]),
            )
            .all()
        )
        from sqlalchemy import case
        from app.models.tenant import ChannelConnection
        from app.models.communication import TenantOutboxMessage

        priority_order = case((ChannelConnection.phone_number_id == "alpha-clinic", 0), else_=1)
        conn = (
            db.query(ChannelConnection)
            .filter(
                ChannelConnection.tenant_id == tenant_uuid,
                ChannelConnection.status == "CONNECTED",
            )
            .order_by(priority_order, ChannelConnection.created_at.asc())
            .first()
        )
        if conn:
            for apt, contact in active_apts:
                if (getattr(contact, "consent_status", "OPTED_IN") or "OPTED_IN") == "OPTED_OUT":
                    continue
                p_name = (contact.full_name or contact.push_name or "Patient").strip()
                msg_text = (
                    f"Assalam-o-Alaikum *{p_name}*,\n"
                    f"*{doctor.name}* is experiencing a delay of approximately *{clean_mins} minutes* ({clean_reason}).\n"
                    f"Your Token Number is *{apt.queue_token}*. Thank you for your patience."
                )
                outbox = TenantOutboxMessage(
                    tenant_id=tenant_uuid,
                    channel_connection_id=conn.id,
                    recipient_phone=contact.customer_phone,
                    message_type="text",
                    payload={"text": msg_text, "delay_alert": True, "doctor_id": str(doctor.id)},
                    status="PENDING",
                )
                db.add(outbox)
                notified_count += 1

    from app.models.communication import TenantAuditEvent
    audit = TenantAuditEvent(
        tenant_id=tenant_uuid,
        actor_type="STAFF" if staff_user_id else "SYSTEM",
        actor_id=str(staff_user_id) if staff_user_id else "reception_desk",
        action="DOCTOR_LATE_UPDATED",
        resource_type="clinic_doctor",
        resource_id=str(doctor.id),
        details={
            "doctor_name": doctor.name,
            "is_late": bool(is_late),
            "late_minutes": clean_mins,
            "reason": clean_reason,
            "notify_patients": bool(notify_patients),
            "patients_notified_count": notified_count,
        },
    )
    db.add(audit)
    db.commit()

    return {
        "status": "SUCCESS",
        "doctor_id": str(doctor.id),
        "doctor_name": doctor.name,
        "is_late": bool(is_late),
        "late_minutes": clean_mins,
        "late_reason": clean_reason if is_late else None,
        "patients_notified_count": notified_count,
    }


# ---------------------------------------------------------------------------
# MILESTONE 9: Dynamic Services, Tariffs & KB Fee Sync (/reception/services)
# ---------------------------------------------------------------------------

VALID_SERVICE_CATEGORIES = ("Consultations", "Diagnostics", "Procedures", "Follow-ups")
VALID_WHATSAPP_BOOKING_MODES = ("ENABLED", "REQUIRES_SLOT", "WALK_IN_ONLY", "PAUSED", "UNPRICED")


def _has_clinic_services_table(db: Session) -> bool:
    try:
        res = db.execute(
            text(
                "SELECT EXISTS ("
                "SELECT 1 FROM information_schema.tables "
                "WHERE table_schema = 'public' AND table_name = 'clinic_services'"
                ")"
            )
        ).scalar()
        return bool(res)
    except Exception:
        return False


def _slugify_key(raw: str) -> str:
    cleaned = re.sub(r"[^a-z0-9]+", "-", (raw or "").strip().lower()).strip("-")
    return cleaned or "service"


def _extract_kb_payment_methods(kb_docs: List[Dict[str, Any]], t_settings: Dict[str, Any]) -> List[str]:
    configured = t_settings.get("accepted_payment_methods")
    if isinstance(configured, list) and configured:
        return [str(m).strip() for m in configured if str(m).strip()]

    candidates = ["Cash", "Debit/Credit Card", "Credit/Debit Card", "JazzCash", "EasyPaisa", "Bank Transfer"]
    joined = "\n".join(f"{d.get('title', '')} {d.get('content', '')}" for d in kb_docs)
    found: List[str] = []
    joined_low = joined.lower()
    for method in candidates:
        if method.lower() in joined_low and method not in found:
            found.append(method)
    return found


def _extract_kb_diagnostic_items(kb_docs: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Extracts lab/diagnostic tests and preparation notes strictly from tenant KB docs without inventing fees."""
    discovered: List[Dict[str, Any]] = []
    seen_names: set[str] = set()

    for doc in kb_docs:
        doc_id = doc.get("id")
        doc_title = str(doc.get("title") or "KB Document")
        content = str(doc.get("content") or "")
        if not content:
            continue

        hours_match = re.search(
            r"(\d{1,2}:\d{2}\s*(?:AM|PM)\s*(?:to|-)\s*\d{1,2}:\d{2}\s*(?:AM|PM))",
            content,
            flags=re.IGNORECASE,
        )
        lab_hours = hours_match.group(1) if hours_match else None

        # Look for "<Lab> offers A, B, C, and D ..." phrasing
        list_matches = re.finditer(
            r"(?i)(?:diagnostic\s+lab|lab|centre|clinic)\s+offers\s+([^\n.]+?)(?:\s+(?:daily|mon|monday|from|between|with)\b|\.)",
            content,
        )
        prep_sentences = [
            s.strip()
            for s in re.split(r"(?<=[.!?])\s+", content.replace("\n", " "))
            if any(kw in s.lower() for kw in ("fasting", "bladder", "water", "preparation", "overnight", "prior"))
        ]

        for m in list_matches:
            raw_list = m.group(1).strip()
            raw_list = re.sub(r",?\s+and\s+", ", ", raw_list, flags=re.IGNORECASE)
            parts = [p.strip(" .;:") for p in raw_list.split(",") if p.strip(" .;:")]
            for idx, test_name in enumerate(parts, start=1):
                norm_key = _slugify_key(test_name)
                if not test_name or norm_key in seen_names:
                    continue
                seen_names.add(norm_key)

                # Match real prep rules from KB sentences only when test keywords appear
                t_low = test_name.lower()
                matched_notes: List[str] = []
                for sent in prep_sentences:
                    s_low = sent.lower()
                    if (
                        ("lipid" in t_low and "lipid" in s_low)
                        or (("sugar" in t_low or "fbs" in t_low) and ("blood sugar" in s_low or "fbs" in s_low))
                        or ("ultrasound" in t_low and "ultrasound" in s_low)
                    ):
                        matched_notes.append(sent)
                if lab_hours:
                    matched_notes.append(f"Lab hours: {lab_hours}")

                discovered.append(
                    {
                        "id": f"kb-{doc_id}-{norm_key}",
                        "service_code": f"KB-{doc_id}-{idx:02d}",
                        "name": test_name,
                        "category": "Diagnostics",
                        "doctor_id": None,
                        "doctor_or_dept": "Diagnostic Lab",
                        "department_label": "Diagnostic Lab",
                        "qualification": "",
                        "room_number": "",
                        "duration_minutes": None,
                        "standard_fee_pkr": None,
                        "follow_up_fee_pkr": None,
                        "whatsapp_booking_mode": "UNPRICED",
                        "is_active": True,
                        "source_type": "KB_DISCOVERED",
                        "source_ref": f"kb-{doc_id}-{norm_key}",
                        "kb_doc_id": doc_id,
                        "kb_doc_title": doc_title,
                        "preparation_notes": " | ".join(matched_notes) if matched_notes else "",
                        "branch_id": None,
                        "updated_at": None,
                    }
                )
    return discovered


def _load_service_catalog_rows(
    db: Session,
    tenant_uuid: uuid.UUID,
    t_settings: Dict[str, Any],
) -> tuple[List[Dict[str, Any]], Dict[str, Dict[str, Any]], Optional[datetime]]:
    """Loads persisted service rows from clinic_services (if present) and settings['service_catalog']."""
    rows_by_key: Dict[str, Dict[str, Any]] = {}
    doctor_meta: Dict[str, Dict[str, Any]] = {}
    max_updated: Optional[datetime] = None

    def _track_ts(raw_ts: Any):
        nonlocal max_updated
        if not raw_ts:
            return
        parsed: Optional[datetime] = None
        if isinstance(raw_ts, datetime):
            parsed = raw_ts if raw_ts.tzinfo else raw_ts.replace(tzinfo=timezone.utc)
        elif isinstance(raw_ts, str):
            try:
                parsed = datetime.fromisoformat(raw_ts.replace("Z", "+00:00"))
                if not parsed.tzinfo:
                    parsed = parsed.replace(tzinfo=timezone.utc)
            except Exception:
                parsed = None
        if parsed and (max_updated is None or parsed > max_updated):
            max_updated = parsed

    # 1. JSONB settings fallback / mirror
    raw_doc_meta = t_settings.get("doctor_service_meta")
    if isinstance(raw_doc_meta, dict):
        for did, meta in raw_doc_meta.items():
            if isinstance(meta, dict):
                doctor_meta[str(did)] = dict(meta)
                _track_ts(meta.get("updated_at"))

    raw_catalog = t_settings.get("service_catalog")
    if isinstance(raw_catalog, list):
        for item in raw_catalog:
            if not isinstance(item, dict) or not item.get("name"):
                continue
            iid = str(item.get("id") or "")
            if not iid:
                continue
            _track_ts(item.get("updated_at"))
            rows_by_key[iid] = dict(item)

    # 2. Normalized clinic_services table (if created by init_db / wa-db-init)
    if _has_clinic_services_table(db):
        try:
            db_rows = db.execute(
                text(
                    "SELECT id::text, branch_id::text, service_code, name, category, "
                    "doctor_id::text, department_label, duration_minutes, "
                    "standard_fee_pkr::float, follow_up_fee_pkr::float, "
                    "whatsapp_booking_mode, preparation_notes, source_ref, is_active, updated_at "
                    "FROM clinic_services WHERE tenant_id = :tid ORDER BY service_code ASC, name ASC"
                ),
                {"tid": tenant_uuid},
            ).mappings().all()
            for r in db_rows:
                _track_ts(r.get("updated_at"))
                src_ref = str(r.get("source_ref") or "")
                if src_ref.startswith("doctor:") and r.get("doctor_id"):
                    doctor_meta[str(r["doctor_id"])] = {
                        "service_code": r["service_code"],
                        "name": r["name"],
                        "duration_minutes": r["duration_minutes"],
                        "follow_up_fee_pkr": r["follow_up_fee_pkr"],
                        "whatsapp_booking_mode": r["whatsapp_booking_mode"],
                        "preparation_notes": r["preparation_notes"],
                        "updated_at": r["updated_at"].isoformat() if r.get("updated_at") else None,
                    }
                    continue
                rid = f"srv-{r['id']}"
                rows_by_key[rid] = {
                    "id": rid,
                    "db_id": r["id"],
                    "branch_id": r["branch_id"],
                    "service_code": r["service_code"],
                    "name": r["name"],
                    "category": r["category"],
                    "doctor_id": r["doctor_id"],
                    "doctor_or_dept": r["department_label"] or "Clinic Desk",
                    "department_label": r["department_label"] or "Clinic Desk",
                    "duration_minutes": r["duration_minutes"],
                    "standard_fee_pkr": r["standard_fee_pkr"],
                    "follow_up_fee_pkr": r["follow_up_fee_pkr"],
                    "whatsapp_booking_mode": r["whatsapp_booking_mode"],
                    "preparation_notes": r["preparation_notes"] or "",
                    "source_ref": src_ref or None,
                    "is_active": bool(r["is_active"]),
                    "source_type": "CATALOG",
                    "updated_at": r["updated_at"].isoformat() if r.get("updated_at") else None,
                }
        except Exception:
            pass

    return list(rows_by_key.values()), doctor_meta, max_updated


def _format_sync_label(dt_utc: Optional[datetime], tz_obj: Any, now_local: datetime) -> str:
    if not dt_utc:
        return "Not recorded"
    local_dt = dt_utc.astimezone(tz_obj)
    if local_dt.date() == now_local.date():
        return f"Today {local_dt.strftime('%I:%M %p').lstrip('0')}"
    return local_dt.strftime("%d %b %Y, %I:%M %p").replace(" 0", " ")


def get_clinic_services_db(
    db: Session,
    tenant_id: str,
    branch_id: Optional[str] = None,
    category: Optional[str] = None,
    search: Optional[str] = None,
    include_inactive: bool = False,
) -> Dict[str, Any]:
    """Returns dynamic Services & Fees grounded in clinic_doctors, schedules, clinic_services/settings, and KB."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    tenant = db.query(PlatformTenant).filter(PlatformTenant.id == tenant_uuid).first()
    if not tenant:
        raise ValueError("TENANT_NOT_FOUND")

    _, now_local = _get_tenant_timezone_and_now(db, tenant_id)
    currency = tenant.currency or "PKR"
    t_settings = dict(tenant.settings or {})
    branch_uuid = _safe_parse_uuid(branch_id) if branch_id and branch_id not in ("all", "ALL") else None
    branch = None
    if branch_uuid:
        branch = (
            db.query(ClinicBranch)
            .filter(ClinicBranch.tenant_id == tenant_uuid, ClinicBranch.id == branch_uuid)
            .first()
        )
    if not branch:
        branch = (
            db.query(ClinicBranch)
            .filter(ClinicBranch.tenant_id == tenant_uuid)
            .order_by(ClinicBranch.is_default.desc(), ClinicBranch.created_at.asc())
            .first()
        )

    doc_q = db.query(ClinicDoctor).filter(ClinicDoctor.tenant_id == tenant_uuid)
    if not include_inactive:
        doc_q = doc_q.filter(ClinicDoctor.is_active == True)
    if branch_uuid is not None:
        doc_q = doc_q.filter((ClinicDoctor.branch_id == branch_uuid) | (ClinicDoctor.branch_id == None))
    doctors = doc_q.order_by(ClinicDoctor.name.asc()).all()

    scheds = (
        db.query(ClinicDoctorSchedule)
        .filter(ClinicDoctorSchedule.tenant_id == tenant_uuid, ClinicDoctorSchedule.is_active == True)
        .all()
    )
    sched_duration_by_doc: Dict[uuid.UUID, int] = {}
    has_sched_by_doc: set[uuid.UUID] = set()
    for s in scheds:
        has_sched_by_doc.add(s.doctor_id)
        if s.doctor_id not in sched_duration_by_doc and s.slot_duration_minutes:
            sched_duration_by_doc[s.doctor_id] = int(s.slot_duration_minutes)

    catalog_rows, doctor_meta, catalog_max_ts = _load_service_catalog_rows(db, tenant_uuid, t_settings)
    kb_docs = _load_active_kb_docs_for_tenant(db, tenant)
    kb_diagnostics = _extract_kb_diagnostic_items(kb_docs)
    payment_methods = _extract_kb_payment_methods(kb_docs, t_settings)

    all_services: List[Dict[str, Any]] = []
    max_sync_ts: Optional[datetime] = catalog_max_ts

    def _bump_max_ts(ts_val: Any):
        nonlocal max_sync_ts
        if not ts_val:
            return
        if isinstance(ts_val, str):
            try:
                ts_val = datetime.fromisoformat(ts_val.replace("Z", "+00:00"))
            except Exception:
                return
        if isinstance(ts_val, datetime):
            ts_utc = ts_val if ts_val.tzinfo else ts_val.replace(tzinfo=timezone.utc)
            if max_sync_ts is None or ts_utc > max_sync_ts:
                max_sync_ts = ts_utc

    _bump_max_ts(tenant.updated_at)

    # 1. Consultation services directly derived from live clinic_doctors
    for idx, d in enumerate(doctors, start=1):
        _bump_max_ts(d.updated_at)
        meta = doctor_meta.get(str(d.id), {})
        spec = (d.specialty or "General OPD").strip()
        default_name = f"{spec} Consultation" if "consultation" not in spec.lower() else spec
        default_code = f"SRV-CON-{idx:03d}"
        sched_dur = sched_duration_by_doc.get(d.id)
        dur = meta.get("duration_minutes") if meta.get("duration_minutes") is not None else sched_dur

        mode = str(meta.get("whatsapp_booking_mode") or "").upper()
        if mode not in VALID_WHATSAPP_BOOKING_MODES:
            if not d.is_active:
                mode = "PAUSED"
            elif d.id in has_sched_by_doc:
                mode = "ENABLED"
            else:
                mode = "WALK_IN_ONLY"

        kb_matched = [
            kd["id"]
            for kd in kb_docs
            if d.name.lower() in f"{kd['title']} {kd['content']}".lower()
            or spec.lower() in f"{kd['title']} {kd['content']}".lower()
        ]

        all_services.append(
            {
                "id": f"doc-{d.id}",
                "doctor_id": str(d.id),
                "service_code": meta.get("service_code") or default_code,
                "name": meta.get("name") or default_name,
                "category": "Consultations",
                "doctor_or_dept": d.name,
                "department_label": spec,
                "qualification": d.qualification or "",
                "room_number": d.room_number or "",
                "duration_minutes": int(dur) if dur is not None else None,
                "standard_fee_pkr": float(d.fee_pkr) if d.fee_pkr is not None else None,
                "follow_up_fee_pkr": float(meta["follow_up_fee_pkr"]) if meta.get("follow_up_fee_pkr") is not None else None,
                "whatsapp_booking_mode": mode,
                "is_active": bool(d.is_active),
                "source_type": "DOCTOR",
                "source_ref": f"doctor:{d.id}",
                "kb_doc_id": kb_matched[0] if kb_matched else None,
                "preparation_notes": meta.get("preparation_notes") or "",
                "branch_id": str(d.branch_id) if d.branch_id else None,
                "updated_at": d.updated_at.isoformat() if d.updated_at else None,
            }
        )

    # 2. Custom persisted catalog services (Diagnostics, Procedures, Follow-ups, extra Consultations)
    overridden_refs: set[str] = set()
    overridden_names: set[str] = set()
    for item in catalog_rows:
        item_branch = item.get("branch_id")
        if branch_uuid and item_branch and str(item_branch) != str(branch_uuid):
            continue
        if not include_inactive and not item.get("is_active", True):
            continue
        if item.get("source_ref"):
            overridden_refs.add(str(item["source_ref"]))
        overridden_names.add(_slugify_key(str(item.get("name") or "")))
        _bump_max_ts(item.get("updated_at"))
        all_services.append(item)

    # 3. Real KB-discovered diagnostic tests (not yet priced in catalog)
    for kd_item in kb_diagnostics:
        if kd_item["id"] in overridden_refs or _slugify_key(kd_item["name"]) in overridden_names:
            continue
        all_services.append(kd_item)

    # Also inspect latest KB document update timestamp
    try:
        kb_ts = db.execute(
            text("SELECT MAX(updated_at) FROM knowledge_documents WHERE status = 'ACTIVE'")
        ).scalar()
        _bump_max_ts(kb_ts)
    except Exception:
        pass

    # Compute KPI metrics BEFORE category/search filtering so header cards always show clinic totals
    active_items = [s for s in all_services if s.get("is_active", True)]
    whatsapp_synced_count = sum(
        1
        for s in active_items
        if s.get("whatsapp_booking_mode") in ("ENABLED", "REQUIRES_SLOT")
        and s.get("standard_fee_pkr") is not None
    )
    active_doc_fees = [float(d.fee_pkr) for d in doctors if d.is_active and d.fee_pkr is not None]
    avg_consult_fee = round(sum(active_doc_fees) / len(active_doc_fees)) if active_doc_fees else None
    opd_depts = {d.specialty.strip() for d in doctors if d.is_active and (d.specialty or "").strip()}
    walk_in_surcharge = float(t_settings.get("walk_in_surcharge_pkr") or 0)
    walk_in_surcharge_note = str(
        t_settings.get("walk_in_surcharge_note")
        or ("Standard tariff applies" if walk_in_surcharge == 0 else "Priority walk-in surcharge active")
    )

    category_counts: Dict[str, int] = {"All": len(all_services)}
    for cat in VALID_SERVICE_CATEGORIES:
        category_counts[cat] = sum(1 for s in all_services if s.get("category") == cat)

    # Apply optional category + search filtering
    filtered = all_services
    if category and category.strip() and category.strip().lower() != "all":
        cat_clean = category.strip().lower()
        filtered = [s for s in filtered if (s.get("category") or "").lower() == cat_clean]

    if search and search.strip():
        q_low = search.strip().lower()
        filtered = [
            s
            for s in filtered
            if q_low in (s.get("name") or "").lower()
            or q_low in (s.get("service_code") or "").lower()
            or q_low in (s.get("doctor_or_dept") or "").lower()
            or q_low in (s.get("department_label") or "").lower()
            or q_low in (s.get("category") or "").lower()
        ]

    return {
        "currency": currency,
        "branch": {
            "id": str(branch.id) if branch else None,
            "name": branch.name if branch else tenant.name,
            "code": branch.code if branch else tenant.slug.upper(),
        },
        "kpis": {
            "active_services_count": len(active_items),
            "whatsapp_synced_count": whatsapp_synced_count,
            "avg_consultation_fee_pkr": avg_consult_fee,
            "opd_departments_count": len(opd_depts),
            "walk_in_surcharge_pkr": walk_in_surcharge,
            "walk_in_surcharge_note": walk_in_surcharge_note,
            "last_sync_iso": max_sync_ts.isoformat() if max_sync_ts else None,
            "last_sync_label": _format_sync_label(max_sync_ts, now_local.tzinfo, now_local),
            "verified_by_code": branch.code if branch else tenant.slug.upper(),
        },
        "category_counts": category_counts,
        "services": filtered,
        "doctors_options": [
            {"id": str(d.id), "name": d.name, "specialty": d.specialty, "fee_pkr": float(d.fee_pkr or 0)}
            for d in doctors
        ],
        "kb_policy": {
            "payment_methods": payment_methods,
            "arrival_minutes": int(t_settings.get("arrival_minutes") or 15),
            "cancellation_window_hours": int(t_settings.get("cancellation_window_hours") or 2),
            "documents": [
                {"id": kd["id"], "title": kd["title"], "doc_type": kd["doc_type"], "content": kd["content"]}
                for kd in kb_docs
            ],
        },
    }


def _persist_catalog_service(
    db: Session,
    tenant: PlatformTenant,
    item: Dict[str, Any],
) -> None:
    """Writes a catalog item into clinic_services (if present) and platform_tenants.settings['service_catalog']."""
    from sqlalchemy.orm.attributes import flag_modified

    tenant_uuid = tenant.id
    t_settings = dict(tenant.settings or {})
    catalog = [dict(x) for x in (t_settings.get("service_catalog") or []) if isinstance(x, dict)]
    updated_list = [x for x in catalog if str(x.get("id")) != str(item["id"])]
    updated_list.append(item)
    t_settings["service_catalog"] = updated_list
    tenant.settings = t_settings
    tenant.updated_at = datetime.now(timezone.utc)
    flag_modified(tenant, "settings")

    if _has_clinic_services_table(db):
        db_uuid = _safe_parse_uuid(item.get("db_id") or str(item["id"]).replace("srv-", "")) or uuid.uuid4()
        branch_uuid = _safe_parse_uuid(item.get("branch_id"))
        doc_uuid = _safe_parse_uuid(item.get("doctor_id"))
        db.execute(
            text(
                "INSERT INTO clinic_services ("
                "tenant_id, id, branch_id, service_code, name, category, doctor_id, "
                "department_label, duration_minutes, standard_fee_pkr, follow_up_fee_pkr, "
                "whatsapp_booking_mode, preparation_notes, source_ref, is_active, updated_at"
                ") VALUES ("
                ":tid, :id, :bid, :code, :name, :cat, :did, :dept, :dur, :sfee, :fufee, "
                ":mode, :prep, :sref, :active, NOW()"
                ") ON CONFLICT (tenant_id, service_code) DO UPDATE SET "
                "name = EXCLUDED.name, category = EXCLUDED.category, doctor_id = EXCLUDED.doctor_id, "
                "department_label = EXCLUDED.department_label, duration_minutes = EXCLUDED.duration_minutes, "
                "standard_fee_pkr = EXCLUDED.standard_fee_pkr, follow_up_fee_pkr = EXCLUDED.follow_up_fee_pkr, "
                "whatsapp_booking_mode = EXCLUDED.whatsapp_booking_mode, preparation_notes = EXCLUDED.preparation_notes, "
                "source_ref = EXCLUDED.source_ref, is_active = EXCLUDED.is_active, updated_at = NOW()"
            ),
            {
                "tid": tenant_uuid,
                "id": db_uuid,
                "bid": branch_uuid,
                "code": item["service_code"],
                "name": item["name"],
                "cat": item["category"],
                "did": doc_uuid,
                "dept": item.get("department_label") or item.get("doctor_or_dept"),
                "dur": item.get("duration_minutes"),
                "sfee": item.get("standard_fee_pkr"),
                "fufee": item.get("follow_up_fee_pkr"),
                "mode": item["whatsapp_booking_mode"],
                "prep": item.get("preparation_notes") or None,
                "sref": item.get("source_ref"),
                "active": bool(item.get("is_active", True)),
            },
        )


def create_clinic_service_db(
    db: Session,
    tenant_id: str,
    payload: Dict[str, Any],
    staff_user_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Creates a new real service tariff in PostgreSQL and syncs it for WhatsApp AI."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    tenant = db.query(PlatformTenant).filter(PlatformTenant.id == tenant_uuid).first()
    if not tenant:
        raise ValueError("TENANT_NOT_FOUND")

    name = str(payload.get("name") or "").strip()
    if len(name) < 2:
        raise ValueError("INVALID_SERVICE_NAME")

    category = str(payload.get("category") or "Diagnostics").strip()
    if category not in VALID_SERVICE_CATEGORIES:
        raise ValueError("INVALID_SERVICE_CATEGORY")

    std_fee_raw = payload.get("standard_fee_pkr")
    std_fee: Optional[float] = None
    if std_fee_raw is not None and str(std_fee_raw).strip() != "":
        std_fee = round(float(std_fee_raw), 2)
        if std_fee < 0:
            raise ValueError("INVALID_FEE_AMOUNT")

    fu_fee_raw = payload.get("follow_up_fee_pkr")
    fu_fee: Optional[float] = None
    if fu_fee_raw is not None and str(fu_fee_raw).strip() != "":
        fu_fee = round(float(fu_fee_raw), 2)
        if fu_fee < 0:
            raise ValueError("INVALID_FEE_AMOUNT")

    dur_raw = payload.get("duration_minutes")
    dur: Optional[int] = None
    if dur_raw is not None and str(dur_raw).strip() != "":
        dur = int(dur_raw)
        if dur <= 0 or dur > 480:
            raise ValueError("INVALID_DURATION")

    mode = str(payload.get("whatsapp_booking_mode") or ("UNPRICED" if std_fee is None else "ENABLED")).strip().upper()
    if mode not in VALID_WHATSAPP_BOOKING_MODES:
        raise ValueError("INVALID_BOOKING_MODE")
    if std_fee is None and mode in ("ENABLED", "REQUIRES_SLOT"):
        mode = "UNPRICED"

    raw_code = str(payload.get("service_code") or "").strip().upper()
    if not raw_code:
        prefix = {"Consultations": "CON", "Diagnostics": "LAB", "Procedures": "PRC", "Follow-ups": "FUP"}.get(category, "SRV")
        raw_code = f"SRV-{prefix}-{uuid.uuid4().hex[:4].upper()}"

    existing = get_clinic_services_db(db, tenant_id, include_inactive=True)
    if any((s.get("service_code") or "").upper() == raw_code for s in existing["services"]):
        raise ValueError("DUPLICATE_SERVICE_CODE")

    doc_uuid = _safe_parse_uuid(payload.get("doctor_id"))
    doctor_name = str(payload.get("department_label") or payload.get("doctor_or_dept") or "Clinic Desk").strip()
    if doc_uuid:
        doc_obj = db.query(ClinicDoctor).filter(ClinicDoctor.tenant_id == tenant_uuid, ClinicDoctor.id == doc_uuid).first()
        if not doc_obj:
            raise ValueError("DOCTOR_NOT_FOUND")
        doctor_name = doc_obj.name

    new_uuid = uuid.uuid4()
    now_iso = datetime.now(timezone.utc).isoformat()
    item = {
        "id": f"srv-{new_uuid}",
        "db_id": str(new_uuid),
        "branch_id": str(_safe_parse_uuid(payload.get("branch_id"))) if _safe_parse_uuid(payload.get("branch_id")) else None,
        "service_code": raw_code,
        "name": name,
        "category": category,
        "doctor_id": str(doc_uuid) if doc_uuid else None,
        "doctor_or_dept": doctor_name,
        "department_label": str(payload.get("department_label") or doctor_name).strip(),
        "duration_minutes": dur,
        "standard_fee_pkr": std_fee,
        "follow_up_fee_pkr": fu_fee,
        "whatsapp_booking_mode": mode,
        "preparation_notes": str(payload.get("preparation_notes") or "").strip(),
        "source_ref": str(payload.get("source_ref") or "").strip() or None,
        "is_active": bool(payload.get("is_active", True)),
        "source_type": "CATALOG",
        "updated_at": now_iso,
    }
    _persist_catalog_service(db, tenant, item)

    from app.models.communication import TenantAuditEvent
    db.add(
        TenantAuditEvent(
            tenant_id=tenant_uuid,
            actor_type="USER",
            actor_id=str(staff_user_id) if staff_user_id else "reception_desk",
            action="SERVICE_CREATED",
            resource_type="clinic_service",
            resource_id=item["id"],
            details={
                "service_code": raw_code,
                "name": name,
                "category": category,
                "standard_fee_pkr": std_fee,
                "whatsapp_booking_mode": mode,
            },
        )
    )
    db.commit()
    return {"status": "SUCCESS", "service": item}


def update_clinic_service_db(
    db: Session,
    tenant_id: str,
    service_id: str,
    payload: Dict[str, Any],
    staff_user_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Updates an existing consultation doctor tariff, catalog item, or promotes a KB item with real DB pricing."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    tenant = db.query(PlatformTenant).filter(PlatformTenant.id == tenant_uuid).first()
    if not tenant:
        raise ValueError("TENANT_NOT_FOUND")

    from sqlalchemy.orm.attributes import flag_modified
    from app.models.communication import TenantAuditEvent

    now_utc = datetime.now(timezone.utc)
    now_iso = now_utc.isoformat()

    # Case 1: Doctor-backed Consultation row ("doc-<uuid>" or direct doctor UUID)
    raw_doc_str = service_id[4:] if service_id.startswith("doc-") else service_id
    doc_uuid = _safe_parse_uuid(raw_doc_str)
    if doc_uuid:
        doctor = db.query(ClinicDoctor).filter(ClinicDoctor.tenant_id == tenant_uuid, ClinicDoctor.id == doc_uuid).first()
        if doctor:
            old_fee = float(doctor.fee_pkr or 0)
            if payload.get("standard_fee_pkr") is not None and str(payload.get("standard_fee_pkr")).strip() != "":
                new_fee = round(float(payload["standard_fee_pkr"]), 2)
                if new_fee < 0:
                    raise ValueError("INVALID_FEE_AMOUNT")
                doctor.fee_pkr = new_fee
            if payload.get("is_active") is not None:
                doctor.is_active = bool(payload["is_active"])
            doctor.updated_at = now_utc

            t_settings = dict(tenant.settings or {})
            doc_meta_map = dict(t_settings.get("doctor_service_meta") or {})
            existing_meta = dict(doc_meta_map.get(str(doctor.id)) or {})

            if payload.get("name") is not None and str(payload["name"]).strip():
                existing_meta["name"] = str(payload["name"]).strip()
            if payload.get("service_code") is not None and str(payload["service_code"]).strip():
                existing_meta["service_code"] = str(payload["service_code"]).strip().upper()
            if "follow_up_fee_pkr" in payload:
                fu_raw = payload["follow_up_fee_pkr"]
                if fu_raw is None or str(fu_raw).strip() == "":
                    existing_meta["follow_up_fee_pkr"] = None
                else:
                    fu_val = round(float(fu_raw), 2)
                    if fu_val < 0:
                        raise ValueError("INVALID_FEE_AMOUNT")
                    existing_meta["follow_up_fee_pkr"] = fu_val
            if "duration_minutes" in payload:
                dur_raw = payload["duration_minutes"]
                if dur_raw is None or str(dur_raw).strip() == "":
                    existing_meta["duration_minutes"] = None
                else:
                    dur_val = int(dur_raw)
                    if dur_val <= 0 or dur_val > 480:
                        raise ValueError("INVALID_DURATION")
                    existing_meta["duration_minutes"] = dur_val
            if payload.get("whatsapp_booking_mode"):
                mode = str(payload["whatsapp_booking_mode"]).strip().upper()
                if mode not in VALID_WHATSAPP_BOOKING_MODES:
                    raise ValueError("INVALID_BOOKING_MODE")
                existing_meta["whatsapp_booking_mode"] = mode
            if payload.get("preparation_notes") is not None:
                existing_meta["preparation_notes"] = str(payload["preparation_notes"]).strip()
            existing_meta["updated_at"] = now_iso

            doc_meta_map[str(doctor.id)] = existing_meta
            t_settings["doctor_service_meta"] = doc_meta_map
            tenant.settings = t_settings
            tenant.updated_at = now_utc
            flag_modified(tenant, "settings")

            if _has_clinic_services_table(db):
                svc_code = existing_meta.get("service_code") or f"SRV-CON-{str(doctor.id)[:4].upper()}"
                svc_name = existing_meta.get("name") or f"{doctor.specialty} Consultation"
                db.execute(
                    text(
                        "INSERT INTO clinic_services ("
                        "tenant_id, id, branch_id, service_code, name, category, doctor_id, "
                        "department_label, duration_minutes, standard_fee_pkr, follow_up_fee_pkr, "
                        "whatsapp_booking_mode, preparation_notes, source_ref, is_active, updated_at"
                        ") VALUES ("
                        ":tid, gen_random_uuid(), :bid, :code, :name, 'Consultations', :did, :dept, :dur, "
                        ":sfee, :fufee, :mode, :prep, :sref, :active, NOW()"
                        ") ON CONFLICT (tenant_id, service_code) DO UPDATE SET "
                        "name = EXCLUDED.name, duration_minutes = EXCLUDED.duration_minutes, "
                        "standard_fee_pkr = EXCLUDED.standard_fee_pkr, follow_up_fee_pkr = EXCLUDED.follow_up_fee_pkr, "
                        "whatsapp_booking_mode = EXCLUDED.whatsapp_booking_mode, preparation_notes = EXCLUDED.preparation_notes, "
                        "is_active = EXCLUDED.is_active, updated_at = NOW()"
                    ),
                    {
                        "tid": tenant_uuid,
                        "bid": doctor.branch_id,
                        "code": svc_code,
                        "name": svc_name,
                        "did": doctor.id,
                        "dept": doctor.specialty,
                        "dur": existing_meta.get("duration_minutes"),
                        "sfee": float(doctor.fee_pkr),
                        "fufee": existing_meta.get("follow_up_fee_pkr"),
                        "mode": existing_meta.get("whatsapp_booking_mode") or "ENABLED",
                        "prep": existing_meta.get("preparation_notes") or None,
                        "sref": f"doctor:{doctor.id}",
                        "active": bool(doctor.is_active),
                    },
                )

            db.add(
                TenantAuditEvent(
                    tenant_id=tenant_uuid,
                    actor_type="USER",
                    actor_id=str(staff_user_id) if staff_user_id else "reception_desk",
                    action="SERVICE_FEE_UPDATED",
                    resource_type="clinic_doctor",
                    resource_id=str(doctor.id),
                    details={
                        "doctor_name": doctor.name,
                        "old_fee_pkr": old_fee,
                        "new_fee_pkr": float(doctor.fee_pkr),
                        "follow_up_fee_pkr": existing_meta.get("follow_up_fee_pkr"),
                        "whatsapp_booking_mode": existing_meta.get("whatsapp_booking_mode"),
                        "admin_approved": bool(payload.get("admin_approved", False)),
                    },
                )
            )
            db.commit()
            return {"status": "SUCCESS", "service_id": f"doc-{doctor.id}", "doctor_updated": True}

    # Case 2: Existing Catalog entry
    snapshot = get_clinic_services_db(db, tenant_id, include_inactive=True)
    target = next((s for s in snapshot["services"] if str(s.get("id")) == service_id), None)
    if not target:
        raise ValueError("SERVICE_NOT_FOUND")

    std_fee = target.get("standard_fee_pkr")
    if "standard_fee_pkr" in payload:
        sf_raw = payload["standard_fee_pkr"]
        if sf_raw is None or str(sf_raw).strip() == "":
            std_fee = None
        else:
            std_fee = round(float(sf_raw), 2)
            if std_fee < 0:
                raise ValueError("INVALID_FEE_AMOUNT")

    fu_fee = target.get("follow_up_fee_pkr")
    if "follow_up_fee_pkr" in payload:
        ff_raw = payload["follow_up_fee_pkr"]
        if ff_raw is None or str(ff_raw).strip() == "":
            fu_fee = None
        else:
            fu_fee = round(float(ff_raw), 2)
            if fu_fee < 0:
                raise ValueError("INVALID_FEE_AMOUNT")

    dur = target.get("duration_minutes")
    if "duration_minutes" in payload:
        dr_raw = payload["duration_minutes"]
        if dr_raw is None or str(dr_raw).strip() == "":
            dur = None
        else:
            dur = int(dr_raw)
            if dur <= 0 or dur > 480:
                raise ValueError("INVALID_DURATION")

    cat = str(payload.get("category") or target.get("category") or "Diagnostics").strip()
    if cat not in VALID_SERVICE_CATEGORIES:
        raise ValueError("INVALID_SERVICE_CATEGORY")

    mode = str(payload.get("whatsapp_booking_mode") or target.get("whatsapp_booking_mode") or "ENABLED").strip().upper()
    if mode == "UNPRICED" and std_fee is not None and not payload.get("whatsapp_booking_mode"):
        mode = "ENABLED"
    if mode not in VALID_WHATSAPP_BOOKING_MODES:
        raise ValueError("INVALID_BOOKING_MODE")

    if target.get("source_type") == "KB_DISCOVERED":
        promoted_uuid = uuid.uuid4()
        new_id = f"srv-{promoted_uuid}"
        new_code = str(payload.get("service_code") or f"SRV-LAB-{target.get('kb_doc_id', 0)}-{promoted_uuid.hex[:3].upper()}").strip().upper()
        item = {
            "id": new_id,
            "db_id": str(promoted_uuid),
            "branch_id": target.get("branch_id"),
            "service_code": new_code,
            "name": str(payload.get("name") or target["name"]).strip(),
            "category": cat,
            "doctor_id": None,
            "doctor_or_dept": str(payload.get("department_label") or target.get("department_label") or "Diagnostic Lab").strip(),
            "department_label": str(payload.get("department_label") or target.get("department_label") or "Diagnostic Lab").strip(),
            "duration_minutes": dur,
            "standard_fee_pkr": std_fee,
            "follow_up_fee_pkr": fu_fee,
            "whatsapp_booking_mode": mode if std_fee is not None else "UNPRICED",
            "preparation_notes": str(payload.get("preparation_notes") if payload.get("preparation_notes") is not None else target.get("preparation_notes") or "").strip(),
            "source_ref": target["id"],
            "is_active": bool(payload.get("is_active", True)),
            "source_type": "CATALOG",
            "updated_at": now_iso,
        }
    else:
        item = {
            **target,
            "service_code": str(payload.get("service_code") or target["service_code"]).strip().upper(),
            "name": str(payload.get("name") or target["name"]).strip(),
            "category": cat,
            "doctor_or_dept": str(payload.get("department_label") or target.get("department_label") or target.get("doctor_or_dept") or "Clinic Desk").strip(),
            "department_label": str(payload.get("department_label") or target.get("department_label") or "Clinic Desk").strip(),
            "duration_minutes": dur,
            "standard_fee_pkr": std_fee,
            "follow_up_fee_pkr": fu_fee,
            "whatsapp_booking_mode": mode,
            "preparation_notes": str(payload.get("preparation_notes") if payload.get("preparation_notes") is not None else target.get("preparation_notes") or "").strip(),
            "is_active": bool(payload.get("is_active") if payload.get("is_active") is not None else target.get("is_active", True)),
            "source_type": "CATALOG",
            "updated_at": now_iso,
        }

    _persist_catalog_service(db, tenant, item)
    db.add(
        TenantAuditEvent(
            tenant_id=tenant_uuid,
            actor_type="USER",
            actor_id=str(staff_user_id) if staff_user_id else "reception_desk",
            action="SERVICE_FEE_UPDATED",
            resource_type="clinic_service",
            resource_id=item["id"],
            details={
                "service_code": item["service_code"],
                "name": item["name"],
                "standard_fee_pkr": item["standard_fee_pkr"],
                "follow_up_fee_pkr": item["follow_up_fee_pkr"],
                "whatsapp_booking_mode": item["whatsapp_booking_mode"],
                "admin_approved": bool(payload.get("admin_approved", False)),
            },
        )
    )
    db.commit()
    return {"status": "SUCCESS", "service": item, "doctor_updated": False}


def update_tariff_policy_db(
    db: Session,
    tenant_id: str,
    walk_in_surcharge_pkr: float,
    walk_in_surcharge_note: Optional[str] = None,
    staff_user_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Updates walk-in surcharge policy inside platform_tenants.settings."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    tenant = db.query(PlatformTenant).filter(PlatformTenant.id == tenant_uuid).first()
    if not tenant:
        raise ValueError("TENANT_NOT_FOUND")

    surcharge = round(float(walk_in_surcharge_pkr), 2)
    if surcharge < 0:
        raise ValueError("INVALID_FEE_AMOUNT")

    from sqlalchemy.orm.attributes import flag_modified
    from app.models.communication import TenantAuditEvent

    t_settings = dict(tenant.settings or {})
    t_settings["walk_in_surcharge_pkr"] = surcharge
    t_settings["walk_in_surcharge_note"] = (
        walk_in_surcharge_note.strip()
        if walk_in_surcharge_note and walk_in_surcharge_note.strip()
        else ("Standard tariff applies" if surcharge == 0 else "Walk-in surcharge active")
    )
    tenant.settings = t_settings
    tenant.updated_at = datetime.now(timezone.utc)
    flag_modified(tenant, "settings")

    db.add(
        TenantAuditEvent(
            tenant_id=tenant_uuid,
            actor_type="USER",
            actor_id=str(staff_user_id) if staff_user_id else "reception_desk",
            action="TARIFF_POLICY_UPDATED",
            resource_type="platform_tenant",
            resource_id=str(tenant.id),
            details={
                "walk_in_surcharge_pkr": surcharge,
                "walk_in_surcharge_note": t_settings["walk_in_surcharge_note"],
            },
        )
    )
    db.commit()
    return {
        "status": "SUCCESS",
        "walk_in_surcharge_pkr": surcharge,
        "walk_in_surcharge_note": t_settings["walk_in_surcharge_note"],
    }


# ---------------------------------------------------------------------------
# MILESTONE 10: Reception Reports & Analytics (/reception/reports)
# ---------------------------------------------------------------------------


def get_clinic_reports_db(
    db: Session,
    tenant_id: str,
    period: str = "7d",
    start_date_str: Optional[str] = None,
    end_date_str: Optional[str] = None,
    branch_id: Optional[str] = None,
) -> Dict[str, Any]:
    """Milestone 10: SQL-reconciled clinic reports, daily volume, outcome breakdown, AI resolution, and doctor throughput."""
    db.execute(text(f"SET app.current_tenant_id = '{tenant_id}'"))
    tenant_uuid = uuid.UUID(str(tenant_id))
    tenant = db.query(PlatformTenant).filter(PlatformTenant.id == tenant_uuid).first()
    if not tenant:
        raise ValueError("TENANT_NOT_FOUND")

    tz_name, now_local = _get_tenant_timezone_and_now(db, tenant_id)
    today = now_local.date()
    currency = tenant.currency or "PKR"
    t_settings = dict(tenant.settings or {})

    norm_period = (period or "7d").strip().lower()
    if norm_period == "today":
        start_date = today
        end_date = today
        period_key = "today"
    elif norm_period in ("30d", "month", "last_30_days"):
        start_date = today - timedelta(days=29)
        end_date = today
        period_key = "30d"
    elif norm_period == "custom":
        if not start_date_str or not end_date_str:
            raise ValueError("CUSTOM_DATES_REQUIRED")
        try:
            start_date = date.fromisoformat(start_date_str.strip()[:10])
            end_date = date.fromisoformat(end_date_str.strip()[:10])
        except ValueError:
            raise ValueError("INVALID_DATE_RANGE")
        if start_date > end_date or (end_date - start_date).days > 366:
            raise ValueError("INVALID_DATE_RANGE")
        period_key = "custom"
    else:
        start_date = today - timedelta(days=6)
        end_date = today
        period_key = "7d"

    span_days = (end_date - start_date).days + 1
    prev_end = start_date - timedelta(days=1)
    prev_start = prev_end - timedelta(days=span_days - 1)

    branch_uuid = _safe_parse_uuid(branch_id) if branch_id and branch_id not in ("all", "ALL") else None
    branch = None
    if branch_uuid:
        branch = (
            db.query(ClinicBranch)
            .filter(ClinicBranch.tenant_id == tenant_uuid, ClinicBranch.id == branch_uuid)
            .first()
        )
    if not branch:
        branch = (
            db.query(ClinicBranch)
            .filter(ClinicBranch.tenant_id == tenant_uuid)
            .order_by(ClinicBranch.is_default.desc(), ClinicBranch.created_at.asc())
            .first()
        )

    # 1. Appointments in selected period & previous comparison window
    apt_q = (
        db.query(ClinicAppointment, ClinicDoctor)
        .join(
            ClinicDoctor,
            (ClinicAppointment.tenant_id == ClinicDoctor.tenant_id)
            & (ClinicAppointment.doctor_id == ClinicDoctor.id),
        )
        .filter(
            ClinicAppointment.tenant_id == tenant_uuid,
            ClinicAppointment.appointment_date >= start_date,
            ClinicAppointment.appointment_date <= end_date,
        )
    )
    prev_q = db.query(ClinicAppointment).filter(
        ClinicAppointment.tenant_id == tenant_uuid,
        ClinicAppointment.appointment_date >= prev_start,
        ClinicAppointment.appointment_date <= prev_end,
    )
    if branch_uuid is not None:
        is_def = bool(branch and branch.is_default)
        if is_def:
            apt_q = apt_q.filter((ClinicAppointment.branch_id == branch_uuid) | (ClinicAppointment.branch_id.is_(None)))
            prev_q = prev_q.filter((ClinicAppointment.branch_id == branch_uuid) | (ClinicAppointment.branch_id.is_(None)))
        else:
            apt_q = apt_q.filter(ClinicAppointment.branch_id == branch_uuid)
            prev_q = prev_q.filter(ClinicAppointment.branch_id == branch_uuid)

    apt_rows = apt_q.order_by(ClinicAppointment.appointment_date.asc(), ClinicAppointment.slot_time.asc()).all()
    prev_visits_count = prev_q.count()

    # 2. Audit events for real check-in -> consultation start wait timing
    period_start_utc = datetime.combine(start_date, time.min, tzinfo=now_local.tzinfo).astimezone(timezone.utc)
    period_end_utc = datetime.combine(end_date, time.max, tzinfo=now_local.tzinfo).astimezone(timezone.utc)

    from app.models.communication import TenantAuditEvent, TenantConversation, TenantOutboxMessage

    checkin_ts_by_apt: Dict[str, datetime] = {}
    if apt_rows:
        apt_ids_str = [str(a.id) for a, _ in apt_rows]
        checkin_events = (
            db.query(TenantAuditEvent)
            .filter(
                TenantAuditEvent.tenant_id == tenant_uuid,
                TenantAuditEvent.action.in_(["PATIENT_CHECKED_IN", "WALK_IN_ADDED", "VIP_WALK_IN_ADDED"]),
                TenantAuditEvent.resource_id.in_(apt_ids_str),
            )
            .order_by(TenantAuditEvent.created_at.asc())
            .all()
        )
        for ev in checkin_events:
            if ev.resource_id and ev.created_at and ev.resource_id not in checkin_ts_by_apt:
                c_ts = ev.created_at if ev.created_at.tzinfo else ev.created_at.replace(tzinfo=timezone.utc)
                checkin_ts_by_apt[str(ev.resource_id)] = c_ts

    # 3. Core visit outcome counts & wait/duration measurement
    total_visits = len(apt_rows)
    completed_count = 0
    no_show_count = 0
    cancelled_count = 0
    active_scheduled_count = 0
    walk_in_total = 0
    booked_total = 0
    gross_revenue_pkr = 0.0

    all_wait_samples: List[float] = []
    all_consult_samples: List[float] = []
    waits_by_doc: Dict[str, List[float]] = {}
    consults_by_doc: Dict[str, List[float]] = {}

    for apt, doc in apt_rows:
        st = (apt.status or "BOOKED").upper()
        if st == "COMPLETED":
            completed_count += 1
            gross_revenue_pkr += float(doc.fee_pkr or 0)
        elif st == "NO_SHOW":
            no_show_count += 1
        elif st == "CANCELLED":
            cancelled_count += 1
        else:
            active_scheduled_count += 1

        if (apt.appointment_number or "").startswith("APT-W-"):
            walk_in_total += 1
        else:
            booked_total += 1

        doc_key = str(doc.id)
        if apt.consultation_duration_seconds and apt.consultation_duration_seconds > 0:
            dur_min = apt.consultation_duration_seconds / 60.0
            all_consult_samples.append(dur_min)
            consults_by_doc.setdefault(doc_key, []).append(dur_min)

        if apt.consultation_started_at:
            started_utc = (
                apt.consultation_started_at
                if apt.consultation_started_at.tzinfo
                else apt.consultation_started_at.replace(tzinfo=timezone.utc)
            )
            c_in = checkin_ts_by_apt.get(str(apt.id))
            wait_min: Optional[float] = None
            if c_in and started_utc >= c_in:
                diff = (started_utc - c_in).total_seconds() / 60.0
                if 0.0 <= diff <= 240.0:
                    wait_min = diff
            elif apt.appointment_date and apt.slot_time:
                sched_utc = datetime.combine(apt.appointment_date, apt.slot_time, tzinfo=now_local.tzinfo).astimezone(
                    timezone.utc
                )
                diff = (started_utc - sched_utc).total_seconds() / 60.0
                if 0.0 <= diff <= 180.0:
                    wait_min = diff
            if wait_min is not None:
                all_wait_samples.append(wait_min)
                waits_by_doc.setdefault(doc_key, []).append(wait_min)

    completion_rate_pct = round((completed_count / total_visits) * 100, 1) if total_visits > 0 else None
    avg_wait_minutes = round(sum(all_wait_samples) / len(all_wait_samples), 1) if all_wait_samples else None
    avg_consult_minutes = round(sum(all_consult_samples) / len(all_consult_samples), 1) if all_consult_samples else None
    wait_target_minutes = int(t_settings.get("wait_target_minutes") or 15)

    delta_vs_prev_pct: Optional[float] = None
    if prev_visits_count > 0:
        delta_vs_prev_pct = round(((total_visits - prev_visits_count) / prev_visits_count) * 100, 1)

    # 4. WhatsApp AI Resolution strictly from TenantConversation
    conv_q = db.query(TenantConversation).filter(
        TenantConversation.tenant_id == tenant_uuid,
        TenantConversation.last_message_at >= period_start_utc,
        TenantConversation.last_message_at <= period_end_utc,
    )
    if branch_uuid is not None:
        is_def = bool(branch and branch.is_default)
        if is_def:
            conv_q = conv_q.filter((TenantConversation.branch_id == branch_uuid) | (TenantConversation.branch_id.is_(None)))
        else:
            conv_q = conv_q.filter(TenantConversation.branch_id == branch_uuid)

    convs = conv_q.all()
    total_chats = len(convs)
    ai_resolved_chats = sum(
        1 for c in convs if not bool(c.ai_paused) and (c.status or "").upper() != "PAUSED_FOR_HUMAN"
    )
    ai_resolution_pct = round((ai_resolved_chats / total_chats) * 100) if total_chats > 0 else None

    # 5. Daily / Bucketed Volume Series (Booked vs Walk-in)
    day_counts: Dict[date, Dict[str, int]] = {}
    for offset in range(span_days):
        d_cur = start_date + timedelta(days=offset)
        day_counts[d_cur] = {"booked": 0, "walk_in": 0}
    for apt, _ in apt_rows:
        bucket = day_counts.get(apt.appointment_date)
        if bucket is not None:
            if (apt.appointment_number or "").startswith("APT-W-"):
                bucket["walk_in"] += 1
            else:
                bucket["booked"] += 1

    daily_volume: List[Dict[str, Any]] = []
    if span_days <= 14:
        for d_cur in sorted(day_counts.keys()):
            c_map = day_counts[d_cur]
            daily_volume.append(
                {
                    "label": d_cur.strftime("%a") if span_days == 7 else d_cur.strftime("%d %b"),
                    "date": d_cur.isoformat(),
                    "booked": c_map["booked"],
                    "walk_in": c_map["walk_in"],
                    "total": c_map["booked"] + c_map["walk_in"],
                }
            )
    else:
        # Group into ~5-day intervals cleanly for 30d/custom ranges
        sorted_days = sorted(day_counts.keys())
        step = max(2, (len(sorted_days) + 6) // 7)
        for i in range(0, len(sorted_days), step):
            chunk = sorted_days[i : i + step]
            b_sum = sum(day_counts[d]["booked"] for d in chunk)
            w_sum = sum(day_counts[d]["walk_in"] for d in chunk)
            lbl = (
                f"{chunk[0].strftime('%d %b')}"
                if len(chunk) == 1
                else f"{chunk[0].strftime('%d')}-{chunk[-1].strftime('%d %b')}"
            )
            daily_volume.append(
                {
                    "label": lbl,
                    "date": chunk[0].isoformat(),
                    "booked": b_sum,
                    "walk_in": w_sum,
                    "total": b_sum + w_sum,
                }
            )

    # 6. Doctor & Department Breakdown
    doc_q = db.query(ClinicDoctor).filter(ClinicDoctor.tenant_id == tenant_uuid, ClinicDoctor.is_active == True)
    if branch_uuid is not None:
        doc_q = doc_q.filter((ClinicDoctor.branch_id == branch_uuid) | (ClinicDoctor.branch_id.is_(None)))
    doctors = doc_q.order_by(ClinicDoctor.name.asc()).all()

    doctor_performance: List[Dict[str, Any]] = []
    for doc in doctors:
        d_apts = [apt for apt, d_obj in apt_rows if d_obj.id == doc.id]
        d_total = len(d_apts)
        d_completed = sum(1 for a in d_apts if (a.status or "").upper() == "COMPLETED")
        d_noshows = sum(1 for a in d_apts if (a.status or "").upper() == "NO_SHOW")
        d_followups = sum(1 for a in d_apts if (a.follow_up_task or "").strip())
        d_rev = sum(float(doc.fee_pkr or 0) for a in d_apts if (a.status or "").upper() == "COMPLETED")
        d_waits = waits_by_doc.get(str(doc.id), [])
        d_consults = consults_by_doc.get(str(doc.id), [])
        d_avg_wait = round(sum(d_waits) / len(d_waits), 1) if d_waits else None
        d_avg_consult = round(sum(d_consults) / len(d_consults), 1) if d_consults else None
        delta_target = round(d_avg_wait - wait_target_minutes, 1) if d_avg_wait is not None else None

        doctor_performance.append(
            {
                "doctor_id": str(doc.id),
                "doctor_name": doc.name,
                "department": doc.specialty,
                "room_number": doc.room_number or "",
                "total_visits": d_total,
                "completed_visits": d_completed,
                "avg_consult_minutes": d_avg_consult,
                "avg_wait_minutes": d_avg_wait,
                "wait_vs_target_minutes": delta_target,
                "wait_samples_count": len(d_waits),
                "no_shows": d_noshows,
                "follow_ups": d_followups,
                "revenue_pkr": d_rev,
            }
        )

    # 7. Real Outbox & Knowledge Base Grounding Footer
    outbox_q = db.query(TenantOutboxMessage).filter(
        TenantOutboxMessage.tenant_id == tenant_uuid,
        TenantOutboxMessage.created_at >= period_start_utc,
        TenantOutboxMessage.created_at <= period_end_utc,
    )
    outbox_dispatched = outbox_q.filter(TenantOutboxMessage.status == "DISPATCHED").count()
    outbox_failed = outbox_q.filter(TenantOutboxMessage.status.in_(["FAILED", "DEAD_LETTER"])).count()
    kb_docs = _load_active_kb_docs_for_tenant(db, tenant)

    return {
        "currency": currency,
        "timezone": tz_name,
        "branch": {
            "id": str(branch.id) if branch else None,
            "name": branch.name if branch else tenant.name,
            "code": branch.code if branch else tenant.slug.upper(),
        },
        "period": {
            "key": period_key,
            "start_date": start_date.isoformat(),
            "end_date": end_date.isoformat(),
            "label": (
                start_date.strftime("%d %b %Y")
                if start_date == end_date
                else f"{start_date.strftime('%d %b')} - {end_date.strftime('%d %b %Y')}"
            ),
            "span_days": span_days,
        },
        "kpis": {
            "total_visits": total_visits,
            "prev_visits": prev_visits_count,
            "delta_vs_prev_pct": delta_vs_prev_pct,
            "completion_rate_pct": completion_rate_pct,
            "completed_count": completed_count,
            "no_show_count": no_show_count,
            "cancelled_count": cancelled_count,
            "active_scheduled_count": active_scheduled_count,
            "booked_count": booked_total,
            "walk_in_count": walk_in_total,
            "gross_revenue_pkr": gross_revenue_pkr,
            "avg_wait_minutes": avg_wait_minutes,
            "wait_samples_count": len(all_wait_samples),
            "wait_target_minutes": wait_target_minutes,
            "avg_consult_minutes": avg_consult_minutes,
            "whatsapp_ai_resolution_pct": ai_resolution_pct,
            "whatsapp_ai_resolved_chats": ai_resolved_chats,
            "whatsapp_total_chats": total_chats,
        },
        "daily_volume": daily_volume,
        "outcome_breakdown": {
            "total_visits": total_visits,
            "completed": completed_count,
            "no_shows": no_show_count,
            "cancelled": cancelled_count,
            "active_scheduled": active_scheduled_count,
        },
        "doctor_performance": doctor_performance,
        "telemetry": {
            "outbox_dispatched": outbox_dispatched,
            "outbox_failed": outbox_failed,
            "kb_docs_count": len(kb_docs),
            "kb_docs": [{"id": d["id"], "title": d["title"], "doc_type": d["doc_type"]} for d in kb_docs],
        },
    }
