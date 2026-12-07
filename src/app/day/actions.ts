"use server";
import { requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { todayLocal } from "@/lib/dates";
import { COMPANY_BRIEF, aiReady, askClaude } from "@/lib/ai";

/** Короткий разбор дня от ИИ: один раз утром и один раз вечером, дальше берём сохранённый */
export async function getAiBriefAction(part: "morning" | "evening", facts: string): Promise<{ text?: string; error?: string }> {
  const me = await requireUser();
  if (!aiReady()) return { error: "ИИ ещё не подключён" };
  const day = todayLocal();
  const supabase = await createClient();
  const { data: saved } = await supabase.from("daily_briefs").select("body").eq("user_id", me.id).eq("day", day).eq("part", part).maybeSingle();
  if (saved?.body) return { text: saved.body as string };

  const task =
    part === "morning"
      ? "Сейчас начало рабочего дня менеджера. По данным ниже напиши короткий план на день: с чего начать и почему, на что не тратить время, один конкретный приём для сегодняшних разговоров. 4–6 предложений, на «ты», по-дружески, без пафоса и без общих слов."
      : "Сейчас конец рабочего дня менеджера. По данным ниже напиши короткий итог: что сегодня получилось (конкретно, по цифрам), что стоит сделать завтра первым, и одну тёплую фразу поддержки — честную, без лести. 4–6 предложений, на «ты».";
  const r = await askClaude({
    system: COMPANY_BRIEF,
    user: `${task}\n\nМенеджер: ${me.name}\n\nДанные:\n${facts.slice(0, 4000)}`,
    maxTokens: 500,
  });
  if (!r.ok) return { error: r.error };
  await supabase.from("daily_briefs").insert({ user_id: me.id, day, part, body: r.text });
  return { text: r.text };
}
