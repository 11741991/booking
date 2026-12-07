"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { DocView } from "@/components/doc-view";
import { DOC_KINDS, PLACEHOLDERS } from "@/lib/docs";
import { deleteTemplateAction, saveTemplateAction } from "../../crm/docs-actions";

export type Tpl = { id: string | null; name: string; kind: string; body: string; isActive: boolean };
const EMPTY: Tpl = { id: null, name: "", kind: "other", body: "# Название документа\n\n**Для:** {{клиент}}\n**Дата:** {{дата}}\n\nТекст документа…\n", isActive: true };

export function TemplatesEditor({ list }: { list: Tpl[] }) {
  const router = useRouter();
  const [cur, setCur] = useState<Tpl>(list[0] ?? EMPTY);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [sure, setSure] = useState(false);
  const set = <K extends keyof Tpl>(k: K, v: Tpl[K]) => setCur((c) => ({ ...c, [k]: v }));

  return (
    <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)_minmax(0,1fr)] items-start">
      <div className="card p-2 space-y-1">
        {list.map((t) => (
          <button
            key={t.id}
            onClick={() => {
              setCur(t);
              setMsg(null);
              setSure(false);
            }}
            className={`w-full rounded-lg px-3 py-2 text-left text-sm ${cur.id === t.id ? "bg-gray-900 text-white" : "hover:bg-gray-100"}`}
          >
            <div className="font-medium">{t.name}</div>
            <div className={`text-xs ${cur.id === t.id ? "text-gray-300" : "text-gray-500"}`}>
              {DOC_KINDS[t.kind] ?? "Документ"} · {t.isActive ? "включён" : "выключен"}
            </div>
          </button>
        ))}
        <button
          onClick={() => {
            setCur(EMPTY);
            setMsg(null);
          }}
          className={`w-full rounded-lg border border-dashed border-gray-300 px-3 py-2 text-sm ${cur.id === null ? "bg-gray-100" : "text-gray-600 hover:bg-gray-50"}`}
        >
          + Новый шаблон
        </button>
      </div>

      <div className="card space-y-3">
        <div className="grid grid-cols-[1fr_140px] gap-2">
          <label className="block text-sm">
            <span className="text-xs text-gray-500">Название</span>
            <input className="input mt-0.5" value={cur.name} onChange={(e) => set("name", e.target.value)} />
          </label>
          <label className="block text-sm">
            <span className="text-xs text-gray-500">Тип</span>
            <select className="input mt-0.5" value={cur.kind} onChange={(e) => set("kind", e.target.value)}>
              {Object.entries(DOC_KINDS).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label className="block text-sm">
          <span className="text-xs text-gray-500">Текст шаблона</span>
          <textarea className="input mt-0.5 font-mono text-[13px] leading-relaxed" rows={22} value={cur.body} onChange={(e) => set("body", e.target.value)} />
        </label>
        <div className="text-xs text-gray-500 space-y-1">
          <div>Подставляется само (нажми, чтобы добавить в конец текста):</div>
          <div className="flex flex-wrap gap-1">
            {PLACEHOLDERS.map((ph) => (
              <button
                key={ph.key}
                type="button"
                title={ph.label}
                onClick={() => set("body", `${cur.body}{{${ph.key}}}`)}
                className="rounded border border-gray-300 bg-gray-50 px-1.5 py-0.5 font-mono text-[11px] hover:bg-white"
              >{`{{${ph.key}}}`}</button>
            ))}
          </div>
          <div>Разметка: «# » — заголовок, «## » — подзаголовок, «- » — пункт списка, **текст** — жирный.</div>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={cur.isActive} onChange={(e) => set("isActive", e.target.checked)} />
          Включён — виден менеджерам в карточке сделки
        </label>
        {msg && <p className={`text-sm ${msg.ok ? "text-emerald-700" : "text-red-600"}`}>{msg.text}</p>}
        <div className="flex items-center gap-2">
          <button
            className="btn-primary"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await saveTemplateAction(cur);
                setMsg(r.error ? { ok: false, text: r.error } : { ok: true, text: "Сохранено" });
                if (!r.error) router.refresh();
              })
            }
          >
            {pending ? "Сохраняем…" : "Сохранить шаблон"}
          </button>
          {cur.id && (
            <button
              className="ml-auto text-sm text-gray-500 underline hover:text-red-700"
              disabled={pending}
              onClick={() => {
                if (!sure) return setSure(true);
                start(async () => {
                  const r = await deleteTemplateAction(cur.id!);
                  setSure(false);
                  if (r.error) setMsg({ ok: false, text: r.error });
                  else router.refresh();
                });
              }}
            >
              {sure ? "Точно удалить? Нажми ещё раз" : "Удалить шаблон"}
            </button>
          )}
        </div>
      </div>

      <div className="rounded-xl border border-gray-200 bg-white p-8 shadow-sm">
        <div className="mb-3 text-xs text-gray-400">Так документ будет выглядеть (вместо скобок подставятся данные сделки)</div>
        <DocView body={cur.body} />
      </div>
    </div>
  );
}
