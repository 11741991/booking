import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { AppShell } from "@/components/app-shell";
import { createClient } from "@/lib/supabase/server";
import { getLessonGrid } from "@/lib/lessons";
import { addDays, localParts } from "@/lib/schedule";
import { minutesLabel, WEEKDAYS_SHORT, REASON_LABELS, type BlockReason } from "@/lib/labels";
import { ScheduleView, type BlockInfo, type CellInfo } from "@/app/schedule/schedule-view";
import { LessonTabs } from "../tabs";

const MONTHS = ["янв", "фев", "мар", "апр", "мая", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
const fmtDate = (date: string) => {
  const [, m, d] = date.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]}`;
};

type BlockRow = {
  id: string;
  teacher_id: string | null;
  kind: "once" | "recurring";
  starts_at: string | null;
  ends_at: string | null;
  weekdays: number[] | null;
  start_time: string | null;
  end_time: string | null;
  valid_from: string | null;
  valid_until: string | null;
  reason: BlockReason;
  comment: string | null;
};

export default async function LessonSchedulePage(props: PageProps<"/lessons/schedule">) {
  const me = await requireRole("teacher", "admin", "rop");
  const canAll = me.roles.includes("admin") || me.roles.includes("rop");
  const sp = await props.searchParams;
  const grid = await getLessonGrid();
  const tz = grid.tz;

  // чьё расписание смотрим
  let target = typeof sp.teacher === "string" ? sp.teacher : "";
  if (!canAll) target = me.id;
  if (!target) target = me.roles.includes("teacher") ? me.id : (grid.teachers[0]?.id ?? "all");
  if (target !== "all" && !grid.teachers.some((t) => t.id === target)) target = grid.teachers[0]?.id ?? "all";

  const supabase = await createClient();
  let q = supabase
    .from("lesson_blocks")
    .select("id,teacher_id,kind,starts_at,ends_at,weekdays,start_time,end_time,valid_from,valid_until,reason,comment")
    .order("created_at", { ascending: false });
  q = target === "all" ? q.is("teacher_id", null) : q.or(`teacher_id.eq.${target},teacher_id.is.null`);
  const { data: blockRows } = await q;

  const now = new Date();
  const today = grid.today;

  const describe = (b: BlockRow): string => {
    if (b.kind === "once") {
      const s = localParts(new Date(b.starts_at!), tz);
      const e = localParts(new Date(b.ends_at!), tz);
      if (s.minutes === 0 && e.minutes === 0) {
        const last = addDays(e.date, -1);
        return last === s.date ? `${fmtDate(s.date)}, весь день` : `${fmtDate(s.date)} – ${fmtDate(last)}, весь день`;
      }
      if (s.date === e.date) return `${fmtDate(s.date)}, ${minutesLabel(s.minutes)}–${minutesLabel(e.minutes)}`;
      return `${fmtDate(s.date)} ${minutesLabel(s.minutes)} – ${fmtDate(e.date)} ${minutesLabel(e.minutes)}`;
    }
    const days = b.weekdays!.length === 7 ? "Каждый день" : [...b.weekdays!].sort().map((d) => WEEKDAYS_SHORT[d - 1]).join(", ");
    const time = `${b.start_time!.slice(0, 5)}–${b.end_time!.slice(0, 5)}`;
    const period = b.valid_until ? `с ${fmtDate(b.valid_from!)} по ${fmtDate(b.valid_until)}` : b.valid_from! > today ? `с ${fmtDate(b.valid_from!)}` : "";
    return [days, time, period].filter(Boolean).join(" · ");
  };

  const blocks: BlockInfo[] = ((blockRows ?? []) as BlockRow[])
    .filter((b) => (b.kind === "once" ? new Date(b.ends_at!) > now : !b.valid_until || b.valid_until >= today))
    .map((b) => ({
      id: b.id,
      kind: b.kind,
      forAll: b.teacher_id === null,
      reason: b.reason,
      reasonLabel: REASON_LABELS[b.reason],
      comment: b.comment,
      text: describe(b),
      canDelete: canAll || (b.teacher_id !== null && b.teacher_id === me.id),
    }));
  const blockById = Object.fromEntries(blocks.map((b) => [b.id, b]));

  const cells: Record<string, CellInfo> = {};
  for (const slot of Object.values(grid.slots)) {
    let blockId: string | null = null;
    let booking: CellInfo["booking"] = null;
    if (target === "all") {
      blockId = slot.cells.find((c) => c.blockForAll)?.blockId ?? null;
    } else {
      const c = slot.cells.find((x) => x.teacherId === target);
      blockId = c?.blockId ?? null;
      if (c?.lessonId) booking = { id: c.lessonId, hunterName: c.lessonBooker };
    }
    cells[slot.key] = { past: slot.past, block: blockId ? (blockById[blockId] ?? null) : null, booking };
  }

  return (
    <AppShell user={me}>
      <LessonTabs user={me} active="schedule" />

      {canAll && (
        <div className="flex gap-1.5 overflow-x-auto pb-2 mb-2 -mx-1 px-1">
          {[{ id: "all", name: "Все преподаватели" }, ...grid.teachers].map((t) => (
            <Link
              key={t.id}
              href={`/lessons/schedule?teacher=${t.id}`}
              className={`whitespace-nowrap rounded-full px-3 py-1.5 text-sm border ${
                t.id === target ? "bg-gray-900 text-white border-gray-900" : "bg-white border-gray-300 text-gray-700 hover:bg-gray-100"
              }`}
            >
              {t.name}
            </Link>
          ))}
        </div>
      )}

      {grid.teachers.length === 0 && target !== "all" ? (
        <div className="card text-sm text-gray-600">Нет преподавателей. Назначьте роль «Преподаватель» в разделе «Сотрудники».</div>
      ) : (
        <ScheduleView
          key={target}
          scope="teacher"
          target={target}
          isAll={target === "all"}
          canManageAll={canAll}
          days={grid.days}
          times={grid.times}
          cells={cells}
          blocks={blocks}
          slotMinutes={grid.settings.slotMinutes}
          workStart={grid.settings.startHour}
          workEnd={grid.settings.endHour}
          today={today}
        />
      )}
    </AppShell>
  );
}
