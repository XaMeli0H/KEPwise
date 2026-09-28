// src/components/marktzugang/data-gaps.tsx — «Для Marktzugang не хватает данных»
// (ТЗ § 3.9.6, R-E14). Серым, не красным: это пробел в карточках, а не нарушение.
// Числа — из сводки `ma_data_gaps` (210): роль Marktzugang не видит карточек людей.
import Link from "next/link";
import { AppIcon } from "@/components/ui/app-icon";
import { tFormat, t, type Locale } from "@/lib/i18n/messages";
import type { MaState } from "@/lib/marktzugang/query";
import type { GapLinks } from "@/lib/marktzugang/page-context";

type Area = keyof GapLinks | "profile";

const GAP: Record<string, { key: string; href: string; area: Area }> = {
  employees_no_type: { key: "maGapEmployeesNoType", href: "/employees", area: "employees" },
  employees_no_start: { key: "maGapEmployeesNoStart", href: "/employees", area: "employees" },
  employees_no_insurer: { key: "maGapEmployeesNoInsurer", href: "/employees", area: "employees" },
  vehicles_no_weight: { key: "maGapVehiclesNoWeight", href: "/fleet", area: "fleet" },
  vehicles_no_since: { key: "maGapVehiclesNoSince", href: "/fleet", area: "fleet" },
  sites_no_gemeinde: { key: "maGapSitesNoGemeinde", href: "/settings/depots", area: "depots" },
};

/** Кто исправит, если у зрителя нет права на раздел. */
export const FIXED_BY_KEY: Record<keyof GapLinks, string> = {
  employees: "maFixedByHr",
  fleet: "maFixedByFleet",
  depots: "maFixedByAdmin",
};

export function dataGapLines(state: Pick<MaState, "gaps" | "profile" | "directors" | "facts" | "fleet">) {
  const lines: { key: string; count: number; href: string; area: Area }[] = [];
  for (const g of state.gaps) {
    const def = GAP[g.gap];
    if (def) lines.push({ key: def.key, count: g.n, href: def.href, area: def.area });
  }
  // Данные фирмы — поля профиля, от которых зависят пункты списков.
  const profile = { href: "/marktzugang/profile", area: "profile" as const, count: 1 };
  if (!state.profile?.legal_form_code) lines.push({ key: "maGapLegalForm", ...profile });
  if (state.facts.hasEmployees === null) lines.push({ key: "maGapHasEmployees", ...profile });
  if (state.facts.directors.length === 0) lines.push({ key: "maGapDirectors", ...profile });
  // Машин в KEPwise нет вовсе — лицензия GüKG/EU не определится (QA 29.09).
  if (state.fleet.every((r) => r.vehicles <= 0)) lines.push({ key: "maGapNoVehicles", count: 1, href: "/fleet", area: "fleet" });
  return lines;
}

export function DataGaps({ state, locale, links }: { state: MaState; locale: Locale; links: GapLinks }) {
  const lines = dataGapLines(state);
  if (lines.length === 0) return null;
  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <p className="text-sm font-semibold">{t(locale, "maGapsTitle")}</p>
      <p className="text-xs text-muted-foreground">{t(locale, "maGapsHint")}</p>
      <ul className="mt-2 divide-y divide-border">
        {lines.map((l) => {
          const text = tFormat(locale, l.key, { count: l.count });
          const canGo = l.area === "profile" || links[l.area];
          return (
            <li key={l.key}>
              {canGo ? (
                <Link prefetch={false} href={l.href} className="flex items-center gap-3 py-2.5 text-sm hover:underline">
                  <span aria-hidden className="size-2.5 shrink-0 rounded-full bg-muted-foreground/40" />
                  <span className="min-w-0 flex-1">{text}</span>
                  <AppIcon name="chevron" className="size-4 shrink-0 -rotate-90 text-muted-foreground" />
                </Link>
              ) : (
                <p className="flex items-center gap-3 py-2.5 text-sm">
                  <span aria-hidden className="size-2.5 shrink-0 rounded-full bg-muted-foreground/40" />
                  <span className="min-w-0 flex-1">
                    {text}
                    <span className="block text-xs text-muted-foreground">{t(locale, FIXED_BY_KEY[l.area as keyof GapLinks])}</span>
                  </span>
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
