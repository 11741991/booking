// ИИ-помощник (Claude). Ключ лежит в переменной окружения ANTHROPIC_API_KEY; без него всё, что с ИИ, просто выключено.
import "server-only";

export const aiReady = () => !!process.env.ANTHROPIC_API_KEY;

/** Что ИИ должен знать о компании, чтобы советовать по делу */
export const COMPANY_BRIEF = `Ты — помощник отдела продаж Soara (Казахстан).
Soara готовит школьников к CSCA — экзамену для поступления в вузы Китая — и сопровождает до зачисления.
Факты, которых нужно держаться:
- обучение только онлайн (про офлайн не упоминать);
- 100+ вузов-партнёров в Китае;
- грант покрывает 100% стоимости обучения, проживание в общежитии примерно 200–300 тыс. тенге в год;
- подготовка длится 1 или 2 года, лучше начинать с 10 класса;
- клиенты — родители школьников 9–11 классов и сами школьники; решение обычно принимает родитель;
- первый шаг для клиента — бесплатная консультация.
Правила: не выдумывай цены, сроки, названия вузов и условия, которых нет в данных; если данных не хватает — так и скажи и предложи, что уточнить у клиента.
Пиши по-русски, коротко, по-человечески, без канцелярита и без воды. Без markdown-разметки, кроме простых списков через дефис.`;

export async function askClaude(input: { system: string; user: string; maxTokens?: number }): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  if (!aiReady()) return { ok: false, error: "ИИ ещё не подключён" };
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": process.env.ANTHROPIC_API_KEY!,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: process.env.AI_MODEL || "claude-sonnet-5-5",
        max_tokens: input.maxTokens ?? 900,
        system: input.system,
        messages: [{ role: "user", content: input.user }],
      }),
      signal: AbortSignal.timeout(50_000),
      cache: "no-store",
    });
    const j = (await r.json().catch(() => null)) as { content?: { type: string; text?: string }[]; error?: { type?: string; message?: string } } | null;
    if (!r.ok) {
      const t = j?.error?.type ?? "";
      if (r.status === 401) return { ok: false, error: "ИИ не принял ключ — проверьте, что он вставлен целиком" };
      if (r.status === 429 || t === "rate_limit_error") return { ok: false, error: "ИИ сейчас перегружен, попробуйте через минуту" };
      if (/credit|billing/i.test(j?.error?.message ?? "")) return { ok: false, error: "На счёте ИИ закончились деньги" };
      return { ok: false, error: `ИИ не ответил (ошибка ${r.status})` };
    }
    const text = (j?.content ?? [])
      .filter((c) => c.type === "text")
      .map((c) => c.text ?? "")
      .join("")
      .trim();
    return text ? { ok: true, text } : { ok: false, error: "ИИ вернул пустой ответ" };
  } catch (e) {
    return { ok: false, error: e instanceof Error && e.name === "TimeoutError" ? "ИИ отвечает слишком долго, попробуйте ещё раз" : "Не удалось связаться с ИИ" };
  }
}
