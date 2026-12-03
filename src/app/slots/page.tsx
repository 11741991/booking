import { requireRole } from "@/lib/auth";
import { AppShell } from "@/components/app-shell";
import { getGrid } from "@/lib/schedule";
import { SlotsView, type SlotSummary } from "./slots-view";
import { GRADES, QUALS, REASON_LABELS } from "@/lib/labels";
import { createClient } from "@/lib/supabase/server";

export default async function SlotsPage(props: PageProps<"/slots">) {
  const user = await requireRole("hunter", "rop", "admin");
  const sp = await props.searchParams;
  const dealId = typeof sp.deal === "string" && /^[0-9a-f-]{36}$/i.test(sp.deal) ? sp.deal : null;
  const [grid, deal] = await Promise.all([getGrid(), dealId ? loadDeal(dealId) : Promise.resolve(null)]);
  const total = grid.closers.length;

  const slots: Record<string, SlotSummary> = {};
  for (const [key, sl] of Object.entries(grid.slots)) {
    slots[key] = {
      start: sl.start,
      minutes: sl.minutes,
      past: sl.past,
      free: sl.past ? 0 : sl.cells.filter((c) => c.canBook).length,
      busy: sl.past
        ? []
        : sl.cells
            .filter((c) => c.bookingId || c.blockId)
            .map((c) =>
              c.bookingId
                ? {
                    text: `${c.closerName} — встреча · хантер ${c.bookingHunterName ?? "—"}`,
                    bookingId: c.bookingId,
                    mine: c.bookingHunterId === user.id,
                  }
                : {
                    text: `${c.closerName} — ${c.reason ? REASON_LABELS[c.reason] : "закрыто"}${c.comment ? ` (${c.comment})` : ""}`,
                    bookingId: null,
                    mine: false,
                  },
            ),
    };
  }

  return (
    <AppShell user={user}>
      <div className="flex items-baseline justify-between gap-2 mb-3">
        <h1 className="text-lg font-semibold">Свободные слоты</h1>
        <span className="text-xs text-gray-500">GMT+5 · клоузеров: {total}</span>
      </div>

      {total === 0 ? (
        <div className="card text-sm text-gray-600">
          Нет активных клоузеров. Админ может назначить роль «Клоузер» в разделе «Сотрудники».
        </div>
      ) : (
        <SlotsView
          days={grid.days}
          times={grid.times}
          slots={slots}
          total={total}
          meId={user.id}
          seeAll={user.roles.includes("rop") || user.roles.includes("admin")}
          canBook={user.roles.some((r) => r === "hunter" || r === "rop" || r === "admin")}
          officeAddress={grid.settings.office_address}
          tz={grid.settings.timezone}
          slotMinutes={grid.settings.slot_minutes}
          meetingMinutes={grid.settings.meeting_minutes}
          deal={deal}
        />
      )}
    </AppShell>
  );
}

/** Сделка, из карточки которой пришли записывать на встречу */
async function loadDeal(id: string) {
  const supabase = await createClient();
  const { data } = await supabase
    .from("crm_deals")
    .select("id,title,fields,contact:crm_contacts(name,phone)")
    .eq("id", id)
    .is("deleted_at", null)
    .maybeSingle();
  if (!data) return null;
  const contact = data.contact as unknown as { name: string; phone: string | null } | null;
  const fields = (data.fields ?? {}) as Record<string, string>;
  return {
    id: data.id as string,
    title: data.title as string,
    name: contact?.name ?? "",
    phone: contact?.phone ?? "",
    grade: GRADES.includes(fields.grade) ? fields.grade : "",
    qual: (QUALS as readonly string[]).includes(fields.warmth) ? fields.warmth : "",
  };
}
