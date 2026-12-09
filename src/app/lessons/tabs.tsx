import Link from "next/link";
import type { AppUser } from "@/lib/roles";

/** Вкладки раздела «Пробные уроки» */
export function LessonTabs({ user, active }: { user: AppUser; active: "list" | "slots" | "schedule" }) {
  const r = user.roles;
  const manager = r.includes("rop") || r.includes("admin");
  const tabs: { id: string; href: string; label: string }[] = [{ id: "list", href: "/lessons", label: manager ? "Все уроки" : "Мои уроки" }];
  if (manager || r.includes("hunter") || r.includes("closer")) tabs.push({ id: "slots", href: "/lessons/slots", label: "Записать на урок" });
  if (manager || r.includes("teacher")) tabs.push({ id: "schedule", href: "/lessons/schedule", label: r.includes("teacher") ? "Моё расписание" : "Расписание преподавателей" });
  return (
    <div className="flex flex-wrap items-center gap-2 mb-3">
      <h1 className="text-lg font-semibold mr-2">Пробные уроки</h1>
      {tabs.map((t) => (
        <Link
          key={t.id}
          href={t.href}
          className={`rounded-lg px-3 py-1.5 text-sm ${t.id === active ? "bg-gray-900 text-white" : "bg-white border border-gray-300 text-gray-800 hover:bg-gray-100"}`}
        >
          {t.label}
        </Link>
      ))}
    </div>
  );
}
