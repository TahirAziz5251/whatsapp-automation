"use client";

import React, { useEffect, useState } from "react";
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
      return "bg-gt-primary hover:opacity-90";
    case "BUSY":
      return "bg-[#5FA89E] hover:opacity-90";
    case "LIGHT":
      return "bg-[#C2E2DD] hover:opacity-90";
    case "BREAK":
      return "bg-gt-warn-bg border border-gt-warn/30 hover:opacity-90";
    default:
      return "bg-[#EEF2F5] hover:bg-[#E4EBEF]";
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
    <section className="bg-gt-surface rounded-xl p-6 border border-gt-line/80 shadow-sm flex flex-col">
      {/* Matrix Header matching Stitch code.html L138 */}
      <div className="mb-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <h3 className="text-[16px] font-bold text-gt-ink">
            Weekly availability (read-only for reception)
          </h3>
          {filteredDoctorName && (
            <span className="px-2.5 py-0.5 rounded-full bg-gt-primary-50 text-gt-primary text-[11.5px] font-semibold">
              {filteredDoctorName}
            </span>
          )}
        </div>
        <span className="text-[12px] text-gt-muted tabular-nums">
          {weekRangeLabel}
        </span>
      </div>

      {/* Clean Heatmap Grid Container matching Stitch code.html L142-244 */}
      {rows.length === 0 ? (
        <div className="py-10 text-center text-[13px] text-gt-muted border border-dashed border-gt-line rounded-xl">
          No active weekly doctor schedules found in database for this branch.
        </div>
      ) : (
        <div className="overflow-x-auto pb-2">
          <div className="min-w-[740px] flex flex-col gap-2">
            {/* Day Columns Header */}
            <div className="grid grid-cols-[56px_repeat(7,1fr)] items-center text-center text-[12px] font-semibold text-gt-muted py-1 gap-3">
              <div />
              {columns.map((col) => (
                <div
                  key={col.date}
                  className={col.is_today ? "text-gt-primary font-bold" : "text-gt-muted"}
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
                className="grid grid-cols-[56px_repeat(7,1fr)] items-center gap-3 text-right"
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
                      className={`h-9 rounded-lg transition-all cursor-pointer ${getCellStyle(
                        cell
                      )} ${isSelected ? "ring-2 ring-gt-focus ring-offset-1" : ""}`}
                    />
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

      {/* Legend & Admin Helper Notice matching Stitch code.html L246-270 */}
      <div className="mt-4 pt-2 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-4 text-[12px] font-medium text-gt-muted">
          <div className="flex items-center gap-2">
            <span className="w-3 h-3 rounded-sm bg-gt-primary" />
            <span>Booked</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-3 h-3 rounded-sm bg-[#5FA89E]" />
            <span>Busy</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-3 h-3 rounded-sm bg-[#C2E2DD]" />
            <span>Light</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-3 h-3 rounded-sm bg-[#EEF2F5]" />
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
