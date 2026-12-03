import { createClient } from "@supabase/supabase-js";

// Вебхук Wazzup: входящие сообщения WhatsApp и статусы доставки.
export async function POST(request: Request, ctx: RouteContext<"/api/wazzup/[secret]">) {
  const { secret } = await ctx.params;
  let body: { test?: boolean; messages?: unknown[]; statuses?: unknown[] } = {};
  try {
    body = await request.json();
  } catch {
    return Response.json({ ok: true });
  }
  // проверочный запрос при подключении вебхука
  if (body.test || (!body.messages?.length && !body.statuses?.length)) return Response.json({ ok: true });

  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await supabase.rpc("crm_wa_incoming", {
    p_secret: secret,
    p: { messages: body.messages ?? [], statuses: body.statuses ?? [] },
  });
  if (error) {
    console.error("crm_wa_incoming", error.message);
    return Response.json({ ok: false }, { status: /NO_RIGHTS/.test(error.message) ? 403 : 500 });
  }
  return Response.json({ ok: true });
}
