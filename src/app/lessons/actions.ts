"use server";
import { revalidatePath } from "next/cache";
import { requireRole, requireUser } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { normalizePhone } from "@/lib/phone";
import { ENGLISH_LEVELS, LESSON_GRADES, LESSON_LANGS, LESSON_STATUS_LABELS, type LessonStatus } from "@/lib/labels";

const UUID = /^[0-9a-f-]{36}$/i;

function human(msg: string) {
  if (/NO_RIGHTS|row-level security/i.test(msg)) return "Нет прав на это действие";
  if (/NO_FREE_TEACHER/.test(msg)) return "На это время нет свободного преподавателя нужного языка — выберите другое окошко";
  if (/SLOT_PAST/.test(msg)) return "Это время уже прошло";
  if (/SLOT_INVALID/.test(msg)) return "Такого окошка нет в расписании — обновите страницу";
  if (/FIELDS_REQUIRED/.test(msg)) return "Заполните все обязательные поля";
  if (/TOO_EARLY/.test(msg)) return "Итог можно поставить после начала урока";
  if (/LESSON_CANCELLED/.test(msg)) return "Урок отменён";
  if (/SLOT_TAKEN/.test(msg)) return "Это время у преподавателя уже занято другим уроком";
  return msg;
}

export type CreateLessonResult = { ok: true; id: string; teacherName: string; startsAt: string } | { ok: false; error: string };

export async function createLessonAction(input: {
  start: string;
  studentName: string;
  parentPhone: string;
  grade: string;
  language: string;
  level: string;
  comment: string;
  teacherId: string;
}): Promise<CreateLessonResult> {
  await requireRole("hunter", "closer", "rop", "admin");
  const name = input.studentName.trim();
  const phone = normalizePhone(input.parentPhone);
  // все поля карточки пробного урока обязательны
  if (!name) return { ok: false, error: "Укажите имя ученика" };
  if (!phone) return { ok: false, error: "Телефон родителя в формате +7 7XX XXX XX XX" };
  if (!LESSON_GRADES.includes(input.grade)) return { ok: false, error: "Выберите класс обучения" };
  if (!(input.language in LESSON_LANGS)) return { ok: false, error: "Выберите язык" };
  if (!(ENGLISH_LEVELS as readonly string[]).includes(input.level)) return { ok: false, error: "Выберите уровень английского" };
  if (input.teacherId && !UUID.test(input.teacherId)) return { ok: false, error: "Преподаватель не найден" };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_lesson", {
    p_start: input.start,
    p_student_name: name,
    p_parent_phone: phone,
    p_grade: input.grade,
    p_language: input.language,
    p_level: input.level,
    p_comment: input.comment,
    p_teacher: input.teacherId || null,
  });
  if (error) return { ok: false, error: human(error.message) };
  const lesson = (Array.isArray(data) ? data[0] : data) as { id: string; teacher_id: string; starts_at: string };
  const { data: teacher } = await supabase.from("users").select("name").eq("id", lesson.teacher_id).single();
  revalidatePath("/lessons", "layout");
  return { ok: true, id: lesson.id, teacherName: (teacher?.name as string) ?? "", startsAt: lesson.starts_at };
}

export async function setLessonStatusAction(id: string, status: LessonStatus, note: string): Promise<{ ok?: true; error?: string }> {
  await requireUser();
  if (!UUID.test(id) || !(status in LESSON_STATUS_LABELS)) return { error: "Не найдено" };
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_lesson_status", { p_id: id, p_status: status, p_note: note });
  if (error) return { error: human(error.message) };
  revalidatePath("/lessons", "layout");
  return { ok: true };
}
