// Пробные уроки: настройки и сетка окошек преподавателей
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { buildDays, localParts, type Day, type Time } from "@/lib/schedule";
import { minutesLabel, type BlockReason } from "@/lib/labels";

const TZ = "Asia/Almaty";

export type LessonSettings = { startHour: number; endHour: number; slotMinutes: number; lessonMinutes: number; horizonDays: number };

export const getLessonSettings = cache(async function getLessonSettings(): Promise<LessonSettings> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("settings")
    .select("key,value")
    .in("key", ["lesson_start_hour", "lesson_end_hour", "lesson_slot_minutes", "lesson_minutes", "booking_horizon_days"]);
  const s = Object.fromEntries((data ?? []).map((r) => [r.key, r.value])) as Record<string, unknown>;
  return {
    startHour: Number(s.lesson_start_hour ?? 10),
    endHour: Number(s.lesson_end_hour ?? 20),
    slotMinutes: Number(s.lesson_slot_minutes ?? 30),
    lessonMinutes: Number(s.lesson_minutes ?? 30),
    horizonDays: Number(s.booking_horizon_days ?? 7),
  };
});

export type LessonCell = {
  teacherId: string;
  teacherName: string;
  lessonId: string | null;
  lessonBookerId: string | null;
  lessonBooker: string | null;
  canBook: boolean;
  blockId: string | null;
  blockForAll: boolean;
  reason: BlockReason | null;
  comment: string | null;
};
export type LessonSlot = { key: string; date: string; minutes: number; start: string; past: boolean; cells: LessonCell[] };
export type Teacher = { id: string; name: string; langs: string[] };

type Row = {
  slot_start: string;
  slot_end: string;
  teacher_id: string;
  teacher_name: string;
  block_id: string | null;
  block_teacher_id: string | null;
  reason: BlockReason | null;
  comment: string | null;
  lesson_id: string | null;
  lesson_booker_id: string | null;
  lesson_booker: string | null;
  can_book: boolean;
};

export async function getLessonGrid() {
  const supabase = await createClient();
  const [settings, { data: rows, error }, { data: people }] = await Promise.all([
    getLessonSettings(),
    supabase.rpc("lesson_availability"),
    supabase.from("users").select("id,name,teach_langs").eq("is_active", true).contains("roles", ["teacher"]).order("name"),
  ]);
  if (error) throw new Error(error.message);

  const now = new Date();
  const today = localParts(now, TZ).date;
  const days: Day[] = buildDays(today, settings.horizonDays);
  const times: Time[] = [];
  for (let m = settings.startHour * 60; m + settings.slotMinutes <= settings.endHour * 60; m += settings.slotMinutes) {
    times.push({ minutes: m, label: minutesLabel(m) });
  }

  const slots: Record<string, LessonSlot> = {};
  for (const r of (rows ?? []) as Row[]) {
    const { date, minutes } = localParts(new Date(r.slot_start), TZ);
    const key = `${date}|${minutes}`;
    slots[key] ??= { key, date, minutes, start: r.slot_start, past: new Date(r.slot_end) <= now, cells: [] };
    slots[key].cells.push({
      teacherId: r.teacher_id,
      teacherName: r.teacher_name,
      lessonId: r.lesson_id,
      lessonBookerId: r.lesson_booker_id,
      lessonBooker: r.lesson_booker,
      canBook: r.can_book,
      blockId: r.block_id,
      blockForAll: r.block_id !== null && r.block_teacher_id === null,
      reason: r.reason,
      comment: r.comment,
    });
  }

  const teachers: Teacher[] = ((people ?? []) as { id: string; name: string; teach_langs: string[] | null }[]).map((t) => ({
    id: t.id,
    name: t.name,
    langs: t.teach_langs ?? [],
  }));
  return { settings, today, days, times, teachers, slots, tz: TZ };
}
