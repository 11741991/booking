"use client";
import { useEffect, useState } from "react";
import { getAiBriefAction } from "./actions";

export function AiBrief({ part, facts }: { part: "morning" | "evening"; facts: string }) {
  const [state, setState] = useState<{ text?: string; error?: string } | null>(null);
  useEffect(() => {
    let alive = true;
    getAiBriefAction(part, facts).then((r) => alive && setState(r));
    return () => {
      alive = false;
    };
  }, [part, facts]);

  return (
    <div className="card space-y-1.5 border-violet-200 bg-violet-50/60">
      <div className="text-xs font-medium text-violet-700">{part === "morning" ? "План на день от ИИ" : "Итог дня от ИИ"}</div>
      {state === null ? (
        <p className="text-sm text-gray-500">ИИ смотрит твою воронку…</p>
      ) : state.error ? (
        <p className="text-sm text-gray-500">{state.error}</p>
      ) : (
        <p className="text-sm whitespace-pre-wrap leading-relaxed">{state.text}</p>
      )}
    </div>
  );
}
