"use client";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { REASON_LABELS } from "@/lib/labels";
import {
  DAY,
  clipToDay,
  hm,
  layoutOverlaps,
  shownStatus,
  workRange,
  type CalBlock,
  type CalHours,
  type CalLesson,
  type StatusDef,
} from "@/lib/classes";
import { StatusIcon } from "./icons";

/** Пикселей на минуту: получасовая строка — 42 px */
export const PPM = 1.4;
const SNAP = 15;

export type Col = {
  key: string;
  date: string;
  /** null — колонка дня для всех преподавателей сразу (неделя без фильтра) */
  teacherId: string | null;
  title: string;
  sub: string;
  badge: string;
  today: boolean;
};

export type DropTarget = { teacherId: string; date: string; start: number; minutes: number };

type Props = {
  cols: Col[];
  view: "day" | "week";
  lessons: CalLesson[];
  blocks: CalBlock[];
  hours: CalHours[];
  defHours: { start: number; end: number };
  viewStart: number;
  viewEnd: number;
  nowDate: string;
  nowMin: number;
  statuses: Record<string, StatusDef>;
  subjects: Record<string, string>;
  teacherNames: Record<string, string>;
  showTeacher: boolean;
  selectedId: string | null;
  /** меняется, когда нужно прокрутить к текущему времени */
  scrollKey: number;
  canEdit: (l: CalLesson) => boolean;
  canManage: (teacherId: string | null) => boolean;
  onOpen: (l: CalLesson) => void;
  onCreate: (col: Col, min: number) => void;
  onDrop: (l: CalLesson, to: DropTarget) => void;
  onHours: (teacherId: string) => void;
  onSwipe?: (dir: 1 | -1) => void;
};

type Placed = { id: string; lesson: CalLesson; start: number; end: number; moving: boolean };
type Ghost = { id: string; colKey: string; start: number; end: number };
type DragInfo = {
  lesson: CalLesson;
  mode: "move" | "resize";
  x: number;
  y: number;
  grab: number;
  moved: boolean;
  from: Ghost;
  cur: Ghost;
  cleanup: () => void;
};

const snap = (m: number) => Math.round(m / SNAP) * SNAP;

export function Grid(p: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const colEls = useRef(new Map<string, HTMLDivElement>());
  const drag = useRef<DragInfo | null>(null);
  const justDragged = useRef(false);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const [ghost, setGhost] = useState<Ghost | null>(null);

  const height = (p.viewEnd - p.viewStart) * PPM;
  const top = (m: number) => (m - p.viewStart) * PPM;
  const todayShown = p.cols.some((c) => c.today);
  const nowVisible = todayShown && p.nowMin >= p.viewStart && p.nowMin <= p.viewEnd;

  // при открытии и по кнопке «Сегодня» — к текущему времени (или к началу рабочего дня)
  const scrollToNow = useEffectEvent(() => {
    const el = scroller.current;
    if (!el) return;
    el.scrollTop = nowVisible ? Math.max(0, top(p.nowMin) - el.clientHeight / 3) : Math.max(0, top(p.defHours.start) - 8);
    // в неделе на узком экране — сразу к сегодняшнему дню
    const todayCol = p.view === "week" ? p.cols.find((c) => c.today) : undefined;
    const colEl = todayCol ? colEls.current.get(todayCol.key) : undefined;
    if (colEl) el.scrollLeft = Math.max(0, colEl.offsetLeft - 52);
  });
  useEffect(() => {
    scrollToNow();
  }, [p.scrollKey, p.view]);

  useEffect(() => () => drag.current?.cleanup(), []);

  function begin(e: React.PointerEvent, it: Placed, colKey: string, mode: "move" | "resize") {
    if (e.button !== 0 || e.pointerType === "touch") return;
    if (!p.canEdit(it.lesson) || it.lesson.status === "cancelled") return;
    const body = colEls.current.get(colKey);
    if (!body) return;
    e.stopPropagation();
    const from: Ghost = { id: it.id, colKey, start: it.start, end: it.end };
    const pointerMin = p.viewStart + (e.clientY - body.getBoundingClientRect().top) / PPM;
    const keys = p.cols.map((c) => c.key);

    const move = (ev: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      if (!d.moved && Math.hypot(ev.clientX - d.x, ev.clientY - d.y) < 5) return;
      d.moved = true;
      let key = d.cur.colKey;
      if (d.mode === "move") {
        for (const k of keys) {
          const r = colEls.current.get(k)?.getBoundingClientRect();
          if (r && ev.clientX >= r.left && ev.clientX < r.right) {
            key = k;
            break;
          }
        }
      }
      const rect = colEls.current.get(key)?.getBoundingClientRect();
      if (!rect) return;
      const y = p.viewStart + (ev.clientY - rect.top) / PPM;
      const len = d.from.end - d.from.start;
      let start = d.from.start;
      let end = d.from.end;
      if (d.mode === "move") {
        start = Math.min(Math.max(0, snap(y - d.grab)), DAY - len);
        end = start + len;
      } else {
        end = Math.min(Math.max(start + SNAP, snap(y)), Math.min(DAY, start + 480));
      }
      if (key === d.cur.colKey && start === d.cur.start && end === d.cur.end) return;
      d.cur = { id: d.from.id, colKey: key, start, end };
      setGhost(d.cur);
    };
    const finish = (commit: boolean) => {
      const d = drag.current;
      if (!d) return;
      d.cleanup();
      drag.current = null;
      setGhost(null);
      if (!d.moved) return;
      // после перетаскивания браузер ещё пришлёт click — его пропускаем
      justDragged.current = true;
      setTimeout(() => (justDragged.current = false), 0);
      const changed = d.cur.colKey !== d.from.colKey || d.cur.start !== d.from.start || d.cur.end !== d.from.end;
      const col = p.cols.find((c) => c.key === d.cur.colKey);
      if (!commit || !changed || !col) return;
      p.onDrop(d.lesson, {
        teacherId: col.teacherId ?? d.lesson.teacher_id,
        date: col.date,
        start: d.cur.start,
        minutes: d.cur.end - d.cur.start,
      });
    };
    const up = () => finish(true);
    const cancel = () => finish(false);
    const key = (ev: KeyboardEvent) => ev.key === "Escape" && finish(false);

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key);
    document.body.classList.add("tt-dragging");
    drag.current = {
      lesson: it.lesson,
      mode,
      x: e.clientX,
      y: e.clientY,
      grab: pointerMin - it.start,
      moved: false,
      from,
      cur: from,
      cleanup: () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", cancel);
        window.removeEventListener("keydown", key);
        document.body.classList.remove("tt-dragging");
      },
    };
  }

  function placedFor(col: Col): Placed[] {
    const list: Placed[] = [];
    for (const l of p.lessons) {
      if (ghost && ghost.id === l.id) {
        if (ghost.colKey === col.key) list.push({ id: l.id, lesson: l, start: ghost.start, end: ghost.end, moving: true });
        continue;
      }
      if (col.teacherId && l.teacher_id !== col.teacherId) continue;
      const c = clipToDay(l.starts_at, l.ends_at, col.date);
      if (c) list.push({ id: l.id, lesson: l, start: c.start, end: c.end, moving: false });
    }
    return list;
  }

  const slots: number[] = [];
  for (let m = p.viewStart; m < p.viewEnd; m += 30) slots.push(m);
  const hoursMarks: number[] = [];
  for (let m = Math.ceil(p.viewStart / 60) * 60; m < p.viewEnd; m += 60) hoursMarks.push(m);

  return (
    <div
      ref={scroller}
      className="tt-scroll"
      onTouchStart={
        p.onSwipe
          ? (e) => {
              touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
            }
          : undefined
      }
      onTouchEnd={
        p.onSwipe
          ? (e) => {
              const t = touch.current;
              touch.current = null;
              if (!t) return;
              const dx = e.changedTouches[0].clientX - t.x;
              const dy = e.changedTouches[0].clientY - t.y;
              if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 2) p.onSwipe?.(dx < 0 ? 1 : -1);
            }
          : undefined
      }
    >
      <div
        className="tt-grid"
        style={{
          gridTemplateColumns: `52px repeat(${p.cols.length}, minmax(${p.view === "week" ? 118 : 168}px, 1fr))`,
        }}
      >
        {/* шапка: остаётся на месте при прокрутке вниз */}
        <div className="tt-corner" />
        {p.cols.map((c) => (
          <div key={c.key} className={`tt-head ${c.today && p.view === "week" ? "tt-head-today" : ""}`}>
            <span className={`tt-avatar ${c.today && p.view === "week" ? "tt-avatar-today" : ""}`}>{c.badge}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold text-gray-900">{c.title}</span>
              <span className="block truncate text-xs text-gray-500">{c.sub}</span>
            </span>
            {p.view === "day" && c.teacherId && p.canManage(c.teacherId) && (
              <button
                type="button"
                onClick={() => p.onHours(c.teacherId!)}
                className="tt-iconbtn"
                title="График работы преподавателя"
                aria-label={`График работы: ${c.title}`}
              >
                <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
                  <circle cx="10" cy="10" r="7.2" />
                  <path d="M10 6v4.2l2.8 1.8" strokeLinecap="round" />
                </svg>
              </button>
            )}
          </div>
        ))}

        {/* метки часов */}
        <div className="tt-gutter" style={{ height }}>
          {hoursMarks.map((m) => (
            <span key={m} className="tt-hour" style={{ top: top(m) }}>
              {hm(m)}
            </span>
          ))}
          {nowVisible && (
            <span className="tt-now-label" style={{ top: top(p.nowMin) }}>
              {hm(p.nowMin)}
            </span>
          )}
        </div>

        {p.cols.map((col) => {
          const items = placedFor(col);
          const lay = layoutOverlaps(items);
          const work = col.teacherId ? workRange(p.hours, col.teacherId, col.date, p.defHours) : { start: 0, end: DAY };
          const off: { start: number; end: number }[] = [];
          if (!work) off.push({ start: p.viewStart, end: p.viewEnd });
          else {
            if (work.start > p.viewStart) off.push({ start: p.viewStart, end: Math.min(work.start, p.viewEnd) });
            if (work.end < p.viewEnd) off.push({ start: Math.max(work.end, p.viewStart), end: p.viewEnd });
          }
          const breaks = p.blocks
            .filter((b) => b.teacher_id === null || b.teacher_id === col.teacherId)
            .map((b) => ({ b, c: clipToDay(b.starts_at, b.ends_at, col.date) }))
            .filter((x): x is { b: CalBlock; c: { start: number; end: number } } => !!x.c && x.c.end > p.viewStart && x.c.start < p.viewEnd);
          const creatable = p.canManage(col.teacherId);

          return (
            <div
              key={col.key}
              ref={(el) => {
                if (el) colEls.current.set(col.key, el);
                else colEls.current.delete(col.key);
              }}
              className={`tt-col ${col.today && p.view === "week" ? "tt-col-today" : ""}`}
              style={{ height }}
            >
              {slots.map((m) => (
                <div
                  key={m}
                  className={`tt-cell ${m % 60 === 0 ? "tt-cell-hour" : ""} ${creatable ? "tt-cell-free" : ""}`}
                  style={{ top: top(m), height: 30 * PPM }}
                  onClick={
                    creatable
                      ? () => {
                          if (!justDragged.current) p.onCreate(col, m);
                        }
                      : undefined
                  }
                />
              ))}

              {off.map((o, i) => (
                <div key={i} className="tt-off" style={{ top: top(o.start), height: (o.end - o.start) * PPM }} />
              ))}

              {breaks.map(({ b, c }, i) => {
                const s = Math.max(c.start, p.viewStart);
                const e = Math.min(c.end, p.viewEnd);
                return (
                  <div key={b.id + i} className="tt-break" style={{ top: top(s), height: (e - s) * PPM }}>
                    <span className="truncate">
                      {REASON_LABELS[b.reason] ?? "Закрыто"}
                      {b.comment ? ` · ${b.comment}` : ""}
                    </span>
                  </div>
                );
              })}

              {items.map((it) => {
                const l = it.lesson;
                const st = p.statuses[shownStatus(l)] ?? p.statuses.scheduled;
                const pos = lay.get(it.id) ?? { col: 0, cols: 1 };
                const h = Math.max((it.end - it.start) * PPM - 2, 19);
                const tiny = h < 34;
                // сколько строк текста помещается в карточку
                const rows = Math.floor((h - 4) / 16);
                const narrowCard = pos.cols >= 3;
                const editable = p.canEdit(l) && l.status !== "cancelled";
                const subject = l.subject_id ? p.subjects[l.subject_id] : "";
                const line2 = [subject, p.showTeacher ? p.teacherNames[l.teacher_id] : ""].filter(Boolean).join(" · ");
                return (
                  <div
                    key={it.id}
                    role="button"
                    tabIndex={0}
                    className={`tt-card ${editable ? "tt-card-drag" : ""} ${it.moving ? "tt-card-moving" : ""} ${
                      p.selectedId === l.id ? "tt-card-selected" : ""
                    } ${l.status === "cancelled" ? "tt-card-cancelled" : ""}`}
                    style={{
                      top: top(it.start) + 1,
                      height: h,
                      left: `calc(${(pos.col / pos.cols) * 100}% + 2px)`,
                      width: `calc(${100 / pos.cols}% - 4px)`,
                      background: st?.bg,
                      color: st?.fg,
                      borderLeftColor: st?.line,
                    }}
                    title={`${hm(it.start)}–${hm(it.end)} · ${l.student}${line2 ? ` · ${line2}` : ""}${l.comment ? ` · ${l.comment}` : ""}`}
                    onPointerDown={(e) => begin(e, it, col.key, "move")}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!justDragged.current) p.onOpen(l);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        p.onOpen(l);
                      }
                    }}
                  >
                    <span className="tt-card-icon" style={{ color: st?.line }} title={st?.label}>
                      <StatusIcon name={st?.icon ?? "clock"} />
                    </span>
                    {tiny ? (
                      <div className="truncate pr-4 text-[11px] leading-[15px]">
                        <span className="tabular-nums opacity-80">{hm(it.start)}</span> <b className="font-semibold">{l.student}</b>
                      </div>
                    ) : (
                      <>
                        {!narrowCard && (
                          <div className="truncate pr-4 text-[11px] leading-4 tabular-nums opacity-80">
                            {hm(it.start)}–{hm(it.end)}
                          </div>
                        )}
                        <div className={`tt-card-name truncate text-xs font-semibold leading-4 ${narrowCard ? "pr-3.5" : ""}`}>{l.student}</div>
                        {narrowCard && <div className="truncate text-[11px] leading-4 tabular-nums opacity-80">{hm(it.start)}</div>}
                        {line2 && rows >= 3 && <div className="truncate text-[11px] leading-4">{line2}</div>}
                        {l.comment && rows >= (line2 ? 4 : 3) && <div className="truncate text-[11px] leading-4 opacity-75">{l.comment}</div>}
                      </>
                    )}
                    {editable && (
                      <span
                        className="tt-resize"
                        onPointerDown={(e) => begin(e, it, col.key, "resize")}
                        onClick={(e) => e.stopPropagation()}
                        aria-hidden
                      />
                    )}
                  </div>
                );
              })}

              {col.today && nowVisible && <div className="tt-now" style={{ top: top(p.nowMin) }} />}
            </div>
          );
        })}
      </div>
    </div>
  );
}
