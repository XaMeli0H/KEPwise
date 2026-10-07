// src/lib/reminders/company-link-query.ts — чтение для напоминания о связке фирм.
//
// Строка нужна только собственнику головной фирмы: подтверждает связку он один.
// Остальным чтение не делается вовсе (колокольчик спрашивает раз в минуту).
// Связки читает клиент СЕССИИ (RLS отдаёт стороны, где человек собственник или
// админ); сервисный — только за названиями фирм по id из этих связок: RLS
// организаций не показывает собственнику соседнюю фирму (как в actions/company-links).
// Сбой чтения не роняет ленту: строка про связку не стоит потерянного колокольчика.
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { companyLinkReminders } from "./company-link-block";
import type { Reminder } from "./query";

type Row = {
  id: string;
  company_a: string;
  company_b: string;
  a_confirmed_at: string | null;
  b_confirmed_at: string | null;
};

export async function pendingCompanyLinkReminders(input: {
  companyId: string;
  isOwner: boolean;
  canWrite: boolean;
}): Promise<Reminder[]> {
  if (!input.isOwner) return [];
  try {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("company_links")
      .select("id, company_a, company_b, a_confirmed_at, b_confirmed_at")
      .eq("status", "proposed")
      .or(`company_a.eq.${input.companyId},company_b.eq.${input.companyId}`)
      .order("proposed_at", { ascending: false })
      .limit(50);
    if (error) throw error;
    const mine = ((data ?? []) as Row[]).map((r) => {
      const isA = r.company_a === input.companyId;
      return { id: r.id, otherId: isA ? r.company_b : r.company_a, myConfirmedAt: isA ? r.a_confirmed_at : r.b_confirmed_at };
    });
    const waiting = mine.filter((l) => l.myConfirmedAt == null);
    if (waiting.length === 0) return [];
    const { data: orgs } = await createAdminClient()
      .from("organizations")
      .select("id, name")
      .in("id", waiting.map((l) => l.otherId));
    const names = new Map(((orgs ?? []) as { id: string; name: string }[]).map((o) => [o.id, o.name]));
    return companyLinkReminders({
      isOwner: true,
      canWrite: input.canWrite,
      links: waiting.map((l) => ({
        id: l.id,
        status: "proposed" as const,
        otherCompany: { id: l.otherId, name: names.get(l.otherId) ?? "" },
        myConfirmedAt: l.myConfirmedAt,
      })),
    });
  } catch (e) {
    console.error("company_links (напоминание о связке):", e instanceof Error ? e.message : e);
    return [];
  }
}
