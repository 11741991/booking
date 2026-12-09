import Link from "next/link";
import { requireSales } from "@/lib/auth";
import { AppShell } from "@/components/app-shell";
import { createClient } from "@/lib/supabase/server";
import { getCrmMeta } from "@/lib/crm";
import { dayStartIso, nowMs, shiftDate, todayLocal } from "@/lib/dates";
import { TaskRow } from "../deals/[id]/deal-view";

type Row = {
  id: string;
  title: string;
  due_at: string;
  assignee_id: string;
  assignee: { name: string } | null;
  deal: { id: string; title: string; deleted_at: string | null } | null;
};

export default async function TasksPage(props: PageProps<"/crm/tasks">) {
  const me = await requireSales();
  const sp = await props.searchParams;
  const isManager = me.roles.includes("rop") || me.roles.includes("admin");
  const whoParam = typeof sp.who === "string" ? sp.who : "";
  const who = isManager && whoParam ? whoParam : me.id;

  const supabase = await createClient();
  let q = supabase
    .from("crm_tasks")
    .select("id,title,due_at,assignee_id,assignee:users!crm_tasks_assignee_id_fkey(name),deal:crm_deals(id,title,deleted_at)")
    .is("done_at", null)
    .order("due_at")
    .limit(500);
  if (who !== "all") q = q.eq("assignee_id", who);
  const [{ data }, meta] = await Promise.all([q, isManager ? getCrmMeta() : Promise.resolve(null)]);
  const rows = ((data ?? []) as unknown as Row[]).filter((r) => !r.deal?.deleted_at);

  const today = todayLocal();
  const now = nowMs();
  const tomorrowStart = new Date(dayStartIso(shiftDate(today, 1))).getTime();
  const afterStart = new Date(dayStartIso(shiftDate(today, 2))).getTime();
  const groups: { name: string; tone: string; items: Row[] }[] = [
    { name: "Просрочено", tone: "text-red-700", items: [] },
    { name: "Сегодня", tone: "text-emerald-700", items: [] },
    { name: "Завтра", tone: "text-gray-900", items: [] },
    { name: "Позже", tone: "text-gray-500", items: [] },
  ];
  for (const r of rows) {
    const t = new Date(r.due_at).getTime();
    groups[t < now ? 0 : t < tomorrowStart ? 1 : t < afterStart ? 2 : 3].items.push(r);
  }

  return (
    <AppShell user={me}>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <h1 className="text-lg font-semibold">Задачи</h1>
        {isManager && meta && (
          <form className="flex items-center gap-2 text-sm">
            <select name="who" defaultValue={who} className="input w-auto py-1.5">
              <option value={me.id}>Мои</option>
              <option value="all">Все сотрудники</option>
              {meta.users
                .filter((u) => u.id !== me.id)
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
            </select>
            <button className="btn-secondary px-3 py-1.5">Показать</button>
          </form>
        )}
      </div>

      {rows.length === 0 ? (
        <div className="card text-sm text-gray-600">
          Открытых задач нет. Задачи ставятся в карточке сделки —{" "}
          <Link href="/crm" className="underline">
            перейти к сделкам
          </Link>
          .
        </div>
      ) : (
        <div className="space-y-5">
          {groups
            .filter((g) => g.items.length > 0)
            .map((g) => (
              <section key={g.name}>
                <h2 className={`text-sm font-semibold mb-2 ${g.tone}`}>
                  {g.name} · {g.items.length}
                </h2>
                <ul className="space-y-2">
                  {g.items.map((r) => (
                    <TaskRow
                      key={r.id}
                      task={{ id: r.id, title: r.title, dueAt: r.due_at, assignee: r.assignee?.name ?? "" }}
                      overdue={g.name === "Просрочено"}
                      dealLink={r.deal ? { id: r.deal.id, title: r.deal.title } : null}
                    />
                  ))}
                </ul>
              </section>
            ))}
        </div>
      )}
    </AppShell>
  );
}
