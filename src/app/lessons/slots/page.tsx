import { requireRole } from "@/lib/auth";
import { AppShell } from "@/components/app-shell";
import { getLessonGrid } from "@/lib/lessons";
import { REASON_LABELS } from "@/lib/labels";
import { LessonTabs } from "../tabs";
import { LessonSlotsView, type LessonSlotSummary } from "./lesson-slots-view";

export default async function LessonSlotsPage() {
  const me = await requireRole("hunter", "closer", "rop", "admin");
  const grid = await getLessonGrid();
  const seeAll = me.roles.includes("rop") || me.roles.includes("admin");

  const slots: Record<string, LessonSlotSummary> = {};
  for (const [key, sl] of Object.entries(grid.slots)) {
    slots[key] = {
      start: sl.start,
      minutes: sl.minutes,
      past: sl.past,
      free: sl.past ? [] : sl.cells.filter((c) => c.canBook).map((c) => c.teacherId),
      busy: sl.past
        ? []
        : sl.cells
            .filter((c) => c.lessonId || c.blockId)
            .map((c) =>
              c.lessonId
                ? {
                    text: `${c.teacherName} — урок · записал ${c.lessonBooker ?? "—"}`,
                    lessonId: seeAll || c.lessonBookerId === me.id ? c.lessonId : null,
                  }
                : { text: `${c.teacherName} — ${c.reason ? REASON_LABELS[c.reason] : "закрыто"}${c.comment ? ` (${c.comment})` : ""}`, lessonId: null },
            ),
    };
  }

  return (
    <AppShell user={me}>
      <LessonTabs user={me} active="slots" />
      {grid.teachers.length === 0 ? (
        <div className="card text-sm text-gray-600">
          Пока нет ни одного преподавателя. Админ назначает роль «Преподаватель» в разделе «Сотрудники» — после этого здесь появится расписание.
        </div>
      ) : (
        <LessonSlotsView days={grid.days} times={grid.times} slots={slots} teachers={grid.teachers} lessonMinutes={grid.settings.lessonMinutes} />
      )}
    </AppShell>
  );
}
