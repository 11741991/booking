import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { AppShell } from "@/components/app-shell";
import { createClient } from "@/lib/supabase/server";
import { dayStartIso, isDate, localDate, shiftDate, todayLocal, weekStart } from "@/lib/dates";

type Row = {
  id: string;
  user_id: string;
  started_at: string;
  last_seen_at: string;
  ended_at: string | null;
  end_reason: string | null;
  user: { name: string } | null;
};

const str = (v: unknown) => (typeof v === "string" ? v : "");
const hm = (sec: number) => {
  const m = Math.round(sec / 60);
  return m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч ${String(m % 60).padStart(2, "0")} мин`;
};
const time = (iso: string) => new Date(new Date(iso).getTime() + 5 * 3600_000).toISOString().slice(11, 16);
const dayLabel = (d: string) =>
  new Date(`${d}T12:00:00+05:00`).toLocaleDateString("ru-RU", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Almaty" });

export default async function LineStatsPage(props: PageProps<"/stats/line">) {
  const me = await requireUser();
  const sp = await props.searchParams;
  const isRop = me.roles.includes("rop") || me.roles.includes("admin");
  const today = todayLocal();

  const period = ["today", "week", "month", "custom"].includes(str(sp.period)) ? str(sp.period) : "week";
  let from = today;
  let to = today;
  if (period === "week") {
    from = weekStart(today);
    to = shiftDate(from, 6);
  } else if (period === "month") {
    from = today.slice(0, 8) + "01";
    const [y, m] = today.split("-").map(Number);
    to = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  } else if (period === "custom") {
    from = isDate(sp.from) ? sp.from : weekStart(today);
    to = isDate(sp.to) ? sp.to : shiftDate(from, 6);
  }
  const who = isRop ? str(sp.who) : me.id;

  const supabase = await createClient();
  await supabase.rpc("line_refresh");
  let q = supabase
    .from("work_sessions")
    .select("id,user_id,started_at,last_seen_at,ended_at,end_reason,user:users!work_sessions_user_id_fkey(name)")
    .gte("started_at", dayStartIso(from))
    .lt("started_at", dayStartIso(shiftDate(to, 1)))
    .order("started_at")
    .limit(10000);
  if (who) q = q.eq("user_id", who);
  const [{ data }, { data: people }] = await Promise.all([
    q,
    isRop ? supabase.from("users").select("id,name").eq("is_active", true).order("name") : Promise.resolve({ data: [] }),
  ]);
  const rows = (data ?? []) as unknown as Row[];
  const nowIso = new Date().toISOString();
  const end = (r: Row) => r.ended_at ?? nowIso;
  const dur = (r: Row) => Math.max(0, (new Date(end(r)).getTime() - new Date(r.started_at).getTime()) / 1000);

  // сотрудник × день
  type Cell = { first: string; last: string; open: boolean; sec: number; n: number; timeouts: number };
  const users = new Map<string, { name: string; days: Map<string, Cell>; total: number }>();
  for (const r of rows) {
    if (!users.has(r.user_id)) users.set(r.user_id, { name: r.user?.name ?? "—", days: new Map(), total: 0 });
    const u = users.get(r.user_id)!;
    const d = localDate(r.started_at);
    const c = u.days.get(d) ?? { first: r.started_at, last: end(r), open: false, sec: 0, n: 0, timeouts: 0 };
    c.sec += dur(r);
    c.n += 1;
    if (end(r) > c.last) c.last = end(r);
    if (!r.ended_at) c.open = true;
    if (r.end_reason === "timeout") c.timeouts += 1;
    u.days.set(d, c);
    u.total += dur(r);
  }
  const list = [...users.entries()].map(([id, u]) => ({ id, ...u })).sort((a, b) => b.total - a.total);
  const online = rows.filter((r) => !r.ended_at);

  const link = (patch: Record<string, string>) => {
    const p = new URLSearchParams(
      Object.entries({ period, from: period === "custom" ? from : "", to: period === "custom" ? to : "", who: isRop ? who : "", ...patch }).filter(([, v]) => v) as [
        string,
        string,
      ][],
    );
    return `/stats/line?${p}`;
  };

  return (
    <AppShell user={me}>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <Link href="/stats" className="btn-secondary px-3 py-1.5 text-sm">
          Встречи
        </Link>
        <span className="rounded-lg bg-gray-900 text-white px-3 py-1.5 text-sm">Время на линии</span>
      </div>

      <div className="flex flex-wrap items-center gap-2 mb-4 text-sm">
        {(
          [
            ["today", "Сегодня"],
            ["week", "Неделя"],
            ["month", "Месяц"],
          ] as const
        ).map(([k, l]) => (
          <Link
            key={k}
            href={link({ period: k, from: "", to: "" })}
            className={`rounded-full px-3 py-1 border ${period === k ? "bg-gray-900 text-white border-gray-900" : "bg-white border-gray-300"}`}
          >
            {l}
          </Link>
        ))}
        <form className="flex items-center gap-2" action="/stats/line">
          <input type="hidden" name="period" value="custom" />
          <input type="date" name="from" defaultValue={from} className="input w-auto py-1" />
          <span>—</span>
          <input type="date" name="to" defaultValue={to} className="input w-auto py-1" />
          {isRop && (
            <select name="who" defaultValue={who} className="input w-auto py-1">
              <option value="">Все сотрудники</option>
              {(people ?? []).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </select>
          )}
          <button className="btn-secondary px-3 py-1">Показать</button>
        </form>
      </div>

      {isRop && (
        <div className="card mb-4 text-sm">
          <b>Сейчас на линии:</b>{" "}
          {online.length ? (
            online.map((r, i) => (
              <span key={r.id}>
                {i > 0 && ", "}
                <span className="text-emerald-700">{r.user?.name}</span> <span className="text-gray-500">с {time(r.started_at)}</span>
              </span>
            ))
          ) : (
            <span className="text-gray-500">никого</span>
          )}
        </div>
      )}

      {list.length === 0 ? (
        <div className="card text-sm text-gray-600">
          За этот период никто не выходил на линию. Кнопка «Не на линии» — в шапке сайта: нажал в начале работы, нажал ещё раз — ушёл.
        </div>
      ) : (
        <div className="space-y-4">
          {list.map((u) => (
            <div key={u.id} className="card p-0 overflow-hidden">
              <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-gray-100">
                <div className="font-medium">{u.name}</div>
                <div className="text-sm">
                  Всего: <b>{hm(u.total)}</b>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-xs text-gray-500">
                    <tr className="text-left">
                      <th className="px-4 py-2 font-normal">День</th>
                      <th className="px-2 py-2 font-normal">Вышел</th>
                      <th className="px-2 py-2 font-normal">Ушёл</th>
                      <th className="px-2 py-2 font-normal">На линии</th>
                      <th className="px-2 py-2 font-normal">Включений</th>
                      <th className="px-4 py-2 font-normal">Забыл выключить</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...u.days.entries()]
                      .sort((a, b) => (a[0] < b[0] ? 1 : -1))
                      .map(([d, c]) => (
                        <tr key={d} className="border-t border-gray-100">
                          <td className="px-4 py-2 whitespace-nowrap">{dayLabel(d)}</td>
                          <td className="px-2 py-2 tabular-nums">{time(c.first)}</td>
                          <td className="px-2 py-2 tabular-nums">{c.open ? <span className="text-emerald-700">на линии</span> : time(c.last)}</td>
                          <td className="px-2 py-2 font-medium whitespace-nowrap">{hm(c.sec)}</td>
                          <td className="px-2 py-2 tabular-nums">{c.n}</td>
                          <td className="px-4 py-2 tabular-nums text-gray-500">{c.timeouts || "—"}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      )}
      <p className="mt-3 text-xs text-gray-500">
        Время идёт, пока включено «На линии» и сайт открыт. Если закрыть вкладку, не выключив линию, отсчёт остановится сам через пару минут.
      </p>
    </AppShell>
  );
}
