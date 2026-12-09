"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { WeekGrid } from "@/components/week-grid";
import { Modal } from "@/components/modal";
import type { Day, Time } from "@/lib/schedule";
import type { Teacher } from "@/lib/lessons";
import { ENGLISH_LEVELS, LESSON_GRADES, LESSON_LANGS, formatSlot, minutesLabel } from "@/lib/labels";
import { createLessonAction, type CreateLessonResult } from "../actions";

export type LessonSlotSummary = {
  start: string;
  minutes: number;
  past: boolean;
  /** id свободных преподавателей */
  free: string[];
  busy: { text: string; lessonId: string | null }[];
};

type Props = { days: Day[]; times: Time[]; slots: Record<string, LessonSlotSummary>; teachers: Teacher[]; lessonMinutes: number };

const teaches = (t: Teacher | undefined, lang: string) => !!t && (!lang || t.langs.length === 0 || t.langs.includes(lang));

export function LessonSlotsView(p: Props) {
  const [lang, setLang] = useState("");
  const [open, setOpen] = useState<LessonSlotSummary | null>(null);
  const byId = new Map(p.teachers.map((t) => [t.id, t]));
  const freeFor = (slot: LessonSlotSummary, l: string) => slot.free.filter((id) => teaches(byId.get(id), l));

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 mb-3 text-sm">
        <span className="text-gray-500">Язык урока:</span>
        {[["", "Любой"], ...Object.entries(LESSON_LANGS)].map(([k, l]) => (
          <button
            key={k}
            onClick={() => setLang(k)}
            className={`rounded-full px-3 py-1 border ${lang === k ? "bg-gray-900 text-white border-gray-900" : "bg-white border-gray-300"}`}
          >
            {l}
          </button>
        ))}
        <span className="ml-auto text-xs text-gray-500">GMT+5 · преподавателей: {p.teachers.length}</span>
      </div>

      <div className="card p-2 sm:p-4">
        <WeekGrid
          days={p.days}
          times={p.times}
          renderCell={(date, minutes) => {
            const slot = p.slots[`${date}|${minutes}`];
            if (!slot || slot.past) return <div className="h-9 rounded-md bg-gray-50" aria-label="Прошло" />;
            const free = freeFor(slot, lang).length;
            return (
              <button
                type="button"
                onClick={() => setOpen(slot)}
                className={`h-9 w-full rounded-md border flex flex-col items-center justify-center leading-none transition ${
                  free > 0 ? "bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100" : "bg-gray-100 border-gray-200 text-gray-400 hover:bg-gray-200"
                }`}
              >
                {free > 0 ? (
                  <>
                    <span className="font-semibold text-sm">{free}</span>
                    <span className="text-[10px] hidden sm:block mt-0.5">свободно</span>
                  </>
                ) : (
                  "—"
                )}
              </button>
            );
          }}
        />
        <div className="flex flex-wrap gap-x-4 gap-y-1 mt-3 text-xs text-gray-500">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded bg-emerald-100 border border-emerald-200" /> число свободных преподавателей
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-3 rounded bg-gray-100 border border-gray-200" /> занято
          </span>
          <span>Нажмите на окошко, чтобы записать ученика на пробный урок</span>
        </div>
      </div>

      {open && (
        <SlotDialog {...p} slot={open} lang={lang} freeFor={(l) => freeFor(open, l).map((id) => byId.get(id)!)} onClose={() => setOpen(null)} />
      )}
    </>
  );
}

type Done = Extract<CreateLessonResult, { ok: true }>;

function SlotDialog(p: Props & { slot: LessonSlotSummary; lang: string; freeFor: (lang: string) => Teacher[]; onClose: () => void }) {
  const [done, setDone] = useState<Done | null>(null);
  const title = `${formatSlot(p.slot.start)}–${minutesLabel(p.slot.minutes + p.lessonMinutes)}`;

  if (done)
    return (
      <Modal title="Пробный урок назначен" onClose={p.onClose}>
        <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-4 space-y-1">
          <div className="text-sm text-emerald-900">Преподаватель</div>
          <div className="text-xl font-semibold text-emerald-950">{done.teacherName}</div>
          <div className="text-sm text-emerald-900">{formatSlot(done.startsAt)}</div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Link href={`/lessons/${done.id}`} className="btn-secondary">
            Карточка урока
          </Link>
          <button className="btn-primary" onClick={p.onClose}>
            Готово
          </button>
        </div>
      </Modal>
    );

  return (
    <Modal title={title} onClose={p.onClose}>
      {p.slot.busy.length > 0 && (
        <div className="rounded-lg bg-gray-50 border border-gray-200 p-3 text-sm space-y-1">
          <div className="text-xs font-medium text-gray-500">Занято</div>
          {p.slot.busy.map((b, i) =>
            b.lessonId ? (
              <Link key={i} href={`/lessons/${b.lessonId}`} className="block text-gray-800 underline underline-offset-2">
                {b.text}
              </Link>
            ) : (
              <div key={i} className="text-gray-700">
                {b.text}
              </div>
            ),
          )}
        </div>
      )}
      {p.slot.free.length === 0 ? (
        <p className="text-sm text-gray-600">На это время свободных преподавателей нет.</p>
      ) : (
        <LessonForm {...p} onDone={setDone} />
      )}
    </Modal>
  );
}

function Pick({ value, set, options }: { value: string; set: (v: string) => void; options: [string, string][] }) {
  return (
    <div className="mt-1 grid gap-1 rounded-lg bg-gray-100 p-1" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map(([k, l]) => (
        <button key={k} type="button" onClick={() => set(k)} className={`rounded-md py-1.5 text-sm ${value === k ? "bg-white shadow-sm font-medium" : "text-gray-600"}`}>
          {l}
        </button>
      ))}
    </div>
  );
}

function LessonForm(p: { slot: LessonSlotSummary; lang: string; freeFor: (lang: string) => Teacher[]; onDone: (r: Done) => void }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [grade, setGrade] = useState("");
  const [language, setLanguage] = useState(p.lang);
  const [level, setLevel] = useState("");
  const [teacherId, setTeacherId] = useState("");
  const [comment, setComment] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const free = p.freeFor(language);
  const teacherOk = !teacherId || free.some((t) => t.id === teacherId);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(null);
    if (!name.trim()) return setErr("Укажите имя ученика");
    if (!phone.trim()) return setErr("Укажите номер телефона родителя");
    if (!grade) return setErr("Выберите класс обучения");
    if (!language) return setErr("Выберите язык");
    if (!level) return setErr("Выберите уровень английского");
    if (free.length === 0) return setErr("На это время нет свободного преподавателя этого языка");
    start(async () => {
      const r = await createLessonAction({ start: p.slot.start, studentName: name, parentPhone: phone, grade, language, level, comment, teacherId: teacherOk ? teacherId : "" });
      if (!r.ok) setErr(r.error);
      else {
        p.onDone(r);
        router.refresh();
      }
    });
  }

  return (
    <form className="space-y-3" onSubmit={submit}>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="block text-sm">
          Имя ученика *
          <input className="input mt-1" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </label>
        <label className="block text-sm">
          Номер телефона родителя *
          <input className="input mt-1" type="tel" inputMode="tel" placeholder="+7 7XX XXX XX XX" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </label>
      </div>
      <label className="block text-sm">
        Класс обучения *
        <select className="input mt-1" value={grade} onChange={(e) => setGrade(e.target.value)}>
          <option value="">— выберите —</option>
          {LESSON_GRADES.map((g) => (
            <option key={g} value={g}>
              {g}
            </option>
          ))}
        </select>
      </label>
      <div className="text-sm">
        Язык *
        <Pick value={language} set={setLanguage} options={Object.entries(LESSON_LANGS) as [string, string][]} />
      </div>
      <div className="text-sm">
        Уровень английского *
        <Pick value={level} set={setLevel} options={ENGLISH_LEVELS.map((l) => [l, l])} />
      </div>
      <label className="block text-sm">
        Преподаватель
        <select className="input mt-1" value={teacherOk ? teacherId : ""} onChange={(e) => setTeacherId(e.target.value)}>
          <option value="">Любой свободный ({free.length})</option>
          {free.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-sm">
        Комментарий для преподавателя
        <textarea className="input mt-1" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} />
      </label>
      {err && <p className="text-sm text-red-600">{err}</p>}
      <button className="btn-primary w-full py-2.5" disabled={pending}>
        {pending ? "Записываем…" : "Записать на пробный урок"}
      </button>
    </form>
  );
}
