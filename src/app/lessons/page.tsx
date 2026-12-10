import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { AppShell } from "@/components/app-shell";
import { createClient } from "@/lib/supabase/server";
import { dayStartIso, isDate, shiftDate, todayLocal, weekStart } from "@/lib/dates";
import { LESSON_LANGS, LESSON_STATUS_LABELS, LESSON_STATUS_STYLES, formatPhone, formatSlot, type LessonStatus } from "@/lib/labels";
import { LessonTabs } from "./tabs";

type Row = {
  id: string;
  starts_at: string;
  student_name: string;
  parent_phone: string;
  student_grade: string;
  language: string;
  english_level: string;
  status: LessonStatus;
  teacher_id: string;
  booked_by: string;
  teacher: { name: string } | null;
  booker: { name: string } | null;
};

const str = (v: unknown) => (typeof v === "string" ? v : "");

export default async function LessonsPage(props: PageProps<"/lessons">) {
  const me = await requireUser();
  const sp = await props.searchParams;
  const manager = me.roles.includes("rop") || me.roles.includes("admin");
  const today = todayLocal();

  // по умолчанию — эта и следующая неделя: видно и итоги, и всё, что уже назначено вперёд
  const period = ["today", "week", "month", "custom"].includes(str(sp.period)) ? str(sp.period) : "near";
  let from = today;
  let to = today;
  if (period === "near") {
    from = weekStart(today);
    to = shiftDate(from, 13);
  } else if (period === "week") {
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
  const teacher = manager ? str(sp.teacher) : "";
  const status = str(sp.status) in LESSON_STATUS_LABELS || str(sp.status) === "pending" ? str(sp.status) : "";

  const supabase = await createClient();
  let q = supabase
    .from("lessons")
    .select(
      "id,starts_at,student_name,parent_phone,student_grade,language,english_level,status,teacher_id,booked_by,teacher:users!lessons_teacher_id_fkey(name),booker:users!lessons_booked_by_fkey(name)",
    )
    .eq("kind", "trial")
    .gte("starts_at", dayStartIso(from))
    .lt("starts_at", dayStartIso(shiftDate(to, 1)))
    .order("starts_at")
    .limit(3000);
  if (teacher) q = q.eq("teacher_id", teacher);
  const [{ data }, { data: teachers }] = await Promise.all([
    q,
    manager ? supabase.from("users").select("id,name").contains("roles", ["teacher"]).order("name") : Promise.resolve({ data: [] }),
  ]);
  const rows = (data ?? []) as unknown as Row[];
  const nowIso = new Date().toISOString();
  const isPending = (r: Row) => r.status === "scheduled" && r.starts_at <= nowIso;

  const count = {
    booked: rows.filter((r) => r.status !== "cancelled").length,
    done: rows.filter((r) => r.status === "done").length,
    no_show: rows.filter((r) => r.status === "no_show").length,
    cancelled: rows.filter((r) => r.status === "cancelled").length,
    pending: rows.filter(isPending).length,
    ahead: rows.filter((r) => r.status === "scheduled" && r.starts_at > nowIso).length,
  };
  const held = count.done + count.no_show;
  const rate = held > 0 ? Math.round((count.done / held) * 100) : null;
  const list = status === "pending" ? rows.filter(isPending) : status ? rows.filter((r) => r.status === status) : rows;

  const link = (patch: Record<string, string>) => {
    const p = new URLSearchParams(
      Object.entries({ period: period === "near" ? "" : period, from: period === "custom" ? from : "", to: period === "custom" ? to : "", teacher, status, ...patch }).filter(([, v]) => v) as [string, string][],
    );
    return `/lessons?${p}`;
  };

  const cards: { key: string; v: number | string; label: string; tone?: string }[] = [
    { key: "", v: count.booked, label: "назначено" },
    { key: "done", v: count.done, label: "проведено", tone: "text-emerald-600" },
    { key: "no_show", v: count.no_show, label: "не пришли", tone: count.no_show ? "text-rose-600" : "" },
    { key: "pending", v: count.pending, label: "ждут итога", tone: count.pending ? "text-amber-600" : "" },
    { key: "scheduled", v: count.ahead, label: "впереди" },
    { key: "cancelled", v: count.cancelled, label: "отменено", tone: "text-gray-400" },
  ];

  return (
    <AppShell user={me}>
      <LessonTabs user={me} active="list" />

      <div className="flex flex-wrap items-center gap-2 mb-3 text-sm">
        {(
          [
            ["near", "2 недели"],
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
        <form className="flex flex-wrap items-center gap-2" action="/lessons">
          <input type="hidden" name="period" value="custom" />
          <input type="date" name="from" defaultValue={from} className="input w-auto py-1" />
          <span>—</span>
          <input type="date" name="to" defaultValue={to} className="input w-auto py-1" />
          {manager && (
            <select name="teacher" defaultValue={teacher} className="input w-auto py-1">
              <option value="">Все преподаватели</option>
              {(teachers ?? []).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          )}
          <button className="btn-secondary px-3 py-1">Показать</button>
        </form>
      </div>

      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 mb-2">
        {cards.map((c) => (
          <Link
            key={c.label}
            href={link({ status: c.key })}
            className={`rounded-xl border bg-white px-3 py-2.5 hover:border-gray-400 ${status === c.key ? "border-gray-900" : "border-gray-200"}`}
          >
            <div className={`text-2xl font-semibold tabular-nums ${c.tone ?? ""}`}>{c.v}</div>
            <div className="text-xs text-gray-500">{c.label}</div>
          </Link>
        ))}
      </div>
      <p className="text-xs text-gray-500 mb-3">
        {rate === null ? "Доходимость появится после первых проведённых уроков." : `Доходимость: ${rate}% (проведено из тех, по которым есть итог).`}
      </p>

      {list.length === 0 ? (
        <div className="card text-sm text-gray-600">За этот период пробных уроков нет.</div>
      ) : (
        <div className="card p-0 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-xs text-gray-500">
              <tr className="text-left">
                <th className="px-4 py-2 font-normal">Когда</th>
                <th className="px-2 py-2 font-normal">Ученик</th>
                <th className="px-2 py-2 font-normal">Класс</th>
                <th className="px-2 py-2 font-normal">Язык</th>
                <th className="px-2 py-2 font-normal">Преподаватель</th>
                <th className="px-2 py-2 font-normal">Записал</th>
                <th className="px-4 py-2 font-normal">Статус</th>
              </tr>
            </thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.id} className="border-t border-gray-100 hover:bg-gray-50">
                  <td className="px-4 py-2 whitespace-nowrap">
                    <Link href={`/lessons/${r.id}`} className="font-medium tabular-nums underline underline-offset-2">
                      {formatSlot(r.starts_at)}
                    </Link>
                  </td>
                  <td className="px-2 py-2">
                    {r.student_name}
                    <div className="text-xs text-gray-500">{formatPhone(r.parent_phone)}</div>
                  </td>
                  <td className="px-2 py-2 whitespace-nowrap">{r.student_grade}</td>
                  <td className="px-2 py-2 whitespace-nowrap">
                    {LESSON_LANGS[r.language] ?? r.language} · {r.english_level}
                  </td>
                  <td className="px-2 py-2 whitespace-nowrap">{r.teacher?.name ?? "—"}</td>
                  <td className="px-2 py-2 whitespace-nowrap text-gray-600">{r.booker?.name ?? "—"}</td>
                  <td className="px-4 py-2 whitespace-nowrap">
                    <span className={`rounded-full border px-2 py-0.5 text-xs ${LESSON_STATUS_STYLES[r.status]}`}>
                      {isPending(r) ? "Ждёт итога" : LESSON_STATUS_LABELS[r.status]}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </AppShell>
  );
}
