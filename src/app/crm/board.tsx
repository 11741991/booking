"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Modal } from "@/components/modal";
import type { Stage, TaskState } from "@/lib/crm-shared";
import { formatPhone } from "@/lib/labels";
import { createDealAction, moveDealAction } from "./actions";

export type BoardDeal = {
  id: string;
  title: string;
  stageId: string;
  budget: number | null;
  createdAt: string;
  contactName: string;
  phone: string;
  /** непрочитанные сообщения WhatsApp */
  wa: number;
  responsible: string | null;
  mine: boolean;
  task: TaskState;
};

const TASK_DOT: Record<TaskState, { cls: string; label: string }> = {
  none: { cls: "bg-amber-400", label: "Нет задач" },
  overdue: { cls: "bg-red-500", label: "Задача просрочена" },
  today: { cls: "bg-emerald-500", label: "Задача на сегодня" },
  future: { cls: "bg-gray-300", label: "Есть задача" },
};

const short = (n: number) =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1).replace(".0", "")} млн ₸` : n >= 1000 ? `${Math.round(n / 1000)} тыс ₸` : `${n} ₸`;

function daysAgo(iso: string) {
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
  return d <= 0 ? "сегодня" : d === 1 ? "вчера" : `${d} дн.`;
}

export function Board({
  stages,
  deals: initial,
  closedTotals,
  closedLimit,
  lostReasons,
}: {
  stages: Stage[];
  deals: BoardDeal[];
  closedTotals: Record<string, number>;
  closedLimit: number;
  lostReasons: string[];
}) {
  const router = useRouter();
  const [deals, setDeals] = useState(initial);
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [lost, setLost] = useState<{ deal: BoardDeal; stage: Stage } | null>(null);
  const [creating, setCreating] = useState(false);
  const [, start] = useTransition();

  function move(deal: BoardDeal, stage: Stage, lostInfo?: { reason: string; comment: string }) {
    const prev = deal.stageId;
    setDeals((ds) => ds.map((d) => (d.id === deal.id ? { ...d, stageId: stage.id } : d)));
    setErr(null);
    start(async () => {
      const r = await moveDealAction(deal.id, stage.id, lostInfo);
      if (r.error) {
        setDeals((ds) => ds.map((d) => (d.id === deal.id ? { ...d, stageId: prev } : d)));
        setErr(r.error);
      } else router.refresh();
    });
  }

  function drop(stage: Stage) {
    const deal = deals.find((d) => d.id === dragId);
    setDragId(null);
    setOver(null);
    if (!deal || deal.stageId === stage.id) return;
    if (stage.kind === "lost") setLost({ deal, stage });
    else move(deal, stage);
  }

  const firstOpen = stages.find((s) => s.kind === "open");

  return (
    <>
      {err && (
        <div className="mb-2 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-800">{err}</div>
      )}
      <div className="flex gap-2 overflow-x-auto pb-3 snap-x" style={{ height: "calc(100vh - 170px)", minHeight: 420 }}>
        {stages.map((s, i) => {
          const list = deals.filter((d) => d.stageId === s.id);
          const total = s.kind === "open" ? list.length : Math.max(closedTotals[s.id] ?? 0, list.length);
          const sum = list.reduce((a, d) => a + (d.budget ?? 0), 0);
          return (
            <div
              key={s.id}
              onDragOver={(e) => {
                if (dragId) {
                  e.preventDefault();
                  setOver(s.id);
                }
              }}
              onDragLeave={() => setOver((o) => (o === s.id ? null : o))}
              onDrop={() => drop(s)}
              className={`snap-start shrink-0 w-64 flex flex-col rounded-xl border ${
                over === s.id ? "border-gray-900 bg-gray-100" : "border-gray-200 bg-gray-100/60"
              }`}
            >
              <div className="rounded-t-xl bg-white border-b border-gray-200 px-3 py-2" style={{ borderTop: `4px solid ${s.color}` }}>
                <div className="flex items-center justify-between gap-2">
                  <div className="font-medium text-sm truncate" title={s.name}>
                    {s.name}
                  </div>
                  <span className="text-xs text-gray-500 tabular-nums">{total}</span>
                </div>
                <div className="text-[11px] text-gray-400 h-4">{sum > 0 ? short(sum) : ""}</div>
              </div>
              <div className="flex-1 overflow-y-auto p-1.5 space-y-1.5">
                {i === 0 && firstOpen && (
                  <button
                    onClick={() => setCreating(true)}
                    className="w-full rounded-lg border border-dashed border-gray-300 py-2 text-sm text-gray-500 hover:bg-white hover:text-gray-900"
                  >
                    + Новая сделка
                  </button>
                )}
                {list.map((d) => (
                  <Link
                    key={d.id}
                    href={`/crm/deals/${d.id}`}
                    draggable
                    onDragStart={(e) => {
                      setDragId(d.id);
                      e.dataTransfer.effectAllowed = "move";
                    }}
                    onDragEnd={() => {
                      setDragId(null);
                      setOver(null);
                    }}
                    className={`block rounded-lg bg-white border border-gray-200 px-2.5 py-2 text-sm shadow-sm hover:border-gray-400 ${
                      dragId === d.id ? "opacity-40" : ""
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="font-medium leading-snug break-words min-w-0">{d.title}</div>
                      <span
                        className={`mt-1 w-2.5 h-2.5 rounded-full shrink-0 ${TASK_DOT[d.task].cls}`}
                        title={TASK_DOT[d.task].label}
                      />
                    </div>
                    {(d.contactName || d.phone) && (
                      <div className="text-xs text-gray-600 mt-0.5 truncate">
                        {d.contactName && d.contactName !== d.title ? `${d.contactName} · ` : ""}
                        {d.phone ? formatPhone(d.phone) : ""}
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2 mt-1 text-[11px] text-gray-400">
                      <span className={`truncate ${d.responsible ? (d.mine ? "text-gray-700" : "") : "text-amber-700"}`}>
                        {d.wa > 0 && (
                          <span className="mr-1.5 rounded-full bg-emerald-500 px-1.5 py-0.5 text-[10px] font-semibold text-white" title="Новые сообщения в WhatsApp">
                            WA {d.wa}
                          </span>
                        )}
                        {d.responsible ?? "не разобрана"}
                      </span>
                      <span className="shrink-0 tabular-nums">
                        {d.budget ? `${short(d.budget)} · ` : ""}
                        {daysAgo(d.createdAt)}
                      </span>
                    </div>
                  </Link>
                ))}
                {s.kind !== "open" && total > list.length && (
                  <div className="text-center text-[11px] text-gray-400 py-1">
                    показаны последние {Math.min(closedLimit, list.length)} из {total} — остальные через поиск
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-500">
        {(Object.keys(TASK_DOT) as TaskState[]).map((k) => (
          <span key={k} className="inline-flex items-center gap-1.5">
            <span className={`w-2.5 h-2.5 rounded-full ${TASK_DOT[k].cls}`} /> {TASK_DOT[k].label.toLowerCase()}
          </span>
        ))}
        <span>Перетащите карточку на другой этап или откройте сделку</span>
      </div>

      {lost && (
        <LostDialog
          reasons={lostReasons}
          title={lost.deal.title}
          onClose={() => setLost(null)}
          onConfirm={(reason, comment) => {
            move(lost.deal, lost.stage, { reason, comment });
            setLost(null);
          }}
        />
      )}
      {creating && firstOpen && (
        <NewDealDialog stages={stages.filter((s) => s.kind === "open")} onClose={() => setCreating(false)} />
      )}
    </>
  );
}

export function LostDialog({
  reasons,
  title,
  onClose,
  onConfirm,
}: {
  reasons: string[];
  title: string;
  onClose: () => void;
  onConfirm: (reason: string, comment: string) => void;
}) {
  const [reason, setReason] = useState("");
  const [comment, setComment] = useState("");
  return (
    <Modal title="Закрыть сделку как нереализованную" onClose={onClose}>
      <p className="text-sm text-gray-600">{title}</p>
      <label className="block text-sm">
        Причина отказа *
        <select className="input mt-1" value={reason} onChange={(e) => setReason(e.target.value)}>
          <option value="">— выберите —</option>
          {reasons.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
      </label>
      <label className="block text-sm">
        Комментарий
        <textarea className="input mt-1" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} />
      </label>
      <button className="btn-danger w-full" disabled={!reason} onClick={() => onConfirm(reason, comment)}>
        Закрыть сделку
      </button>
    </Modal>
  );
}

function NewDealDialog({ stages, onClose }: { stages: Stage[]; onClose: () => void }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [title, setTitle] = useState("");
  const [budget, setBudget] = useState("");
  const [stageId, setStageId] = useState(stages[0].id);
  const [mine, setMine] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <Modal title="Новая сделка" onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          setErr(null);
          start(async () => {
            const r = await createDealAction({ stageId, title, contactName: name, phone, budget, takeMyself: mine });
            if (r.error) setErr(r.error);
            else if (r.id) router.push(`/crm/deals/${r.id}`);
          });
        }}
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="block text-sm">
            Имя клиента *
            <input className="input mt-1" value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
          </label>
          <label className="block text-sm">
            Телефон
            <input
              className="input mt-1"
              type="tel"
              inputMode="tel"
              placeholder="+7 7XX XXX XX XX"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </label>
        </div>
        <label className="block text-sm">
          Название сделки <span className="text-gray-400">(если пусто — имя клиента)</span>
          <input className="input mt-1" value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-sm">
            Этап
            <select className="input mt-1" value={stageId} onChange={(e) => setStageId(e.target.value)}>
              {stages.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            Бюджет, ₸
            <input className="input mt-1" inputMode="numeric" value={budget} onChange={(e) => setBudget(e.target.value)} />
          </label>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />
          Я ответственный за сделку
        </label>
        {err && <p className="text-sm text-red-600">{err}</p>}
        <button className="btn-primary w-full py-2.5" disabled={pending}>
          {pending ? "Создаём…" : "Создать сделку"}
        </button>
      </form>
    </Modal>
  );
}
