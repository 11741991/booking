"use client";
import { useState, useTransition } from "react";
import { connectWazzupAction } from "./actions";

type Wa = {
  ready: boolean;
  keyOk: boolean;
  channels: { id: string; title: string; state: string; active: boolean }[];
  incoming: boolean;
};

export function WhatsAppCard({ wa }: { wa: Wa }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <div className="card space-y-3 max-w-lg mt-4">
      <h2 className="font-medium">WhatsApp (Wazzup)</h2>
      {!wa.ready ? (
        <p className="text-sm text-gray-600">
          Не подключён. Нужен ключ API из личного кабинета Wazzup — его добавляют в настройках сервера (Vercel, переменная{" "}
          <code className="rounded bg-gray-100 px-1">WAZZUP_API_KEY</code>).
        </p>
      ) : !wa.keyOk ? (
        <p className="text-sm text-red-600">Ключ добавлен, но Wazzup его не принимает. Проверьте, что ключ вставлен целиком.</p>
      ) : (
        <>
          <ul className="text-sm space-y-1">
            {wa.channels.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-2">
                <span>{c.title}</span>
                <span className={c.active ? "text-emerald-700" : "text-amber-700"}>{c.state}</span>
              </li>
            ))}
            {wa.channels.length === 0 && <li className="text-gray-500">В Wazzup нет подключённых каналов.</li>}
          </ul>
          <div className="text-sm">
            Входящие сообщения в CRM:{" "}
            <b className={wa.incoming ? "text-emerald-700" : "text-amber-700"}>{wa.incoming ? "подключены" : "не подключены"}</b>
          </div>
          <button
            className="btn-secondary"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await connectWazzupAction();
                setMsg(r.error ? { ok: false, text: r.error } : { ok: true, text: "Готово: входящие сообщения теперь попадают в CRM" });
              })
            }
          >
            {pending ? "Подключаем…" : wa.incoming ? "Переподключить входящие" : "Подключить входящие"}
          </button>
        </>
      )}
      {msg && <p className={`text-sm ${msg.ok ? "text-emerald-700" : "text-red-600"}`}>{msg.text}</p>}
    </div>
  );
}
