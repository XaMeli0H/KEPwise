// src/lib/marktzugang/facts.ts — факты о фирме для условий пунктов трекеров. No I/O.
//
// Marktzugang не «остров» (ТЗ § 3.9): численность, кассы и парк берутся из
// карточек сотрудников и машин сводками `ma_headcount` / `ma_fleet` (210) —
// числа, не строки людей. Чего не хватает — `null`, и трекер покажет серым
// «не хватает данных», а не выдумает ответ.
import type { HealthInsurer, MaCompanyProfile, MaDirector } from "@/types/database";
import { isFiled, isLegalPerson, type EngineFacts } from "./trackers";

/** Строка `ma_headcount(company, date)`. */
export type HeadcountRow = {
  category: string;
  kep: boolean;
  insurer_code: string | null;
  private_insured: boolean;
  headcount: number;
};

/** Строка `ma_fleet(company, date)`. */
export type FleetRow = {
  weight_class: "heavy" | "light" | "unknown";
  used_for_kep: boolean;
  ownership: string | null;
  vehicles: number;
};

/** Кто не считается «сотрудником фирмы» для справок касс: GF и одолженные (Leiharbeit). */
const NOT_OWN_STAFF = new Set(["managing_director", "borrowed"]);

/** Касса, слитая с другой: после последнего дня справки идут от преемника. */
export function currentInsurer(code: string, insurers: ReadonlyMap<string, HealthInsurer>, today: string): string {
  let c = code;
  for (let i = 0; i < 5; i++) {
    const row = insurers.get(c);
    if (!row?.merged_into || !row.active_to || row.active_to >= today) return c;
    c = row.merged_into;
  }
  return c;
}

export function deriveFacts(args: {
  profile: MaCompanyProfile | null;
  headcount: HeadcountRow[];
  fleet: FleetRow[];
  directors: MaDirector[];
  gemeinden: string[];
  insurers: ReadonlyMap<string, HealthInsurer>;
  today: string;
}): EngineFacts {
  const { profile, headcount, fleet, today } = args;
  const ownStaff = headcount.filter((r) => !NOT_OWN_STAFF.has(r.category));
  const staffCount = ownStaff.reduce((n, r) => n + r.headcount, 0);

  // «Есть ли сотрудники» — ответ фирмы; не указан — по карточкам. Ноль в
  // карточках при «не указано» — пробел данных, а не «сотрудников нет» (П16).
  let hasEmployees: boolean | null;
  if (profile?.has_employees === "yes") hasEmployees = true;
  else if (profile?.has_employees === "no") hasEmployees = false;
  else hasEmployees = staffCount > 0 ? true : null;

  const insurerSet = new Set<string>();
  for (const r of ownStaff) {
    if (r.headcount <= 0) continue;
    // Minijobber'ы — справка Minijob-Zentrale, не их собственной кассы.
    if (r.category === "mini_job") {
      insurerSet.add("MINIJOB");
      continue;
    }
    if (r.private_insured || !r.insurer_code || r.insurer_code === "PKV") continue;
    insurerSet.add(currentInsurer(r.insurer_code, args.insurers, today));
  }

  // Машин в KEPwise нет вовсе — это пробел данных, а не «тяжёлых нет»: иначе
  // пункт лицензии GüKG/EU молча пропадал бы (как П16 для сотрудников, QA 29.09).
  const kepFleet = fleet.filter((r) => r.used_for_kep && r.vehicles > 0);
  const heavyVehicles =
    fleet.every((r) => r.vehicles <= 0)
      ? null
      : kepFleet.some((r) => r.weight_class === "heavy")
        ? true
        : kepFleet.some((r) => r.weight_class === "unknown")
          ? null
          : false;

  const status = profile?.bnetza_status ?? "unknown";
  return {
    hasEmployees,
    heavyVehicles,
    route: profile?.bnetza_route ?? "documents",
    legalPerson: isLegalPerson(profile?.legal_form_code ?? null),
    bnetzaFiled: isFiled(status),
    insurers: [...insurerSet].sort(),
    directors: args.directors
      .filter((d) => (!d.until || d.until >= today) && (!d.since || d.since <= today))
      .map((d) => ({ key: d.id, name: d.full_name })),
    gemeinden: [...new Set(args.gemeinden.map((g) => g.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "de")),
    clients: (profile?.clients ?? []).map((c) => c.trim().toUpperCase()).filter(Boolean),
  };
}
