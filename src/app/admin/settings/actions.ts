"use server";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { getChannels, getWebhook, setWebhook, wazzupReady } from "@/lib/wazzup";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export async function saveSettings(_: unknown, fd: FormData) {
  await requireRole("admin");
  const start = Number(fd.get("work_start_hour"));
  const end = Number(fd.get("work_end_hour"));
  const slot = Number(fd.get("slot_minutes"));
  const meeting = Number(fd.get("meeting_minutes"));
  const horizon = Number(fd.get("booking_horizon_days"));
  const address = String(fd.get("office_address") ?? "").trim();

  if (!(start >= 0 && start < 24 && end > start && end <= 24)) return { error: "Неверное рабочее окно" };
  if (![15, 30, 60].includes(slot)) return { error: "Шаг сетки: 15, 30 или 60 минут" };
  if (![30, 60, 90, 120].includes(meeting) || meeting % slot !== 0)
    return { error: "Длительность встречи должна делиться на шаг сетки" };
  if (!(horizon >= 1 && horizon <= 30)) return { error: "Горизонт: от 1 до 30 дней" };
  if (!address) return { error: "Укажите адрес офиса" };

  const supabase = await createClient();
  const rows = [
    { key: "work_start_hour", value: start },
    { key: "work_end_hour", value: end },
    { key: "slot_minutes", value: slot },
    { key: "meeting_minutes", value: meeting },
    { key: "booking_horizon_days", value: horizon },
    { key: "office_address", value: address },
  ];
  const { error } = await supabase.from("settings").upsert(rows, { onConflict: "key" });
  if (error) return { error: error.message };
  revalidatePath("/admin/settings");
  return { ok: true };
}

/** Часы окошек преподавателей (пробные уроки и расписание занятий) */
export async function saveLessonHours(_: unknown, fd: FormData) {
  await requireRole("admin");
  const start = Number(fd.get("lesson_start_hour"));
  const end = Number(fd.get("lesson_end_hour"));
  if (!(Number.isInteger(start) && Number.isInteger(end) && start >= 0 && start < 24 && end > start && end <= 24))
    return { error: "Часы — целые числа: начало от 0 до 23, конец позже начала и не больше 24" };
  const supabase = await createClient();
  const { error } = await supabase.from("settings").upsert(
    [
      { key: "lesson_start_hour", value: start },
      { key: "lesson_end_hour", value: end },
    ],
    { onConflict: "key" },
  );
  if (error) return { error: error.message };
  for (const path of ["/admin/settings", "/lessons/slots", "/lessons/schedule", "/classes"]) revalidatePath(path);
  return { ok: true };
}

/** Подключить входящие WhatsApp: сообщаем Wazzup адрес, куда присылать сообщения */
export async function connectWazzupAction(force = false): Promise<{ ok?: true; error?: string; busy?: string }> {
  await requireRole("admin");
  if (!wazzupReady()) return { error: "Сначала добавьте ключ Wazzup (переменная WAZZUP_API_KEY в Vercel)" };
  const ch = await getChannels(true);
  if (!ch.ok) return { error: ch.status === 401 ? "Wazzup не принял ключ — проверьте, что он вставлен целиком" : `Wazzup не отвечает (${ch.code || ch.status})` };

  // если входящие этого аккаунта Wazzup уже уходят в другую систему — не перетираем молча
  if (!force) {
    const cur = await getWebhook();
    const uri = cur.ok ? (cur.data?.webhooksUri ?? "") : "";
    if (uri && !uri.includes("/api/wazzup/")) {
      let where = "другой адрес";
      try {
        where = new URL(uri).host;
      } catch {}
      return { busy: where };
    }
  }

  const supabase = await createClient();
  const { data: secret, error } = await supabase.rpc("crm_wa_webhook_secret");
  if (error || !secret) return { error: "Не удалось подготовить адрес для входящих" };
  const host = (await headers()).get("host") ?? "booking.soara.asia";
  const r = await setWebhook(`https://${host}/api/wazzup/${secret}`);
  if (!r.ok) return { error: `Wazzup не принял адрес для входящих (${r.code || r.status})` };
  revalidatePath("/admin/settings");
  return { ok: true };
}
