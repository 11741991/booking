"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { formatPhone } from "@/lib/labels";
import { dayTitle, hm, shownStatus, toLocal, type CalLesson, type StatusDef } from "@/lib/classes";
import { StatusIcon } from "./icons";

type Props = {
  lesson: CalLesson;
  statuses: StatusDef[];
  subject: string;
  teacher: string;
  canEdit: boolean;
  manager: boolean;
  busy: boolean;
  onStatus: (status: "scheduled" | "done" | "no_show") => void;
  onCancel: (wholeSeries: boolean) => void;
  onEdit: () => void;
  onMove: () => void;
  onDelete: () => void;
  onClose: () => void;
};

/** Боковая панель занятия: статус, изменить, перенести, отменить */
export function LessonPanel(p: Props) {
  const l = p.lesson;
  const [ask, setAsk] = useState<"cancel" | "delete" | null>(null);
  const s = toLocal(l.starts_at);
  const e = toLocal(l.ends_at);
  const shown = shownStatus(l);
  const cur = p.statuses.find((x) => x.code === shown);
  const trial = l.kind === "trial";
  const cancelled = l.status === "cancelled";
  // у пробного урока «запланировано» называется «Пробное»
  const options = p.statuses
    .filter((x) => x.code !== "cancelled" && x.code !== (trial ? "scheduled" : "trial"))
    .sort((a, b) => (a.code === "trial" ? 0 : a.sort) - (b.code === "trial" ? 0 : b.sort));
  const phone = l.phone ?? l.parent_phone;

  const { onClose } = p;
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => ev.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <aside className="tt-panel" aria-label="Занятие">
      <div className="flex items-start justify-between gap-3 border-b border-gray-200 px-4 py-3">
        <div className="min-w-0">
          <span
            className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium"
            style={{ background: cur?.bg, color: cur?.fg, boxShadow: `inset 0 0 0 1px ${cur?.line}` }}
          >
            <StatusIcon name={cur?.icon ?? "clock"} size={12} />
            {cur?.label}
          </span>
          <h2 className="mt-1.5 truncate text-lg font-semibold">{l.student}</h2>
          <div className="text-sm text-gray-600">
            {dayTitle(s.date)}, {hm(s.min)}–{hm(e.min === 0 ? 1440 : e.min)}
          </div>
        </div>
        <button onClick={p.onClose} className="text-2xl leading-none text-gray-400 hover:text-gray-700" aria-label="Закрыть">
          ×
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-3 text-sm">
        <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-1.5">
          <dt className="text-gray-500">Преподаватель</dt>
          <dd>{p.teacher || "—"}</dd>
          <dt className="text-gray-500">Предмет</dt>
          <dd>{p.subject || "—"}</dd>
          <dt className="text-gray-500">Телефон</dt>
          <dd>
            {phone ? (
              <a href={`tel:${phone}`} className="tt-link">
                {formatPhone(phone)}
              </a>
            ) : (
              "—"
            )}
            {l.parent_phone && l.parent_phone !== phone && <span className="block text-xs text-gray-500">родитель {formatPhone(l.parent_phone)}</span>}
          </dd>
          {l.comment && (
            <>
              <dt className="text-gray-500">Комментарий</dt>
              <dd className="whitespace-pre-wrap break-words">{l.comment}</dd>
            </>
          )}
          {l.series_id && (
            <>
              <dt className="text-gray-500">Повтор</dt>
              <dd>каждую неделю</dd>
            </>
          )}
        </dl>

        {trial && (
          <Link href={`/lessons/${l.id}`} className="tt-link inline-block">
            Открыть карточку пробного урока →
          </Link>
        )}

        {p.canEdit && !cancelled && (
          <div>
            <div className="mb-1.5 text-xs font-medium text-gray-500">Статус</div>
            <div className="grid grid-cols-3 gap-1.5">
              {options.map((o) => {
                const active = o.code === shown;
                return (
                  <button
                    key={o.code}
                    type="button"
                    disabled={p.busy || active}
                    onClick={() => p.onStatus(o.code === "trial" ? "scheduled" : (o.code as "scheduled" | "done" | "no_show"))}
                    className="tt-status"
                    style={active ? { background: o.bg, color: o.fg, borderColor: o.line } : undefined}
                    aria-pressed={active}
                  >
                    <span style={{ color: o.line }}>
                      <StatusIcon name={o.icon} />
                    </span>
                    {o.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {p.canEdit && (
          <div className="space-y-2">
            {!cancelled && (
              <div className="grid grid-cols-2 gap-2">
                <button type="button" className="btn-secondary" onClick={p.onEdit} disabled={p.busy}>
                  Изменить
                </button>
                <button type="button" className="btn-secondary" onClick={p.onMove} disabled={p.busy}>
                  Перенести
                </button>
              </div>
            )}

            {cancelled ? (
              <button type="button" className="btn-secondary w-full" onClick={() => p.onStatus("scheduled")} disabled={p.busy || (trial && !p.manager)}>
                Вернуть в расписание
              </button>
            ) : ask === "cancel" ? (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3">
                <p className="text-sm text-red-800">Отменить занятие?</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" className="btn-danger px-3 py-1.5" disabled={p.busy} onClick={() => p.onCancel(false)}>
                    {l.series_id ? "Только это" : "Да, отменить"}
                  </button>
                  {l.series_id && (
                    <button type="button" className="btn-danger px-3 py-1.5" disabled={p.busy} onClick={() => p.onCancel(true)}>
                      Это и все следующие
                    </button>
                  )}
                  <button type="button" className="btn-secondary px-3 py-1.5" onClick={() => setAsk(null)}>
                    Нет
                  </button>
                </div>
              </div>
            ) : (
              <button type="button" className="btn-danger w-full" onClick={() => setAsk("cancel")} disabled={p.busy}>
                Отменить занятие
              </button>
            )}

            {p.manager && !trial && (
              <div className="pt-1 text-right">
                {ask === "delete" ? (
                  <span className="text-xs text-gray-600">
                    Удалить насовсем?{" "}
                    <button type="button" className="font-medium text-red-700 underline" onClick={p.onDelete} disabled={p.busy}>
                      Да
                    </button>{" "}
                    <button type="button" className="underline" onClick={() => setAsk(null)}>
                      Нет
                    </button>
                  </span>
                ) : (
                  <button type="button" className="text-xs text-gray-400 underline hover:text-gray-700" onClick={() => setAsk("delete")}>
                    Удалить занятие (создано по ошибке)
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
