import Link from "next/link";
import type { AppUser } from "@/lib/roles";
import { ROLE_LABELS, isTeacherOnly } from "@/lib/roles";
import { SignOutButton } from "./sign-out-button";
import { NavLinks } from "./nav-links";
import { LineToggle } from "./line-toggle";

export function navFor(user: AppUser) {
  const r = user.roles;
  const nav: { href: string; label: string }[] = [];
  // преподавателю без других ролей нужны только занятия и пробные уроки
  if (isTeacherOnly(r))
    return [
      { href: "/classes", label: "Занятия" },
      { href: "/lessons", label: "Пробные уроки" },
    ];
  nav.push({ href: "/day", label: "Мой день" });
  nav.push({ href: "/crm", label: "Сделки" });
  nav.push({ href: "/crm/tasks", label: "Задачи" });
  if (r.includes("hunter") || r.includes("rop") || r.includes("admin"))
    nav.push({ href: "/slots", label: "Слоты" });
  if (r.includes("closer") || r.includes("rop") || r.includes("admin"))
    nav.push({ href: "/schedule", label: r.includes("closer") ? "Моё расписание" : "Расписание" });
  nav.push({ href: "/meetings", label: r.includes("rop") || r.includes("admin") ? "Все встречи" : "Мои встречи" });
  if (r.includes("teacher") || r.includes("rop") || r.includes("admin")) nav.push({ href: "/classes", label: "Занятия" });
  nav.push({ href: "/lessons", label: "Пробные уроки" });
  nav.push({ href: "/stats", label: "Статистика" });
  if (r.includes("admin")) {
    nav.push({ href: "/admin/users", label: "Сотрудники" });
    nav.push({ href: "/admin/settings", label: "Настройки" });
  }
  return nav;
}

export function AppShell({
  user,
  children,
  wide,
}: {
  user: AppUser;
  children: React.ReactNode;
  /** на всю ширину экрана — для канбана */
  wide?: boolean;
}) {
  return (
    <div className="flex-1 flex flex-col">
      <header className="bg-white border-b border-gray-200">
        <div className={`${wide ? "" : "max-w-7xl"} mx-auto px-4 h-14 flex items-center justify-between gap-3`}>
          <Link href="/" className="font-semibold shrink-0">
            Букинг
          </Link>
          <div className="hidden md:block min-w-0 flex-1 md:px-2">
            <NavLinks items={navFor(user)} />
          </div>
          <div className="flex items-center gap-3 text-sm shrink-0">
            <LineToggle />
            <span className="hidden xl:inline text-gray-600">
              {user.name} · {user.roles.map((r) => ROLE_LABELS[r]).join(", ")}
            </span>
            <SignOutButton className="btn-secondary px-3 py-1.5" />
          </div>
        </div>
        <div className="md:hidden border-t border-gray-100 px-2 py-1.5">
          <NavLinks items={navFor(user)} />
        </div>
      </header>
      <main className={`flex-1 w-full mx-auto p-4 ${wide ? "" : "max-w-5xl"}`}>{children}</main>
    </div>
  );
}
