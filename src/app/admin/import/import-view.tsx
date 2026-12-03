"use client";
import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import {
  AMO_ORIGIN,
  AMO_PIPELINES,
  IMPORT_FROM,
  chunks,
  entityQuery,
  idsQuery,
  mapContact,
  mapLead,
  mapNote,
  mapTask,
  shouldImport,
  type AmoContact,
  type AmoLead,
  type AmoNote,
  type AmoTask,
} from "@/lib/amo-import";

type Stats = {
  phase: "idle" | "leads" | "tasks" | "finish" | "done" | "error";
  page: number;
  seen: number;
  skipped: number;
  deals: number;
  contacts: number;
  notes: number;
  tasks: number;
  linked: number;
  error: string | null;
};
const ZERO: Stats = { phase: "idle", page: 0, seen: 0, skipped: 0, deals: 0, contacts: 0, notes: 0, tasks: 0, linked: 0, error: null };

/** Запрос к amo API выполняет вкладка amoCRM (в ней открыта сессия пользователя), сюда приходит только ответ */
function makeAmo() {
  const waiting = new Map<number, (r: { status: number; body: unknown }) => void>();
  let seq = 0;
  const onMessage = (e: MessageEvent) => {
    if (e.origin !== AMO_ORIGIN || e.data?.t !== "amo-res") return;
    waiting.get(e.data.id)?.({ status: e.data.status, body: e.data.body });
    waiting.delete(e.data.id);
  };
  window.addEventListener("message", onMessage);
  async function get<T>(path: string): Promise<T | null> {
    for (let attempt = 0; ; attempt++) {
      const id = ++seq;
      const res = await new Promise<{ status: number; body: unknown }>((resolve, reject) => {
        waiting.set(id, resolve);
        window.opener?.postMessage({ t: "amo-req", id, path }, AMO_ORIGIN);
        setTimeout(() => waiting.delete(id) && reject(new Error("amoCRM не отвечает")), 60_000);
      }).catch((e: Error) => ({ status: 0, body: e.message }));
      if (res.status === 204) return null;
      if (res.status === 200) return res.body as T;
      if (attempt >= 4) throw new Error(`amoCRM: ошибка ${res.status || res.body} (${path.slice(0, 60)})`);
      await new Promise((r) => setTimeout(r, 2500 * (attempt + 1)));
    }
  }
  return { get, stop: () => window.removeEventListener("message", onMessage) };
}

export function ImportView() {
  const [s, setS] = useState<Stats>(ZERO);
  const [hasOpener, setHasOpener] = useState<boolean | null>(null);
  const [overwrite, setOverwrite] = useState(false);
  const running = useRef(false);
  const stats = useRef<Stats>(ZERO);

  const update = (patch: Partial<Stats>) => {
    stats.current = { ...stats.current, ...patch };
    setS(stats.current);
    window.opener?.postMessage({ t: "amo-progress", stats: stats.current }, AMO_ORIGIN);
  };

  async function run(ow: boolean, fromPage = 1) {
    if (running.current) return;
    running.current = true;
    stats.current = ZERO;
    const amo = makeAmo();
    const supabase = createClient();
    const rpc = async (payload: Record<string, unknown>) => {
      const { data, error } = await supabase.rpc("crm_import_batch", { p: { ...payload, overwrite: ow } });
      if (error) throw new Error(`База: ${error.message}`);
      return data as { contacts: number; deals: number; notes: number; tasks: number };
    };
    try {
      update({ phase: "leads" });
      const users = new Map<number, string>();
      const u = await amo.get<{ _embedded: { users: { id: number; name: string }[] } }>("/api/v4/users?limit=250");
      for (const x of u?._embedded.users ?? []) users.set(x.id, x.name);

      const pl = AMO_PIPELINES.map((id, i) => `filter[pipeline_id][${i}]=${id}`).join("&");
      for (let page = Math.max(1, fromPage); page < 2000; page++) {
        const j = await amo.get<{ _embedded: { leads: AmoLead[] }; _links?: { next?: unknown } }>(
          `/api/v4/leads?limit=250&page=${page}&with=contacts,loss_reason&order[id]=asc&filter[created_at][from]=${IMPORT_FROM}&${pl}`,
        );
        if (!j) break;
        const all = j._embedded.leads;
        const leads = all.filter(shouldImport);
        const deals = leads.map(mapLead);
        const contactIds = [...new Set(deals.map((d) => d.contact_amo).filter((x): x is number => x !== null))];

        const contactPages = await Promise.all(
          chunks(contactIds, 50).map((ids) =>
            amo.get<{ _embedded: { contacts: AmoContact[] } }>(`/api/v4/contacts?limit=250&${idsQuery(ids)}`),
          ),
        );
        const contacts = contactPages.flatMap((c) => c?._embedded.contacts ?? []).map(mapContact);

        const notes: ReturnType<typeof mapNote>[] = [];
        await Promise.all(
          chunks(leads.map((l) => l.id), 50).map(async (ids) => {
            for (let np = 1; np < 50; np++) {
              const n = await amo.get<{ _embedded: { notes: AmoNote[] }; _links?: { next?: unknown } }>(
                `/api/v4/leads/notes?limit=250&page=${np}&filter[note_type]=common&${entityQuery(ids)}`,
              );
              if (!n) break;
              notes.push(...n._embedded.notes.map((x) => mapNote(x, users)).filter((x) => x.body));
              if (!n._links?.next) break;
            }
          }),
        );

        if (deals.length) {
          const r = await rpc({ contacts, deals });
          let noteCount = 0;
          for (const part of chunks(notes, 400)) noteCount += (await rpc({ notes: part })).notes;
          update({
            page,
            seen: stats.current.seen + all.length,
            skipped: stats.current.skipped + (all.length - leads.length),
            deals: stats.current.deals + r.deals,
            contacts: stats.current.contacts + r.contacts,
            notes: stats.current.notes + noteCount,
          });
        } else {
          update({ page, seen: stats.current.seen + all.length, skipped: stats.current.skipped + all.length });
        }
        if (!j._links?.next) break;
      }

      update({ phase: "tasks" });
      for (let page = 1; page < 400; page++) {
        const j = await amo.get<{ _embedded: { tasks: AmoTask[] }; _links?: { next?: unknown } }>(
          `/api/v4/tasks?limit=250&page=${page}&filter[is_completed]=0&filter[entity_type]=leads`,
        );
        if (!j) break;
        // задачи по сделкам, которых нет в CRM, база сама отбросит
        const tasks = j._embedded.tasks.filter((t) => t.entity_id).map(mapTask);
        if (tasks.length) update({ tasks: stats.current.tasks + (await rpc({ tasks })).tasks });
        if (!j._links?.next) break;
      }

      update({ phase: "finish" });
      const fin = await supabase.rpc("crm_import_finish");
      if (fin.error) throw new Error(`База: ${fin.error.message}`);
      update({ phase: "done", linked: (fin.data as { bookings_linked: number }).bookings_linked });
    } catch (e) {
      update({ phase: "error", error: e instanceof Error ? e.message : String(e) });
    } finally {
      amo.stop();
      running.current = false;
    }
  }

  useEffect(() => {
    const ok = !!window.opener;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHasOpener(ok);
    const q = new URLSearchParams(location.search);
    if (ok && q.get("auto") === "1") void run(q.get("overwrite") === "1", Number(q.get("from")) || 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const busy = s.phase === "leads" || s.phase === "tasks" || s.phase === "finish";
  const PHASE: Record<Stats["phase"], string> = {
    idle: "Не запущен",
    leads: `Переносим сделки… страница ${s.page + 1}`,
    tasks: "Переносим задачи…",
    finish: "Связываем встречи со сделками…",
    done: "Готово",
    error: "Остановлено с ошибкой",
  };

  return (
    <div className="card space-y-4 max-w-xl">
      {hasOpener === false && (
        <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
          Эту страницу нужно открывать из вкладки amoCRM — данные читаются через неё. Просто так перенос не запустится.
        </p>
      )}
      <div className="text-sm font-medium">{PHASE[s.phase]}</div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm">
        {(
          [
            ["Просмотрено заявок в amo", s.seen],
            ["Пропущено по правилу 11 класса", s.skipped],
            ["Сделок перенесено", s.deals],
            ["Контактов", s.contacts],
            ["Примечаний", s.notes],
            ["Задач", s.tasks],
            ["Встреч привязано к сделкам", s.linked],
          ] as const
        ).map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-gray-500">{k}</dt>
            <dd className="tabular-nums font-medium">{v}</dd>
          </div>
        ))}
      </dl>
      {s.error && <p className="text-sm text-red-600 break-words">{s.error}</p>}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={overwrite} disabled={busy} onChange={(e) => setOverwrite(e.target.checked)} />
        Обновить уже перенесённые сделки данными из amo
      </label>
      <button className="btn-primary w-full" disabled={busy || !hasOpener} onClick={() => run(overwrite)}>
        {busy ? "Идёт перенос…" : s.phase === "done" || s.phase === "error" ? "Запустить ещё раз" : "Начать перенос"}
      </button>
    </div>
  );
}
