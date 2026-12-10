"use client";
import { useState } from "react";
import { Modal } from "@/components/modal";
import { classError, hm, type CalHours } from "@/lib/classes";
import { db } from "./db";

const WD = ["Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота", "Воскресенье"];
const TIMES: number[] = [];
for (let m = 6 * 60; m <= 24 * 60; m += 30) TIMES.push(m);

type Row = { on: boolean; start: number; end: number };

/** График работы преподавателя: рабочие дни и часы */
export function HoursDialog(p: {
  teacherId: string;
  teacherName: string;
  hours: CalHours[];
  def: { start: number; end: number };
  onDone: (message: string) => void;
  onClose: () => void;
}) {
  const own = p.hours.filter((h) => h.teacher_id === p.teacherId);
  const [rows, setRows] = useState<Row[]>(() =>
    WD.map((_, i) => {
      const h = own.find((x) => x.weekday === i + 1);
      if (own.length === 0) return { on: true, start: p.def.start, end: p.def.end };
      return h ? { on: true, start: h.start, end: h.end } : { on: false, start: p.def.start, end: p.def.end };
    }),
  );
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const patch = (i: number, v: Partial<Row>) => setRows((r) => r.map((x, k) => (k === i ? { ...x, ...v } : x)));

  async function save(reset: boolean) {
    setErr(null);
    const list = reset ? [] : rows.map((r, i) => ({ weekday: i + 1, ...r })).filter((r) => r.on);
    if (!reset && list.length === 0) return setErr("Отметьте хотя бы один рабочий день");
    if (list.some((r) => r.end <= r.start)) return setErr("Конец рабочего дня должен быть позже начала");
    setBusy(true);
    const { error } = await db().rpc("teacher_hours_set", {
      p_teacher: p.teacherId,
      p_rows: list.map((r) => ({ weekday: r.weekday, start: r.start, end: r.end })),
    });
    setBusy(false);
    if (error) return setErr(classError(error.message));
    p.onDone(reset ? "График сброшен на общий" : "График работы сохранён");
  }

  return (
    <Modal title={`График работы: ${p.teacherName}`} onClose={p.onClose}>
      <p className="text-xs text-gray-500">
        Вне этих часов колонка в расписании серая, а окошки для пробных уроков закрыты. Обед, отпуск и больничный закрываются отдельно — в разделе
        «Пробные уроки» → «Расписание преподавателей».
      </p>
      <div className="space-y-1.5">
        {rows.map((r, i) => (
          <div key={i} className="flex items-center gap-2 text-sm">
            <label className="flex w-36 items-center gap-2">
              <input type="checkbox" checked={r.on} onChange={(e) => patch(i, { on: e.target.checked })} />
              {WD[i]}
            </label>
            {r.on ? (
              <>
                <select className="input w-auto py-1" value={r.start} onChange={(e) => patch(i, { start: Number(e.target.value) })} aria-label={`${WD[i]}: начало`}>
                  {TIMES.slice(0, -1).map((m) => (
                    <option key={m} value={m}>
                      {hm(m)}
                    </option>
                  ))}
                </select>
                <span className="text-gray-400">—</span>
                <select className="input w-auto py-1" value={r.end} onChange={(e) => patch(i, { end: Number(e.target.value) })} aria-label={`${WD[i]}: конец`}>
                  {TIMES.slice(1).map((m) => (
                    <option key={m} value={m}>
                      {m === 1440 ? "24:00" : hm(m)}
                    </option>
                  ))}
                </select>
              </>
            ) : (
              <span className="text-gray-400">выходной</span>
            )}
          </div>
        ))}
      </div>
      {err && <p className="text-sm text-red-600">{err}</p>}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className="btn-secondary" disabled={busy} onClick={() => save(true)}>
          Как у всех ({hm(p.def.start)}–{hm(p.def.end)})
        </button>
        <button type="button" className="tt-btn" disabled={busy} onClick={() => save(false)}>
          {busy ? "Сохраняю…" : "Сохранить"}
        </button>
      </div>
    </Modal>
  );
}
