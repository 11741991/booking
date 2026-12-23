import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { AppShell } from "@/components/app-shell";
import { SettingsForm } from "./settings-form";
import { WhatsAppCard } from "./whatsapp-card";
import { SubjectsCard } from "./subjects-card";
import { LessonHoursCard } from "./lesson-hours-card";
import type { Subject } from "@/lib/classes";
import { CHANNEL_STATES, getChannels, getWebhook, wazzupReady } from "@/lib/wazzup";

export default async function AdminSettingsPage() {
  const me = await requireRole("admin");
  const supabase = await createClient();
  const { data } = await supabase.from("settings").select("key,value");
  const { data: subjects } = await supabase.from("subjects").select("id,name,lang,is_active").order("sort").order("name");
  const s = Object.fromEntries((data ?? []).map((r) => [r.key, r.value])) as Record<string, unknown>;

  // WhatsApp (Wazzup): что подключено
  const waReady = wazzupReady();
  const [channels, hook] = waReady ? await Promise.all([getChannels(true), getWebhook()]) : [null, null];
  const wa = {
    ready: waReady,
    keyOk: channels ? channels.ok : false,
    channels: channels?.ok
      ? channels.data.map((c) => ({
          id: c.channelId,
          title: `${c.transport === "wapi" ? "WhatsApp Business API" : c.transport === "whatsapp" ? "WhatsApp" : c.transport} · ${c.plainId}`,
          state: CHANNEL_STATES[c.state] ?? c.state,
          active: c.state === "active",
        }))
      : [],
    incoming: !!(hook?.ok && hook.data?.webhooksUri?.includes("/api/wazzup/")),
  };

  return (
    <AppShell user={me}>
      <h1 className="text-lg font-semibold mb-4">Настройки</h1>
      <SettingsForm
        values={{
          work_start_hour: Number(s.work_start_hour ?? 12),
          work_end_hour: Number(s.work_end_hour ?? 21),
          slot_minutes: Number(s.slot_minutes ?? 30),
          meeting_minutes: Number(s.meeting_minutes ?? 60),
          booking_horizon_days: Number(s.booking_horizon_days ?? 7),
          office_address: String(s.office_address ?? ""),
          timezone: String(s.timezone ?? "Asia/Almaty"),
        }}
      />
      <LessonHoursCard start={Number(s.lesson_start_hour ?? 10)} end={Number(s.lesson_end_hour ?? 20)} />
      <WhatsAppCard wa={wa} />
      <SubjectsCard subjects={(subjects ?? []) as Subject[]} />
      <div className="card max-w-lg mt-4 text-sm flex items-center justify-between gap-3">
        <span>Шаблоны документов: КП, договор</span>
        <Link href="/admin/templates" className="btn-secondary px-3 py-1.5">
          Открыть
        </Link>
      </div>
    </AppShell>
  );
}
