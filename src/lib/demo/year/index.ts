// src/lib/demo/year/index.ts — части «год работы» демо-фирмы и их порядок.
//
// Порядок важен там, где одна часть опирается на другую: акты и повреждения раньше
// мастерской (ремонт закрывает повреждение), инвентарь раньше чата (в чате выдают сканер).
import type { YearCtx, YearPartSummary } from "./context";
import { seedYearActs } from "./acts";
import { seedYearChat } from "./chat";
import { seedYearClaims } from "./claims";
import { seedYearIncidents } from "./incidents";
import { seedYearInsurance } from "./insurance";
import { seedYearInventory } from "./inventory";
import { seedYearMarktzugang } from "./marktzugang";
import { seedYearPeople } from "./people";
import { seedYearWorkshop } from "./workshop";

export const YEAR_PARTS: Record<string, (ctx: YearCtx) => Promise<YearPartSummary>> = {
  people: seedYearPeople,
  acts: seedYearActs,
  incidents: seedYearIncidents,
  claims: seedYearClaims,
  workshop: seedYearWorkshop,
  inventory: seedYearInventory,
  chat: seedYearChat,
  // Независимые разделы — в конце: Marktzugang читает уже готовых людей (документы водителей).
  marktzugang: seedYearMarktzugang,
  insurance: seedYearInsurance,
};

/** Все части по порядку; сбой одной не глушим — демо с дырой в разделе хуже вчерашнего. */
export async function seedDemoYear(ctx: YearCtx, only?: string[]): Promise<Record<string, YearPartSummary>> {
  const out: Record<string, YearPartSummary> = {};
  for (const [name, part] of Object.entries(YEAR_PARTS)) {
    if (only && !only.includes(name)) continue;
    out[name] = await part(ctx);
  }
  return out;
}
