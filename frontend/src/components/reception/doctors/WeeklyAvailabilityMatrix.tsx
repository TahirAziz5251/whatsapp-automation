"use client";

import React, { useState } from "react";
import { CalendarDays, Info } from "lucide-react";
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
      return "bg-gt-primary-100 text-gt-primary hover:bg-gt-primary-50 border border-gt-primary/15";
    case "BREAK":
      return "bg-gt-warn-bg text-gt-warn border border-gt-warn/30";
    default:
      return "bg-gt-surface-low text-gt-muted border border-gt-line/60";
  }
}

export default function WeeklyAvailabilityMatrix({
  columns,
  rows,
  weekRangeLabel,
  filteredDoctorName,
}: WeeklyAvailabilityMatrixProps) {
  const [selectedCell, setSelectedCell] = useState<WeeklyMatrixCell | null>(null);

  return (
    <section className="bg-gt-surface rounded-gt-card border border-gt-line p-5 shadow-xs flex flex-col">
      {/* Matrix Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
        <div className="flex flex-wrap items-center gap-2">
          <CalendarDays className="w-5 h-5 text-gt-primary" />
          <h3 className="text-[16px] font-bold text-gt-ink">Weekly availability</h3>
          <span className="px-2.5 py-0.5 rounded-full bg-gt-surface-low border border-gt-line text-gt-muted text-[10.5px] font-bold uppercase tracking-wider">
            Read-only for reception
          </span>
          {filteredDoctorName && (
            <span className="px-2.5 py-0.5 rounded-full bg-gt-primary-50 text-gt-primary text-[11px] font-semibold">
              {filteredDoctorName}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 text-[12px] text-gt-muted">
          <Info className="w-4 h-4 shrink-0 text-gt-primary" />
          <span>
            Week {weekRangeLabel} • Slots sync live from bookings
          </span>
        </div>
      </div>

      {/* Responsive Heatmap Grid */}
      {rows.length === 0 ? (
        <div className="py-10 text-center text-[13px] text-gt-muted border border-dashed border-gt-line rounded-xl">
          No active weekly doctor schedules found in database for this branch.
        </div>
      ) : (
        <div className="overflow-x-auto pb-2">
          <div className="min-w-[740px] flex flex-col gap-2">
            {/* Columns Header */}
            <div className="grid grid-cols-[68px_repeat(7,1fr)] items-center text-center py-1 gap-2">
              <div />
              {columns.map((col) => (
                <div key={col.date} className="flex flex-col items-center">
                  <span
                    className={`text-[13px] font-bold ${
                      col.is_today ? "text-gt-primary" : "text-gt-ink"
                    }`}
                  >
                    {col.day_short}
                  </span>
                  <span
                    className={`text-[10.5px] tabular-nums ${
                      col.is_today
                        ? "text-gt-primary font-semibold"
                        : "text-gt-muted"
                    }`}
                  >
                    {col.date_label}
                  </span>
                </div>
              ))}
            </div>

            {/* Dynamic Hourly Rows */}
            {rows.map((row) => (
              <div
                key={row.hour}
                className="grid grid-cols-[68px_repeat(7,1fr)] items-center gap-2"
              >
                <span className="text-[12px] font-medium text-gt-muted text-right pr-2 tabular-nums">
                  {row.hour_label}
                </span>

                {row.cells.map((cell) => {
                  const isSelected =
                    selectedCell?.date === cell.date && selectedCell?.hour === cell.hour;
                  const tooltip =
                    cell.capacity_slots > 0
                      ? `${cell.day_short} ${cell.hour_label} — ${cell.label} (${cell.booked_count}/${cell.capacity_slots} booked)`
                      : `${cell.day_short} ${cell.hour_label} — No doctor scheduled`;
                  return (
                    <button
                      key={`${cell.date}-${cell.hour}`}
                      type="button"
                      onClick={() => setSelectedCell(cell)}
                      title={tooltip}
                      className={`h-10 rounded-lg text-[10.5px] font-bold uppercase tracking-wide flex items-center justify-center gap-1 transition-all ${getCellStyle(
                        cell
                      )} ${isSelected ? "ring-2 ring-gt-focus ring-offset-1" : ""}`}
                    >
                      <span>{cell.label}</span>
                      {cell.capacity_slots > 0 && (
                        <span className="opacity-80 font-mono text-[9.5px] normal-case">
                          {cell.booked_count}/{cell.capacity_slots}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Selected Cell Live Breakdown Drawer/Strip */}
      {selectedCell && (
        <div className="mt-3 p-3 rounded-lg bg-gt-surface-low border border-gt-line flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[12px]">
          <div>
            <span className="font-bold text-gt-ink">
              {selectedCell.day_name} ({selectedCell.date}) • {selectedCell.hour_label}
            </span>
            <span className="text-gt-muted ml-2">
              {selectedCell.capacity_slots > 0
                ? `${selectedCell.booked_count} booked of ${selectedCell.capacity_slots} slot capacity`
                : "No scheduled doctors during this hour"}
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
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Legend & Admin Helper Notice */}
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
            <span className="w-3.5 h-3.5 rounded bg-gt-primary-100 border border-gt-primary/20" />
            <span>Light</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-3.5 h-3.5 rounded bg-gt-surface-low border border-gt-line" />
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
