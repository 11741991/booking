"use server";
import { revalidatePath } from "next/cache";
import { requireRole, requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatPhone } from "@/lib/labels";
import { money } from "@/lib/crm-shared";
import { DOC_KINDS, fillTemplate, todayRu } from "@/lib/docs";
import { COMPANY_BRIEF, aiReady, askClaude } from "@/lib/ai";

type R = { ok?: true; error?: string };
const UUID = /^[0-9a-f-]{36}$/i;
const human = (m: string) => (/row-level security|NO_RIGHTS/i.test(m) ? "Нет прав на это действие" : m);

type DealCtx = {
  id: string;
  title: string;
  stage_id: string;
  budget: number | null;
  fields: Record<string, string> | null;
  contact_id: string | null;
  contact: { name: string; phone: string | null; email: string | null } | null;
  responsible: { name: string } | null;
};

async function loadDeal(dealId: string) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("crm_deals")
    .select("id,title,stage_id,budget,fields,contact_id,contact:crm_contacts(name,phone,email),responsible:users!crm_deals_responsible_id_fkey(name)")
    .eq("id", dealId)
    .is("deleted_at", null)
    .maybeSingle();
  return { supabase, deal: data as unknown as DealCtx | null };
}

function valuesOf(deal: DealCtx, meName: string, number = "") {
  const f = deal.fields ?? {};
  return {
    клиент: deal.contact?.name || deal.title,
    телефон: deal.contact?.phone ? formatPhone(deal.contact.phone) : "",
    email: deal.contact?.email ?? "",
    ребёнок: f.child_name ?? "",
    класс: f.grade ?? "",
    город: f.city ?? "",
    продукт: f.product ?? "",
    сумма: money(deal.budget),
    дата: todayRu(),
    менеджер: deal.responsible?.name ?? meName,
    номер: number,
  };
}

/* ---------- Документы ---------- */

export async function createDocAction(dealId: string, templateId: string): Promise<R & { id?: string }> {
  const me = await requireUser();
  if (!UUID.test(dealId) || !UUID.test(templateId)) return { error: "Не найдено" };
  const { supabase, deal } = await loadDeal(dealId);
  if (!deal) return { error: "Нет прав на это действие" };
  const { data: tpl } = await supabase.from("crm_doc_templates").select("id,name,kind,body").eq("id", templateId).eq("is_active", true).maybeSingle();
  if (!tpl) return { error: "Шаблон не найден или выключен" };

  const client = deal.contact?.name || deal.title;
  const { data: doc, error } = await supabase
    .from("crm_docs")
    .insert({ deal_id: deal.id, template_id: tpl.id, kind: tpl.kind, title: `${tpl.name} — ${client}`, body: "", created_by: me.id })
    .select("id,number")
    .single();
  if (error) return { error: human(error.message) };
  const body = fillTemplate(tpl.body as string, valuesOf(deal, me.name, String(doc.number)));
  await supabase.from("crm_docs").update({ body }).eq("id", doc.id);
  await supabase.from("crm_events").insert({ deal_id: deal.id, kind: "note", body: `Создан документ: ${tpl.name} № ${doc.number}`, user_id: me.id });
  revalidatePath(`/crm/deals/${deal.id}`);
  return { ok: true, id: doc.id as string };
}

/** Сохранить текст (например, КП от ИИ) как документ сделки */
export async function createDocFromTextAction(dealId: string, kind: string, text: string): Promise<R & { id?: string }> {
  const me = await requireUser();
  if (!UUID.test(dealId)) return { error: "Не найдено" };
  const body = text.trim();
  if (!body) return { error: "Пустой текст" };
  const { supabase, deal } = await loadDeal(dealId);
  if (!deal) return { error: "Нет прав на это действие" };
  const k = kind in DOC_KINDS ? kind : "other";
  const { data: doc, error } = await supabase
    .from("crm_docs")
    .insert({ deal_id: deal.id, kind: k, title: `${DOC_KINDS[k]} — ${deal.contact?.name || deal.title}`, body: body.slice(0, 60000), created_by: me.id })
    .select("id,number")
    .single();
  if (error) return { error: human(error.message) };
  await supabase.from("crm_events").insert({ deal_id: deal.id, kind: "note", body: `Создан документ: ${DOC_KINDS[k]} № ${doc.number}`, user_id: me.id });
  revalidatePath(`/crm/deals/${deal.id}`);
  return { ok: true, id: doc.id as string };
}

export async function saveDocAction(id: string, title: string, body: string): Promise<R> {
  await requireUser();
  if (!UUID.test(id)) return { error: "Не найдено" };
  if (!title.trim()) return { error: "Укажите название" };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("crm_docs")
    .update({ title: title.trim().slice(0, 200), body: body.slice(0, 60000) })
    .eq("id", id)
    .select("id,deal_id");
  if (error) return { error: human(error.message) };
  if (!data?.length) return { error: "Нет прав на это действие" };
  revalidatePath(`/crm/docs/${id}`);
  revalidatePath(`/crm/deals/${data[0].deal_id}`);
  return { ok: true };
}

export async function deleteDocAction(id: string): Promise<R & { dealId?: string }> {
  await requireUser();
  if (!UUID.test(id)) return { error: "Не найдено" };
  const supabase = await createClient();
  const { data, error } = await supabase.from("crm_docs").delete().eq("id", id).select("deal_id");
  if (error) return { error: human(error.message) };
  if (!data?.length) return { error: "Удалить документ может его автор или РОП" };
  revalidatePath(`/crm/deals/${data[0].deal_id}`);
  return { ok: true, dealId: data[0].deal_id as string };
}

/* ---------- Шаблоны (РОП и админ) ---------- */

export async function saveTemplateAction(input: { id: string | null; name: string; kind: string; body: string; isActive: boolean }): Promise<R> {
  const me = await requireRole("rop", "admin");
  const name = input.name.trim();
  if (!name) return { error: "Укажите название шаблона" };
  const row = {
    name: name.slice(0, 120),
    kind: input.kind in DOC_KINDS ? input.kind : "other",
    body: input.body.slice(0, 60000),
    is_active: input.isActive,
    updated_at: new Date().toISOString(),
    updated_by: me.id,
  };
  const supabase = await createClient();
  const { error } = input.id
    ? await supabase.from("crm_doc_templates").update(row).eq("id", input.id)
    : await supabase.from("crm_doc_templates").insert({ ...row, sort: 100 });
  if (error) return { error: human(error.message) };
  revalidatePath("/admin/templates");
  return { ok: true };
}

export async function deleteTemplateAction(id: string): Promise<R> {
  await requireRole("rop", "admin");
  if (!UUID.test(id)) return { error: "Не найдено" };
  const supabase = await createClient();
  const { error } = await supabase.from("crm_doc_templates").delete().eq("id", id);
  if (error) return { error: human(error.message) };
  revalidatePath("/admin/templates");
  return { ok: true };
}

/* ---------- ИИ-помощник по сделке ---------- */

export type AiMode = "next" | "reply" | "objection" | "summary" | "kp" | "free";

const TASKS: Record<AiMode, string> = {
  next: "Что делать дальше по этой сделке? Дай 3 конкретных шага на ближайшие дни, по порядку, и коротко объясни зачем. Если видишь риск потерять сделку — назови его одной строкой в начале.",
  reply:
    "Напиши ответ клиенту в WhatsApp на его последнее сообщение (если переписки нет — первое сообщение по ситуации сделки). Живым разговорным языком, 1–3 коротких предложения, с понятным следующим шагом. Дай 2 варианта, пронумеруй их. Без приветственных шаблонов и без смайликов через слово.",
  objection:
    "Клиент возражает (текст возражения ниже). Дай 2 варианта ответа — коротко, спокойно, без давления, с опорой на то, что известно о клиенте, — и один вопрос, который вернёт разговор к сути.",
  summary: "Сделай короткую справку по сделке для менеджера, который видит её впервые: кто клиент, что ему нужно, на чём остановились, что ему обещали, что настораживает. 5–7 строк.",
  kp: "Составь индивидуальное коммерческое предложение для этого клиента на основе шаблона ниже. Сохрани структуру и факты шаблона, персонализируй вступление и акценты под то, что известно о клиенте и ребёнке. Цены не выдумывай: если суммы нет, оставь «уточняется у менеджера». Верни только текст КП в той же разметке, что в шаблоне: строки с «# » и «## » — заголовки, «- » — пункты списка, **жирный** — выделение.",
  free: "Ответь на вопрос менеджера по этой сделке.",
};

export async function askAiAction(dealId: string, mode: AiMode, question: string): Promise<{ text?: string; error?: string }> {
  const me = await requireUser();
  if (!aiReady()) return { error: "ИИ ещё не подключён" };
  if (!UUID.test(dealId) || !(mode in TASKS)) return { error: "Не найдено" };
  const q = question.trim().slice(0, 1500);
  if ((mode === "objection" || mode === "free") && !q) return { error: mode === "objection" ? "Напишите, что говорит клиент" : "Напишите вопрос" };

  const { supabase, deal } = await loadDeal(dealId);
  if (!deal) return { error: "Нет прав на это действие" };

  const [stage, events, tasks, msgs, bookings, fieldsMeta, tpl] = await Promise.all([
    supabase.from("crm_stages").select("name").eq("id", deal.stage_id).maybeSingle(),
    supabase.from("crm_events").select("kind,body,created_at").eq("deal_id", deal.id).in("kind", ["note", "stage", "lead", "booking"]).order("created_at", { ascending: false }).limit(25),
    supabase.from("crm_tasks").select("title,due_at,done_at,result").eq("deal_id", deal.id).order("due_at", { ascending: false }).limit(10),
    deal.contact_id
      ? supabase.from("crm_messages").select("direction,body,kind,created_at").eq("contact_id", deal.contact_id).order("created_at", { ascending: false }).limit(30)
      : Promise.resolve({ data: [] }),
    supabase.from("bookings").select("starts_at,status,note_after,qual_after").eq("deal_id", deal.id).is("deleted_at", null).order("starts_at", { ascending: false }).limit(5),
    supabase.from("crm_fields").select("key,label"),
    mode === "kp" ? supabase.from("crm_doc_templates").select("body").eq("kind", "kp").eq("is_active", true).order("sort").limit(1).maybeSingle() : Promise.resolve({ data: null }),
  ]);

  const day = (iso: string) => new Date(new Date(iso).getTime() + 5 * 3600_000).toISOString().slice(0, 16).replace("T", " ");
  const labels = new Map(((fieldsMeta.data ?? []) as { key: string; label: string }[]).map((f) => [f.key, f.label]));
  const fields = Object.entries(deal.fields ?? {})
    .filter(([, v]) => v)
    .slice(0, 40)
    .map(([k, v]) => `${labels.get(k) ?? k}: ${String(v).slice(0, 200)}`);
  // телефоны и почту клиента ИИ не передаём — для советов они не нужны
  const ctx = [
    `Сегодня: ${todayRu()}`,
    `Сделка: ${deal.title}`,
    `Клиент: ${deal.contact?.name ?? "—"}`,
    `Этап воронки: ${(stage.data as { name: string } | null)?.name ?? "—"}`,
    `Бюджет: ${money(deal.budget) || "не указан"}`,
    `Менеджер: ${deal.responsible?.name ?? me.name}`,
    fields.length ? `Поля сделки:\n${fields.join("\n")}` : "",
    (bookings.data ?? []).length
      ? `Консультации:\n${((bookings.data ?? []) as { starts_at: string; status: string; note_after: string | null; qual_after: string | null }[])
          .map((b) => `${day(b.starts_at)} — ${b.status}${b.qual_after ? `, квал после встречи ${b.qual_after}` : ""}${b.note_after ? `, итог: ${b.note_after.slice(0, 300)}` : ""}`)
          .join("\n")}`
      : "",
    (tasks.data ?? []).length
      ? `Задачи:\n${((tasks.data ?? []) as { title: string; due_at: string; done_at: string | null; result: string | null }[])
          .map((t) => `${day(t.due_at)} — ${t.title} — ${t.done_at ? `сделано${t.result ? `: ${t.result}` : ""}` : "открыта"}`)
          .join("\n")}`
      : "Задач нет",
    (events.data ?? []).length
      ? `Лента сделки (от новых к старым):\n${((events.data ?? []) as { kind: string; body: string | null; created_at: string }[])
          .map((e) => `${day(e.created_at)} [${e.kind}] ${(e.body ?? "").slice(0, 400)}`)
          .join("\n")}`
      : "",
    (msgs.data ?? []).length
      ? `Переписка в WhatsApp (от старых к новым):\n${((msgs.data ?? []) as { direction: string; body: string | null; kind: string; created_at: string }[])
          .reverse()
          .map((m) => `${day(m.created_at)} ${m.direction === "in" ? "КЛИЕНТ" : "МЫ"}: ${m.body ? m.body.slice(0, 500) : `[${m.kind}]`}`)
          .join("\n")}`
      : "Переписки в WhatsApp нет",
  ]
    .filter(Boolean)
    .join("\n\n");

  let task = TASKS[mode];
  if (mode === "objection") task += `\n\nВозражение клиента: «${q}»`;
  if (mode === "free") task += `\n\nВопрос: ${q}`;
  if (mode === "kp") {
    const body = (tpl.data as { body: string } | null)?.body;
    if (!body) return { error: "Нет включённого шаблона КП — добавьте его в шаблонах документов" };
    task += `\n\nШаблон КП (данные клиента уже подставлены):\n${fillTemplate(body, valuesOf(deal, me.name))}`;
    if (q) task += `\n\nПожелания менеджера: ${q}`;
  }

  const r = await askClaude({ system: COMPANY_BRIEF, user: `${task}\n\n=== Данные сделки ===\n${ctx.slice(0, 24000)}`, maxTokens: mode === "kp" ? 1800 : 800 });
  return r.ok ? { text: r.text } : { error: r.error };
}
