import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { isTeacherOnly } from "@/lib/roles";

export default async function HomePage() {
  const user = await requireUser();
  // преподаватель начинает с пробных уроков, остальные — со сводки «Мой день»
  redirect(isTeacherOnly(user.roles) ? "/lessons" : "/day");
}
