// Документы сделки (КП, договор): подстановка данных в шаблон. Чистые функции, работают и на клиенте.

export const DOC_KINDS: Record<string, string> = { kp: "КП", contract: "Договор", other: "Документ" };

/** Что можно вставить в шаблон в двойных фигурных скобках */
export const PLACEHOLDERS: { key: string; label: string }[] = [
  { key: "клиент", label: "имя клиента" },
  { key: "телефон", label: "телефон клиента" },
  { key: "email", label: "e-mail клиента" },
  { key: "ребёнок", label: "имя ребёнка" },
  { key: "класс", label: "класс обучения" },
  { key: "город", label: "город" },
  { key: "продукт", label: "программа / продукт" },
  { key: "сумма", label: "бюджет сделки" },
  { key: "дата", label: "сегодняшняя дата" },
  { key: "менеджер", label: "ответственный менеджер" },
  { key: "номер", label: "номер документа" },
];

export const BLANK = "__________";

export function fillTemplate(body: string, values: Record<string, string>) {
  return body.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (_, raw: string) => {
    const key = raw.toLowerCase().replace(/ё/g, "е");
    const hit = Object.entries(values).find(([k]) => k.toLowerCase().replace(/ё/g, "е") === key);
    return hit && hit[1].trim() ? hit[1].trim() : BLANK;
  });
}

export function todayRu() {
  const d = new Date(Date.now() + 5 * 3600_000).toISOString().slice(0, 10);
  return `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;
}
