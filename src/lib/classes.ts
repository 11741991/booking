// Расписание занятий: типы и расчёты сетки (общие для сервера и браузера)
import type { BlockReason } from "@/lib/labels";

export type StatusDef = { code: string; label: string; bg: string; line: string; fg: string; icon: string; sort: number };
export type Subject = { id: string; name: string; lang: string | null; is_active: boolean };
export type CalTeacher = { id: string; name: string; langs: string[] };
export type LessonState = "scheduled" | "done" | "no_show" | "cancelled";

export type CalLesson = {
  id: string;
  kind: "trial" | "regular";
  status: LessonState;
  teacher_id: string;
  starts_at: string;
  ends_at: string;
  student_id: string | null;
  student: string;
  phone: string | null;
  parent_phone: string | null;
  subject_id: string | null;
  comment: string | null;
  series_id: string | null;
};
export type CalBlock = { id: string; teacher_id: string | null; starts_at: string; ends_at: string; reason: BlockReason; comment: string | null };
export type CalHours = { teacher_id: string; weekday: number; start: number; end: number };
export type CalData = { lessons: CalLesson[]; blocks: CalBlock[]; hours: CalHours[] };
export type Student = { id: string; name: string; phone: string | null; parent_phone: string | null };

const OFFSET = 5 * 3600_000; // Казахстан: GMT+5 круглый год
export const DAY = 1440;

/** ISO → локальная дата и минуты от полуночи */
export function toLocal(iso: string) {
  const d = new Date(new Date(iso).getTime() + OFFSET);
  return { date: d.toISOString().slice(0, 10), min: d.getUTCHours() * 60 + d.getUTCMinutes() };
}
/** Локальная дата и минуты → ISO */
export function toIso(date: string, min: number) {
  return new Date(new Date(`${date}T00:00:00+05:00`).getTime() + min * 60_000).toISOString();
}
/** Какой кусок отрезка попадает в этот локальный день, в минутах от полуночи */
export function clipToDay(startIso: string, endIso: string, date: string): { start: number; end: number } | null {
  const day0 = new Date(`${date}T00:00:00+05:00`).getTime();
  const s = Math.max(new Date(startIso).getTime(), day0);
  const e = Math.min(new Date(endIso).getTime(), day0 + DAY * 60_000);
  if (e <= s) return null;
  return { start: Math.round((s - day0) / 60_000), end: Math.round((e - day0) / 60_000) };
}
/** День недели 1 (пн) … 7 (вс) */
export function weekdayOf(date: string) {
  const [y, m, d] = date.split("-").map(Number);
  return ((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7) + 1;
}
export const hm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

/** Статус для показа: назначенный пробный урок — «Пробное» */
export const shownStatus = (l: Pick<CalLesson, "kind" | "status">) => (l.kind === "trial" && l.status === "scheduled" ? "trial" : l.status);

/** Рабочие часы преподавателя в этот день; null — выходной */
export function workRange(hours: CalHours[], teacherId: string, date: string, def: { start: number; end: number }) {
  const own = hours.filter((h) => h.teacher_id === teacherId);
  if (own.length === 0) return def;
  const h = own.find((x) => x.weekday === weekdayOf(date));
  return h ? { start: h.start, end: h.end } : null;
}

/** Пересекающиеся карточки ставим рядом: номер колонки и сколько колонок в группе */
export function layoutOverlaps<T extends { id: string; start: number; end: number }>(items: T[]) {
  const out = new Map<string, { col: number; cols: number }>();
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end);
  let group: T[] = [];
  let groupEnd = -1;
  const flush = () => {
    const ends: number[] = [];
    const place = new Map<string, number>();
    for (const it of group) {
      let c = ends.findIndex((e) => e <= it.start);
      if (c === -1) c = ends.length;
      ends[c] = it.end;
      place.set(it.id, c);
    }
    for (const it of group) out.set(it.id, { col: place.get(it.id)!, cols: ends.length });
    group = [];
  };
  for (const it of sorted) {
    if (group.length > 0 && it.start >= groupEnd) flush();
    group.push(it);
    groupEnd = Math.max(groupEnd, it.end);
  }
  if (group.length > 0) flush();
  return out;
}

const MONTHS_GEN = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
export const MONTHS_NOM = ["Январь", "Февраль", "Март", "Апрель", "Май", "Июнь", "Июль", "Август", "Сентябрь", "Октябрь", "Ноябрь", "Декабрь"];
const WEEKDAYS_FULL = ["понедельник", "вторник", "среда", "четверг", "пятница", "суббота", "воскресенье"];

/** «10 декабря, четверг» */
export function dayTitle(date: string) {
  const [, m, d] = date.split("-").map(Number);
  return `${d} ${MONTHS_GEN[m - 1]}, ${WEEKDAYS_FULL[weekdayOf(date) - 1]}`;
}
/** «7–13 декабря» / «28 декабря – 3 января» */
export function weekTitle(from: string, to: string) {
  const [, m1, d1] = from.split("-").map(Number);
  const [, m2, d2] = to.split("-").map(Number);
  return m1 === m2 ? `${d1}–${d2} ${MONTHS_GEN[m1 - 1]}` : `${d1} ${MONTHS_GEN[m1 - 1]} – ${d2} ${MONTHS_GEN[m2 - 1]}`;
}
export const shortDate = (date: string) => {
  const [, m, d] = date.split("-").map(Number);
  return `${d} ${MONTHS_GEN[m - 1]}`;
};

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

/** Понятный текст ошибки из базы */
export function classError(msg: string) {
  const taken = msg.match(/SLOT_TAKEN:([^|]*)\|(.*)/);
  if (taken) {
    const who = [taken[1], taken[2]].filter(Boolean).join(", ");
    return `У преподавателя на это время уже есть занятие${who ? `: ${who}` : ""}. Выберите другое время.`;
  }
  if (/SLOT_TAKEN/.test(msg)) return "У преподавателя на это время уже есть занятие. Выберите другое время.";
  if (/NO_RIGHTS|row-level security/i.test(msg)) return "Нет прав на это действие";
  if (/TOO_EARLY_DAY/.test(msg)) return "Отметить «Пришёл» или «Не пришёл» можно в день занятия или позже";
  if (/TOO_EARLY/.test(msg)) return "Итог пробного урока можно поставить после его начала";
  if (/LESSON_CANCELLED/.test(msg)) return "Занятие отменено — сначала верните его в расписание";
  if (/STUDENT_REQUIRED/.test(msg)) return "Выберите ученика";
  if (/SUBJECT_REQUIRED/.test(msg)) return "Выберите предмет";
  if (/BAD_TEACHER/.test(msg)) return "Этот сотрудник не преподаватель или отключён";
  if (/BAD_DURATION/.test(msg)) return "Длительность — от 15 минут до 8 часов";
  if (/BAD_REPEAT/.test(msg)) return "Дата окончания повтора должна быть не раньше первого занятия и не дальше года";
  if (/NAME_REQUIRED/.test(msg)) return "Укажите имя ученика";
  if (/TRIAL_KEEP/.test(msg)) return "Пробный урок нельзя удалить — его можно отменить";
  if (/Failed to fetch|NetworkError/i.test(msg)) return "Нет связи с сервером. Проверьте интернет и повторите.";
  return msg;
}
