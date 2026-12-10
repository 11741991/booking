"use client";
import { useEffect, useState } from "react";
import { normalizePhone } from "@/lib/phone";
import { formatPhone } from "@/lib/labels";
import { classError, type Student } from "@/lib/classes";
import { db } from "./db";

/** Выбор ученика: поиск по имени или телефону и кнопка «Создать нового» */
export function StudentPicker(p: { value: Student | null; onChange: (s: Student | null) => void }) {
  const [q, setQ] = useState("");
  const [list, setList] = useState<Student[] | null>(null);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    if (p.value || adding) return;
    let alive = true;
    const t = setTimeout(async () => {
      const { data } = await db().rpc("student_search", { p_q: q });
      if (alive) setList((data ?? []) as Student[]);
    }, 200);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [q, p.value, adding]);

  if (p.value)
    return (
      <div className="mt-1 flex items-center justify-between gap-2 rounded-lg border border-gray-300 bg-gray-50 px-3 py-2 text-sm">
        <span className="min-w-0">
          <span className="block truncate font-medium">{p.value.name}</span>
          <span className="block truncate text-xs text-gray-500">
            {[p.value.phone && formatPhone(p.value.phone), p.value.parent_phone && `родитель ${formatPhone(p.value.parent_phone)}`]
              .filter(Boolean)
              .join(" · ") || "телефон не указан"}
          </span>
        </span>
        <button type="button" className="tt-link shrink-0" onClick={() => p.onChange(null)}>
          Изменить
        </button>
      </div>
    );

  if (adding)
    return (
      <NewStudent
        name={q}
        onCancel={() => setAdding(false)}
        onDone={(s) => {
          setAdding(false);
          p.onChange(s);
        }}
      />
    );

  return (
    <div className="mt-1">
      <input
        className="input"
        placeholder="Имя или телефон ученика"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        autoComplete="off"
        aria-label="Поиск ученика"
      />
      <div className="mt-1 max-h-44 overflow-y-auto rounded-lg border border-gray-200 bg-white text-sm">
        {list === null ? (
          <div className="px-3 py-2 text-gray-400">Ищу…</div>
        ) : list.length === 0 ? (
          <div className="px-3 py-2 text-gray-500">{q.trim() ? "Ничего не найдено" : "Учеников пока нет"}</div>
        ) : (
          list.map((s) => (
            <button key={s.id} type="button" onClick={() => p.onChange(s)} className="block w-full px-3 py-1.5 text-left hover:bg-[#EBF3FB]">
              <span className="font-medium">{s.name}</span>
              {(s.phone || s.parent_phone) && <span className="ml-2 text-xs text-gray-500">{formatPhone(s.phone ?? s.parent_phone ?? "")}</span>}
            </button>
          ))
        )}
        <button type="button" onClick={() => setAdding(true)} className="block w-full border-t border-gray-100 px-3 py-2 text-left font-medium text-[#0071C2] hover:bg-[#EBF3FB]">
          + Создать нового ученика
        </button>
      </div>
    </div>
  );
}

function NewStudent(p: { name: string; onCancel: () => void; onDone: (s: Student) => void }) {
  const looksLikePhone = /^[\d+\s()-]{5,}$/.test(p.name.trim());
  const [name, setName] = useState(looksLikePhone ? "" : p.name.trim());
  const [phone, setPhone] = useState(looksLikePhone ? p.name.trim() : "");
  const [parent, setParent] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    const ph = phone.trim() ? normalizePhone(phone) : null;
    const pp = parent.trim() ? normalizePhone(parent) : null;
    if (!name.trim()) return setErr("Укажите имя ученика");
    if (phone.trim() && !ph) return setErr("Телефон ученика в формате +7 7XX XXX XX XX");
    if (parent.trim() && !pp) return setErr("Телефон родителя в формате +7 7XX XXX XX XX");
    setBusy(true);
    setErr(null);
    const { data, error } = await db().rpc("student_create", { p_name: name, p_phone: ph, p_parent_phone: pp });
    setBusy(false);
    if (error) return setErr(classError(error.message));
    p.onDone(data as Student);
  }

  return (
    <div className="mt-1 space-y-2 rounded-lg border border-[#0071C2]/40 bg-[#F5FAFF] p-3">
      <div className="text-xs font-medium text-[#003B95]">Новый ученик</div>
      <input className="input" placeholder="Имя и фамилия" value={name} onChange={(e) => setName(e.target.value)} autoFocus aria-label="Имя ученика" />
      <div className="grid grid-cols-2 gap-2">
        <input className="input" placeholder="Телефон ученика" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} aria-label="Телефон ученика" />
        <input className="input" placeholder="Телефон родителя" inputMode="tel" value={parent} onChange={(e) => setParent(e.target.value)} aria-label="Телефон родителя" />
      </div>
      {err && <p className="text-xs text-red-600">{err}</p>}
      <div className="flex gap-2">
        <button type="button" className="tt-btn px-3 py-1.5" onClick={save} disabled={busy}>
          {busy ? "Сохраняю…" : "Создать ученика"}
        </button>
        <button type="button" className="btn-secondary px-3 py-1.5" onClick={p.onCancel}>
          Назад к поиску
        </button>
      </div>
    </div>
  );
}
