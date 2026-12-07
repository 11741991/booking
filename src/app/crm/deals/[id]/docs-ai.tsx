"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { DOC_KINDS } from "@/lib/docs";
import { formatSlot } from "@/lib/labels";
import { askAiAction, createDocAction, createDocFromTextAction, type AiMode } from "../../docs-actions";

export type DealDoc = { id: string; number: number; title: string; kind: string; createdAt: string };
export type DocTemplate = { id: string; name: string; kind: string };

/* ---------- Документы: КП, договор ---------- */

export function DocsBlock({ dealId, docs, templates, isManager }: { dealId: string; docs: DealDoc[]; templates: DocTemplate[]; isManager: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);

  return (
    <div className="card space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-medium">Документы</h2>
        {isManager && (
          <Link href="/admin/templates" className="text-xs underline text-gray-500">
            шаблоны
          </Link>
        )}
      </div>
      {docs.length > 0 && (
        <ul className="divide-y divide-gray-100 text-sm">
          {docs.map((d) => (
            <li key={d.id}>
              <Link href={`/crm/docs/${d.id}`} className="flex items-center justify-between gap-3 py-2 hover:bg-gray-50">
                <span className="min-w-0 truncate">
                  <span className="mr-2 rounded bg-gray-100 px-1.5 py-0.5 text-[11px] text-gray-600">{DOC_KINDS[d.kind] ?? "Документ"}</span>
                  {d.title} <span className="text-gray-400">№ {d.number}</span>
                </span>
                <span className="shrink-0 text-xs text-gray-400">{formatSlot(d.createdAt)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {templates.length === 0 ? (
        <p className="text-sm text-gray-500">Нет включённых шаблонов документов.</p>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-gray-500">Создать:</span>
          {templates.map((t) => (
            <button
              key={t.id}
              disabled={pending}
              className="btn-secondary px-3 py-1.5"
              onClick={() => {
                setErr(null);
                start(async () => {
                  const r = await createDocAction(dealId, t.id);
                  if (r.error) setErr(r.error);
                  else if (r.id) router.push(`/crm/docs/${r.id}`);
                });
              }}
            >
              {t.name}
            </button>
          ))}
        </div>
      )}
      {err && <p className="text-sm text-red-600">{err}</p>}
      <p className="text-xs text-gray-400">Данные клиента подставятся в шаблон сами. Потом текст можно поправить и распечатать или сохранить в PDF.</p>
    </div>
  );
}

/* ---------- ИИ-помощник ---------- */

const MODES: { mode: AiMode; label: string; needsText?: string }[] = [
  { mode: "next", label: "Что делать дальше" },
  { mode: "reply", label: "Ответ клиенту" },
  { mode: "summary", label: "Справка по сделке" },
  { mode: "kp", label: "Индивидуальное КП" },
  { mode: "objection", label: "Отработать возражение", needsText: "Что говорит клиент? Например: «дорого», «подумаем», «муж против»" },
];

export function AiHelper({ dealId, ready }: { dealId: string; ready: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [mode, setMode] = useState<AiMode | null>(null);
  const [text, setText] = useState("");
  const [answer, setAnswer] = useState<{ mode: AiMode; text: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  function ask(m: AiMode, q: string) {
    setErr(null);
    setCopied(false);
    setMode(m);
    start(async () => {
      const r = await askAiAction(dealId, m, q);
      if (r.error) setErr(r.error);
      else if (r.text) setAnswer({ mode: m, text: r.text });
    });
  }

  if (!ready)
    return (
      <div className="card space-y-1">
        <h2 className="font-medium">ИИ-помощник</h2>
        <p className="text-sm text-gray-500">
          Подскажет следующий шаг, напишет ответ клиенту и соберёт индивидуальное КП. Включится, когда будет добавлен ключ ИИ.
        </p>
      </div>
    );

  const objection = mode === "objection" && !answer && !pending;

  return (
    <div className="card space-y-3 border-violet-200">
      <h2 className="font-medium">ИИ-помощник</h2>
      <div className="flex flex-wrap gap-1.5">
        {MODES.map((m) => (
          <button
            key={m.mode}
            disabled={pending}
            onClick={() => {
              if (m.needsText) {
                setMode(m.mode);
                setAnswer(null);
                setErr(null);
              } else ask(m.mode, m.mode === "kp" ? text : "");
            }}
            className={`rounded-full border px-3 py-1 text-sm ${mode === m.mode ? "border-violet-600 bg-violet-600 text-white" : "border-gray-300 bg-white hover:bg-gray-50"}`}
          >
            {m.label}
          </button>
        ))}
      </div>

      <div className="flex items-end gap-2">
        <textarea
          className="input"
          rows={objection ? 2 : 1}
          placeholder={objection ? MODES.find((m) => m.mode === "objection")!.needsText : "Или спроси своими словами: «как вернуть клиента после неявки?»"}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button className="btn-primary px-4 py-2 shrink-0" disabled={pending || !text.trim()} onClick={() => ask(objection ? "objection" : "free", text)}>
          {pending ? "Думаю…" : "Спросить"}
        </button>
      </div>

      {pending && <p className="text-sm text-gray-500">ИИ читает сделку и переписку…</p>}
      {err && <p className="text-sm text-red-600">{err}</p>}
      {answer && !pending && (
        <div className="space-y-2">
          <div className="rounded-lg bg-violet-50 px-3 py-2.5 text-sm whitespace-pre-wrap leading-relaxed">{answer.text}</div>
          <div className="flex flex-wrap gap-2">
            <button
              className="btn-secondary px-3 py-1.5"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(answer.text);
                  setCopied(true);
                } catch {}
              }}
            >
              {copied ? "Скопировано" : "Скопировать"}
            </button>
            {answer.mode === "kp" && (
              <button
                className="btn-primary px-3 py-1.5"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const r = await createDocFromTextAction(dealId, "kp", answer.text);
                    if (r.error) setErr(r.error);
                    else if (r.id) router.push(`/crm/docs/${r.id}`);
                  })
                }
              >
                Сохранить как документ
              </button>
            )}
          </div>
          <p className="text-xs text-gray-400">Это подсказка, а не готовое решение: проверь факты и цифры перед отправкой клиенту.</p>
        </div>
      )}
    </div>
  );
}
