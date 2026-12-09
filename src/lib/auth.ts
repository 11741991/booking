import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

import type { Role, AppUser } from "@/lib/roles";
export type { Role, AppUser } from "@/lib/roles";
export { ROLE_LABELS } from "@/lib/roles";

/** Текущий сотрудник. Если не залогинен → /login; залогинен, но не в списке → /no-access */
export const requireUser = cache(async function requireUser(): Promise<AppUser> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getClaims();
  if (!auth?.claims?.sub) redirect("/login");

  const { data } = await supabase.rpc("link_auth_user");
  const appUser = (Array.isArray(data) ? data[0] : data) as AppUser | null;
  if (!appUser || !appUser.is_active) redirect("/no-access");
  return appUser;
});

/** Разделы продаж (сделки, встречи, статистика): преподавателя без других ролей отправляем в пробные уроки */
export async function requireSales(): Promise<AppUser> {
  const user = await requireUser();
  if (user.roles.length > 0 && user.roles.every((r) => r === "teacher")) redirect("/lessons");
  return user;
}

export async function requireRole(...roles: Role[]): Promise<AppUser> {
  const user = await requireUser();
  if (!roles.some((r) => user.roles.includes(r))) redirect("/");
  return user;
}
