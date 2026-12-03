"use client";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { formatSlot } from "@/lib/labels";
import { WA_QUICK } from "@/lib/wa-templates";
import { getChatAction, sendWhatsAppAction, type ChatMsg } from "../../actions";

const KIND: Record<string, string> = {
  image: "Фото",
  audio: "Голосовое сообщение",
  video: "Видео",
  document: "Файл",
  vcard: "Контакт",
  geo: "Геопозиция",
  missing_call: "Пропущенный звонок",
  wapi_template: "Шаблон",
  unsupported: "Сообщение не поддерживается",
};
const STATUS: Record<string, string> = { sent: "✓", delivered: "✓✓", read: "прочитано" };

export function WhatsAppChat({
  dealId,
  contactId,
  phone,
  ready,
}: {
  dealId: string;
  contactId: string | null;
  phone: string | null;
  ready: boolean;
}) {
  const [msgs, setMsgs] = useState<ChatMsg[] | null>(null);
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const box = useRef<HTMLDivElement>(null);
  const count = useRef(0);

  const load = useCallback(async () => {
    if (!contactId) return;
    const list = await getChatAction(contactId);
    setMsgs(list);
    if (list.length !== count.current) {
      count.current = list.length;
      requestAnimationFrame(() => box.current?.scrollTo({ top: box.current.scrollHeight }));
    }
  }, [contactId]);

  useEffect(() => {
    if (!contactId) return;
    const first = setTimeout(load, 0);
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 12_000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [contactId, load]);

  function send() {
    const body = text.trim();
    if (!body || pending) return;
    setErr(null);
    start(async () => {
      const r = await sendWhatsAppAction(dealId, body);
      if (r.error) setErr(r.error);
      else {
        setText("");
        await load();
      }
    });
  }

  const digits = (phone ?? "").replace(/\D/g, "");

  return (
    <div className="card space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-medium">WhatsApp</h2>
        {digits && (
          <a className="text-xs underline text-emerald-700" href={`https://wa.me/${digits}`} target="_blank" rel="noreferrer">
            открыть в WhatsApp
          </a>
        )}
      </div>

      {!digits ? (
        <p className="text-sm text-gray-500">Укажите телефон контакта, чтобы писать в WhatsApp.</p>
      ) : (
        <>
          {msgs && msgs.length > 0 ? (
            <div ref={box} className="max-h-96 overflow-y-auto rounded-lg bg-[#efe9e1] p-2 space-y-1.5">
              {msgs.map((m) => (
                <div key={m.id} className={`flex ${m.out ? "justify-end" : "justify-start"}`}>
                  <div
                    className={`max-w-[85%] rounded-lg px-2.5 py-1.5 text-sm shadow-sm ${
                      m.out ? "bg-[#d9fdd3]" : "bg-white"
                    } ${m.status?.startsWith("error") ? "ring-1 ring-red-400" : ""}`}
                  >
                    {m.kind !== "text" && (
                      <div className="text-xs text-gray-500">
                        {KIND[m.kind] ?? m.kind}
                        {m.url && (
                          <>
                            {" · "}
                            <a className="underline" href={m.url} target="_blank" rel="noreferrer">
                              открыть
                            </a>
                          </>
                        )}
                      </div>
                    )}
                    {m.body && <div className="whitespace-pre-wrap break-words">{m.body}</div>}
                    <div className="text-[10px] text-gray-400 text-right mt-0.5">
                      {m.out && m.author ? `${m.author} · ` : ""}
                      {formatSlot(m.at)}
                      {m.out && m.status ? ` · ${m.status.startsWith("error") ? "не доставлено" : (STATUS[m.status] ?? "")}` : ""}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-gray-500">
              {msgs === null && ready ? "Загружаем переписку…" : "Переписки пока нет."}
            </p>
          )}

          {ready ? (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-1.5">
                {WA_QUICK.map((q) => (
                  <button
                    key={q.label}
                    type="button"
                    onClick={() => setText(q.text)}
                    className="rounded-full border border-gray-300 bg-white px-2.5 py-1 text-xs text-gray-700 hover:bg-gray-50"
                  >
                    {q.label}
                  </button>
                ))}
              </div>
              <div className="flex items-end gap-2">
                <textarea
                  className="input"
                  rows={2}
                  placeholder="Сообщение клиенту в WhatsApp…"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      send();
                    }
                  }}
                />
                <button className="btn-primary px-4 py-2 shrink-0" disabled={pending || !text.trim()} onClick={send}>
                  {pending ? "…" : "Отправить"}
                </button>
              </div>
              {err && <p className="text-sm text-red-600">{err}</p>}
            </div>
          ) : (
            <p className="text-xs text-gray-500">
              Отправка из карточки включится после подключения Wazzup. Пока можно написать через кнопку «открыть в WhatsApp».
            </p>
          )}
        </>
      )}
    </div>
  );
}
