import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSales } from "@/lib/auth";
import { AppShell } from "@/components/app-shell";
import { createClient } from "@/lib/supabase/server";
import { DocEditor } from "./doc-editor";

export default async function DocPage(props: PageProps<"/crm/docs/[id]">) {
  const me = await requireSales();
  const { id } = await props.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const { data: doc } = await supabase.from("crm_docs").select("id,number,deal_id,kind,title,body,created_by,updated_at").eq("id", id).maybeSingle();
  if (!doc) notFound();
  const isManager = me.roles.includes("rop") || me.roles.includes("admin");

  return (
    <AppShell user={me} wide>
      <div className="max-w-6xl mx-auto">
        <Link href={`/crm/deals/${doc.deal_id}`} className="no-print text-sm text-gray-500 hover:text-gray-800">
          ← к сделке
        </Link>
        <DocEditor
          key={doc.updated_at}
          id={doc.id}
          dealId={doc.deal_id}
          number={doc.number}
          title={doc.title}
          body={doc.body}
          canDelete={isManager || doc.created_by === me.id}
        />
      </div>
    </AppShell>
  );
}
