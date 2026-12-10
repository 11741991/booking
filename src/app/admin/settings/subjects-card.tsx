"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import type { Subject } from "@/lib/classes";

/** Предметы для расписания занятий: добавить, скрыть, вернуть */
export function SubjectsCard({ subjects }: { subjects: Subject[] }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(fn: (db: ReturnType<typeof createClient>) => PromiseLike<{ error: { message: string } | null }>) {
    setBusy(true);
    setErr(null);
    const { error } = await fn(createClient());
    setBusy(false);
    if (error) return setErr(/duplicate|unique/i.test(error.message) ? "Такой предмет уже есть" : error.message);
    setName("");
    router.refresh();
  }

  return (
    <div className="card space-y-3 max-w-lg mt-4">
      <h2 className="font-medium">Предметы занятий</h2>
      <ul className="divide-y divide-gray-100 text-sm">
        {subjects.map((s) => (
          <li key={s.id} className="flex items-center justify-between gap-3 py-1.5">
            <span className={s.is_active ? "" : "text-gray-400 line-through"}>{s.name}</span>
            <button
              type="button"
              className="text-xs text-gray-500 underline hover:text-gray-900"
              disabled={busy}
              onClick={() => run((db) => db.from("subjects").update({ is_active: !s.is_active }).eq("id", s.id))}
            >
              {s.is_active ? "Скрыть" : "Вернуть"}
            </button>
          </li>
        ))}
      </ul>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const n = name.trim();
          if (n) run((db) => db.from("subjects").insert({ name: n }));
        }}
      >
        <input className="input" placeholder="Новый предмет" value={name} onChange={(e) => setName(e.target.value)} aria-label="Название предмета" />
        <button className="btn-secondary shrink-0" disabled={busy || !name.trim()}>
          Добавить
        </button>
      </form>
      {err && <p className="text-sm text-red-600">{err}</p>}
      <p className="text-xs text-gray-500">Скрытый предмет нельзя выбрать для новых занятий, но в старых он остаётся.</p>
    </div>
  );
}
