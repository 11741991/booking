"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { DocView } from "@/components/doc-view";
import { BLANK } from "@/lib/docs";
import { deleteDocAction, saveDocAction } from "../../docs-actions";

export function DocEditor(p: { id: string; dealId: string; number: number; title: string; body: string; canDelete: boolean }) {
  const router = useRouter();
  const [title, setTitle] = useState(p.title);
  const [body, setBody] = useState(p.body);
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const dirty = title !== p.title || body !== p.body;
  const blanks = body.split(BLANK).length - 1;

  const save = (then?: () => void) =>
    start(async () => {
      setErr(null);
      const r = await saveDocAction(p.id, title, body);
      if (r.error) setErr(r.error);
      else then?.();
    });

  return (
    <div className="mt-2 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] items-start">
      <div className="no-print card space-y-3">
        <label className="block text-sm">
          <span className="text-xs text-gray-500">Название · № {p.number}</span>
          <input className="input mt-0.5 font-medium" value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="block text-sm">
          <span className="text-xs text-gray-500">Текст документа</span>
          <textarea className="input mt-0.5 font-mono text-[13px] leading-relaxed" rows={24} value={body} onChange={(e) => setBody(e.target.value)} />
        </label>
        <p className="text-xs text-gray-500">
          Разметка: «# » — заголовок, «## » — подзаголовок, «- » — пункт списка, **текст** — жирный.
          {blanks > 0 && <span className="text-amber-700"> Незаполненных мест ({BLANK}): {blanks} — впишите вручную.</span>}
        </p>
        {err && <p className="text-sm text-red-600">{err}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <button className="btn-primary" disabled={pending || !dirty} onClick={() => save()}>
            {pending ? "Сохраняем…" : dirty ? "Сохранить" : "Сохранено"}
          </button>
          <button className="btn-secondary" disabled={pending} onClick={() => (dirty ? save(() => setTimeout(() => window.print(), 300)) : window.print())}>
            Печать / PDF
          </button>
          {p.canDelete &&
            (sure ? (
              <span className="ml-auto inline-flex items-center gap-2 text-sm">
                Удалить?
                <button
                  className="btn-danger px-3 py-1"
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      const r = await deleteDocAction(p.id);
                      if (r.error) setErr(r.error);
                      else router.push(`/crm/deals/${p.dealId}`);
                    })
                  }
                >
                  Да
                </button>
                <button className="btn-secondary px-3 py-1" onClick={() => setSure(false)}>
                  Нет
                </button>
              </span>
            ) : (
              <button className="ml-auto text-sm text-gray-500 underline hover:text-red-700" onClick={() => setSure(true)}>
                Удалить
              </button>
            ))}
        </div>
      </div>

      <div className="doc-paper rounded-xl border border-gray-200 bg-white p-8 sm:p-10 shadow-sm">
        <DocView body={body} />
      </div>
    </div>
  );
}
