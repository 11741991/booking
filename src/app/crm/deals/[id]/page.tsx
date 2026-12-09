import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSales } from "@/lib/auth";
import { AppShell } from "@/components/app-shell";
import { createClient } from "@/lib/supabase/server";
import { getCrmMeta } from "@/lib/crm";
import { todayLocal } from "@/lib/dates";
import type { BookingStatus } from "@/lib/labels";
import { DealView, type DealData } from "./deal-view";
import { wazzupReady } from "@/lib/wazzup";
import { aiReady } from "@/lib/ai";

// ИИ-помощник может отвечать до минуты
export const maxDuration = 60;

export default async function DealPage(props: PageProps<"/crm/deals/[id]">) {
  const me = await requireSales();
  const { id } = await props.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  const supabase = await createClient();
  const [{ data: deal }, { data: events }, { data: tasks }, { data: bookings }, meta, { data: docs }, { data: templates }] = await Promise.all([
    supabase
      .from("crm_deals")
      .select("*, contact:crm_contacts(id,name,phone,phone2,email), responsible:users!crm_deals_responsible_id_fkey(name)")
      .eq("id", id)
      .maybeSingle(),
    supabase
      .from("crm_events")
      .select("id,kind,body,meta,created_at,who:users!crm_events_user_id_fkey(name)")
      .eq("deal_id", id)
      .order("created_at", { ascending: false })
      .limit(300),
    supabase
      .from("crm_tasks")
      .select("id,title,due_at,done_at,result,assignee_id,assignee:users!crm_tasks_assignee_id_fkey(name)")
      .eq("deal_id", id)
      .order("due_at"),
    supabase
      .from("bookings")
      .select("id,starts_at,status,closer:users!bookings_closer_id_fkey(name)")
      .eq("deal_id", id)
      .is("deleted_at", null)
      .order("starts_at", { ascending: false }),
    getCrmMeta(),
    supabase.from("crm_docs").select("id,number,title,kind,created_at").eq("deal_id", id).order("created_at", { ascending: false }).limit(50),
    supabase.from("crm_doc_templates").select("id,name,kind").eq("is_active", true).order("sort"),
  ]);
  if (!deal) notFound();

  let otherDeals: { id: string; title: string }[] = [];
  if (deal.contact_id) {
    const { data } = await supabase
      .from("crm_deals")
      .select("id,title")
      .eq("contact_id", deal.contact_id)
      .neq("id", id)
      .is("deleted_at", null)
      .limit(10);
    otherDeals = (data ?? []) as { id: string; title: string }[];
  }

  const pipeline = meta.pipelines.find((p) => p.id === deal.pipeline_id);
  const isManager = me.roles.includes("rop") || me.roles.includes("admin");

  const data: DealData = {
    id: deal.id,
    title: deal.title,
    stageId: deal.stage_id,
    budget: deal.budget ? String(Math.round(Number(deal.budget))) : "",
    responsibleId: deal.responsible_id,
    responsibleName: (deal.responsible as { name: string } | null)?.name ?? null,
    contact: deal.contact as DealData["contact"],
    fields: (deal.fields ?? {}) as Record<string, string>,
    source: (deal.source ?? {}) as Record<string, string>,
    createdAt: deal.created_at,
    deleted: deal.deleted_at !== null,
    events: ((events ?? []) as unknown as { id: string; kind: string; body: string | null; meta: { booking_id?: string; author?: string } | null; created_at: string; who: { name: string } | null }[]).map(
      (e) => ({ id: e.id, kind: e.kind, body: e.body ?? "", at: e.created_at, who: e.who?.name ?? e.meta?.author ?? null, bookingId: e.meta?.booking_id ?? null }),
    ),
    tasks: ((tasks ?? []) as unknown as { id: string; title: string; due_at: string; done_at: string | null; result: string | null; assignee_id: string; assignee: { name: string } | null }[]).map(
      (t) => ({ id: t.id, title: t.title, dueAt: t.due_at, doneAt: t.done_at, result: t.result, assigneeId: t.assignee_id, assignee: t.assignee?.name ?? "" }),
    ),
    bookings: ((bookings ?? []) as unknown as { id: string; starts_at: string; status: BookingStatus; closer: { name: string } | null }[]).map(
      (b) => ({ id: b.id, startsAt: b.starts_at, status: b.status, closer: b.closer?.name ?? "" }),
    ),
    otherDeals,
  };

  return (
    <AppShell user={me} wide>
      <div className="max-w-6xl mx-auto">
        <Link href={`/crm?pipeline=${deal.pipeline_id}`} className="text-sm text-gray-500 hover:text-gray-800">
          ← {pipeline?.name ?? "Сделки"}
        </Link>
        <DealView
          key={deal.updated_at}
          deal={data}
          stages={meta.stages.filter((s) => s.pipeline_id === deal.pipeline_id)}
          fields={meta.fields}
          users={meta.users}
          me={{ id: me.id, isManager, canBook: me.roles.some((r) => r === "hunter" || r === "rop" || r === "admin") }}
          today={todayLocal()}
          waReady={wazzupReady()}
          aiReady={aiReady()}
          docs={((docs ?? []) as { id: string; number: number; title: string; kind: string; created_at: string }[]).map((d) => ({
            id: d.id,
            number: d.number,
            title: d.title,
            kind: d.kind,
            createdAt: d.created_at,
          }))}
          templates={(templates ?? []) as { id: string; name: string; kind: string }[]}
        />
      </div>
    </AppShell>
  );
}
