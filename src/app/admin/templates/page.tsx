import { requireRole } from "@/lib/auth";
import { AppShell } from "@/components/app-shell";
import { createClient } from "@/lib/supabase/server";
import { TemplatesEditor, type Tpl } from "./templates-editor";

export default async function TemplatesPage() {
  const me = await requireRole("rop", "admin");
  const supabase = await createClient();
  const { data } = await supabase.from("crm_doc_templates").select("id,name,kind,body,is_active").order("sort").order("name");
  const list = ((data ?? []) as { id: string; name: string; kind: string; body: string; is_active: boolean }[]).map(
    (t): Tpl => ({ id: t.id, name: t.name, kind: t.kind, body: t.body, isActive: t.is_active }),
  );
  return (
    <AppShell user={me} wide>
      <div className="max-w-6xl mx-auto">
        <h1 className="text-lg font-semibold mb-1">Шаблоны документов</h1>
        <p className="text-sm text-gray-600 mb-4">
          КП, договор и другие документы. Из включённых шаблонов менеджер создаёт документ прямо в карточке сделки — данные клиента подставляются сами.
        </p>
        <TemplatesEditor key={list.map((t) => t.id).join()} list={list} />
      </div>
    </AppShell>
  );
}
