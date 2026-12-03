// Wazzup (WhatsApp). Ключ лежит в переменной окружения WAZZUP_API_KEY — подходит и обычный API-ключ, и Sidecar-ключ.
import "server-only";

const API = "https://api.wazzup24.com/v3";

export const wazzupReady = () => !!process.env.WAZZUP_API_KEY;

export type WzChannel = { channelId: string; transport: string; plainId: string; state: string; name?: string };

async function wz<T>(path: string, init?: RequestInit): Promise<{ ok: true; data: T } | { ok: false; status: number; code: string }> {
  try {
    const r = await fetch(`${API}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${process.env.WAZZUP_API_KEY}`, "Content-Type": "application/json", ...(init?.headers ?? {}) },
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
    const text = await r.text();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {}
    if (!r.ok) {
      const j = json as { error?: string | { code?: string }; code?: string } | null;
      const code = (typeof j?.error === "string" ? j.error : j?.error?.code) ?? j?.code ?? "";
      return { ok: false, status: r.status, code: String(code) };
    }
    return { ok: true, data: json as T };
  } catch (e) {
    return { ok: false, status: 0, code: e instanceof Error ? e.name : "network" };
  }
}

let channelsCache: { at: number; list: WzChannel[] } | null = null;

export async function getChannels(fresh = false) {
  if (!fresh && channelsCache && Date.now() - channelsCache.at < 5 * 60_000) return { ok: true as const, data: channelsCache.list };
  const r = await wz<WzChannel[]>("/channels");
  if (r.ok) channelsCache = { at: Date.now(), list: Array.isArray(r.data) ? r.data : [] };
  return r;
}

const isWhatsApp = (c: WzChannel) => c.transport === "whatsapp" || c.transport === "wapi";

/** Канал WhatsApp, с которого пишем клиентам */
export async function pickChannel(): Promise<WzChannel | null> {
  const r = await getChannels();
  if (!r.ok) return null;
  const wa = r.data.filter(isWhatsApp);
  const forced = process.env.WAZZUP_CHANNEL_ID;
  return (forced && wa.find((c) => c.channelId === forced)) || wa.find((c) => c.state === "active") || wa[0] || null;
}

export const SEND_ERRORS: Record<string, string> = {
  BAD_CONTACT: "Похоже, на этом номере нет WhatsApp",
  CHANNEL_NOT_FOUND: "Канал WhatsApp не найден в Wazzup",
  CHANNEL_BLOCKED: "Канал WhatsApp выключен в Wazzup",
  CHANNEL_NO_MONEY: "Канал WhatsApp не оплачен в Wazzup",
  BALANCE_IS_EMPTY: "Закончился баланс WhatsApp Business API в Wazzup",
  TOO_LONG_TEXT: "Слишком длинное сообщение",
  "24_HOURS_EXCEEDED": "Прошло больше 24 часов с последнего сообщения клиента — можно отправить только шаблон",
  INVALID_MESSAGE_DATA: "Wazzup не принял сообщение (проверьте номер)",
  REPEATED_CRM_MESSAGE_ID: "Сообщение уже отправлено",
};

export async function sendText(chatId: string, text: string) {
  const ch = await pickChannel();
  if (!ch) return { ok: false as const, error: "Нет подключённого канала WhatsApp в Wazzup" };
  const r = await wz<{ messageId: string }>("/message", {
    method: "POST",
    body: JSON.stringify({ channelId: ch.channelId, chatType: "whatsapp", chatId, text, crmMessageId: crypto.randomUUID() }),
  });
  if (!r.ok) return { ok: false as const, error: SEND_ERRORS[r.code] ?? `Wazzup: ошибка ${r.code || r.status}` };
  return { ok: true as const, messageId: r.data.messageId };
}

export async function setWebhook(uri: string) {
  return wz<unknown>("/webhooks", {
    method: "PATCH",
    body: JSON.stringify({
      webhooksUri: uri,
      subscriptions: { messagesAndStatuses: true, contactsAndDealsCreation: false, channelsUpdates: false, templateStatus: false },
    }),
  });
}

export async function getWebhook() {
  return wz<{ webhooksUri?: string | null }>("/webhooks");
}

export const CHANNEL_STATES: Record<string, string> = {
  active: "работает",
  init: "запускается",
  disabled: "выключен",
  phoneUnavailable: "нет связи с телефоном",
  qr: "нужно отсканировать QR-код",
  openElsewhere: "открыт в другом месте",
  notEnoughMoney: "не оплачен",
  foreignphone: "QR отсканирован другим номером",
  unauthorized: "не авторизован",
  waitForPassword: "ждёт пароль",
  onModeration: "на модерации",
  rejected: "отклонён",
};
