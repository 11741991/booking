"use client";
import { useState } from "react";
import { Modal } from "@/components/modal";
import { isDate, shiftDate } from "@/lib/dates";
import { classError, hm, shortDate, toIso, type CalLesson, type CalTeacher, type Student, type Subject } from "@/lib/classes";
import { db } from "./db";
import { StudentPicker } from "./student-picker";

export type FormInit = {
  mode: "create" | "edit" | "move";
  lesson?: CalLesson;
  teacherId: string;
  date: string;
  start: number;
  minutes: number;
};

type Props = {
  init: FormInit;
  teachers: CalTeacher[];
  subjects: Subject[];
  /** можно ли менять преподавателя (РОП и админ) */
  pickTeacher: boolean;
  /** предупреждение о нерабочем времени; null — всё в порядке */
  warn: (teacherId: string, date: string, start: number, end: number) => string | null;
  onDone: (message: string) => void;
  onClose: () => void;
};

const DURATIONS = [30, 45, 60, 90, 120];
const durLabel = (m: number) => (m < 60 ? `${m} мин` : m % 60 === 0 ? `${m / 60} ч` : `${Math.floor(m / 60)} ч ${m % 60} мин`);
const parseTime = (t: string) => {
  const m = t.match(/^(\d{1,2}):(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

export function LessonForm(p: Props) {
  const { init } = p;
  const l = init.lesson;
  const trial = l?.kind === "trial";
  const [teacherId, setTeacherId] = useState(init.teacherId);
  const [date, setDate] = useState(init.date);
  const [time, setTime] = useState(hm(init.start));
  const [minutes, setMinutes] = useState(init.minutes);
  const [student, setStudent] = useState<Student | null>(
    l?.student_id ? { id: l.student_id, name: l.student, phone: l.phone, parent_phone: l.parent_phone } : null,
  );
  const defaultSubject = () => {
    if (l?.subject_id) return l.subject_id;
    const langs = p.teachers.find((t) => t.id === init.teacherId)?.langs ?? [];
    return langs.length === 1 ? (p.subjects.find((s) => s.lang === langs[0])?.id ?? "") : "";
  };
  const [subjectId, setSubjectId] = useState(defaultSubject);
  const [comment, setComment] = useState(l?.comment ?? "");
  const [repeat, setRepeat] = useState<"once" | "weekly">("once");
  const [until, setUntil] = useState(shiftDate(init.date, 7 * 12));
  const [err, setErr] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const showDetails = init.mode !== "move";
  const title = init.mode === "create" ? "Новое занятие" : init.mode === "move" ? "Перенести занятие" : "Изменить занятие";
  const durations = DURATIONS.includes(minutes) ? DURATIONS : [...DURATIONS, minutes].sort((a, b) => a - b);

  async function submit(force: boolean) {
    setErr(null);
    const start = parseTime(time);
    if (!teacherId) return setErr("Выберите преподавателя");
    if (!isDate(date)) return setErr("Укажите дату");
    if (start === null) return setErr("Укажите время начала");
    if (start + minutes > 1440) return setErr("Занятие должно закончиться до полуночи");
    if (showDetails && !trial && !student) return setErr("Выберите ученика или создайте нового");
    if (showDetails && !subjectId) return setErr("Выберите предмет");
    if (init.mode === "create" && repeat === "weekly" && (!isDate(until) || until < date)) return setErr("Укажите, до какой даты повторять");

    const timeChanged = !l || teacherId !== l.teacher_id || date !== init.date || start !== init.start || minutes !== init.minutes;
    if (timeChanged && !force) {
      const w = p.warn(teacherId, date, start, start + minutes);
      if (w) return setWarning(w);
    }
    setWarning(null);
    setBusy(true);
    const iso = toIso(date, start);

    if (init.mode === "create") {
      const { data, error } = await db().rpc("class_create", {
        p_teacher: teacherId,
        p_start: iso,
        p_minutes: minutes,
        p_student: student!.id,
        p_subject: subjectId,
        p_comment: comment,
        p_repeat_until: repeat === "weekly" ? until : null,
      });
      setBusy(false);
      if (error) return setErr(classError(error.message));
      const r = data as { created: number; skipped: string[] };
      const skipped = r.skipped?.length ? ` Пропущены даты, где время уже занято: ${r.skipped.join(", ")}.` : "";
      return p.onDone(repeat === "weekly" ? `Добавлено занятий: ${r.created}, по ${shortDate(until)}.${skipped}` : "Занятие добавлено");
    }

    if (timeChanged) {
      const { error } = await db().rpc("class_move", { p_id: l!.id, p_teacher: teacherId, p_start: iso, p_minutes: minutes });
      if (error) {
        setBusy(false);
        return setErr(classError(error.message));
      }
    }
    if (showDetails) {
      const { error } = await db().rpc("class_update", { p_id: l!.id, p_student: student?.id ?? null, p_subject: subjectId, p_comment: comment });
      if (error) {
        setBusy(false);
        return setErr(classError(error.message));
      }
    }
    setBusy(false);
    p.onDone(init.mode === "move" ? "Занятие перенесено" : "Изменения сохранены");
  }

  return (
    <Modal title={title} onClose={p.onClose}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          submit(false);
        }}
      >
        <label className="block text-sm">
          Преподаватель
          <select className="input mt-1" value={teacherId} onChange={(e) => setTeacherId(e.target.value)} disabled={!p.pickTeacher}>
            {!teacherId && <option value="">— выберите —</option>}
            {p.teachers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>

        <div className="grid grid-cols-3 gap-2">
            <label className="block text-sm">
              Дата
              <input type="date" className="input mt-1" value={date} onChange={(e) => setDate(e.target.value)} required />
            </label>
            <label className="block text-sm">
              Начало
              <input type="time" step={900} className="input mt-1" value={time} onChange={(e) => setTime(e.target.value)} required />
            </label>
            <label className="block text-sm">
              Длительность
              <select className="input mt-1" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
                {durations.map((d) => (
                  <option key={d} value={d}>
                    {durLabel(d)}
                  </option>
                ))}
              </select>
            </label>
        </div>

        {showDetails && (
          <>
            <div className="text-sm">
              Ученик
              {trial ? (
                <div className="mt-1 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm">
                  <span className="font-medium">{l?.student}</span>
                  <span className="block text-xs text-gray-500">Данные ученика меняются в карточке пробного урока</span>
                </div>
              ) : (
                <StudentPicker value={student} onChange={setStudent} />
              )}
            </div>
            <label className="block text-sm">
              Предмет
              <select className="input mt-1" value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
                <option value="">— выберите —</option>
                {p.subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm">
              Комментарий
              <textarea className="input mt-1" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Необязательно" />
            </label>
          </>
        )}

        {init.mode === "create" && (
          <div className="text-sm">
            Повтор
            <div className="mt-1 grid grid-cols-2 gap-1 rounded-lg bg-gray-100 p-1">
              {(
                [
                  ["once", "Разово"],
                  ["weekly", "Каждую неделю"],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setRepeat(k)}
                  className={`rounded-md py-1.5 text-sm ${repeat === k ? "bg-white shadow-sm font-medium" : "text-gray-600"}`}
                >
                  {label}
                </button>
              ))}
            </div>
            {repeat === "weekly" && (
              <label className="mt-2 flex items-center gap-2 text-sm text-gray-700">
                повторять по
                <input type="date" className="input w-auto py-1" value={until} min={date} onChange={(e) => setUntil(e.target.value)} />
              </label>
            )}
          </div>
        )}

        {err && <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>}
        {warning && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <p>{warning}</p>
            <div className="mt-2 flex gap-2">
              <button type="button" className="tt-btn px-3 py-1.5" disabled={busy} onClick={() => submit(true)}>
                Всё равно сохранить
              </button>
              <button type="button" className="btn-secondary px-3 py-1.5" onClick={() => setWarning(null)}>
                Выбрать другое время
              </button>
            </div>
          </div>
        )}

        {!warning && (
          <div className="grid grid-cols-2 gap-2 pt-1">
            <button type="button" className="btn-secondary" onClick={p.onClose}>
              Отмена
            </button>
            <button className="tt-btn" disabled={busy}>
              {busy ? "Сохраняю…" : init.mode === "create" ? "Записать" : "Сохранить"}
            </button>
          </div>
        )}
      </form>
    </Modal>
  );
}
