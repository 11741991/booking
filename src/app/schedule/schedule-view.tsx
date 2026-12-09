"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { WeekGrid } from "@/components/week-grid";
import { Modal } from "@/components/modal";
import type { Day, Time } from "@/lib/schedule";
import {
  REASONS,
  REASON_LABELS,
  REASON_SHORT,
  WEEKDAYS_SHORT,
  minutesLabel,
  type BlockReason,
} from "@/lib/labels";
import {
  closeSlotsAction,
  closeRangeAction,
  closeRecurringAction,
  deleteBlockAction,
} from "./actions";

export type BlockInfo = {
  id: string;
  kind: "once" | "recurring";
  forAll: boolean;
  reason: BlockReason;
  reasonLabel: string;
  comment: string | null;
  text: string;
  canDelete: boolean;
};

export type CellInfo = {
  past: boolean;
  block: BlockInfo | null;
  booking: { id: string; hunterName: string | null } | null;
};

type Props = {
  target: string;
  isAll: boolean;
  canManageAll: boolean;
  days: Day[];
  times: Time[];
  cells: Record<string, CellInfo>;
  blocks: BlockInfo[];
  slotMinutes: number;
  workStart: number;
  workEnd: number;
  today: string;
  /** чьё расписание: клоузеров (по умолчанию) или преподавателей */
  scope?: "closer" | "teacher";
};

/** Слова, которые отличаются для встреч и пробных уроков */
const words = (scope?: "closer" | "teacher") =>
  scope === "teacher"
    ? { all: "преподавателям", allGen: "преподавателей", item: "Урок", itemLow: "урок", busy: "Пробный урок", by: "Записал", card: "Открыть карточку урока", href: "/lessons/", cant: "Закрыть окошко с уроком нельзя — сначала урок нужно отменить." }
    : { all: "клоузерам", allGen: "клоузеров", item: "Встреча", itemLow: "встреча", busy: "Встреча с клиентом", by: "Хантер", card: "Открыть карточку встречи", href: "/bookings/", cant: "Закрыть слот с бронью нельзя — сначала РОП отменяет или переносит встречу." };

function plural(n: number, one: string, few: string, many: string) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

const MONTHS = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const dayTitle = (d: Day) => `${d.weekday}, ${d.dayNum} ${MONTHS[d.month - 1]}`;

type Selected = { date: string; minutes: number | null }; // minutes = null → весь день

export function ScheduleView(p: Props) {
  const w = words(p.scope);
  const [selected, setSelected] = useState<Selected | null>(null);
  const [form, setForm] = useState(false);

  return (
    <div className="space-y-4">
      <div className="card p-2 sm:p-4">
        <WeekGrid
          days={p.days}
          times={p.times}
          onDayClick={(date) => setSelected({ date, minutes: null })}
          renderCell={(date, minutes) => {
            const c = p.cells[`${date}|${minutes}`];
            if (c?.past) return <div className="h-9 rounded-md bg-gray-50" aria-label="Прошло" />;
            const b = c?.block;
            const bk = c?.booking;
            return (
              <button
                type="button"
                onClick={() => setSelected({ date, minutes })}
                className={`h-9 w-full rounded-md border text-[10px] sm:text-xs leading-tight px-0.5 transition ${
                  bk
                    ? "bg-sky-100 border-sky-300 text-sky-900 font-medium"
                    : b
                      ? b.forAll && !p.isAll
                        ? "bg-violet-50 border-violet-200 text-violet-800"
                        : "bg-amber-50 border-amber-200 text-amber-800"
                      : "bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100"
                }`}
                title={
                  bk
                    ? `${w.item} · ${w.by.toLowerCase()} ${bk.hunterName ?? ""}`
                    : b
                      ? `${b.reasonLabel}${b.comment ? ": " + b.comment : ""}`
                      : "Свободно"
                }
              >
                {bk ? w.item : b ? REASON_SHORT[b.reason] : <span className="opacity-60">✓</span>}
              </button>
            );
          }}
        />
        <div className="flex flex-wrap gap-x-4 gap-y-1 mt-3 text-xs text-gray-500">
          <Legend className="bg-emerald-100 border-emerald-200" label="свободно" />
          {!p.isAll && <Legend className="bg-sky-100 border-sky-300" label={w.itemLow} />}
          <Legend className="bg-amber-100 border-amber-200" label="закрыто" />
          {!p.isAll && <Legend className="bg-violet-100 border-violet-200" label="закрыто для всех" />}
          <span>Нажмите на слот или на день, чтобы закрыть или открыть</span>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <button className="btn-primary" onClick={() => setForm(true)}>
          {p.isAll ? `Закрыть слоты всем ${w.all}` : "Закрыть диапазон или повтор"}
        </button>
      </div>

      <BlocksList blocks={p.blocks} isAll={p.isAll} scope={p.scope} />

      {selected && <SlotDialog {...p} selected={selected} onClose={() => setSelected(null)} />}

      {form && <CloseForm {...p} onDone={() => setForm(false)} />}
    </div>
  );
}

function Legend({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`w-3 h-3 rounded border ${className}`} /> {label}
    </span>
  );
}

function ReasonFields({
  reason,
  setReason,
  comment,
  setComment,
  scope,
}: {
  reason: BlockReason | "";
  setReason: (r: BlockReason) => void;
  comment: string;
  setComment: (c: string) => void;
  scope?: "closer" | "teacher";
}) {
  // преподавателям причины отдела продаж (дожим, тренировка ОП) не нужны
  const list = scope === "teacher" ? REASONS.filter((r) => ["lunch", "sick", "vacation", "day_off", "other"].includes(r)) : REASONS;
  return (
    <div className="space-y-2">
      <div className="text-sm font-medium">Причина</div>
      <div className="flex flex-wrap gap-1.5">
        {list.map((r) => (
          <button
            key={r}
            type="button"
            onClick={() => setReason(r)}
            className={`rounded-full px-3 py-1.5 text-sm border ${
              reason === r ? "bg-gray-900 text-white border-gray-900" : "bg-white border-gray-300 text-gray-700"
            }`}
          >
            {REASON_LABELS[r]}
          </button>
        ))}
      </div>
      <input
        className="input"
        placeholder={reason === "other" ? "Комментарий (обязательно)" : "Комментарий (необязательно)"}
        value={comment}
        onChange={(e) => setComment(e.target.value)}
      />
    </div>
  );
}

/** Окно слота: если занято — подробности; если свободно — выбор часов этого дня и причины */
function SlotDialog(p: Props & { selected: Selected; onClose: () => void }) {
  const w = words(p.scope);
  const { date, minutes } = p.selected;
  const day = p.days.find((d) => d.date === date)!;
  const cell = minutes !== null ? p.cells[`${date}|${minutes}`] : null;

  const freeTimes = p.times.filter((t) => {
    const c = p.cells[`${date}|${t.minutes}`];
    return !c?.past && !c?.block && !c?.booking;
  });

  const [mins, setMins] = useState<number[]>(
    minutes === null ? freeTimes.map((t) => t.minutes) : [minutes],
  );
  const [reason, setReason] = useState<BlockReason | "">("");
  const [comment, setComment] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function run(fn: () => Promise<{ ok?: true; error?: string }>) {
    setErr(null);
    start(async () => {
      const res = await fn();
      if (res.error) setErr(res.error);
      else p.onClose();
    });
  }

  const slotTitle =
    minutes === null
      ? dayTitle(day)
      : `${dayTitle(day)}, ${minutesLabel(minutes)}–${minutesLabel(minutes + p.slotMinutes)}`;

  if (cell?.booking) {
    return (
      <Modal title={slotTitle} onClose={p.onClose}>
        <div className="rounded-lg bg-sky-50 border border-sky-200 p-3 text-sm space-y-1">
          <div className="font-medium">{w.busy}</div>
          <div className="text-gray-700">
            {w.by}: {cell.booking.hunterName ?? "—"}
          </div>
        </div>
        <p className="text-xs text-gray-500">{w.cant}</p>
        <Link href={`${w.href}${cell.booking.id}`} className="btn-primary w-full">
          {w.card}
        </Link>
      </Modal>
    );
  }

  if (cell?.block) {
    const block = cell.block;
    return (
      <Modal title={slotTitle} onClose={p.onClose}>
        <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-sm space-y-1">
          <div className="font-medium">
            Закрыто: {block.reasonLabel}
            {block.forAll && !p.isAll && <span className="ml-1 text-violet-700">(для всех {w.allGen})</span>}
          </div>
          {block.comment && <div className="text-gray-700">{block.comment}</div>}
          <div className="text-gray-600">
            {block.kind === "recurring" ? "Повтор: " : ""}
            {block.text}
          </div>
        </div>
        {block.canDelete ? (
          <>
            <p className="text-xs text-gray-500">
              Откроется закрытие целиком: {block.kind === "recurring" ? "все повторы" : block.text}.
            </p>
            {err && <p className="text-sm text-red-600">{err}</p>}
            <button className="btn-primary w-full" disabled={pending} onClick={() => run(() => deleteBlockAction(block.id, p.scope))}>
              {pending ? "Открываем…" : "Открыть"}
            </button>
          </>
        ) : (
          <p className="text-sm text-gray-500">Это закрытие поставил админ или РОП — открыть его могут только они.</p>
        )}
      </Modal>
    );
  }

  const toggle = (m: number) => setMins((xs) => (xs.includes(m) ? xs.filter((x) => x !== m) : [...xs, m]));
  const allOn = freeTimes.length > 0 && freeTimes.every((t) => mins.includes(t.minutes));

  return (
    <Modal title={slotTitle} onClose={p.onClose}>
      {freeTimes.length === 0 ? (
        <p className="text-sm text-gray-600">Свободных слотов в этот день нет.</p>
      ) : (
        <>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="text-sm font-medium">
                {p.isAll ? `Какие слоты закрыть всем ${w.all}` : "Какие слоты закрыть"}
              </div>
              <button
                type="button"
                className="text-xs underline text-gray-600"
                onClick={() => setMins(allOn ? [] : freeTimes.map((t) => t.minutes))}
              >
                {allOn ? "Снять все" : "Весь день"}
              </button>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {p.times.map((t) => {
                const c = p.cells[`${date}|${t.minutes}`];
                const disabled = !!c?.past || !!c?.block || !!c?.booking;
                const on = mins.includes(t.minutes);
                return (
                  <button
                    key={t.minutes}
                    type="button"
                    disabled={disabled}
                    onClick={() => toggle(t.minutes)}
                    className={`rounded-lg py-2 text-sm border tabular-nums ${
                      disabled
                        ? "bg-gray-50 text-gray-300 border-gray-100"
                        : on
                          ? "bg-gray-900 text-white border-gray-900"
                          : "bg-white border-gray-300"
                    }`}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>
          </div>
          <ReasonFields reason={reason} setReason={setReason} comment={comment} setComment={setComment} scope={p.scope} />
          {err && <p className="text-sm text-red-600">{err}</p>}
          <button
            className="btn-primary w-full"
            disabled={pending || !reason || mins.length === 0}
            onClick={() =>
              run(() => closeSlotsAction({ target: p.target, date, minutes: mins, reason, comment, scope: p.scope }))
            }
          >
            {pending
              ? "Закрываем…"
              : mins.length <= 1
                ? "Закрыть слот"
                : allOn
                  ? "Закрыть весь день"
                  : `Закрыть ${mins.length} ${plural(mins.length, "слот", "слота", "слотов")}`}
          </button>
        </>
      )}
    </Modal>
  );
}

/* ---------- Форма закрытия: разово / диапазон / повтор ---------- */

type Mode = "slots" | "range" | "recurring";

function CloseForm(p: Props & { onDone: () => void }) {
  const [mode, setMode] = useState<Mode>("slots");
  const [reason, setReason] = useState<BlockReason | "">("");
  const [comment, setComment] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  // разово
  const [date, setDate] = useState(p.today);
  const [mins, setMins] = useState<number[]>([]);
  // диапазон
  const [from, setFrom] = useState(p.today);
  const [to, setTo] = useState(p.today);
  // повтор
  const [weekdays, setWeekdays] = useState<number[]>([]);
  const [rStart, setRStart] = useState(p.times[0]?.minutes ?? p.workStart * 60);
  const [rEnd, setREnd] = useState((p.times[0]?.minutes ?? p.workStart * 60) + p.slotMinutes);
  const [rFrom, setRFrom] = useState(p.today);
  const [rUntil, setRUntil] = useState("");

  const hourOptions: number[] = [];
  for (let m = p.workStart * 60; m <= p.workEnd * 60; m += p.slotMinutes) hourOptions.push(m);

  const toggle = (arr: number[], v: number) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);

  function submit() {
    setErr(null);
    start(async () => {
      let res: { ok?: true; error?: string };
      if (mode === "slots") {
        res = await closeSlotsAction({ target: p.target, date, minutes: mins, reason, comment, scope: p.scope });
      } else if (mode === "range") {
        res = await closeRangeAction({ target: p.target, from, to, reason, comment, scope: p.scope });
      } else {
        res = await closeRecurringAction({
          target: p.target,
          weekdays,
          startMinutes: rStart,
          endMinutes: rEnd,
          from: rFrom,
          until: rUntil,
          reason,
          comment,
          scope: p.scope,
        });
      }
      if (res.error) setErr(res.error);
      else p.onDone();
    });
  }

  const tabs: { id: Mode; label: string }[] = [
    { id: "slots", label: "Слоты в день" },
    { id: "range", label: "Диапазон дат" },
    { id: "recurring", label: "Повтор" },
  ];

  return (
    <Modal title={p.isAll ? `Закрыть слоты всем ${words(p.scope).all}` : "Закрыть слоты"} onClose={p.onDone}>
      <div className="grid grid-cols-3 gap-1 rounded-lg bg-gray-100 p-1 text-sm">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setMode(t.id)}
            className={`rounded-md py-1.5 ${mode === t.id ? "bg-white shadow-sm font-medium" : "text-gray-600"}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {mode === "slots" && (
        <div className="space-y-3">
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            {p.days.map((d) => (
              <button
                key={d.date}
                type="button"
                onClick={() => {
                  setDate(d.date);
                  setMins([]);
                }}
                className={`rounded-lg px-2.5 py-1.5 text-sm border whitespace-nowrap ${
                  date === d.date ? "bg-gray-900 text-white border-gray-900" : "bg-white border-gray-300"
                }`}
              >
                {d.weekday} {d.dayNum}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {p.times.map((t) => {
              const c = p.cells[`${date}|${t.minutes}`];
              const disabled = !!c?.past || !!c?.block || !!c?.booking;
              const on = mins.includes(t.minutes);
              return (
                <button
                  key={t.minutes}
                  type="button"
                  disabled={disabled}
                  onClick={() => setMins(toggle(mins, t.minutes))}
                  className={`rounded-lg py-2 text-sm border tabular-nums ${
                    disabled
                      ? "bg-gray-50 text-gray-300 border-gray-100"
                      : on
                        ? "bg-gray-900 text-white border-gray-900"
                        : "bg-white border-gray-300"
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className="text-xs text-gray-600 underline"
            onClick={() =>
              setMins(
                p.times
                  .filter((t) => {
                    const c = p.cells[`${date}|${t.minutes}`];
                    return !c?.past && !c?.block && !c?.booking;
                  })
                  .map((t) => t.minutes),
              )
            }
          >
            Выбрать весь день
          </button>
        </div>
      )}

      {mode === "range" && (
        <div className="grid grid-cols-2 gap-3">
          <label className="text-sm">
            С
            <input type="date" className="input mt-1" value={from} min={p.today} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="text-sm">
            По (включительно)
            <input type="date" className="input mt-1" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
          </label>
          <p className="col-span-2 text-xs text-gray-500">Закрываются все слоты в эти дни целиком.</p>
        </div>
      )}

      {mode === "recurring" && (
        <div className="space-y-3">
          <div>
            <div className="text-sm font-medium mb-1.5">Дни недели</div>
            <div className="grid grid-cols-7 gap-1">
              {WEEKDAYS_SHORT.map((w, i) => {
                const v = i + 1;
                const on = weekdays.includes(v);
                return (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setWeekdays(toggle(weekdays, v))}
                    className={`rounded-lg py-1.5 text-sm border ${
                      on ? "bg-gray-900 text-white border-gray-900" : "bg-white border-gray-300"
                    }`}
                  >
                    {w}
                  </button>
                );
              })}
            </div>
            <button type="button" className="text-xs text-gray-600 underline mt-1.5" onClick={() => setWeekdays([1, 2, 3, 4, 5, 6, 7])}>
              Каждый день
            </button>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="text-sm">
              С
              <select className="input mt-1" value={rStart} onChange={(e) => setRStart(Number(e.target.value))}>
                {hourOptions.slice(0, -1).map((m) => (
                  <option key={m} value={m}>
                    {minutesLabel(m)}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              До
              <select className="input mt-1" value={rEnd} onChange={(e) => setREnd(Number(e.target.value))}>
                {hourOptions.slice(1).map((m) => (
                  <option key={m} value={m}>
                    {minutesLabel(m)}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              Начиная с
              <input type="date" className="input mt-1" value={rFrom} min={p.today} onChange={(e) => setRFrom(e.target.value)} />
            </label>
            <label className="text-sm">
              До даты (необяз.)
              <input type="date" className="input mt-1" value={rUntil} min={rFrom} onChange={(e) => setRUntil(e.target.value)} />
            </label>
          </div>
        </div>
      )}

      <ReasonFields reason={reason} setReason={setReason} comment={comment} setComment={setComment} scope={p.scope} />
      {err && <p className="text-sm text-red-600">{err}</p>}
      <button className="btn-primary w-full" disabled={pending || !reason} onClick={submit}>
        {pending ? "Сохраняем…" : "Закрыть"}
      </button>
    </Modal>
  );
}

/* ---------- Список закрытий ---------- */

function BlocksList({ blocks, isAll, scope }: { blocks: BlockInfo[]; isAll: boolean; scope?: "closer" | "teacher" }) {
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  if (!blocks.length) {
    return <div className="card text-sm text-gray-500">Активных закрытий нет.</div>;
  }

  return (
    <div className="card space-y-2">
      <h2 className="font-medium">Закрытия</h2>
      {err && <p className="text-sm text-red-600">{err}</p>}
      <ul className="divide-y divide-gray-100">
        {blocks.map((b) => (
          <li key={b.id} className="py-2 flex items-start justify-between gap-3">
            <div className="min-w-0 text-sm">
              <div className="font-medium">
                {b.reasonLabel}
                {b.kind === "recurring" && <span className="ml-1.5 text-xs text-gray-500">повтор</span>}
                {b.forAll && !isAll && <span className="ml-1.5 text-xs text-violet-700">для всех</span>}
              </div>
              <div className="text-gray-600">{b.text}</div>
              {b.comment && <div className="text-gray-500 text-xs mt-0.5">{b.comment}</div>}
            </div>
            {b.canDelete && (
              <button
                className="btn-secondary px-3 py-1.5 shrink-0"
                disabled={pending && busy === b.id}
                onClick={() => {
                  setBusy(b.id);
                  setErr(null);
                  start(async () => {
                    const res = await deleteBlockAction(b.id, scope);
                    if (res.error) setErr(res.error);
                  });
                }}
              >
                {pending && busy === b.id ? "…" : "Открыть"}
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
