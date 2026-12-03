import { requireRole } from "@/lib/auth";
import { AppShell } from "@/components/app-shell";
import { ImportView } from "./import-view";

export default async function ImportPage() {
  const me = await requireRole("admin");
  return (
    <AppShell user={me}>
      <h1 className="text-lg font-semibold mb-1">Перенос из amoCRM</h1>
      <p className="text-sm text-gray-600 mb-4">
        Сделки, контакты, примечания и открытые задачи. Берём заявки с 2025 года, кроме 11-классников с сентября 2025 по
        май 2026. Повторный запуск безопасен: уже перенесённое не дублируется.
      </p>
      <ImportView />
    </AppShell>
  );
}
