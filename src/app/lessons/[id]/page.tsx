import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { AppShell } from "@/components/app-shell";
import { createClient } from "@/lib/supabase/server";
import { localDate } from "@/lib/dates";
import { LESSON_LANGS, LESSON_STATUS_LABELS, LESSON_STATUS_STYLES, formatPhone, formatSlot, type LessonStatus } from "@/lib/labels";
import { LessonStatusPanel } from "./lesson-status";

type Row = {
  id: string;
  kind: "trial" | "regular";
  teacher_id: string;
  booked_by: string;
  starts_at: string;
  ends_at: string;
  student_name: string;
  parent_phone: string;
  student_grade: string;
  language: string;
  english_level: string;
  comment: string | null;
  status: LessonStatus;
  result_note: string | null;
  status_at: string | null;
  created_at: string;
  teacher: { name: string } | null;
  booker: { name: string } | null;
  changer: { name: string } | null;
};

export default async function LessonPage(props: PageProps<"/lessons/[id]">) {
  const me = await requireUser();
  const { id } = await props.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const { data } = await supabase
    .from("lessons")
    .select("*, teacher:users!lessons_teacher_id_fkey(name), booker:users!lessons_booked_by_fkey(name), changer:users!lessons_status_by_fkey(name)")
    .eq("id", id)
    .maybeSingle();
  const l = data as Row | null;
  if (!l) notFound();
  // обычное занятие живёт в расписании занятий, у него нет карточки пробного урока
  if (l.kind === "regular") redirect(`/classes?date=${localDate(l.starts_at)}`);

  const manager = me.roles.includes("rop") || me.roles.includes("admin");
  const started = new Date(l.starts_at) <= new Date();
  const endTime = formatSlot(l.ends_at).split(", ").pop();
  const digits = l.parent_phone.replace(/\D/g, "");

  return (
    <AppShell user={me}>
      <Link href="/lessons" className="text-sm text-gray-500 hover:text-gray-800">
        ← Пробные уроки
      </Link>
      <div className="mt-2 grid gap-4 md:grid-cols-[1fr_320px]">
        <div className="card space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-xs text-gray-500">Пробный урок</div>
              <h1 className="text-xl font-semibold">{l.student_name}</h1>
              <div className="text-sm text-gray-700 mt-0.5">
                {formatSlot(l.starts_at)}–{endTime}
              </div>
            </div>
            <span className={`shrink-0 rounded-full border px-2.5 py-1 text-xs font-medium ${LESSON_STATUS_STYLES[l.status]}`}>
              {l.status === "scheduled" && started ? "Ждёт итога" : LESSON_STATUS_LABELS[l.status]}
            </span>
          </div>

          <dl className="grid grid-cols-[150px_1fr] gap-x-3 gap-y-2.5 text-sm">
            <dt className="text-gray-500">Преподаватель</dt>
            <dd className="font-medium">{l.teacher?.name ?? "—"}</dd>
            <dt className="text-gray-500">Записал</dt>
            <dd className="font-medium">{l.booker?.name ?? "—"}</dd>
            <dt className="text-gray-500">Телефон родителя</dt>
            <dd className="flex flex-wrap gap-x-3">
              <a className="underline underline-offset-2" href={`tel:${l.parent_phone}`}>
                {formatPhone(l.parent_phone)}
              </a>
              <a className="underline underline-offset-2 text-emerald-700" href={`https://wa.me/${digits}`} target="_blank" rel="noreferrer">
                WhatsApp
              </a>
            </dd>
            <dt className="text-gray-500">Класс обучения</dt>
            <dd>{l.student_grade}</dd>
            <dt className="text-gray-500">Язык</dt>
            <dd>{LESSON_LANGS[l.language] ?? l.language}</dd>
            <dt className="text-gray-500">Уровень английского</dt>
            <dd>{l.english_level}</dd>
            <dt className="text-gray-500">Комментарий</dt>
            <dd className="whitespace-pre-wrap">{l.comment || <span className="text-gray-400">—</span>}</dd>
            {l.result_note && (
              <>
                <dt className="text-gray-500">Итог урока</dt>
                <dd className="whitespace-pre-wrap">{l.result_note}</dd>
              </>
            )}
          </dl>
          <p className="text-xs text-gray-400">
            Создан: {formatSlot(l.created_at)}
            {l.status_at && ` · статус изменён: ${formatSlot(l.status_at)}${l.changer?.name ? `, ${l.changer.name}` : ""}`}
          </p>
        </div>

        <LessonStatusPanel
          key={`${l.status}|${l.result_note}`}
          id={l.id}
          status={l.status}
          note={l.result_note ?? ""}
          started={started}
          perms={{ manager, teacher: l.teacher_id === me.id, booker: l.booked_by === me.id }}
        />
      </div>
    </AppShell>
  );
}
