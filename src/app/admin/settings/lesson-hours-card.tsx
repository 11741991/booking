"use client";
import { useActionState } from "react";
import { saveLessonHours } from "./actions";

/** Часы, в которые у преподавателей есть окошки (пробные уроки и расписание занятий) */
export function LessonHoursCard({ start, end }: { start: number; end: number }) {
  const [state, action, pending] = useActionState<{ error?: string; ok?: boolean } | null, FormData>(saveLessonHours, null);
  return (
    <form action={action} className="card space-y-3 max-w-lg mt-4">
      <h2 className="font-medium">Окошки преподавателей</h2>
      <div className="grid grid-cols-2 gap-3">
        <label className="text-sm">
          Первое окошко с (час)
          <input name="lesson_start_hour" type="number" min={0} max={23} defaultValue={start} className="input mt-1" />
        </label>
        <label className="text-sm">
          Последнее окошко до (час)
          <input name="lesson_end_hour" type="number" min={1} max={24} defaultValue={end} className="input mt-1" />
        </label>
      </div>
      <p className="text-xs text-gray-500">
        Окошко — 30 минут. Например, «до 21» значит, что последнее окошко 20:30–21:00. У преподавателя со своим графиком работы действует его график.
      </p>
      {state?.error && <p className="text-sm text-red-600">{state.error}</p>}
      {state?.ok && <p className="text-sm text-green-700">Сохранено</p>}
      <button className="btn-primary" disabled={pending}>
        {pending ? "Сохраняем…" : "Сохранить"}
      </button>
    </form>
  );
}
