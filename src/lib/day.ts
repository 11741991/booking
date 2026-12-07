// «Мой день»: приоритеты, советы и слова на утро и вечер. Чистые функции.

export type DayDeal = {
  id: string;
  title: string;
  contactName: string;
  stage: string;
  stageRole: string | null;
  mine: boolean;
  createdAt: string;
  stageChangedAt: string;
  warmth: string;
  waUnread: number;
  /** сроки открытых задач */
  dues: string[];
};

export type Priority = { deal: DayDeal; score: number; reasons: string[] };

const DAY = 86_400_000;
const days = (ms: number) => Math.floor(ms / DAY);
const plural = (n: number, one: string, few: string, many: string) => {
  const a = n % 10,
    b = n % 100;
  return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many;
};
export const ru = { plural };

const hhmm = (iso: string) => new Date(new Date(iso).getTime() + 5 * 3600_000).toISOString().slice(11, 16);

/** Конец сегодняшнего дня по Алматы, в мс */
export function endOfToday(now: number) {
  const local = new Date(now + 5 * 3600_000);
  local.setUTCHours(23, 59, 59, 999);
  return local.getTime() - 5 * 3600_000;
}

export function rank(deals: DayDeal[], now: number): Priority[] {
  const eod = endOfToday(now);
  const out: Priority[] = [];
  for (const d of deals) {
    let score = 0;
    const reasons: string[] = [];
    const due = d.dues.map((x) => new Date(x).getTime()).sort((a, b) => a - b);
    const overdue = due.filter((t) => t < now);
    const today = due.filter((t) => t >= now && t <= eod);

    if (d.waUnread > 0) {
      score += 60;
      reasons.push("Клиент написал в WhatsApp и ждёт ответа");
    }
    if (overdue.length) {
      const late = days(now - overdue[0]);
      score += 50 + Math.min(10, late);
      reasons.push(late >= 1 ? `Задача просрочена на ${late} ${plural(late, "день", "дня", "дней")}` : "Задача просрочена");
    } else if (today.length) {
      score += 35;
      reasons.push(`Задача на сегодня в ${hhmm(new Date(today[0]).toISOString())}`);
    }
    if (d.stageRole === "new") {
      const age = days(now - new Date(d.createdAt).getTime());
      if (!d.mine) {
        score += 45;
        reasons.push(age < 1 ? "Новая заявка без менеджера — забери первым" : `Заявка без менеджера уже ${age} ${plural(age, "день", "дня", "дней")}`);
      } else {
        score += age < 1 ? 40 : 30;
        reasons.push(age < 1 ? "Новая заявка — позвони, пока клиент помнит" : `Новая заявка лежит ${age} ${plural(age, "день", "дня", "дней")}`);
      }
    }
    if (d.stageRole === "no_show" || d.stageRole === "rescheduled") {
      score += 15;
      reasons.push("Не дошёл до консультации — верни на встречу");
    }
    if (d.mine && !due.length) {
      score += 20;
      reasons.push("Нет следующего шага");
      const still = days(now - new Date(d.stageChangedAt).getTime());
      if (still >= 5) {
        score += 8;
        reasons.push(`Без движения ${still} ${plural(still, "день", "дня", "дней")}`);
      }
    }
    if (d.warmth === "A") score += 10;
    else if (d.warmth === "B") score += 5;
    if (score > 0 && reasons.length) out.push({ deal: d, score, reasons });
  }
  return out.sort((a, b) => b.score - a.score);
}

export type DayNumbers = {
  open: number;
  overdue: number;
  today: number;
  noTask: number;
  unread: number;
  freshNew: number;
  unassigned: number;
  meetings: number;
  hot: number;
};

export function tips(n: DayNumbers): string[] {
  const t: string[] = [];
  if (n.unread) t.push(`Начни с WhatsApp: ${n.unread} ${plural(n.unread, "клиент ждёт", "клиента ждут", "клиентов ждут")} ответа. Чем быстрее ответ, тем теплее разговор.`);
  if (n.freshNew + n.unassigned)
    t.push(`Новые заявки — в первую очередь: ${n.freshNew + n.unassigned} шт. Звонок в первые 15 минут дозванивается в разы чаще.`);
  if (n.overdue) t.push(`Закрой просроченное: ${n.overdue} ${plural(n.overdue, "задача", "задачи", "задач")}. Не можешь сделать — перенеси срок, чтобы список был честным.`);
  if (n.meetings) t.push(`Сегодня ${n.meetings} ${plural(n.meetings, "встреча", "встречи", "встреч")}. За час до каждой напомни клиенту — так приходят чаще.`);
  if (n.noTask >= 3) t.push(`У ${n.noTask} ${plural(n.noTask, "сделки", "сделок", "сделок")} нет следующего шага. Поставь задачу каждой: сделка без задачи тихо остывает.`);
  if (n.hot) t.push(`Тёплых сделок (A) — ${n.hot}. Дай им время до обеда, пока голова свежая.`);
  if (!t.length) t.push("Хвостов нет — редкий день. Потрать его на тех, кто «подумает»: один звонок сейчас возвращает половину таких сделок.");
  return t.slice(0, 4);
}

const MORNING = [
  "Каждый звонок сегодня — чей-то шанс учиться в Китае на гранте. Ты этот шанс и приносишь.",
  "Не нужно закрыть всех. Нужно сделать следующий шаг в каждой сделке — остальное сложится.",
  "Первый звонок самый тяжёлый. Сделай его сразу — дальше день пойдёт сам.",
  "Родители не покупают курс. Они покупают спокойствие за будущее ребёнка. Говори про это.",
  "Отказ — это не про тебя, это про время. Сегодня «нет», через месяц — «давайте».",
  "Сильный день складывается из маленьких дел, сделанных вовремя. Начни с верхней строки.",
  "Тот, кто перезвонил первым, обычно и получает клиента. Сегодня это ты.",
  "Спроси у клиента на один вопрос больше, чем обычно. Там обычно и лежит сделка.",
  "Темп важнее рывка. Ровно, по списку, без героизма — и к вечеру всё сделано.",
  "Один честный разговор стоит десяти заученных. Слушай — и тебе сами расскажут, что продавать.",
  "Вчерашние цифры остались во вчера. Сегодня чистый лист и полный список возможностей.",
  "Ты уже знаешь продукт лучше любого клиента. Осталось спокойно это показать.",
  "Хороший день в продажах начинается не с настроения, а с первого набранного номера.",
  "Сегодня кто-то из списка ждёт именно твоего звонка — просто ещё не знает об этом.",
];

const EVENING_GOOD = [
  "Хороший день. Это не везение — это твоя работа.",
  "Сегодня благодаря тебе чьё-то поступление сдвинулось с мёртвой точки. Это стоит уважения.",
  "Отличная работа. Закрывай ноутбук — завтра продолжишь с того же темпа.",
  "День прошёл не зря: цифры это показывают. Отдохни как следует.",
];
const EVENING_OK = [
  "Нормальный рабочий день. Не каждый день рекорд — важно, что ты в процессе.",
  "Сегодня воронка осталась живой благодаря тебе. Из такой работы потом и вырастают сделки.",
  "Ровный день. Завтра начни с верхней строки приоритетов — и будет ещё лучше.",
  "Не всё, что сделано сегодня, видно в цифрах. Разговоры дозревают — дай им время.",
];
const EVENING_LOW = [
  "Бывают тихие дни. Это не показатель тебя — это просто день. Завтра новый.",
  "Сегодня не пошло — так бывает у всех, кто работает с людьми. Выдохни, завтра начнём заново.",
  "Один слабый день ничего не решает. Решает то, что ты завтра снова откроешь список.",
  "Не грызи себя. Запиши одну вещь, которую завтра сделаешь первой, — и отпусти день.",
];

function pick(list: string[], seed: string) {
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return list[h % list.length];
}

export const morningWord = (userId: string, day: string) => pick(MORNING, userId + day);

export type DoneToday = { tasks: number; moved: number; notes: number; meetings: number; messages: number; won: number; lineSec: number };

export function eveningWord(userId: string, day: string, d: DoneToday) {
  const points = d.tasks + d.moved * 2 + d.meetings * 3 + d.won * 5 + Math.floor(d.messages / 3) + Math.floor(d.notes / 2);
  const list = points >= 12 ? EVENING_GOOD : points >= 4 ? EVENING_OK : EVENING_LOW;
  return pick(list, userId + day + "e");
}
