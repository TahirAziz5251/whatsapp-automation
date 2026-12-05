"use client";

import React, { useEffect, useState } from "react";
import { CalendarRange, Info } from "lucide-react";
import { WeeklyMatrixCell, WeeklyMatrixColumn, WeeklyMatrixRow } from "./DoctorsTypes";

interface WeeklyAvailabilityMatrixProps {
  columns: WeeklyMatrixColumn[];
  rows: WeeklyMatrixRow[];
  weekRangeLabel: string;
  filteredDoctorName?: string | null;
}

function getCellStyle(cell: WeeklyMatrixCell): string {
  switch (cell.load_level) {
    case "BOOKED":
      return "bg-gt-primary text-white hover:opacity-90";
    case "BUSY":
      return "bg-[#3b6564] text-white hover:opacity-90";
    case "LIGHT":
      return "bg-[#bbe8e6] text-[#3f6a68] hover:opacity-90";
    case "BREAK":
      return "bg-gt-warn-bg text-gt-warn border border-gt-warn/30 hover:opacity-90";
    default:
      return "bg-[#dee3e3] text-gt-muted hover:bg-[#d5dbdb]";
  }
}

export default function WeeklyAvailabilityMatrix({
  columns,
  rows,
  weekRangeLabel,
  filteredDoctorName,
}: WeeklyAvailabilityMatrixProps) {
  const [selectedCell, setSelectedCell] = useState<WeeklyMatrixCell | null>(null);

  // Keep drill-down synchronized whenever matrix rows or doctor filter changes (no stale cell counts)
  useEffect(() => {
    if (!selectedCell) return;
    const matchedRow = rows.find((r) => r.hour === selectedCell.hour);
    const matchedCell = matchedRow?.cells.find(
      (c) => c.date === selectedCell.date && c.hour === selectedCell.hour
    );
    setSelectedCell(matchedCell || null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, filteredDoctorName]);

  return (
    <section className="bg-gt-surface rounded-xl p-5 sm:p-6 shadow-sm border border-gt-line/70 flex flex-col">
      {/* Header matching uploaded Doctor&Availability code.html L214-228 */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
        <div className="flex flex-wrap items-center gap-2">
          <CalendarRange className="w-5 h-5 text-gt-primary shrink-0" />
          <h3 className="text-[16px] font-bold text-gt-ink">Weekly availability</h3>
          <span className="px-2 py-0.5 rounded-full bg-gt-surface-low border border-gt-line text-gt-muted text-[10.5px] font-bold uppercase tracking-wider">
            Read-only for reception
          </span>
          {filteredDoctorName && (
            <span className="px-2.5 py-0.5 rounded-full bg-gt-primary-50 text-gt-primary text-[11.5px] font-semibold">
              {filteredDoctorName}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 text-gt-muted text-[12px]">
          <Info className="w-4 h-4 shrink-0" />
          <span>
            Slots update automatically with confirmed WhatsApp bookings ({weekRangeLabel})
          </span>
        </div>
      </div>

      {/* Heatmap Grid Container matching code.html L229-331 */}
      {rows.length === 0 ? (
        <div className="py-10 text-center text-[13px] text-gt-muted border border-dashed border-gt-line rounded-xl">
          No active weekly doctor schedules found in database for this branch.
        </div>
      ) : (
        <div className="overflow-x-auto pb-2">
          <div className="min-w-[760px] flex flex-col gap-2">
            {/* Day Columns Header */}
            <div className="grid grid-cols-[64px_repeat(7,1fr)] items-center text-center text-[13px] font-semibold text-gt-muted py-1 gap-2">
              <div />
              {columns.map((col) => (
                <div
                  key={col.date}
                  className={col.is_today ? "text-gt-primary font-bold" : col.day_index >= 5 ? "text-gt-muted" : "text-gt-ink"}
                  title={`${col.day_name}, ${col.date_label}`}
                >
                  {col.day_short}
                </div>
              ))}
            </div>

            {/* Dynamic Hourly Rows derived strictly from DB schedules */}
            {rows.map((row) => (
              <div
                key={row.hour}
                className="grid grid-cols-[64px_repeat(7,1fr)] items-center gap-2 text-right"
              >
                <span className="text-[12px] font-medium text-gt-muted pr-2 tabular-nums">
                  {row.hour_label}
                </span>

                {row.cells.map((cell) => {
                  const isSelected =
                    selectedCell?.date === cell.date && selectedCell?.hour === cell.hour;
                  const tooltip = cell.outside_schedule
                    ? `${cell.day_short} ${cell.hour_label} - ${cell.booked_count} walk-in visit(s) outside scheduled shift`
                    : cell.capacity_slots > 0
                    ? `${cell.day_short} ${cell.hour_label} - ${cell.label} (${cell.booked_count}/${cell.capacity_slots} booked)`
                    : `${cell.day_short} ${cell.hour_label} - Off / break`;
                  return (
                    <button
                      key={`${cell.date}-${cell.hour}`}
                      type="button"
                      onClick={() =>
                        setSelectedCell((prev) =>
                          prev?.date === cell.date && prev?.hour === cell.hour ? null : cell
                        )
                      }
                      title={tooltip}
                      aria-label={tooltip}
                      className={`h-10 rounded-lg transition-opacity cursor-pointer flex items-center justify-center text-[10.5px] font-bold uppercase tracking-wide ${getCellStyle(
                        cell
                      )} ${isSelected ? "ring-2 ring-gt-focus ring-offset-1" : ""}`}
                    >
                      {cell.label}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Interactive Cell Drill-Down on Click (Zero Hallucination DB Telemetry) */}
      {selectedCell && (
        <div className="mt-3 p-3 rounded-lg bg-gt-surface-low border border-gt-line flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[12px]">
          <div>
            <span className="font-bold text-gt-ink">
              {selectedCell.day_name} ({selectedCell.date}) • {selectedCell.hour_label}
            </span>
            <span className="text-gt-muted ml-2">
              {selectedCell.outside_schedule
                ? `${selectedCell.booked_count} walk-in visit(s) (outside scheduled shift)`
                : selectedCell.capacity_slots > 0
                ? `${selectedCell.booked_count} booked / ${selectedCell.capacity_slots} slots (${selectedCell.label})`
                : "Off / no doctor scheduled"}
            </span>
          </div>
          {selectedCell.doctors.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {selectedCell.doctors.map((d) => (
                <span
                  key={d.doctor_id}
                  className="px-2 py-0.5 rounded-md bg-gt-surface border border-gt-line text-[11px] text-gt-ink"
                >
                  {d.doctor_name} ({d.room_number}):{" "}
                  <strong className="tabular-nums">
                    {d.booked_count}/{d.capacity_slots}
                  </strong>
                  {d.is_on_break ? " • Break" : ""}
                  {d.is_late ? ` • Late +${d.late_minutes || 0}m` : ""}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Legend & Admin Helper Notice matching code.html L333-358 */}
      <div className="mt-5 pt-4 border-t border-gt-line flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-4 text-[12px] font-medium text-gt-ink">
          <div className="flex items-center gap-2">
            <span className="w-3.5 h-3.5 rounded bg-gt-primary" />
            <span>Booked</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-3.5 h-3.5 rounded bg-[#3b6564]" />
            <span>Busy</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-3.5 h-3.5 rounded bg-[#bbe8e6]" />
            <span>Light</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-3.5 h-3.5 rounded bg-[#dee3e3]" />
            <span>Off / break</span>
          </div>
        </div>

        <p className="text-[12px] text-gt-muted">
          Schedule changes are made by the clinic admin. Reception can flag late or break.
        </p>
      </div>
    </section>
  );
}
