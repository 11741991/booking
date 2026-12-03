// Типы и чистые функции CRM — можно импортировать и на клиенте
export type Pipeline = { id: string; name: string; sort: number };
export type Stage = {
  id: string;
  pipeline_id: string;
  name: string;
  color: string;
  sort: number;
  kind: "open" | "won" | "lost";
  role: string | null;
};
export type CrmField = {
  key: string;
  label: string;
  type: "text" | "textarea" | "select" | "date" | "number";
  options: string[] | null;
};
export type StaffUser = { id: string; name: string; roles: string[] };

export const SOURCE_LABELS: Record<string, string> = {
  form: "Форма",
  page: "Страница заявки",
  referrer: "Referrer",
  utm_source: "utm_source",
  utm_medium: "utm_medium",
  utm_campaign: "utm_campaign",
  utm_content: "utm_content",
  utm_term: "utm_term",
};

/** Состояние задач сделки — как цветной индикатор в amo */
export type TaskState = "none" | "overdue" | "today" | "future";

export function taskState(dues: string[], now = new Date()): TaskState {
  if (!dues.length) return "none";
  const next = dues.map((d) => new Date(d).getTime()).sort((a, b) => a - b)[0];
  if (next < now.getTime()) return "overdue";
  const endOfDay = new Date(now.getTime() + 5 * 3600_000);
  endOfDay.setUTCHours(23, 59, 59, 999);
  return next <= endOfDay.getTime() - 5 * 3600_000 ? "today" : "future";
}

export function money(n: number | null | undefined) {
  return n ? `${Math.round(Number(n)).toLocaleString("ru-RU")} ₸` : "";
}
