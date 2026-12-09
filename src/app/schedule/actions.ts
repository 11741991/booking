"use server";
import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { REASONS, type BlockReason } from "@/lib/labels";

type Result = { ok?: true; error?: string };

/** Чьё расписание: клоузеров (встречи) или преподавателей (пробные уроки) */
export type Scope = "closer" | "teacher";

async function authorize(target: string, scope: Scope = "closer") {
  const me = await requireRole(scope === "teacher" ? "teacher" : "closer", "admin", "rop");
  const canAll = me.roles.includes("admin") || me.roles.includes("rop");
  if (!canAll && target !== me.id) return { error: "Можно менять только своё расписание" } as const;
  return { closerId: target === "all" ? null : target } as const;
}

/** Имена функций и таблицы в базе для нужного расписания */
const db = (scope: Scope = "closer") =>
  scope === "teacher"
    ? { slots: "lesson_close_slots", range: "lesson_close_range", recurring: "lesson_close_recurring", table: "lesson_blocks", who: "p_teacher" }
    : { slots: "close_slots", range: "close_range", recurring: "close_recurring", table: "slot_blocks", who: "p_closer" };

function check(reason: string, comment: string): string | null {
  if (!REASONS.includes(reason as BlockReason)) return "Выберите причину";
  if (reason === "other" && !comment.trim()) return "Для «Другое» напишите комментарий";
  return null;
}

function humanError(msg: string) {
  if (/row-level security/i.test(msg)) return "Нет прав на это действие";
  const m = msg.match(/BOOKING_CONFLICT:(.*)\|(.*)/);
  if (m)
    return `На это время уже есть бронь (${m[1].trim()}, ${m[2].trim()}). Сначала РОП должен отменить или перенести встречу.`;
  const l = msg.match(/LESSON_CONFLICT:(.*)\|(.*)/);
  if (l) return `На это время уже назначен пробный урок (${l[1].trim()}, ${l[2].trim()}). Сначала урок нужно отменить.`;
  return msg;
}

function done(scope: Scope = "closer"): Result {
  if (scope === "teacher") {
    revalidatePath("/lessons/schedule");
    revalidatePath("/lessons/slots");
  } else {
    revalidatePath("/schedule");
    revalidatePath("/slots");
  }
  return { ok: true };
}

export async function closeSlotsAction(input: {
  target: string;
  date: string;
  minutes: number[];
  reason: string;
  comment: string;
  scope?: Scope;
}): Promise<Result> {
  const a = await authorize(input.target, input.scope);
  if ("error" in a) return { error: a.error };
  const bad = check(input.reason, input.comment);
  if (bad) return { error: bad };
  if (!input.minutes.length) return { error: "Выберите хотя бы один слот" };

  const supabase = await createClient();
  const { error } = await supabase.rpc(db(input.scope).slots, {
    [db(input.scope).who]: a.closerId,
    p_date: input.date,
    p_start_minutes: input.minutes,
    p_reason: input.reason,
    p_comment: input.comment,
  });
  return error ? { error: humanError(error.message) } : done(input.scope);
}

export async function closeRangeAction(input: {
  target: string;
  from: string;
  to: string;
  reason: string;
  comment: string;
  scope?: Scope;
}): Promise<Result> {
  const a = await authorize(input.target, input.scope);
  if ("error" in a) return { error: a.error };
  const bad = check(input.reason, input.comment);
  if (bad) return { error: bad };
  if (!input.from || !input.to) return { error: "Укажите даты" };
  if (input.to < input.from) return { error: "Дата окончания раньше начала" };

  const supabase = await createClient();
  const { error } = await supabase.rpc(db(input.scope).range, {
    [db(input.scope).who]: a.closerId,
    p_from: input.from,
    p_to: input.to,
    p_reason: input.reason,
    p_comment: input.comment,
  });
  return error ? { error: humanError(error.message) } : done(input.scope);
}

export async function closeRecurringAction(input: {
  target: string;
  weekdays: number[];
  startMinutes: number;
  endMinutes: number;
  from: string;
  until: string;
  reason: string;
  comment: string;
  scope?: Scope;
}): Promise<Result> {
  const a = await authorize(input.target, input.scope);
  if ("error" in a) return { error: a.error };
  const bad = check(input.reason, input.comment);
  if (bad) return { error: bad };
  if (!input.weekdays.length) return { error: "Выберите дни недели" };
  if (input.endMinutes <= input.startMinutes) return { error: "Время окончания должно быть позже начала" };
  if (!input.from) return { error: "Укажите дату начала" };
  if (input.until && input.until < input.from) return { error: "Дата окончания раньше начала" };

  const t = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  const supabase = await createClient();
  const { error } = await supabase.rpc(db(input.scope).recurring, {
    [db(input.scope).who]: a.closerId,
    p_weekdays: input.weekdays,
    p_start: t(input.startMinutes),
    p_end: t(input.endMinutes),
    p_from: input.from,
    p_until: input.until || null,
    p_reason: input.reason,
    p_comment: input.comment,
  });
  return error ? { error: humanError(error.message) } : done(input.scope);
}

export async function deleteBlockAction(id: string, scope: Scope = "closer"): Promise<Result> {
  await requireRole(scope === "teacher" ? "teacher" : "closer", "admin", "rop");
  const supabase = await createClient();
  const { data, error } = await supabase.from(db(scope).table).delete().eq("id", id).select("id");
  if (error) return { error: humanError(error.message) };
  if (!data?.length) return { error: "Нет прав на это действие" };
  return done(scope);
}
