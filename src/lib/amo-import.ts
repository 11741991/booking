// Перенос из amoCRM: превращаем ответы amo API в записи нашей CRM. Чистые функции, работают в браузере.
import { normalizePhone } from "./phone";

export const AMO_ORIGIN = "https://ncfedukz.amocrm.ru";
/** SOARA — ГРАНТЫ, SOARA — сайт, Отдел продаж */
export const AMO_PIPELINES = [11346966, 11290918, 6648074];

const ts = (iso: string) => Date.parse(iso) / 1000;
/** Берём заявки, созданные с 1 января 2025 */
export const IMPORT_FROM = ts("2025-01-01T00:00:00+05:00");
/** …кроме 11-классников, оставивших заявку с сентября 2025 по май 2026 (они уже выпустились) */
const SKIP_FROM = ts("2025-09-01T00:00:00+05:00");
const SKIP_TO = ts("2026-06-01T00:00:00+05:00");

type CF = { field_id: number; field_name?: string; field_code?: string | null; field_type?: string; values: { value: unknown }[] };
export type AmoLead = {
  id: number;
  name: string | null;
  price: number | null;
  pipeline_id: number;
  status_id: number;
  created_at: number;
  updated_at: number;
  closed_at: number | null;
  custom_fields_values: CF[] | null;
  _embedded?: { contacts?: { id: number; is_main?: boolean }[]; loss_reason?: { name: string }[] | null };
};
export type AmoContact = { id: number; name: string | null; created_at: number; custom_fields_values: CF[] | null };
export type AmoNote = { id: number; entity_id: number; created_by: number; created_at: number; note_type: string; params?: { text?: string } };
export type AmoTask = { id: number; entity_id: number | null; text: string | null; complete_till: number; created_at: number };

const iso = (sec: number | null | undefined) => (sec ? new Date(sec * 1000).toISOString() : null);

function text(cf: CF): string {
  const isDate = cf.field_type === "date" || cf.field_type === "date_time" || cf.field_type === "birthday";
  return cf.values
    .map((v) => {
      if (v.value == null) return "";
      if (isDate && typeof v.value === "number") {
        const d = new Date(v.value * 1000 + 5 * 3600_000).toISOString();
        return `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}${cf.field_type === "date_time" ? ` ${d.slice(11, 16)}` : ""}`;
      }
      return String(v.value).trim();
    })
    .filter(Boolean)
    .join(", ")
    .slice(0, 1000);
}

// Поля amo → наши поля сделки
const DIRECT: Record<number, string> = {
  826277: "child_name",
  996625: "warmth",
  1016469: "qualification",
  982421: "applicant_from",
  1016763: "is_applicant",
  1017603: "is_applicant",
  1006751: "consult_lang",
  1016471: "client_info",
  826413: "lost_reason",
  1016467: "lost_comment",
  1025735: "hunter",
  1025737: "closer",
  960963: "amo_manager",
};
const GRADE_MANAGER = 826273; // «Класс обучение» — ставит менеджер
const GRADE_QUIZ = [1015787, 979829, 987391, 1025155, 1021977, 1023345]; // ответы из квизов
const CITY = [827347, 1007651, 979827, 1018757, 1020181, 1023295, 997417, 960701];
const PRODUCT = [1020111, 827343, 1015489, 979815];
const SOURCE: Record<string, string> = {
  utm_source: "utm_source",
  utm_medium: "utm_medium",
  utm_campaign: "utm_campaign",
  utm_content: "utm_content",
  utm_term: "utm_term",
  referrer: "referrer",
  utm_referrer: "referrer",
  formname: "form",
  referer: "page",
  "страница заявки": "page",
};
// служебное — не переносим
const SKIP = /^(n_\w+|formid|utm_id|fbclid|gclid|yclid|gclientid|role|from|openstat\w*|roistat\w*|_ym\w*|ym_\w*)$/i;
// номера документов не переносим: в CRM для продаж они не нужны
const SENSITIVE = /иин|удостоверени|паспорт|\biin\b|свидетельств/i;

export function normGrade(raw: string): string {
  const s = raw.trim();
  const m = s.match(/^(\d{1,2})(\s*класс)?$/i);
  if (m) return `${m[1]} класс`;
  if (/^(закончил(\(а\))?|выпускник)\s*школ/i.test(s)) return "Окончил школу";
  if (/^закончил(\(а\))?\s*колледж/i.test(s)) return "Окончил колледж";
  if (/^закончил(\(а\))?\s*(вуз|университет)/i.test(s)) return "Окончил ВУЗ";
  return s;
}

function gradeOf(byId: Map<number, string>, all: CF[]): string {
  const manager = byId.get(GRADE_MANAGER);
  if (manager) return normGrade(manager);
  for (const id of GRADE_QUIZ) {
    const v = byId.get(id);
    if (v) return normGrade(v);
  }
  const other = all.find((c) => /класс/i.test(c.field_name ?? "") && text(c));
  return other ? normGrade(text(other)) : "";
}

/** Правило отбора: заявки с 2025 года, без 11-классников сентября 2025 — мая 2026 */
export function shouldImport(lead: AmoLead): boolean {
  if (lead.created_at < IMPORT_FROM) return false;
  if (lead.created_at < SKIP_FROM || lead.created_at >= SKIP_TO) return true;
  const cfs = lead.custom_fields_values ?? [];
  const grade = gradeOf(new Map(cfs.map((c) => [c.field_id, text(c)])), cfs);
  return !/^11(\D|$)/.test(grade);
}

export function mapLead(lead: AmoLead) {
  const cfs = lead.custom_fields_values ?? [];
  const byId = new Map(cfs.map((c) => [c.field_id, text(c)]));
  const fields: Record<string, string> = {};
  const source: Record<string, string> = {};
  const used = new Set<number>([GRADE_MANAGER, ...GRADE_QUIZ]);

  const grade = gradeOf(byId, cfs);
  if (grade) fields.grade = grade;
  for (const id of CITY) {
    used.add(id);
    if (!fields.city && byId.get(id)) fields.city = byId.get(id)!;
  }
  for (const id of PRODUCT) {
    used.add(id);
    if (!fields.product && byId.get(id)) fields.product = byId.get(id)!;
  }
  for (const c of cfs) {
    const v = byId.get(c.field_id);
    if (!v || used.has(c.field_id)) continue;
    const name = (c.field_name ?? "").trim();
    const direct = DIRECT[c.field_id];
    if (direct) {
      if (!fields[direct]) fields[direct] = v;
      continue;
    }
    const src = SOURCE[name.toLowerCase()];
    if (src) {
      if (!source[src]) source[src] = v.slice(0, 500);
      continue;
    }
    if (!name || SKIP.test(name) || SENSITIVE.test(name) || c.field_type === "tracking_data") continue;
    fields[name.slice(0, 80)] = v.slice(0, 500);
  }
  const loss = lead._embedded?.loss_reason?.[0]?.name;
  if (loss && !fields.lost_reason) fields.lost_reason = loss;

  const contacts = lead._embedded?.contacts ?? [];
  const main = contacts.find((c) => c.is_main) ?? contacts[0];
  return {
    amo_id: lead.id,
    pipeline_amo: lead.pipeline_id,
    stage_amo: lead.status_id,
    title: (lead.name ?? "").trim(),
    // в бюджет иногда вбивали телефон — такие «суммы» не переносим
    budget: lead.price && lead.price > 0 && lead.price < 1e10 ? lead.price : 0,
    contact_amo: main?.id ?? null,
    hunter: fields.hunter ?? "",
    fields,
    source,
    created_at: iso(lead.created_at),
    updated_at: iso(lead.updated_at),
    closed_at: iso(lead.closed_at),
  };
}

export function mapContact(c: AmoContact) {
  const vals = (code: string) =>
    (c.custom_fields_values ?? [])
      .filter((f) => f.field_code === code)
      .flatMap((f) => f.values.map((v) => String(v.value ?? "").trim()))
      .filter(Boolean);
  const phones = [...new Set(vals("PHONE").map((p) => normalizePhone(p) ?? p.slice(0, 30)))];
  return {
    amo_id: c.id,
    name: (c.name ?? "").trim(),
    phone: phones[0] ?? "",
    phone2: phones[1] ?? "",
    email: vals("EMAIL")[0]?.slice(0, 200) ?? "",
    created_at: iso(c.created_at),
  };
}

export function mapNote(n: AmoNote, users: Map<number, string>) {
  return {
    amo_id: n.id,
    deal_amo: n.entity_id,
    body: (n.params?.text ?? "").trim(),
    author: users.get(n.created_by) ?? "",
    created_at: iso(n.created_at),
  };
}

export function mapTask(t: AmoTask) {
  return { amo_id: t.id, deal_amo: t.entity_id, title: (t.text ?? "").trim(), due_at: iso(t.complete_till), created_at: iso(t.created_at) };
}

export const idsQuery = (ids: number[]) => ids.map((id, i) => `filter[id][${i}]=${id}`).join("&");
export const entityQuery = (ids: number[]) => ids.map((id, i) => `filter[entity_id][${i}]=${id}`).join("&");
export function chunks<T>(arr: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}
