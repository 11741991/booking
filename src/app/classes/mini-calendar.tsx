"use client";
import { useState } from "react";
import { shiftDate, weekStart } from "@/lib/dates";
import { MONTHS_NOM, weekdayOf } from "@/lib/classes";

const WD = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];

/** Мини-календарь месяца в боковой панели */
export function MiniCalendar(p: { date: string; today: string; weekMode: boolean; onPick: (date: string) => void }) {
  const [month, setMonth] = useState(p.date.slice(0, 7));
  const [seen, setSeen] = useState(p.date);
  // выбранный день сменили снаружи (стрелки, «Сегодня») — показываем его месяц
  if (seen !== p.date) {
    setSeen(p.date);
    setMonth(p.date.slice(0, 7));
  }
  const [y, m] = month.split("-").map(Number);
  const first = `${month}-01`;
  const gridStart = shiftDate(first, -(weekdayOf(first) - 1));
  const daysIn = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const rows = Math.ceil((weekdayOf(first) - 1 + daysIn) / 7);
  const move = (d: number) => setMonth(new Date(Date.UTC(y, m - 1 + d, 1)).toISOString().slice(0, 7));
  const selWeek = weekStart(p.date);

  return (
    <div className="tt-mini">
      <div className="flex items-center justify-between mb-2">
        <button type="button" className="tt-mini-nav" onClick={() => move(-1)} aria-label="Предыдущий месяц">
          ‹
        </button>
        <div className="text-sm font-semibold">
          {MONTHS_NOM[m - 1]} {y}
        </div>
        <button type="button" className="tt-mini-nav" onClick={() => move(1)} aria-label="Следующий месяц">
          ›
        </button>
      </div>
      <div className="grid grid-cols-7 text-center text-[11px] text-white/60 mb-1">
        {WD.map((w) => (
          <span key={w}>{w}</span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-y-0.5">
        {Array.from({ length: rows * 7 }, (_, i) => {
          const d = shiftDate(gridStart, i);
          const other = d.slice(0, 7) !== month;
          const isSel = d === p.date;
          const isToday = d === p.today;
          const inWeek = p.weekMode && weekStart(d) === selWeek;
          return (
            <button
              key={d}
              type="button"
              onClick={() => p.onPick(d)}
              aria-label={d}
              aria-current={isSel ? "date" : undefined}
              className={`tt-mini-day ${other ? "tt-mini-other" : ""} ${inWeek ? "tt-mini-week" : ""} ${isToday ? "tt-mini-today" : ""} ${
                isSel ? "tt-mini-sel" : ""
              }`}
            >
              {Number(d.slice(8))}
            </button>
          );
        })}
      </div>
    </div>
  );
}
