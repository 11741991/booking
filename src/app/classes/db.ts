"use client";
import { createClient } from "@/lib/supabase/client";

let client: ReturnType<typeof createClient> | null = null;
/** Один клиент Supabase на вкладку: календарь читает и сохраняет без перезагрузки страницы */
export const db = () => (client ??= createClient());
