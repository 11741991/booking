import Link from "next/link";
import { requireSales } from "@/lib/auth";
import { AppShell } from "@/components/app-shell";
import { createClient } from "@/lib/supabase/server";
import { getCrmMeta, taskState } from "@/lib/crm";
import { Board, type BoardDeal } from "./board";

type Row = {
  id: string;
  title: string;
  stage_id: string;
  budget: number | null;
  created_at: string;
  responsible_id: string | null;
  contact: { name: string; phone: string | null; wa_unread: number | null } | null;
  responsible: { name: string } | null;
  tasks: { due_at: string; done_at: string | null }[];
};

const SELECT =
  "id,title,stage_id,budget,created_at,responsible_id,contact:crm_contacts(name,phone,wa_unread),responsible:users!crm_deals_responsible_id_fkey(name),tasks:crm_tasks(due_at,done_at)";

const str = (v: unknown) => (typeof v === "string" ? v : "");
const CLOSED_LIMIT = 15;

export default async function CrmPage(props: PageProps<"/crm">) {
  const me = await requireSales();
  const sp = await props.searchParams;
  const meta = await getCrmMeta();
  const isManager = me.roles.includes("rop") || me.roles.includes("admin");

  const pipeline = meta.pipelines.find((p) => p.id === str(sp.pipeline)) ?? meta.pipelines[0];
  if (!pipeline) {
    return (
      <AppShell user={me}>
        <div className="card text-sm text-gray-600">Воронки ещё не настроены.</div>
      </AppShell>
    );
  }
  const stages = meta.stages.filter((s) => s.pipeline_id === pipeline.id);
  const openIds = stages.filter((s) => s.kind === "open").map((s) => s.id);
  const closed = stages.filter((s) => s.kind !== "open");

  const q = str(sp.q).trim().replace(/[,()%*\\]/g, " ").trim();
  const resp = str(sp.resp); // id сотрудника | "none" | ""

  const supabase = await createClient();

  // поиск: по названию сделки, имени и телефону контакта
  let contactIds: string[] | null = null;
  if (q) {
    const digits = q.replace(/\D/g, "");
    const ors = [`name.ilike.%${q}%`];
    if (digits.length >= 4) ors.push(`phone.ilike.%${digits}%`, `phone2.ilike.%${digits}%`);
    const { data } = await supabase.from("crm_contacts").select("id").or(ors.join(",")).limit(300);
    contactIds = (data ?? []).map((c) => c.id as string);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const filtered = (query: any) => {
    let x = query.is("deleted_at", null);
    if (q) {
      x = contactIds?.length
        ? x.or(`title.ilike.%${q}%,contact_id.in.(${contactIds.join(",")})`)
        : x.ilike("title", `%${q}%`);
    }
    if (resp === "none") x = x.is("responsible_id", null);
    else if (resp) x = x.eq("responsible_id", resp);
    return x;
  };

  const [open, ...closedParts] = await Promise.all([
    openIds.length
      ? filtered(supabase.from("crm_deals").select(SELECT).in("stage_id", openIds))
          .order("stage_changed_at", { ascending: false })
          .limit(1500)
      : Promise.resolve({ data: [] }),
    ...closed.map((s) =>
      filtered(supabase.from("crm_deals").select(SELECT, { count: "exact" }).eq("stage_id", s.id))
        .order("stage_changed_at", { ascending: false })
        .limit(CLOSED_LIMIT),
    ),
  ]);

  const now = new Date();
  const toDeal = (r: Row): BoardDeal => ({
    id: r.id,
    title: r.title,
    stageId: r.stage_id,
    budget: r.budget ? Number(r.budget) : null,
    createdAt: r.created_at,
    contactName: r.contact?.name ?? "",
    phone: r.contact?.phone ?? "",
    wa: r.contact?.wa_unread ?? 0,
    responsible: r.responsible?.name ?? null,
    mine: r.responsible_id === me.id,
    task: taskState(r.tasks.filter((t) => !t.done_at).map((t) => t.due_at), now),
  });

  const deals: BoardDeal[] = ((open.data ?? []) as Row[]).map(toDeal);
  const closedTotals: Record<string, number> = {};
  closed.forEach((s, i) => {
    const part = closedParts[i] as { data: Row[] | null; count: number | null };
    closedTotals[s.id] = part.count ?? 0;
    deals.push(...(part.data ?? []).map(toDeal));
  });

  const href = (patch: Record<string, string>) => {
    const p = new URLSearchParams(
      Object.entries({ pipeline: pipeline.id, q: str(sp.q), resp, ...patch }).filter(([, v]) => v) as [string, string][],
    );
    return `/crm?${p}`;
  };

  return (
    <AppShell user={me} wide>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <div className="flex gap-1 rounded-lg bg-gray-100 p-1 text-sm overflow-x-auto">
          {meta.pipelines.map((p) => (
            <Link
              key={p.id}
              href={href({ pipeline: p.id })}
              className={`rounded-md px-3 py-1 whitespace-nowrap ${
                p.id === pipeline.id ? "bg-white shadow-sm font-medium" : "text-gray-600"
              }`}
            >
              {p.name}
            </Link>
          ))}
        </div>
        <form method="get" className="flex flex-wrap items-center gap-2 text-sm flex-1 min-w-64">
          <input type="hidden" name="pipeline" value={pipeline.id} />
          <input
            name="q"
            defaultValue={str(sp.q)}
            placeholder="Поиск: имя, телефон, сделка"
            className="input max-w-64 py-1.5"
          />
          <select name="resp" defaultValue={resp} className="input w-auto py-1.5">
            <option value="">{isManager ? "Все менеджеры" : "Мои и неразобранные"}</option>
            <option value={me.id}>Только мои</option>
            <option value="none">Неразобранные</option>
            {isManager &&
              meta.users
                .filter((u) => u.id !== me.id)
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
          </select>
          <button className="btn-secondary px-3 py-1.5">Найти</button>
          {(q || resp) && (
            <Link href={`/crm?pipeline=${pipeline.id}`} className="text-xs text-gray-500 underline">
              сбросить
            </Link>
          )}
        </form>
      </div>

      <Board
        key={`${pipeline.id}|${q}|${resp}`}
        stages={stages}
        deals={deals}
        closedTotals={closedTotals}
        closedLimit={CLOSED_LIMIT}
        lostReasons={meta.fields.find((f) => f.key === "lost_reason")?.options ?? []}
      />
    </AppShell>
  );
}
