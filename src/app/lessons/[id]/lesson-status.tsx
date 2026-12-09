"use client";
import { useState, useTransition } from "react";
import type { LessonStatus } from "@/lib/labels";
import { setLessonStatusAction } from "../actions";

export function LessonStatusPanel(p: {
  id: string;
  status: LessonStatus;
  note: string;
  started: boolean;
  perms: { manager: boolean; teacher: boolean; booker: boolean };
}) {
  const [note, setNote] = useState(p.note);
  const [err, setErr] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const [pending, start] = useTransition();

  const set = (status: LessonStatus) =>
    start(async () => {
      setErr(null);
      const r = await setLessonStatusAction(p.id, status, note);
      if (r.error) setErr(r.error);
      setSure(false);
    });

  const canResult = (p.perms.manager || p.perms.teacher) && p.status !== "cancelled";
  const canCancel = p.status === "scheduled" && (p.perms.manager || p.perms.teacher || p.perms.booker);
  const canReopen = p.perms.manager && p.status !== "scheduled";

  if (!canResult && !canCancel && !canReopen)
    return <div className="card text-sm text-gray-500 h-fit">Итог урока ставит преподаватель или РОП.</div>;

  return (
    <div className="card space-y-3 h-fit">
      <h2 className="font-medium">Итог урока</h2>
      {canResult &&
        (p.started ? (
          <>
            <textarea className="input" rows={3} placeholder="Как прошёл урок, уровень ученика, что рекомендовать (необязательно)" value={note} onChange={(e) => setNote(e.target.value)} />
            <div className="grid grid-cols-2 gap-2">
              <button className={p.status === "done" ? "btn-primary" : "btn-secondary"} disabled={pending} onClick={() => set("done")}>
                Проведён
              </button>
              <button className={p.status === "no_show" ? "btn-primary" : "btn-secondary"} disabled={pending} onClick={() => set("no_show")}>
                Не пришёл
              </button>
            </div>
          </>
        ) : (
          <p className="text-sm text-gray-500">Итог можно будет поставить после начала урока.</p>
        ))}
      {canCancel &&
        (sure ? (
          <div className="flex items-center gap-2 text-sm">
            Отменить урок?
            <button className="btn-danger px-3 py-1" disabled={pending} onClick={() => set("cancelled")}>
              Да
            </button>
            <button className="btn-secondary px-3 py-1" onClick={() => setSure(false)}>
              Нет
            </button>
          </div>
        ) : (
          <button className="btn-danger w-full" disabled={pending} onClick={() => setSure(true)}>
            Отменить урок
          </button>
        ))}
      {canReopen && (
        <button className="text-sm text-gray-500 underline" disabled={pending} onClick={() => set("scheduled")}>
          Вернуть в «Назначен»
        </button>
      )}
      {err && <p className="text-sm text-red-600">{err}</p>}
    </div>
  );
}
