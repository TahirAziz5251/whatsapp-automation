"use client";

import { useEffect, useState } from "react";
import { CalendarClock, CalendarPlus, Check, Lock, StickyNote, UserCheck } from "lucide-react";
import { InboxThread, StaffMember } from "./InboxTypes";

export default function PatientContextPane({
  thread,
  staffList,
  assigning,
  savingNote,
  onOpenReschedule,
  onOpenBookNew,
  onAssignColleague,
  onSaveInternalNote,
}: {
  thread: InboxThread | null;
  staffList: StaffMember[];
  assigning: boolean;
  savingNote: boolean;
  onOpenReschedule: () => void;
  onOpenBookNew: () => void;
  onAssignColleague: (assigneeUserId: string | null) => Promise<void>;
  onSaveInternalNote: (noteText: string) => Promise<void>;
}) {
  const [showAssignPicker, setShowAssignPicker] = useState(false);
  const [selectedAssignee, setSelectedAssignee] = useState("");
  const [showNoteComposer, setShowNoteComposer] = useState(false);
  const [noteInput, setNoteInput] = useState("");

  useEffect(() => {
    setSelectedAssignee(thread?.assigned_user_id || "");
    setShowAssignPicker(false);
    setShowNoteComposer(false);
    setNoteInput("");
  }, [thread?.id, thread?.assigned_user_id]);

  if (!thread) {
    return (
      <aside
        className="lg:col-span-3 bg-gt-surface border border-gt-line rounded-gt-card shadow-gt-card p-5 min-h-[680px] flex flex-col justify-between"
        aria-label="Patient context"
      >
        <div>
          <h2 className="text-[16px] font-bold text-gt-ink">Patient context</h2>
          <p className="text-[13px] text-gt-muted mt-3">
            Select a thread to view live booking details, assign a colleague, or save an internal desk note.
          </p>
        </div>
        <p className="text-[12px] text-gt-muted text-center flex items-center justify-center gap-1.5 pt-4 border-t border-gt-line">
          <Lock className="w-3.5 h-3.5" />
          Reception cannot see clinical notes.
        </p>
      </aside>
    );
  }

  const nextAppt = thread.patient_context?.next_appointment;
  const lastVisit = thread.patient_context?.last_visit;
  const internalNotes = thread.patient_context?.internal_notes || [];

  const handleAssignSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onAssignColleague(selectedAssignee || null);
    setShowAssignPicker(false);
  };

  const handleNoteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = noteInput.trim();
    if (!clean || savingNote) return;
    await onSaveInternalNote(clean);
    setNoteInput("");
    setShowNoteComposer(false);
  };

  return (
    <aside
      className="lg:col-span-3 bg-gt-surface border border-gt-line rounded-gt-card shadow-gt-card p-5 flex flex-col justify-between min-h-[680px] max-h-[780px] overflow-y-auto"
      aria-label="Patient context"
    >
      <div className="space-y-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[16px] font-bold text-gt-ink">Patient context</h2>
          {nextAppt?.is_late && (
            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-gt-warn-bg text-gt-warn">
              Late
            </span>
          )}
        </div>

        {/* DB-backed Details */}
        <div className="space-y-3.5 text-[13px]">
          <div>
            <span className="text-[12px] text-gt-muted block">Next appointment</span>
            {nextAppt ? (
              <div className="mt-0.5 flex items-center justify-between gap-2">
                <span className="font-semibold text-gt-ink">
                  {nextAppt.is_today ? "Today" : nextAppt.appointment_date} • {nextAppt.slot_time_display}
                </span>
                <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-gt-surface-low border border-gt-line text-gt-muted">
                  {nextAppt.status}
                </span>
              </div>
            ) : (
              <span className="font-medium text-gt-muted mt-0.5 block">None scheduled</span>
            )}
          </div>

          <div>
            <span className="text-[12px] text-gt-muted block">Doctor</span>
            <span className="font-semibold text-gt-ink mt-0.5 block">
              {nextAppt ? `${nextAppt.doctor_name}${nextAppt.room_number ? ` (Rm ${nextAppt.room_number})` : ""}` : "—"}
            </span>
          </div>

          <div>
            <span className="text-[12px] text-gt-muted block">Booking ID</span>
            <span className="font-semibold text-gt-ink mt-0.5 block">
              {nextAppt ? `${nextAppt.appointment_number} (${nextAppt.queue_token})` : "—"}
            </span>
          </div>

          <div>
            <span className="text-[12px] text-gt-muted block">Consent</span>
            <span className="font-semibold text-gt-ink mt-0.5 block">
              WhatsApp: {thread.patient_context?.consent_whatsapp ? "opted in" : "opted out"}
            </span>
          </div>

          <div>
            <span className="text-[12px] text-gt-muted block">Last visit</span>
            <span className="font-semibold text-gt-ink mt-0.5 block">
              {lastVisit ? `${lastVisit.appointment_date} • ${lastVisit.doctor_name}` : "No completed visits"}
            </span>
          </div>

          <div>
            <span className="text-[12px] text-gt-muted block">Assigned colleague</span>
            <span className="font-semibold text-gt-ink mt-0.5 block">
              {thread.assigned_user_name || "Unassigned"}
            </span>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="space-y-2 pt-1">
          <button
            type="button"
            disabled={!nextAppt}
            onClick={onOpenReschedule}
            className="w-full h-10 rounded-lg bg-gt-primary hover:bg-gt-primary-container text-white text-[13px] font-semibold transition-colors flex items-center justify-center gap-2 shadow-sm disabled:opacity-40"
          >
            <CalendarClock className="w-4 h-4" />
            Reschedule
          </button>

          <button
            type="button"
            onClick={onOpenBookNew}
            className="w-full h-10 rounded-lg bg-gt-surface border border-gt-line hover:bg-gt-surface-low text-gt-ink text-[13px] font-semibold transition-colors flex items-center justify-center gap-2"
          >
            <CalendarPlus className="w-4 h-4" />
            Book new appointment
          </button>

          <button
            type="button"
            onClick={() => setShowAssignPicker((prev) => !prev)}
            className="w-full h-10 rounded-lg bg-gt-surface border border-gt-line hover:bg-gt-surface-low text-gt-ink text-[13px] font-semibold transition-colors flex items-center justify-center gap-2"
          >
            <UserCheck className="w-4 h-4" />
            Assign to colleague
          </button>

          {showAssignPicker && (
            <form
              onSubmit={handleAssignSubmit}
              className="p-2.5 rounded-lg bg-gt-surface-low border border-gt-line space-y-2"
            >
              {staffList.length === 0 ? (
                <p className="text-[11px] text-gt-muted">
                  No staff accounts configured in tenant directory yet.
                </p>
              ) : (
                <>
                  <select
                    value={selectedAssignee}
                    onChange={(e) => setSelectedAssignee(e.target.value)}
                    className="w-full h-9 px-2.5 rounded-gt-input bg-gt-surface border border-gt-line text-[12px] text-gt-ink"
                  >
                    <option value="">Unassigned</option>
                    {staffList.map((s) => (
                      <option key={s.user_id} value={s.user_id}>
                        {s.full_name} ({s.role})
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    disabled={assigning}
                    className="w-full h-8 rounded bg-gt-primary text-white text-[12px] font-semibold hover:bg-gt-primary-container disabled:opacity-50 inline-flex items-center justify-center gap-1"
                  >
                    <Check className="w-3.5 h-3.5" />
                    {assigning ? "Saving..." : "Save assignment"}
                  </button>
                </>
              )}
            </form>
          )}

          <button
            type="button"
            onClick={() => setShowNoteComposer((prev) => !prev)}
            className="w-full h-10 rounded-lg bg-gt-surface border border-gt-line hover:bg-gt-surface-low text-gt-ink text-[13px] font-semibold transition-colors flex items-center justify-center gap-2"
          >
            <StickyNote className="w-4 h-4" />
            Add note (internal)
          </button>

          {showNoteComposer && (
            <form
              onSubmit={handleNoteSubmit}
              className="p-2.5 rounded-lg bg-gt-surface-low border border-gt-line space-y-2"
            >
              <textarea
                rows={3}
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                placeholder="Front-desk handoff / non-clinical reminder..."
                className="w-full p-2 rounded-gt-input bg-gt-surface border border-gt-line text-[12px] text-gt-ink focus:outline-none focus:ring-2 focus:ring-gt-primary"
              />
              <button
                type="submit"
                disabled={!noteInput.trim() || savingNote}
                className="w-full h-8 rounded bg-gt-primary text-white text-[12px] font-semibold hover:bg-gt-primary-container disabled:opacity-50"
              >
                {savingNote ? "Saving note..." : "Save internal note"}
              </button>
            </form>
          )}
        </div>

        {/* Saved Internal Non-Clinical Notes */}
        {internalNotes.length > 0 && (
          <div className="pt-2 border-t border-gt-line space-y-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-gt-muted block">
              Internal desk notes ({internalNotes.length})
            </span>
            <div className="space-y-1.5 max-h-36 overflow-y-auto">
              {internalNotes.map((n) => (
                <div
                  key={n.id}
                  className="p-2 rounded-lg bg-gt-surface-low border border-gt-line text-[12px]"
                >
                  <p className="text-gt-ink leading-snug">{n.text}</p>
                  <span className="text-[10px] text-gt-muted mt-1 block">
                    {n.author} • {new Date(n.created_at).toLocaleDateString()}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Clinical Boundary Notice */}
      <div className="pt-4 mt-4 border-t border-gt-line">
        <p className="text-[12px] text-gt-muted text-center flex items-center justify-center gap-1.5">
          <Lock className="w-3.5 h-3.5 shrink-0" />
          Reception cannot see clinical notes.
        </p>
      </div>
    </aside>
  );
}
