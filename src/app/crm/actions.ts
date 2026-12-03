"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { normalizePhone } from "@/lib/phone";
import { dayStartIso, isDate } from "@/lib/dates";
import { sendText, wazzupReady } from "@/lib/wazzup";

type R = { ok?: true; error?: string };

function human(msg: string) {
  if (/row-level security|NO_RIGHTS/i.test(msg)) return "Нет прав на это действие";
  if (/STAGE_NOT_FOUND/.test(msg)) return "Этап не найден";
  return msg;
}

function touch(dealId?: string) {
  revalidatePath("/crm");
  revalidatePath("/crm/tasks");
  if (dealId) revalidatePath(`/crm/deals/${dealId}`);
}

/** Найти контакт по телефону или создать новый */
async function upsertContact(name: string, phone: string | null) {
  const supabase = await createClient();
  if (phone) {
    const { data } = await supabase
      .from("crm_contacts")
      .select("id,name")
      .or(`phone.eq.${phone},phone2.eq.${phone}`)
      .limit(1);
    if (data?.[0]) return { id: data[0].id as string, existed: true };
  }
  const { data, error } = await supabase.from("crm_contacts").insert({ name, phone }).select("id").single();
  if (error) throw new Error(error.message);
  return { id: data.id as string, existed: false };
}

export async function createDealAction(input: {
  stageId: string;
  title: string;
  contactName: string;
  phone: string;
  budget: string;
  takeMyself: boolean;
}): Promise<R & { id?: string; duplicate?: boolean }> {
  const me = await requireUser();
  const contactName = input.contactName.trim();
  const phoneRaw = input.phone.trim();
  const phone = phoneRaw ? normalizePhone(phoneRaw) : null;
  if (!contactName) return { error: "Укажите имя клиента" };
  if (phoneRaw && !phone) return { error: "Телефон в формате +7 7XX XXX XX XX" };
  const budget = input.budget.trim() ? Number(input.budget.replace(/\s/g, "")) : null;
  if (budget !== null && !(budget >= 0)) return { error: "Бюджет — число" };

  try {
    const contact = await upsertContact(contactName, phone);
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("crm_deals")
      .insert({
        stage_id: input.stageId,
        title: input.title.trim() || contactName,
        contact_id: contact.id,
        responsible_id: input.takeMyself ? me.id : null,
        budget,
      })
      .select("id")
      .single();
    if (error) return { error: human(error.message) };
    touch();
    return { ok: true, id: data.id as string, duplicate: contact.existed };
  } catch (e) {
    return { error: human(e instanceof Error ? e.message : "Ошибка") };
  }
}

export async function moveDealAction(
  id: string,
  stageId: string,
  lost?: { reason: string; comment: string },
): Promise<R> {
  await requireUser();
  const supabase = await createClient();
  const patch: Record<string, unknown> = { stage_id: stageId };
  if (lost) {
    const { data: cur } = await supabase.from("crm_deals").select("fields").eq("id", id).maybeSingle();
    patch.fields = { ...((cur?.fields as object) ?? {}), lost_reason: lost.reason, lost_comment: lost.comment.trim() || undefined };
  }
  const { data, error } = await supabase.from("crm_deals").update(patch).eq("id", id).select("id");
  if (error) return { error: human(error.message) };
  if (!data?.length) return { error: "Нет прав на это действие" };
  touch(id);
  return { ok: true };
}

export async function updateDealAction(input: {
  id: string;
  title: string;
  budget: string;
  responsibleId: string;
  contactId: string | null;
  contactName: string;
  phone: string;
  phone2: string;
  email: string;
  fields: Record<string, string>;
}): Promise<R> {
  await requireUser();
  const phone = input.phone.trim() ? normalizePhone(input.phone) : null;
  const phone2 = input.phone2.trim() ? normalizePhone(input.phone2) : null;
  if (input.phone.trim() && !phone) return { error: "Основной телефон: формат +7 7XX XXX XX XX" };
  if (input.phone2.trim() && !phone2) return { error: "Доп. телефон: формат +7 7XX XXX XX XX" };
  if (!input.title.trim()) return { error: "Укажите название сделки" };
  const budget = input.budget.trim() ? Number(input.budget.replace(/[\s₸]/g, "")) : null;
  if (budget !== null && !(budget >= 0)) return { error: "Бюджет — число" };

  const supabase = await createClient();
  let contactId = input.contactId;
  const contactPatch = { name: input.contactName.trim(), phone, phone2, email: input.email.trim() || null };
  if (contactId) {
    const { error } = await supabase.from("crm_contacts").update(contactPatch).eq("id", contactId);
    if (error) return { error: human(error.message) };
  } else if (contactPatch.name || phone) {
    const { data, error } = await supabase.from("crm_contacts").insert(contactPatch).select("id").single();
    if (error) return { error: human(error.message) };
    contactId = data.id as string;
  }

  const { data: cur } = await supabase.from("crm_deals").select("fields").eq("id", input.id).maybeSingle();
  const fields: Record<string, unknown> = { ...((cur?.fields as object) ?? {}) };
  for (const [k, v] of Object.entries(input.fields)) {
    if (v === "" || v == null) delete fields[k];
    else fields[k] = v;
  }

  const { data, error } = await supabase
    .from("crm_deals")
    .update({
      title: input.title.trim(),
      budget,
      responsible_id: input.responsibleId || null,
      contact_id: contactId,
      fields,
    })
    .eq("id", input.id)
    .select("id");
  if (error) return { error: human(error.message) };
  if (!data?.length) return { error: "Нет прав: переназначать сделку может только РОП" };
  touch(input.id);
  return { ok: true };
}

/** Взять неразобранную сделку себе */
export async function takeDealAction(id: string): Promise<R> {
  const me = await requireUser();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("crm_deals")
    .update({ responsible_id: me.id })
    .eq("id", id)
    .is("responsible_id", null)
    .select("id");
  if (error) return { error: human(error.message) };
  if (!data?.length) return { error: "Сделку уже взял другой менеджер" };
  touch(id);
  return { ok: true };
}

export async function addNoteAction(dealId: string, text: string): Promise<R> {
  const me = await requireUser();
  if (!text.trim()) return { error: "Напишите примечание" };
  const supabase = await createClient();
  const { error } = await supabase
    .from("crm_events")
    .insert({ deal_id: dealId, kind: "note", body: text.trim(), user_id: me.id });
  if (error) return { error: human(error.message) };
  touch(dealId);
  return { ok: true };
}

export async function addTaskAction(input: {
  dealId: string | null;
  title: string;
  date: string;
  time: string;
  assigneeId: string;
}): Promise<R> {
  const me = await requireUser();
  if (!input.title.trim()) return { error: "Что нужно сделать?" };
  if (!isDate(input.date)) return { error: "Укажите дату" };
  const time = /^\d{2}:\d{2}$/.test(input.time) ? input.time : "23:59";
  const due = new Date(new Date(dayStartIso(input.date)).getTime() + (Number(time.slice(0, 2)) * 60 + Number(time.slice(3))) * 60_000);
  const supabase = await createClient();
  const { error } = await supabase.from("crm_tasks").insert({
    deal_id: input.dealId,
    assignee_id: input.assigneeId || me.id,
    title: input.title.trim(),
    due_at: due.toISOString(),
    created_by: me.id,
  });
  if (error) return { error: human(error.message) };
  touch(input.dealId ?? undefined);
  return { ok: true };
}

export async function completeTaskAction(id: string, result: string): Promise<R> {
  const me = await requireUser();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("crm_tasks")
    .update({ done_at: new Date().toISOString(), done_by: me.id, result: result.trim() || null })
    .eq("id", id)
    .is("done_at", null)
    .select("deal_id,title");
  if (error) return { error: human(error.message) };
  const t = data?.[0];
  if (!t) return { error: "Задача уже закрыта или нет прав" };
  if (t.deal_id) {
    await supabase.from("crm_events").insert({
      deal_id: t.deal_id,
      kind: "task",
      body: `Задача выполнена: ${t.title}${result.trim() ? ` — ${result.trim()}` : ""}`,
      user_id: me.id,
    });
  }
  touch((t.deal_id as string) ?? undefined);
  return { ok: true };
}

export async function trashDealAction(id: string, restore = false): Promise<R> {
  await requireUser();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("crm_deals")
    .update({ deleted_at: restore ? null : new Date().toISOString() })
    .eq("id", id)
    .select("id");
  if (error) return { error: human(error.message) };
  if (!data?.length) return { error: "Нет прав на это действие" };
  touch(id);
  return { ok: true };
}

/** Привязать только что созданную встречу к сделке */
export async function linkBookingAction(bookingId: string, dealId: string): Promise<R> {
  await requireUser();
  const supabase = await createClient();
  const { error } = await supabase.rpc("crm_link_booking", { p_booking: bookingId, p_deal: dealId });
  if (error) return { error: human(error.message) };
  touch(dealId);
  revalidatePath(`/bookings/${bookingId}`);
  return { ok: true };
}

/* ---------- WhatsApp (Wazzup) ---------- */

export type ChatMsg = {
  id: string;
  out: boolean;
  kind: string;
  body: string;
  url: string | null;
  status: string | null;
  author: string | null;
  at: string;
};

export async function getChatAction(contactId: string): Promise<ChatMsg[]> {
  await requireUser();
  const supabase = await createClient();
  const { data } = await supabase
    .from("crm_messages")
    .select("id,direction,kind,body,content_url,status,author,created_at")
    .eq("contact_id", contactId)
    .order("created_at", { ascending: false })
    .limit(200);
  const rows = (data ?? []).reverse();
  if (rows.length) await supabase.rpc("crm_wa_mark_read", { p_contact: contactId });
  return rows.map((m) => ({
    id: m.id as string,
    out: m.direction === "out",
    kind: m.kind as string,
    body: (m.body as string | null) ?? "",
    url: m.content_url as string | null,
    status: m.status as string | null,
    author: m.author as string | null,
    at: m.created_at as string,
  }));
}

export async function sendWhatsAppAction(dealId: string, text: string): Promise<R> {
  await requireUser();
  const body = text.trim();
  if (!body) return { error: "Напишите сообщение" };
  if (body.length > 4000) return { error: "Слишком длинное сообщение" };
  if (!wazzupReady()) return { error: "WhatsApp ещё не подключён" };

  const supabase = await createClient();
  const { data: deal } = await supabase
    .from("crm_deals")
    .select("id,contact:crm_contacts(id,phone)")
    .eq("id", dealId)
    .is("deleted_at", null)
    .maybeSingle();
  const contact = deal?.contact as unknown as { id: string; phone: string | null } | null;
  if (!deal || !contact) return { error: "Нет прав на это действие" };
  const chatId = (contact.phone ?? "").replace(/\D/g, "");
  if (chatId.length < 10) return { error: "У контакта не указан телефон" };

  const sent = await sendText(chatId, body);
  if (!sent.ok) return { error: sent.error };
  const { error } = await supabase.rpc("crm_wa_log_out", {
    p_contact: contact.id,
    p_wz_id: sent.messageId,
    p_chat: chatId,
    p_text: body,
  });
  if (error) return { error: "Сообщение ушло, но не сохранилось в карточке: " + human(error.message) };
  return { ok: true };
}
