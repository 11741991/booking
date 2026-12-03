import { createClient } from "@supabase/supabase-js";
import { normalizePhone } from "@/lib/phone";

// Приём заявок с сайтов (soara.asia, grant.soara.asia): заявка сразу становится сделкой в CRM.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};
const KNOWN = ["name", "phone", "email", "pipeline", "form", "page", "referrer", "grade", "city", "child_name", "comment",
  "applicant_from",
  "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];
const ALIASES: Record<string, string> = { class: "grade", klass: "grade", tel: "phone", telephone: "phone", fio: "name", url: "page", message: "comment" };

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: CORS });

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function POST(request: Request) {
  let raw: Record<string, unknown> = {};
  try {
    const type = request.headers.get("content-type") ?? "";
    if (type.includes("application/json")) raw = (await request.json()) as Record<string, unknown>;
    else raw = Object.fromEntries((await request.formData()).entries());
  } catch {
    return json({ ok: false, error: "bad_request" }, 400);
  }

  const p: Record<string, string> = {};
  const extra: string[] = [];
  for (const [k0, v0] of Object.entries(raw)) {
    if (v0 == null || typeof v0 === "object") continue;
    const v = String(v0).trim().slice(0, 2000);
    if (!v) continue;
    const k = ALIASES[k0.toLowerCase()] ?? k0.toLowerCase();
    if (KNOWN.includes(k)) p[k] ??= v;
    else if (extra.length < 30) extra.push(`${k0.slice(0, 80)}: ${v.slice(0, 300)}`);
  }
  const phone = normalizePhone(p.phone ?? "");
  if (!phone) return json({ ok: false, error: "bad_phone" }, 400);
  p.phone = phone;
  p.pipeline = p.pipeline === "grants" ? "grants" : "site";
  // «10» → «10 класс», чтобы совпадало со списком в карточке сделки
  if (p.grade && /^\d{1,2}$/.test(p.grade)) p.grade = `${p.grade} класс`;
  p.comment = [p.comment, ...extra].filter(Boolean).join("\n");

  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await supabase.rpc("crm_intake_lead", { p });
  if (error) {
    console.error("crm_intake_lead", error.message);
    return json({ ok: false, error: /TOO_MANY/.test(error.message) ? "busy" : "failed" }, 500);
  }
  return json({ ok: true, id: data });
}
