import Link from "next/link";
import { requireSales } from "@/lib/auth";
import { AppShell } from "@/components/app-shell";
import { createClient } from "@/lib/supabase/server";
import { getCrmMeta } from "@/lib/crm";
import { aiReady } from "@/lib/ai";
import { dayStartIso, nowMs, shiftDate, todayLocal } from "@/lib/dates";
import { STATUS_LABELS, formatSlot, type BookingStatus } from "@/lib/labels";
import { eveningWord, morningWord, rank, ru, tips, type DayDeal, type DayNumbers, type DoneToday } from "@/lib/day";
import { AiBrief } from "./ai-brief";

type DealRow = {
  id: string;
  title: string;
  stage_id: string;
  responsible_id: string | null;
  fields: Record<string, string> | null;
  created_at: string;
  stage_changed_at: string;
  contact: { name: string; wa_unread: number | null } | null;
  tasks: { due_at: string; done_at: string | null }[];
};

const DEAL_SELECT =
  "id,title,stage_id,responsible_id,fields,created_at,stage_changed_at,contact:crm_contacts(name,wa_unread),tasks:crm_tasks(due_at,done_at)";

const hm = (sec: number) => {
  const m = Math.round(sec / 60);
  return m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч ${String(m % 60).padStart(2, "0")} мин`;
};

function Num({ v, label, tone, href }: { v: number | string; label: string; tone?: string; href?: string }) {
  const body = (
    <>
      <div className={`text-2xl font-semibold tabular-nums ${tone ?? ""}`}>{v}</div>
      <div className="text-xs text-gray-500 leading-tight">{label}</div>
    </>
  );
  return href ? (
    <Link href={href} className="rounded-xl border border-gray-200 bg-white px-3 py-2.5 hover:border-gray-400">
      {body}
    </Link>
  ) : (
    <div className="rounded-xl border border-gray-200 bg-white px-3 py-2.5">{body}</div>
  );
}

export default async function DayPage(props: PageProps<"/day">) {
  const me = await requireSales();
  const sp = await props.searchParams;
  const today = todayLocal();
  const now = nowMs();
  const hour = new Date(now + 5 * 3600_000).getUTCHours();
  const part: "morning" | "evening" = sp.part === "evening" || sp.part === "morning" ? sp.part : hour >= 19 ? "evening" : "morning";
  const dayStart = dayStartIso(today);
  const dayEnd = dayStartIso(shiftDate(today, 1));

  const supabase = await createClient();
  const [meta, mine, free, meet, doneTasks, events, booked, sent, closed, line] = await Promise.all([
    getCrmMeta(),
    supabase.from("crm_deals").select(DEAL_SELECT).eq("responsible_id", me.id).is("deleted_at", null).is("closed_at", null).limit(1500),
    supabase
      .from("crm_deals")
      .select(DEAL_SELECT)
      .is("responsible_id", null)
      .is("deleted_at", null)
      .is("closed_at", null)
      .order("created_at", { ascending: false })
      .limit(60),
    supabase
      .from("bookings")
      .select("id,starts_at,client_name,status,hunter_id,closer_id")
      .or(`hunter_id.eq.${me.id},closer_id.eq.${me.id}`)
      .gte("starts_at", dayStart)
      .lt("starts_at", dayEnd)
      .in("status", ["scheduled", "confirmed"])
      .is("deleted_at", null)
      .order("starts_at"),
    supabase.from("crm_tasks").select("id", { count: "exact", head: true }).eq("done_by", me.id).gte("done_at", dayStart),
    supabase.from("crm_events").select("kind").eq("user_id", me.id).gte("created_at", dayStart).in("kind", ["stage", "note"]).limit(2000),
    supabase.from("bookings").select("id", { count: "exact", head: true }).eq("hunter_id", me.id).gte("created_at", dayStart).is("deleted_at", null),
    supabase.from("crm_messages").select("id", { count: "exact", head: true }).eq("user_id", me.id).gte("created_at", dayStart),
    supabase.from("crm_deals").select("stage_id").eq("responsible_id", me.id).gte("closed_at", dayStart).is("deleted_at", null).limit(500),
    supabase.rpc("line_state"),
  ]);

  const stage = new Map(meta.stages.map((s) => [s.id, s]));
  const toDeal = (r: DealRow): DayDeal => ({
    id: r.id,
    title: r.title,
    contactName: r.contact?.name ?? "",
    stage: stage.get(r.stage_id)?.name ?? "",
    stageRole: stage.get(r.stage_id)?.role ?? null,
    mine: r.responsible_id === me.id,
    createdAt: r.created_at,
    stageChangedAt: r.stage_changed_at,
    warmth: r.fields?.warmth ?? "",
    waUnread: r.contact?.wa_unread ?? 0,
    dues: (r.tasks ?? []).filter((t) => !t.done_at).map((t) => t.due_at),
  });
  const myDeals = ((mine.data ?? []) as unknown as DealRow[]).map(toDeal);
  // ничьи сделки показываем только те, где надо действовать: новая заявка или клиент написал
  const freeDeals = ((free.data ?? []) as unknown as DealRow[]).map(toDeal).filter((d) => d.stageRole === "new" || d.waUnread > 0);
  const meetings = (meet.data ?? []) as { id: string; starts_at: string; client_name: string; status: BookingStatus; hunter_id: string; closer_id: string }[];

  const eod = new Date(dayEnd).getTime();
  const n: DayNumbers = {
    open: myDeals.length,
    overdue: myDeals.reduce((a, d) => a + d.dues.filter((x) => new Date(x).getTime() < now).length, 0),
    today: myDeals.reduce((a, d) => a + d.dues.filter((x) => new Date(x).getTime() >= now && new Date(x).getTime() < eod).length, 0),
    noTask: myDeals.filter((d) => !d.dues.length).length,
    unread: [...myDeals, ...freeDeals].filter((d) => d.waUnread > 0).length,
    freshNew: myDeals.filter((d) => d.stageRole === "new").length,
    unassigned: freeDeals.filter((d) => d.stageRole === "new").length,
    meetings: meetings.length,
    hot: myDeals.filter((d) => d.warmth === "A").length,
  };
  const priorities = rank([...myDeals, ...freeDeals], now).slice(0, 8);
  const advice = tips(n);

  const ev = (events.data ?? []) as { kind: string }[];
  const wonStages = new Set(meta.stages.filter((s) => s.kind === "won").map((s) => s.id));
  const done: DoneToday = {
    tasks: doneTasks.count ?? 0,
    moved: ev.filter((e) => e.kind === "stage").length,
    notes: ev.filter((e) => e.kind === "note").length,
    meetings: booked.count ?? 0,
    messages: sent.count ?? 0,
    won: ((closed.data ?? []) as { stage_id: string }[]).filter((d) => wonStages.has(d.stage_id)).length,
    lineSec: Number((line.data as { today_seconds?: number } | null)?.today_seconds ?? 0),
  };

  const first = me.name.split(" ")[0];
  const dateLabel = new Date(now).toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Almaty" });

  const facts =
    part === "morning"
      ? [
          `Сделок в работе: ${n.open}`,
          `Клиенты ждут ответа в WhatsApp: ${n.unread}`,
          `Просроченных задач: ${n.overdue}, задач на сегодня: ${n.today}`,
          `Сделок без следующего шага: ${n.noTask}`,
          `Новых заявок у меня: ${n.freshNew}, новых заявок без менеджера: ${n.unassigned}`,
          `Встреч сегодня: ${n.meetings}`,
          `Тёплых сделок (A): ${n.hot}`,
          `Главные сделки на сегодня:\n${priorities.map((p, i) => `${i + 1}. ${p.deal.title} (этап «${p.deal.stage}») — ${p.reasons.join("; ")}`).join("\n")}`,
        ].join("\n")
      : [
          `Задач закрыто: ${done.tasks}`,
          `Сделок продвинуто по воронке: ${done.moved}`,
          `Встреч назначено: ${done.meetings}`,
          `Сообщений клиентам в WhatsApp: ${done.messages}`,
          `Примечаний записано: ${done.notes}`,
          `Сделок закрыто успешно: ${done.won}`,
          `Время на линии: ${hm(done.lineSec)}`,
          `Осталось на завтра — просроченных задач: ${n.overdue}, ждут ответа в WhatsApp: ${n.unread}, сделок без следующего шага: ${n.noTask}`,
        ].join("\n");

  return (
    <AppShell user={me}>
      <div className="flex flex-wrap items-end justify-between gap-3 mb-3">
        <div>
          <div className="text-xs text-gray-500 first-letter:uppercase">{dateLabel}</div>
          <h1 className="text-xl font-semibold">{part === "morning" ? `Привет, ${first}!` : `${first}, день подходит к концу`}</h1>
        </div>
        <div className="flex gap-1 rounded-lg bg-gray-100 p-1 text-sm">
          <Link href="/day?part=morning" className={`rounded-md px-3 py-1 ${part === "morning" ? "bg-white shadow-sm font-medium" : "text-gray-600"}`}>
            План на день
          </Link>
          <Link href="/day?part=evening" className={`rounded-md px-3 py-1 ${part === "evening" ? "bg-white shadow-sm font-medium" : "text-gray-600"}`}>
            Итоги дня
          </Link>
        </div>
      </div>

      <div className="space-y-4">
        <div className="card border-amber-200 bg-amber-50 text-[15px] leading-relaxed">
          {part === "morning" ? morningWord(me.id, today) : eveningWord(me.id, today, done)}
        </div>

        {aiReady() && <AiBrief part={part} facts={facts} />}

        {part === "morning" ? (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
              <Num v={n.open} label="сделок в работе" href="/crm" />
              <Num v={n.unread} label="ждут ответа в WhatsApp" tone={n.unread ? "text-emerald-600" : ""} />
              <Num v={n.overdue} label="задач просрочено" tone={n.overdue ? "text-red-600" : ""} href="/crm/tasks" />
              <Num v={n.today} label="задач на сегодня" href="/crm/tasks" />
              <Num v={n.noTask} label="сделок без задачи" tone={n.noTask ? "text-amber-600" : ""} />
              <Num v={n.freshNew + n.unassigned} label="новых заявок" tone={n.freshNew + n.unassigned ? "text-sky-600" : ""} />
              <Num v={n.meetings} label="встреч сегодня" href="/meetings" />
            </div>

            <div className="card space-y-2">
              <h2 className="font-medium">С чего начать</h2>
              {priorities.length === 0 ? (
                <p className="text-sm text-gray-500">Срочного нет. Открой воронку и пройдись по сделкам, которые давно не двигались.</p>
              ) : (
                <ol className="divide-y divide-gray-100">
                  {priorities.map((p, i) => (
                    <li key={p.deal.id}>
                      <Link href={`/crm/deals/${p.deal.id}`} className="flex items-start gap-3 py-2.5 hover:bg-gray-50 rounded-lg px-1">
                        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gray-900 text-xs font-medium text-white">{i + 1}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block font-medium text-sm break-words">
                            {p.deal.title}
                            {p.deal.warmth && <span className="ml-2 rounded bg-orange-100 px-1.5 py-0.5 text-[11px] text-orange-800">{p.deal.warmth}</span>}
                            {!p.deal.mine && <span className="ml-2 rounded bg-sky-100 px-1.5 py-0.5 text-[11px] text-sky-800">без менеджера</span>}
                          </span>
                          <span className="block text-xs text-gray-500">{p.deal.stage}</span>
                          <span className="block text-sm text-gray-700 mt-0.5">{p.reasons.join(" · ")}</span>
                        </span>
                        <span className="text-gray-400 text-sm shrink-0">→</span>
                      </Link>
                    </li>
                  ))}
                </ol>
              )}
            </div>

            <div className="card space-y-2">
              <h2 className="font-medium">Советы на сегодня</h2>
              <ul className="space-y-1.5 text-sm">
                {advice.map((t) => (
                  <li key={t} className="flex gap-2">
                    <span className="text-amber-500">●</span>
                    <span>{t}</span>
                  </li>
                ))}
              </ul>
            </div>

            {meetings.length > 0 && (
              <div className="card space-y-2">
                <h2 className="font-medium">Встречи сегодня</h2>
                <ul className="divide-y divide-gray-100 text-sm">
                  {meetings.map((b) => (
                    <li key={b.id}>
                      <Link href={`/bookings/${b.id}`} className="flex items-center justify-between gap-3 py-2 hover:bg-gray-50">
                        <span>
                          <b className="tabular-nums">{formatSlot(b.starts_at).split(", ").pop()}</b> · {b.client_name}
                          <span className="text-gray-500"> · {b.closer_id === me.id ? "ты проводишь" : "ты назначил"}</span>
                        </span>
                        <span className="text-xs text-gray-500">{STATUS_LABELS[b.status]}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2">
              <Num v={done.tasks} label={`${ru.plural(done.tasks, "задача закрыта", "задачи закрыто", "задач закрыто")}`} />
              <Num v={done.moved} label="сделок продвинуто" />
              <Num v={done.meetings} label="встреч назначено" />
              <Num v={done.messages} label="сообщений в WhatsApp" />
              <Num v={done.notes} label="примечаний" />
              <Num v={done.won} label="сделок закрыто успешно" tone={done.won ? "text-emerald-600" : ""} />
              <Num v={hm(done.lineSec)} label="на линии" href="/stats/line?period=today" />
            </div>

            <div className="card space-y-2">
              <h2 className="font-medium">Что осталось на завтра</h2>
              {n.overdue + n.unread + n.noTask === 0 ? (
                <p className="text-sm text-gray-600">Хвостов нет — завтра начинаешь с чистого листа.</p>
              ) : (
                <ul className="space-y-1 text-sm">
                  {n.unread > 0 && <li>Ответить в WhatsApp: {n.unread}</li>}
                  {n.overdue > 0 && (
                    <li>
                      Просроченные задачи: {n.overdue} —{" "}
                      <Link href="/crm/tasks" className="underline">
                        открыть
                      </Link>
                    </li>
                  )}
                  {n.noTask > 0 && <li>Сделки без следующего шага: {n.noTask}</li>}
                </ul>
              )}
              {priorities.length > 0 && (
                <div className="border-t border-gray-100 pt-2">
                  <div className="text-xs text-gray-500 mb-1">Завтра первым делом</div>
                  <ul className="space-y-1 text-sm">
                    {priorities.slice(0, 3).map((p) => (
                      <li key={p.deal.id}>
                        <Link href={`/crm/deals/${p.deal.id}`} className="underline">
                          {p.deal.title}
                        </Link>{" "}
                        <span className="text-gray-500">— {p.reasons[0]}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </AppShell>
  );
}
