import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { navFor } from "@/components/app-shell";

export default async function HomePage() {
  const user = await requireUser();
  // пока сделки не перенесены из amo, стартовая страница — прежняя (слоты / расписание / встречи)
  const first = navFor(user).find((n) => !n.href.startsWith("/crm"));
  if (first) redirect(first.href);
  redirect("/no-access");
}
