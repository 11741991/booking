"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";

type State = { on: boolean; started_at: string | null; today_seconds: number };

const hm = (sec: number) => {
  const m = Math.max(0, Math.floor(sec / 60));
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
};

/** Режим «На линии»: включил — время пошло, выключил или закрыл вкладку — остановилось */
export function LineToggle() {
  const [st, setSt] = useState<State | null>(null);
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const loadedAt = useRef(0);
  const supabase = useRef<ReturnType<typeof createClient> | null>(null);
  const db = () => (supabase.current ??= createClient());

  const apply = useCallback((data: unknown) => {
    if (!data || typeof data !== "object") return;
    loadedAt.current = Date.now();
    setSt(data as State);
    setTick(0);
  }, []);

  useEffect(() => {
    let alive = true;
    db()
      .rpc("line_state")
      .then(({ data }) => alive && apply(data));
    return () => {
      alive = false;
    };
  }, [apply]);

  // пока на линии: раз в минуту отмечаемся и обновляем счётчик
  useEffect(() => {
    if (!st?.on) return;
    const t = setInterval(async () => {
      setTick((x) => x + 1);
      const { data } = await db().rpc("line_ping");
      if (data === false) {
        const s = await db().rpc("line_state");
        apply(s.data);
      }
    }, 60_000);
    return () => clearInterval(t);
  }, [st?.on, apply]);

  async function toggle() {
    if (!st || busy) return;
    setBusy(true);
    const { data } = await db().rpc(st.on ? "line_off" : "line_on");
    apply(data);
    setBusy(false);
  }

  if (!st) return <span className="h-8 w-28 rounded-lg bg-gray-100 animate-pulse" />;
  const today = st.today_seconds + (st.on ? tick * 60 : 0);

  return (
    <button
      onClick={toggle}
      disabled={busy}
      title={st.on ? "Вы на линии. Нажмите, чтобы уйти с линии" : "Нажмите, когда начинаете работать"}
      className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm whitespace-nowrap transition ${
        st.on ? "border-emerald-300 bg-emerald-50 text-emerald-900" : "border-gray-300 bg-white text-gray-700 hover:bg-gray-50"
      }`}
    >
      <span className={`h-2.5 w-2.5 rounded-full ${st.on ? "bg-emerald-500 animate-pulse" : "bg-gray-300"}`} />
      {st.on ? "На линии" : "Не на линии"}
      <span className="tabular-nums text-xs opacity-70">{hm(today)}</span>
    </button>
  );
}
