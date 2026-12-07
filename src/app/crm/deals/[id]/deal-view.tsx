"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import type { CrmField, StaffUser, Stage } from "@/lib/crm-shared";
import { SOURCE_LABELS } from "@/lib/crm-shared";
import { STATUS_LABELS, STATUS_STYLES, formatPhone, formatSlot, type BookingStatus } from "@/lib/labels";
import { nowMs, shiftDate } from "@/lib/dates";
import { LostDialog } from "../../board";
import { WhatsAppChat } from "./whatsapp-chat";
import { AiHelper, DocsBlock, type DealDoc, type DocTemplate } from "./docs-ai";
import {
  addNoteAction,
  addTaskAction,
  completeTaskAction,
  moveDealAction,
  takeDealAction,
  trashDealAction,
  updateDealAction,
} from "../../actions";

export type DealData = {
  id: string;
  title: string;
  stageId: string;
  budget: string;
  responsibleId: string | null;
  responsibleName: string | null;
  contact: { id: string; name: string; phone: string | null; phone2: string | null; email: string | null } | null;
  fields: Record<string, string>;
  source: Record<string, string>;
  createdAt: string;
  deleted: boolean;
  events: { id: string; kind: string; body: string; at: string; who: string | null; bookingId: string | null }[];
  tasks: { id: string; title: string; dueAt: string; doneAt: string | null; result: string | null; assigneeId: string; assignee: string }[];
  bookings: { id: string; startsAt: string; status: BookingStatus; closer: string }[];
  otherDeals: { id: string; title: string }[];
};

type Me = { id: string; isManager: boolean; canBook: boolean };
type R = { ok?: true; error?: string };

function useRun() {
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const run = (fn: () => Promise<R>, onOk?: () => void) => {
    setErr(null);
    start(async () => {
      const r = await fn();
      if (r.error) setErr(r.error);
      else onOk?.();
    });
  };
  return { pending, err, run };
}

export function DealView({
  deal,
  stages,
  fields,
  users,
  me,
  today,
  waReady,
  aiReady,
  docs,
  templates,
}: {
  deal: DealData;
  stages: Stage[];
  fields: CrmField[];
  users: StaffUser[];
  me: Me;
  today: string;
  waReady: boolean;
  aiReady: boolean;
  docs: DealDoc[];
  templates: DocTemplate[];
}) {
  const stage = stages.find((s) => s.id === deal.stageId);
  return (
    <div className="mt-2 space-y-3">
      {deal.deleted && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-sm text-red-900">
          <b>Сделка в корзине</b>
          {me.isManager && <RestoreDeal id={deal.id} />}
        </div>
      )}
      <StageBar deal={deal} stages={stages} current={stage} lostReasons={fields.find((f) => f.key === "lost_reason")?.options ?? []} />
      <div className="grid gap-4 lg:grid-cols-[380px_1fr] items-start">
        <DealForm deal={deal} fields={fields} users={users} me={me} />
        <div className="space-y-4 min-w-0">
          <Tasks deal={deal} users={users} me={me} today={today} />
          <Meetings deal={deal} me={me} />
          <WhatsAppChat dealId={deal.id} contactId={deal.contact?.id ?? null} phone={deal.contact?.phone ?? null} ready={waReady} />
          <AiHelper dealId={deal.id} ready={aiReady} />
          <DocsBlock dealId={deal.id} docs={docs} templates={templates} isManager={me.isManager} />
          <Feed deal={deal} />
          {me.isManager && !deal.deleted && <TrashDeal id={deal.id} />}
        </div>
      </div>
    </div>
  );
}

/* ---------- Этапы ---------- */

function StageBar({ deal, stages, current, lostReasons }: { deal: DealData; stages: Stage[]; current?: Stage; lostReasons: string[] }) {
  const { pending, err, run } = useRun();
  const [lost, setLost] = useState<Stage | null>(null);
  const curSort = current?.sort ?? 0;
  return (
    <div className="card p-3 space-y-2">
      <div className="flex gap-1 overflow-x-auto pb-1">
        {stages.map((s) => {
          const isCur = s.id === deal.stageId;
          const passed = current?.kind === "open" && s.kind === "open" && s.sort < curSort;
          return (
            <button
              key={s.id}
              disabled={pending || isCur}
              onClick={() => (s.kind === "lost" ? setLost(s) : run(() => moveDealAction(deal.id, s.id)))}
              title={s.name}
              className={`shrink-0 rounded-md px-2.5 py-1.5 text-xs whitespace-nowrap border transition ${
                isCur ? "font-semibold border-gray-900 text-gray-900" : passed ? "border-transparent text-gray-700" : "border-gray-200 bg-white text-gray-500 hover:bg-gray-50"
              }`}
              style={isCur || passed ? { background: s.color } : undefined}
            >
              {s.name}
            </button>
          );
        })}
      </div>
      {err && <p className="text-sm text-red-600">{err}</p>}
      {lost && (
        <LostDialog
          reasons={lostReasons}
          title={deal.title}
          onClose={() => setLost(null)}
          onConfirm={(reason, comment) => {
            const st = lost;
            setLost(null);
            run(() => moveDealAction(deal.id, st.id, { reason, comment }));
          }}
        />
      )}
    </div>
  );
}

/* ---------- Карточка: поля ---------- */

function DealForm({ deal, fields, users, me }: { deal: DealData; fields: CrmField[]; users: StaffUser[]; me: Me }) {
  const init = {
    title: deal.title,
    budget: deal.budget,
    responsibleId: deal.responsibleId ?? "",
    contactName: deal.contact?.name ?? "",
    phone: deal.contact?.phone ?? "",
    phone2: deal.contact?.phone2 ?? "",
    email: deal.contact?.email ?? "",
    fields: Object.fromEntries(fields.map((f) => [f.key, deal.fields[f.key] ?? ""])) as Record<string, string>,
  };
  const [f, setF] = useState(init);
  const { pending, err, run } = useRun();
  const dirty = JSON.stringify(f) !== JSON.stringify(init);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const setField = (k: string, v: string) => setF((x) => ({ ...x, fields: { ...x.fields, [k]: v } }));
  const sourceRows = Object.entries(deal.source).filter(([, v]) => v);
  const extra = Object.entries(deal.fields).filter(([k, v]) => v && !fields.some((x) => x.key === k));

  return (
    <form
      className="card space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => updateDealAction({ id: deal.id, contactId: deal.contact?.id ?? null, ...f }));
      }}
    >
      <label className="block">
        <span className="text-xs text-gray-500">Сделка</span>
        <input className="input mt-0.5 font-semibold" value={f.title} onChange={(e) => set("title", e.target.value)} />
      </label>

      <div className="grid grid-cols-2 gap-3">
        <label className="block text-sm">
          <span className="text-xs text-gray-500">Бюджет, ₸</span>
          <input className="input mt-0.5" inputMode="numeric" value={f.budget} onChange={(e) => set("budget", e.target.value)} />
        </label>
        <div className="text-sm">
          <span className="text-xs text-gray-500">Ответственный</span>
          {me.isManager ? (
            <select className="input mt-0.5" value={f.responsibleId} onChange={(e) => set("responsibleId", e.target.value)}>
              <option value="">Не назначен</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          ) : deal.responsibleId ? (
            <div className="mt-0.5 px-3 py-2 rounded-lg bg-gray-50 border border-gray-200">{deal.responsibleName}</div>
          ) : (
            <TakeDeal id={deal.id} />
          )}
        </div>
      </div>

      <div className="border-t border-gray-100 pt-3 space-y-2">
        <div className="text-xs font-medium text-gray-500">Контакт</div>
        <input className="input" placeholder="Имя" value={f.contactName} onChange={(e) => set("contactName", e.target.value)} />
        <div className="grid grid-cols-2 gap-2">
          <input className="input" type="tel" placeholder="Телефон" value={f.phone} onChange={(e) => set("phone", e.target.value)} />
          <input className="input" type="tel" placeholder="Доп. телефон" value={f.phone2} onChange={(e) => set("phone2", e.target.value)} />
        </div>
        <input className="input" type="email" placeholder="E-mail" value={f.email} onChange={(e) => set("email", e.target.value)} />
        {deal.contact?.phone && (
          <div className="flex gap-3 text-sm">
            <a className="underline underline-offset-2" href={`tel:${deal.contact.phone}`}>
              Позвонить {formatPhone(deal.contact.phone)}
            </a>
            <a
              className="underline underline-offset-2 text-emerald-700"
              href={`https://wa.me/${deal.contact.phone.replace(/\D/g, "")}`}
              target="_blank"
              rel="noreferrer"
            >
              WhatsApp
            </a>
          </div>
        )}
        {deal.otherDeals.length > 0 && (
          <div className="text-xs text-gray-500">
            Другие сделки контакта:{" "}
            {deal.otherDeals.map((d, i) => (
              <span key={d.id}>
                {i > 0 && ", "}
                <Link className="underline" href={`/crm/deals/${d.id}`}>
                  {d.title}
                </Link>
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="border-t border-gray-100 pt-3 space-y-2">
        <div className="text-xs font-medium text-gray-500">Данные сделки</div>
        {fields.map((fd) => {
          const v = f.fields[fd.key] ?? "";
          return (
            <label key={fd.key} className="grid grid-cols-[130px_1fr] items-start gap-2 text-sm">
              <span className="text-gray-500 pt-2 leading-tight">{fd.label}</span>
              {fd.type === "select" ? (
                <select className="input" value={v} onChange={(e) => setField(fd.key, e.target.value)}>
                  <option value="">—</option>
                  {[...(v && !(fd.options ?? []).includes(v) ? [v] : []), ...(fd.options ?? [])].map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
              ) : fd.type === "textarea" ? (
                <textarea className="input" rows={2} value={v} onChange={(e) => setField(fd.key, e.target.value)} />
              ) : (
                <input
                  className="input"
                  type={fd.type === "date" ? "date" : "text"}
                  inputMode={fd.type === "number" ? "numeric" : undefined}
                  value={v}
                  onChange={(e) => setField(fd.key, e.target.value)}
                />
              )}
            </label>
          );
        })}
      </div>

      {(sourceRows.length > 0 || extra.length > 0) && (
        <details className="border-t border-gray-100 pt-3 text-xs text-gray-600">
          <summary className="cursor-pointer font-medium text-gray-500">Источник заявки и прочее</summary>
          <dl className="mt-2 space-y-1">
            {[...sourceRows, ...extra].map(([k, v]) => (
              <div key={k} className="grid grid-cols-[110px_1fr] gap-2">
                <dt className="text-gray-400">{SOURCE_LABELS[k] ?? k}</dt>
                <dd className="break-all">{String(v)}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}

      {err && <p className="text-sm text-red-600">{err}</p>}
      {dirty && (
        <div className="sticky bottom-2 grid grid-cols-2 gap-2">
          <button type="button" className="btn-secondary" onClick={() => setF(init)}>
            Отмена
          </button>
          <button className="btn-primary" disabled={pending}>
            {pending ? "Сохраняем…" : "Сохранить"}
          </button>
        </div>
      )}
      <p className="text-[11px] text-gray-400">Создана: {formatSlot(deal.createdAt)}</p>
    </form>
  );
}

function TakeDeal({ id }: { id: string }) {
  const { pending, err, run } = useRun();
  return (
    <div className="mt-0.5">
      <button type="button" className="btn-primary w-full py-2" disabled={pending} onClick={() => run(() => takeDealAction(id))}>
        {pending ? "…" : "Взять себе"}
      </button>
      {err && <p className="text-xs text-red-600 mt-1">{err}</p>}
    </div>
  );
}

/* ---------- Задачи ---------- */

function Tasks({ deal, users, me, today }: { deal: DealData; users: StaffUser[]; me: Me; today: string }) {
  const open = deal.tasks.filter((t) => !t.doneAt);
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(today);
  const [time, setTime] = useState("");
  const [assignee, setAssignee] = useState(deal.responsibleId ?? me.id);
  const { pending, err, run } = useRun();
  const now = nowMs();

  return (
    <div className="card space-y-3">
      <h2 className="font-medium">Задачи</h2>
      {open.length === 0 && <p className="text-sm text-amber-700">Нет задач — поставьте следующий шаг по сделке.</p>}
      <ul className="space-y-2">
        {open.map((t) => (
          <TaskRow key={t.id} task={t} overdue={new Date(t.dueAt).getTime() < now} />
        ))}
      </ul>
      <form
        className="space-y-2 border-t border-gray-100 pt-3"
        onSubmit={(e) => {
          e.preventDefault();
          run(
            () => addTaskAction({ dealId: deal.id, title, date, time, assigneeId: assignee }),
            () => setTitle(""),
          );
        }}
      >
        <input className="input" placeholder="Новая задача: перезвонить, отправить КП…" value={title} onChange={(e) => setTitle(e.target.value)} />
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {[
            ["Сегодня", today],
            ["Завтра", shiftDate(today, 1)],
            ["Через 3 дня", shiftDate(today, 3)],
          ].map(([l, d]) => (
            <button
              key={l}
              type="button"
              onClick={() => setDate(d)}
              className={`rounded-full px-3 py-1 border ${date === d ? "bg-gray-900 text-white border-gray-900" : "bg-white border-gray-300"}`}
            >
              {l}
            </button>
          ))}
          <input type="date" className="input w-auto py-1" value={date} min={today} onChange={(e) => setDate(e.target.value)} />
          <input type="time" className="input w-auto py-1" value={time} onChange={(e) => setTime(e.target.value)} />
          <select className="input w-auto py-1" value={assignee} onChange={(e) => setAssignee(e.target.value)}>
            {users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.id === me.id ? "Я" : u.name}
              </option>
            ))}
          </select>
          <button className="btn-primary px-4 py-1.5 ml-auto" disabled={pending || !title.trim()}>
            Поставить
          </button>
        </div>
        {err && <p className="text-sm text-red-600">{err}</p>}
      </form>
    </div>
  );
}

export function TaskRow({
  task,
  overdue,
  dealLink,
}: {
  task: { id: string; title: string; dueAt: string; assignee: string };
  overdue: boolean;
  dealLink?: { id: string; title: string } | null;
}) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState("");
  const { pending, err, run } = useRun();
  return (
    <li className={`rounded-lg border px-3 py-2 text-sm ${overdue ? "border-red-200 bg-red-50" : "border-gray-200 bg-white"}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-medium break-words">{task.title}</div>
          <div className={`text-xs ${overdue ? "text-red-700" : "text-gray-500"}`}>
            {formatSlot(task.dueAt)} · {task.assignee}
            {overdue && " · просрочена"}
          </div>
          {dealLink && (
            <Link href={`/crm/deals/${dealLink.id}`} className="text-xs underline text-gray-600">
              {dealLink.title}
            </Link>
          )}
        </div>
        {!open && (
          <button className="btn-secondary px-3 py-1 shrink-0" onClick={() => setOpen(true)}>
            Выполнить
          </button>
        )}
      </div>
      {open && (
        <div className="mt-2 flex gap-2">
          <input className="input py-1.5" placeholder="Результат (необязательно)" value={result} onChange={(e) => setResult(e.target.value)} autoFocus />
          <button className="btn-primary px-3 py-1.5 shrink-0" disabled={pending} onClick={() => run(() => completeTaskAction(task.id, result))}>
            {pending ? "…" : "Готово"}
          </button>
        </div>
      )}
      {err && <p className="text-xs text-red-600 mt-1">{err}</p>}
    </li>
  );
}

/* ---------- Встречи ---------- */

function Meetings({ deal, me }: { deal: DealData; me: Me }) {
  return (
    <div className="card space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-medium">Встречи</h2>
        {me.canBook && !deal.deleted && (
          <Link href={`/slots?deal=${deal.id}`} className="btn-primary px-3 py-1.5">
            Записать на встречу
          </Link>
        )}
      </div>
      {deal.bookings.length === 0 ? (
        <p className="text-sm text-gray-500">Встреч по сделке пока нет.</p>
      ) : (
        <ul className="divide-y divide-gray-100 text-sm">
          {deal.bookings.map((b) => (
            <li key={b.id}>
              <Link href={`/bookings/${b.id}`} className="flex items-center justify-between gap-3 py-2 hover:bg-gray-50">
                <span>
                  <b className="tabular-nums">{formatSlot(b.startsAt)}</b> · клоузер {b.closer}
                </span>
                <span className={`rounded-full border px-2 py-0.5 text-xs ${STATUS_STYLES[b.status]}`}>{STATUS_LABELS[b.status]}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ---------- Лента ---------- */

const KIND_STYLE: Record<string, string> = {
  note: "bg-amber-50 border-amber-200",
  stage: "bg-white border-gray-200 text-gray-600",
  booking: "bg-sky-50 border-sky-200",
  task: "bg-emerald-50 border-emerald-200",
  lead: "bg-violet-50 border-violet-200",
};

function Feed({ deal }: { deal: DealData }) {
  const [text, setText] = useState("");
  const { pending, err, run } = useRun();
  return (
    <div className="card space-y-3">
      <h2 className="font-medium">Лента</h2>
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          run(() => addNoteAction(deal.id, text), () => setText(""));
        }}
      >
        <textarea className="input" rows={2} placeholder="Примечание: о чём договорились, что важно знать…" value={text} onChange={(e) => setText(e.target.value)} />
        {err && <p className="text-sm text-red-600">{err}</p>}
        {text.trim() && (
          <button className="btn-primary px-4 py-1.5" disabled={pending}>
            {pending ? "Сохраняем…" : "Добавить примечание"}
          </button>
        )}
      </form>
      <ul className="space-y-1.5">
        {deal.events.map((e) => (
          <li key={e.id} className={`rounded-lg border px-3 py-2 text-sm ${KIND_STYLE[e.kind] ?? "bg-white border-gray-200 text-gray-600"}`}>
            <div className="whitespace-pre-wrap break-words">
              {e.body}
              {e.bookingId && (
                <>
                  {" "}
                  <Link href={`/bookings/${e.bookingId}`} className="underline text-xs">
                    карточка встречи
                  </Link>
                </>
              )}
            </div>
            <div className="text-[11px] text-gray-400 mt-0.5">
              {formatSlot(e.at)}
              {e.who ? ` · ${e.who}` : ""}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ---------- Корзина ---------- */

function TrashDeal({ id }: { id: string }) {
  const { pending, err, run } = useRun();
  const [sure, setSure] = useState(false);
  return (
    <div className="text-right text-sm">
      {sure ? (
        <span className="inline-flex items-center gap-2">
          Удалить сделку в корзину?
          <button className="btn-danger px-3 py-1" disabled={pending} onClick={() => run(() => trashDealAction(id))}>
            Да
          </button>
          <button className="btn-secondary px-3 py-1" onClick={() => setSure(false)}>
            Нет
          </button>
        </span>
      ) : (
        <button className="text-gray-500 underline underline-offset-2 hover:text-red-700" onClick={() => setSure(true)}>
          Удалить в корзину
        </button>
      )}
      {err && <p className="text-xs text-red-600">{err}</p>}
    </div>
  );
}

function RestoreDeal({ id }: { id: string }) {
  const { pending, run } = useRun();
  return (
    <button className="btn-primary px-3 py-1.5" disabled={pending} onClick={() => run(() => trashDealAction(id, true))}>
      Восстановить
    </button>
  );
}
