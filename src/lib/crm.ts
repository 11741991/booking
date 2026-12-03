import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import type { CrmField, Pipeline, Stage, StaffUser } from "./crm-shared";

export * from "./crm-shared";

/** Воронки, этапы, поля и сотрудники — справочники CRM (один запрос на рендер) */
export const getCrmMeta = cache(async function getCrmMeta() {
  const supabase = await createClient();
  const [p, s, f, u] = await Promise.all([
    supabase.from("crm_pipelines").select("id,name,sort").eq("is_archived", false).order("sort"),
    supabase.from("crm_stages").select("id,pipeline_id,name,color,sort,kind,role").order("sort"),
    supabase.from("crm_fields").select("key,label,type,options").eq("is_active", true).order("sort"),
    supabase.from("users").select("id,name,roles").eq("is_active", true).order("name"),
  ]);
  return {
    pipelines: (p.data ?? []) as Pipeline[],
    stages: (s.data ?? []) as Stage[],
    fields: (f.data ?? []) as CrmField[],
    users: (u.data ?? []) as StaffUser[],
  };
});
