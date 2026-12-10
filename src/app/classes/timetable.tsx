"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { REASON_LABELS } from "@/lib/labels";
import { shiftDate, weekStart } from "@/lib/dates";
import {
  DAY,
  classError,
  clipToDay,
  dayTitle,
  hm,
  initials,
  shortDate,
  shownStatus,
  toIso,
  toLocal,
  weekTitle,
  workRange,
  type CalData,
  type CalLesson,
  type CalTeacher,
  type StatusDef,
  type Subject,
} from "@/lib/classes";
import { db } from "./db";
import { Grid, type Col, type DropTarget } from "./grid";
import { MiniCalendar } from "./mini-calendar";
import { LessonForm, type FormInit } from "./lesson-form";
import { LessonPanel } from "./lesson-panel";
import { HoursDialog } from "./hours-dialog";
import { StatusIcon } from "./icons";

type Props = {
  me: { id: string; manager: boolean };
  teachers: CalTeacher[];
  subjects: Subject[];
  statuses: StatusDef[];
  defHours: { start: number; end: number };
  now: number;
  initial: { date: string; view: "day" | "week"; teacher: string };
};

const WD_SHORT = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
const norm = (s: string) => s.toLowerCase().replaceAll("ё", "е").trim();

const NARROW = "(max-width: 767px)";
const subscribeNarrow = (cb: () => void) => {
  const mq = window.matchMedia(NARROW);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
};

export function Timetable(p: Props) {
  const [date, setDate] = useState(p.initial.date);
  const [view, setView] = useState<"day" | "week">(p.initial.view);
  const [teacher, setTeacher] = useState(p.initial.teacher);
  const [subject, setSubject] = useState("");
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [sideOpen, setSideOpen] = useState(false);
  const [mobileIdx, setMobileIdx] = useState(0);

  const [data, setData] = useState<CalData | null>(null);
  const [loadedWeek, setLoadedWeek] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [now, setNow] = useState(p.now);
  const [scrollKey, setScrollKey] = useState(0);

  const [form, setForm] = useState<FormInit | null>(null);
  const [panelId, setPanelId] = useState<string | null>(null);
  const [hoursFor, setHoursFor] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ text: string; yes: () => void } | null>(null);
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const narrow = useSyncExternalStore(
    subscribeNarrow,
    () => window.matchMedia(NARROW).matches,
    () => false,
  );
  const req = useRef(0);
  const scrolled = useRef(false);

  const week = weekStart(date);
  const nowLocal = toLocal(new Date(now).toISOString());
  const today = nowLocal.date;

  const load = useCallback(async (w: string) => {
    const id = ++req.current;
    const { data: d, error } = await db().rpc("class_calendar", { p_from: w, p_to: shiftDate(w, 6) });
    if (id !== req.current) return;
    if (error) return setLoadError(classError(error.message));
    setLoadError(null);
    setData(d as CalData);
    setLoadedWeek(w);
    if (!scrolled.current) {
      scrolled.current = true;
      setScrollKey((k) => k + 1);
    }
  }, []);

  // данные недели: при открытии, при смене недели, раз в минуту и при возврате на вкладку
  useEffect(() => {
    const first = setTimeout(() => load(week), 0);
    const t = setInterval(() => load(week), 60_000);
    const onFocus = () => load(week);
    window.addEventListener("focus", onFocus);
    return () => {
      clearTimeout(first);
      clearInterval(t);
      window.removeEventListener("focus", onFocus);
    };
  }, [week, load]);

  // линия текущего времени
  useEffect(() => {
    const first = setTimeout(() => setNow(Date.now()), 0);
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, []);

  // выбор дня, вида и преподавателя остаётся в адресе страницы
  useEffect(() => {
    const q = new URLSearchParams();
    if (date !== today) q.set("date", date);
    if (view === "week") q.set("view", "week");
    if (teacher) q.set("teacher", teacher);
    const s = q.toString();
    window.history.replaceState(null, "", s ? `/classes?${s}` : "/classes");
  }, [date, view, teacher, today]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.ok ? 4000 : 8000);
    return () => clearTimeout(t);
  }, [toast]);

  const ready = loadedWeek === week && data !== null;
  const lessons = useMemo(() => (ready ? data.lessons : []), [ready, data]);
  const blocks = ready ? data.blocks : [];
  const hours = useMemo(() => data?.hours ?? [], [data]);

  const statusMap = useMemo(() => Object.fromEntries(p.statuses.map((s) => [s.code, s])), [p.statuses]);
  const subjectMap = useMemo(() => Object.fromEntries(p.subjects.map((s) => [s.id, s.name])), [p.subjects]);
  const teacherMap = useMemo(() => Object.fromEntries(p.teachers.map((t) => [t.id, t.name])), [p.teachers]);
  const teacherSub = (t: CalTeacher) =>
    t.langs.length > 0
      ? t.langs
          .map((l) => p.subjects.find((s) => s.lang === l)?.name ?? "")
          .filter(Boolean)
          .join(" · ")
      : "Преподаватель";

  const nowHour = weekStart(today) === week ? Math.floor(nowLocal.min / 60) : null;
  // какие часы показывать: с 8 до 22, шире — если есть занятия или график за этими рамками
  const [viewStart, viewEnd] = useMemo(() => {
    let a = Math.min(8 * 60, p.defHours.start);
    let b = Math.max(22 * 60, p.defHours.end);
    for (const h of hours) {
      a = Math.min(a, h.start);
      b = Math.max(b, h.end);
    }
    for (const l of lessons) {
      const s = toLocal(l.starts_at).min;
      const len = Math.round((new Date(l.ends_at).getTime() - new Date(l.starts_at).getTime()) / 60_000);
      a = Math.min(a, s);
      b = Math.max(b, Math.min(DAY, s + len));
    }
    // линия текущего времени должна быть видна и поздно вечером, и рано утром
    if (nowHour !== null) {
      a = Math.min(a, nowHour * 60);
      b = Math.max(b, Math.min(DAY, (nowHour + 2) * 60));
    }
    return [Math.floor(a / 60) * 60, Math.ceil(b / 60) * 60];
  }, [lessons, hours, p.defHours, nowHour]);

  const filtered = useMemo(() => {
    const text = norm(search);
    const digits = search.replace(/\D/g, "");
    return lessons.filter((l) => {
      if (teacher && l.teacher_id !== teacher) return false;
      if (subject && l.subject_id !== subject) return false;
      if (status && shownStatus(l) !== status) return false;
      if (!text) return true;
      if (norm(l.student).includes(text)) return true;
      if (digits.length < 3) return false;
      return [l.phone, l.parent_phone].some((ph) => (ph ?? "").replace(/\D/g, "").includes(digits));
    });
  }, [lessons, teacher, subject, status, search]);

  const canManage = (teacherId: string | null) => p.me.manager || teacherId === p.me.id;
  const canEdit = (l: CalLesson) => p.me.manager || l.teacher_id === p.me.id;
  const single = p.teachers.length === 1 ? p.teachers[0].id : "";
  const mobileTeacher = p.teachers[Math.min(mobileIdx, p.teachers.length - 1)];

  let cols: Col[];
  if (view === "day") {
    const shown = teacher ? p.teachers.filter((t) => t.id === teacher) : narrow && mobileTeacher ? [mobileTeacher] : p.teachers;
    cols = shown.map((t) => ({ key: t.id, date, teacherId: t.id, title: t.name, sub: teacherSub(t), badge: initials(t.name), today: date === today }));
  } else {
    cols = Array.from({ length: 7 }, (_, i) => {
      const d = shiftDate(week, i);
      return { key: d, date: d, teacherId: teacher || single || null, title: WD_SHORT[i], sub: shortDate(d), badge: String(Number(d.slice(8))), today: d === today };
    });
  }

  /** Предупреждение, если время нерабочее или закрыто перерывом */
  const timeWarning = (teacherId: string, d: string, start: number, end: number): string | null => {
    const parts: string[] = [];
    const work = workRange(hours, teacherId, d, p.defHours);
    if (!work) parts.push("У преподавателя в этот день выходной по графику.");
    else if (start < work.start || end > work.end) parts.push(`Это время вне рабочих часов преподавателя (${hm(work.start)}–${hm(work.end)}).`);
    const hit = (data?.blocks ?? []).find((b) => {
      if (b.teacher_id !== null && b.teacher_id !== teacherId) return false;
      const c = clipToDay(b.starts_at, b.ends_at, d);
      return !!c && c.start < end && c.end > start;
    });
    if (hit) parts.push(`На это время у преподавателя закрыто: ${REASON_LABELS[hit.reason] ?? "перерыв"}${hit.comment ? ` (${hit.comment})` : ""}.`);
    return parts.length ? parts.join(" ") : null;
  };

  const say = (ok: boolean, text: string) => setToast({ ok, text });
  const patchLesson = (id: string, v: Partial<CalLesson>) =>
    setData((prev) => (prev ? { ...prev, lessons: prev.lessons.map((x) => (x.id === id ? { ...x, ...v } : x)) } : prev));

  function drop(l: CalLesson, to: DropTarget) {
    const end = to.start + to.minutes;
    const clash = lessons.find((x) => {
      if (x.id === l.id || x.teacher_id !== to.teacherId || x.status === "cancelled") return false;
      const c = clipToDay(x.starts_at, x.ends_at, to.date);
      return !!c && c.start < end && c.end > to.start;
    });
    if (clash) {
      const c = clipToDay(clash.starts_at, clash.ends_at, to.date)!;
      return say(false, classError(`SLOT_TAKEN:${clash.student}|${hm(c.start)}–${hm(c.end)}`));
    }
    const run = async () => {
      setConfirm(null);
      patchLesson(l.id, { teacher_id: to.teacherId, starts_at: toIso(to.date, to.start), ends_at: toIso(to.date, end) });
      const { error } = await db().rpc("class_move", { p_id: l.id, p_teacher: to.teacherId, p_start: toIso(to.date, to.start), p_minutes: to.minutes });
      if (error) say(false, classError(error.message));
      else say(true, `${l.student}: ${shortDate(to.date)}, ${hm(to.start)}–${hm(end)}`);
      load(week);
    };
    const w = timeWarning(to.teacherId, to.date, to.start, end);
    if (w) setConfirm({ text: `${w} Перенести всё равно?`, yes: run });
    else run();
  }

  async function act(fn: () => PromiseLike<{ error: { message: string } | null }>, okText: string, optimistic?: () => void) {
    setBusy(true);
    optimistic?.();
    const { error } = await fn();
    setBusy(false);
    if (error) say(false, classError(error.message));
    else say(true, okText);
    load(week);
    return !error;
  }

  const selected = panelId ? (lessons.find((l) => l.id === panelId) ?? null) : null;
  const go = (d: string) => setDate(d);
  const step = view === "day" ? 1 : 7;
  const closePanel = useCallback(() => setPanelId(null), []);
  const closeForm = useCallback(() => setForm(null), []);
  const closeHours = useCallback(() => setHoursFor(null), []);

  const newLesson = () => {
    const start = date === today ? Math.min(Math.ceil((nowLocal.min + 1) / 30) * 30, DAY - 60) : p.defHours.start;
    setForm({ mode: "create", teacherId: teacher || single || (view === "day" && narrow && mobileTeacher ? mobileTeacher.id : ""), date, start, minutes: 60 });
  };

  return (
    <div className="tt">
      <aside className={`tt-side ${sideOpen ? "" : "tt-side-closed"}`}>
        <MiniCalendar date={date} today={today} weekMode={view === "week"} onPick={go} />

        <div className="space-y-2.5">
          <label className="tt-side-label">
            Поиск ученика
            <input className="tt-side-input" placeholder="Имя или телефон" value={search} onChange={(e) => setSearch(e.target.value)} type="search" />
          </label>
          {p.teachers.length > 1 && (
            <label className="tt-side-label">
              Преподаватель
              <select className="tt-side-input" value={teacher} onChange={(e) => setTeacher(e.target.value)}>
                <option value="">Все преподаватели</option>
                {p.teachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="tt-side-label">
            Предмет
            <select className="tt-side-input" value={subject} onChange={(e) => setSubject(e.target.value)}>
              <option value="">Все предметы</option>
              {p.subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="tt-side-label">
            Статус
            <select className="tt-side-input" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Все статусы</option>
              {p.statuses.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          {(teacher || subject || status || search) && (
            <button
              type="button"
              className="text-xs text-white/80 underline hover:text-white"
              onClick={() => {
                setTeacher("");
                setSubject("");
                setStatus("");
                setSearch("");
              }}
            >
              Сбросить фильтры
            </button>
          )}
        </div>

        <div>
          <div className="mb-1.5 text-xs font-medium text-white/70">Статусы</div>
          <ul className="space-y-1 text-xs">
            {p.statuses.map((s) => (
              <li key={s.code} className="flex items-center gap-2">
                <span className="inline-flex h-5 w-5 items-center justify-center rounded" style={{ background: s.bg, color: s.line }}>
                  <StatusIcon name={s.icon} size={11} />
                </span>
                {s.label}
              </li>
            ))}
            <li className="flex items-center gap-2">
              <span className="h-5 w-5 rounded bg-[#E9ECEF]" /> нерабочее время
            </li>
            <li className="flex items-center gap-2">
              <span className="h-5 w-5 rounded border-l-[3px] border-[#D64545] bg-[#FCE6E6]" /> перерыв, отсутствие
            </li>
          </ul>
        </div>

        <Link href="/lessons/schedule" className="text-xs text-white/80 underline hover:text-white">
          Закрыть время: обед, отпуск, больничный
        </Link>
      </aside>

      <section className="tt-main">
        <div className="tt-toolbar">
          <button type="button" className="tt-today" onClick={() => (setDate(today), setScrollKey((k) => k + 1))}>
            Сегодня
          </button>
          <div className="flex">
            <button type="button" className="tt-nav rounded-l-lg" onClick={() => go(shiftDate(date, -step))} aria-label={view === "day" ? "Предыдущий день" : "Предыдущая неделя"}>
              ←
            </button>
            <button type="button" className="tt-nav -ml-px rounded-r-lg" onClick={() => go(shiftDate(date, step))} aria-label={view === "day" ? "Следующий день" : "Следующая неделя"}>
              →
            </button>
          </div>
          <h1 className="order-first min-w-0 basis-full truncate text-lg font-semibold text-[#1A1A1A] sm:order-none sm:flex-1 sm:basis-0">
            {view === "day" ? dayTitle(date) : weekTitle(week, shiftDate(week, 6))}
          </h1>
          <div className="tt-seg" role="tablist" aria-label="Вид расписания">
            {(
              [
                ["day", "День"],
                ["week", "Неделя"],
              ] as const
            ).map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={view === k} className={view === k ? "tt-seg-on" : ""} onClick={() => setView(k)}>
                {label}
              </button>
            ))}
          </div>
          <button type="button" className="btn-secondary px-3 py-1.5 lg:hidden" onClick={() => setSideOpen((v) => !v)} aria-expanded={sideOpen}>
            {sideOpen ? "Скрыть календарь" : "Календарь и фильтры"}
          </button>
          {(p.me.manager || single) && p.teachers.length > 0 && (
            <button type="button" className="tt-btn px-3 py-1.5" onClick={newLesson}>
              + Занятие
            </button>
          )}
        </div>

        {/* на телефоне — один преподаватель, переключение списком, стрелками или свайпом */}
        {view === "day" && narrow && !teacher && p.teachers.length > 1 && (
          <div className="mb-2 flex items-center gap-2">
            <button type="button" className="tt-nav rounded-lg" onClick={() => setMobileIdx((i) => (i - 1 + p.teachers.length) % p.teachers.length)} aria-label="Предыдущий преподаватель">
              ‹
            </button>
            <select className="input flex-1 py-1.5" value={mobileTeacher?.id} onChange={(e) => setMobileIdx(p.teachers.findIndex((t) => t.id === e.target.value))} aria-label="Преподаватель">
              {p.teachers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <button type="button" className="tt-nav rounded-lg" onClick={() => setMobileIdx((i) => (i + 1) % p.teachers.length)} aria-label="Следующий преподаватель">
              ›
            </button>
          </div>
        )}

        {loadError && (
          <div className="mb-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            Не удалось загрузить расписание: {loadError}{" "}
            <button type="button" className="underline" onClick={() => load(week)}>
              Повторить
            </button>
          </div>
        )}

        {p.teachers.length === 0 ? (
          <div className="card text-sm text-gray-600">
            Пока нет преподавателей. Дайте сотруднику роль «Преподаватель» в разделе «Сотрудники» — и у него появится колонка в расписании.
          </div>
        ) : (
          <div className={`tt-frame ${ready ? "" : "tt-loading"}`}>
            <Grid
              cols={cols}
              view={view}
              lessons={filtered}
              blocks={blocks}
              hours={hours}
              defHours={p.defHours}
              viewStart={viewStart}
              viewEnd={viewEnd}
              nowDate={today}
              nowMin={nowLocal.min}
              statuses={statusMap}
              subjects={subjectMap}
              teacherNames={teacherMap}
              showTeacher={view === "week" && !teacher && !single}
              selectedId={panelId}
              scrollKey={scrollKey}
              canEdit={canEdit}
              canManage={canManage}
              onOpen={(l) => setPanelId(l.id)}
              onCreate={(col, min) => setForm({ mode: "create", teacherId: col.teacherId ?? "", date: col.date, start: min, minutes: 60 })}
              onDrop={drop}
              onHours={setHoursFor}
              onSwipe={
                view === "day" && narrow && !teacher && p.teachers.length > 1
                  ? (dir) => setMobileIdx((i) => (i + dir + p.teachers.length) % p.teachers.length)
                  : undefined
              }
            />
          </div>
        )}
        <p className="mt-2 text-xs text-gray-500">
          Нажмите на пустое время, чтобы записать ученика. Занятие можно перетащить на другое время или к другому преподавателю, а длительность — потянуть за
          нижний край карточки. Время — Астана (GMT+5).
        </p>
      </section>

      {selected && (
        <LessonPanel
          key={selected.id}
          lesson={selected}
          statuses={p.statuses}
          subject={selected.subject_id ? (subjectMap[selected.subject_id] ?? "") : ""}
          teacher={teacherMap[selected.teacher_id] ?? ""}
          canEdit={canEdit(selected)}
          manager={p.me.manager}
          busy={busy}
          onClose={closePanel}
          onStatus={(s) =>
            act(
              () => db().rpc("class_set_status", { p_id: selected.id, p_status: s }),
              `Статус: ${statusMap[shownStatus({ kind: selected.kind, status: s })]?.label ?? s}`,
              () => patchLesson(selected.id, { status: s }),
            )
          }
          onCancel={(whole) =>
            act(
              () => (whole ? db().rpc("class_cancel_series", { p_id: selected.id }) : db().rpc("class_set_status", { p_id: selected.id, p_status: "cancelled" })),
              whole ? "Это и следующие занятия серии отменены" : "Занятие отменено",
              () => patchLesson(selected.id, { status: "cancelled" }),
            )
          }
          onDelete={async () => {
            const ok = await act(() => db().rpc("class_delete", { p_id: selected.id }), "Занятие удалено");
            if (ok) setPanelId(null);
          }}
          onEdit={() => {
            const s = toLocal(selected.starts_at);
            const len = Math.round((new Date(selected.ends_at).getTime() - new Date(selected.starts_at).getTime()) / 60_000);
            setForm({ mode: "edit", lesson: selected, teacherId: selected.teacher_id, date: s.date, start: s.min, minutes: len });
          }}
          onMove={() => {
            const s = toLocal(selected.starts_at);
            const len = Math.round((new Date(selected.ends_at).getTime() - new Date(selected.starts_at).getTime()) / 60_000);
            setForm({ mode: "move", lesson: selected, teacherId: selected.teacher_id, date: s.date, start: s.min, minutes: len });
          }}
        />
      )}

      {form && (
        <LessonForm
          key={`${form.mode}|${form.lesson?.id ?? ""}|${form.teacherId}|${form.date}|${form.start}`}
          init={form}
          teachers={p.teachers}
          subjects={p.subjects.filter((s) => s.is_active || s.id === form.lesson?.subject_id)}
          pickTeacher={p.me.manager}
          warn={timeWarning}
          onClose={closeForm}
          onDone={(message) => {
            setForm(null);
            say(true, message);
            load(week);
          }}
        />
      )}

      {hoursFor && (
        <HoursDialog
          key={hoursFor}
          teacherId={hoursFor}
          teacherName={teacherMap[hoursFor] ?? ""}
          hours={hours}
          def={p.defHours}
          onClose={closeHours}
          onDone={(message) => {
            setHoursFor(null);
            say(true, message);
            load(week);
          }}
        />
      )}

      {confirm && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" role="alertdialog" aria-label="Предупреждение">
          <div className="w-full space-y-3 rounded-t-2xl bg-white p-4 sm:max-w-sm sm:rounded-lg">
            <p className="text-sm text-gray-800">{confirm.text}</p>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className="btn-secondary" onClick={() => setConfirm(null)}>
                Нет, оставить
              </button>
              <button type="button" className="tt-btn" onClick={confirm.yes}>
                Да, перенести
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className={`tt-toast ${toast.ok ? "tt-toast-ok" : "tt-toast-err"}`} role={toast.ok ? "status" : "alert"}>
          <span>{toast.text}</span>
          <button type="button" onClick={() => setToast(null)} aria-label="Закрыть" className="text-lg leading-none opacity-70 hover:opacity-100">
            ×
          </button>
        </div>
      )}
    </div>
  );
}
