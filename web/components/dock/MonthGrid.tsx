"use client";

import { useRef, useState } from "react";

interface MonthGridProps {
  selectedDate: string;
  todayDate: string;
  dotDates: Set<string>;
  onSelectDate: (ymd: string) => void;
  variant?: "dock" | "judge";
}

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] as const;
const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

function toYmd(year: number, monthIndex: number, day: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function DayCell({
  day,
  ymd,
  isToday,
  isSelected,
  hasDot,
  isJudge,
  onSelect,
}: {
  day: number;
  ymd: string;
  isToday: boolean;
  isSelected: boolean;
  hasDot: boolean;
  isJudge: boolean;
  onSelect: (ymd: string) => void;
}) {
  const selectedCls = isJudge
    ? "bg-neutral-900 font-semibold text-white"
    : "bg-[var(--glass-chip-bg)] font-semibold text-[var(--foreground)]";
  const idleCls = isJudge ? "text-neutral-700 hover:bg-neutral-100" : "hover:bg-white/10";
  return (
    <button
      type="button"
      onClick={() => onSelect(ymd)}
      aria-label={`${ymd}${isToday ? ", today" : ""}${hasDot ? ", has items" : ""}`}
      aria-pressed={isSelected}
      className={`relative mx-auto flex h-6 w-6 flex-col items-center justify-center rounded-full text-[11px] transition ${
        isSelected ? selectedCls : idleCls
      } ${isToday ? "ring-1 ring-[#2EE6C5]" : ""}`}
    >
      <span>{day}</span>
      {hasDot && (
        <span
          aria-hidden="true"
          className="absolute bottom-0.5 h-1 w-1 rounded-full bg-[#35C8FF]"
        />
      )}
    </button>
  );
}

/** Minimal week-number-free month calendar with today aurora ring, day dots, and swipe month change. */
export function MonthGrid({
  selectedDate,
  todayDate,
  dotDates,
  onSelectDate,
  variant = "dock",
}: MonthGridProps) {
  const [viewYear, setViewYear] = useState<number>(() => Number(todayDate.slice(0, 4)) || 2026);
  const [viewMonth, setViewMonth] = useState<number>(
    () => (Number(todayDate.slice(5, 7)) || 12) - 1
  );
  const swipeStartXRef = useRef<number | null>(null);

  const stepMonth = (delta: number) => {
    const next = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(next.getFullYear());
    setViewMonth(next.getMonth());
  };

  const firstWeekday = new Date(viewYear, viewMonth, 1).getDay();
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const monthLabel = `${MONTH_NAMES[viewMonth] ?? ""} ${viewYear}`;

  const cells: Array<{ day: number; ymd: string } | null> = [];
  for (let i = 0; i < firstWeekday; i += 1) cells.push(null);
  for (let d = 1; d <= daysInMonth; d += 1)
    cells.push({ day: d, ymd: toYmd(viewYear, viewMonth, d) });

  const isJudge = variant === "judge";
  const muted = isJudge ? "text-neutral-500" : "text-[var(--muted-color)]";

  return (
    <div
      onPointerDown={(e) => {
        swipeStartXRef.current = e.clientX;
      }}
      onPointerUp={(e) => {
        if (swipeStartXRef.current === null) return;
        const dx = e.clientX - swipeStartXRef.current;
        swipeStartXRef.current = null;
        if (dx < -45) stepMonth(1);
        else if (dx > 45) stepMonth(-1);
      }}
      className="select-none"
    >
      <div className="mb-1 flex items-center justify-between">
        <span className="text-[11px] font-semibold tracking-tight">{monthLabel}</span>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => stepMonth(-1)}
            aria-label="Previous month"
            className="flex h-7 w-7 items-center justify-center rounded-full text-xs hover:bg-white/10"
          >
            ‹
          </button>
          <button
            type="button"
            onClick={() => stepMonth(1)}
            aria-label="Next month"
            className="flex h-7 w-7 items-center justify-center rounded-full text-xs hover:bg-white/10"
          >
            ›
          </button>
        </div>
      </div>

      <div className={`mb-0.5 grid grid-cols-7 text-center text-[9px] font-medium ${muted}`}>
        {WEEKDAYS.map((w) => (
          <div key={w}>{w}</div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-y-0 text-center tabular-nums">
        {cells.map((cell, idx) =>
          cell ? (
            <DayCell
              key={cell.ymd}
              day={cell.day}
              ymd={cell.ymd}
              isToday={cell.ymd === todayDate}
              isSelected={cell.ymd === selectedDate}
              hasDot={dotDates.has(cell.ymd)}
              isJudge={isJudge}
              onSelect={onSelectDate}
            />
          ) : (
            <div key={`blank-${idx}`} className="h-6" />
          )
        )}
      </div>
    </div>
  );
}
