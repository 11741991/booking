"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

export function NavLinks({ items }: { items: { href: string; label: string }[] }) {
  const path = usePathname();
  // активен самый длинный подходящий пункт (/crm/tasks, а не /crm)
  const best = items
    .map((n) => n.href)
    .filter((h) => path === h || path.startsWith(h + "/"))
    .sort((a, b) => b.length - a.length)[0];
  return (
    <nav className="flex gap-1 overflow-x-auto text-sm">
      {items.map((n) => {
        const active = n.href === best;
        return (
          <Link
            key={n.href}
            href={n.href}
            className={`px-2.5 py-1.5 rounded-lg whitespace-nowrap ${
              active ? "bg-gray-900 text-white" : "hover:bg-gray-100 text-gray-700"
            }`}
          >
            {n.label}
          </Link>
        );
      })}
    </nav>
  );
}
