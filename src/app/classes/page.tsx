import type { Metadata } from "next";
import { requireRole } from "@/lib/auth";
import { AppShell } from "@/components/app-shell";
import { createClient } from "@/lib/supabase/server";
import { getLessonSettings } from "@/lib/lessons";
import { isDate, nowMs, todayLocal } from "@/lib/dates";
import type { CalTeacher, StatusDef, Subject } from "@/lib/classes";
import { Timetable } from "./timetable";

export const metadata: Metadata = { title: "Расписание занятий" };

export default async function ClassesPage(props: PageProps<"/classes">) {
  const me = await requireRole("teacher", "admin", "rop");
  const manager = me.roles.includes("admin") || me.roles.includes("rop");
  const sp = await props.searchParams;
  const supabase = await createClient();
  const [settings, { data: people }, { data: subjects }, { data: statuses }] = await Promise.all([
    getLessonSettings(),
    supabase.from("users").select("id,name,teach_langs").eq("is_active", true).contains("roles", ["teacher"]).order("name"),
    supabase.from("subjects").select("id,name,lang,is_active").order("sort").order("name"),
    supabase.from("lesson_statuses").select("code,label,bg,line,fg,icon,sort").order("sort"),
  ]);

  // РОП и админ видят всех преподавателей, преподаватель — только свою колонку
  const teachers: CalTeacher[] = ((people ?? []) as { id: string; name: string; teach_langs: string[] | null }[])
    .filter((t) => manager || t.id === me.id)
    .map((t) => ({ id: t.id, name: t.name, langs: t.teach_langs ?? [] }));

  const teacher = typeof sp.teacher === "string" && teachers.some((t) => t.id === sp.teacher) ? sp.teacher : "";

  return (
    <AppShell user={me} wide>
      <Timetable
        me={{ id: me.id, manager }}
        teachers={teachers}
        subjects={(subjects ?? []) as Subject[]}
        statuses={(statuses ?? []) as StatusDef[]}
        defHours={{ start: settings.startHour * 60, end: settings.endHour * 60 }}
        now={nowMs()}
        initial={{ date: isDate(sp.date) ? sp.date : todayLocal(), view: sp.view === "week" ? "week" : "day", teacher }}
      />
    </AppShell>
  );
}
