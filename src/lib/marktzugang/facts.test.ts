import { describe, expect, it } from "vitest";
import type { HealthInsurer, MaCompanyProfile, MaDirector } from "@/types/database";
import { deriveFacts, PGR_NOT_VIA_INSURER, type FleetRow, type HeadcountRow } from "./facts";

const INSURERS = new Map<string, HealthInsurer>([
  ["TK", { code: "TK", name: "TK", kind: "ersatzkasse", aliases: [], active_to: null, merged_into: null }],
  ["IKK_GESUND_PLUS", { code: "IKK_GESUND_PLUS", name: "IKK gesund plus", kind: "ikk", aliases: [], active_to: null, merged_into: null }],
  ["IKK_BB", { code: "IKK_BB", name: "IKK BB", kind: "ikk", aliases: [], active_to: "2026-09-30", merged_into: "IKK_GESUND_PLUS" }],
]);

const hc = (category: string, insurer_code: string | null, headcount = 1, private_insured = false): HeadcountRow => ({
  category,
  kep: true,
  insurer_code,
  private_insured,
  headcount,
});
const fleet = (weight_class: FleetRow["weight_class"], vehicles = 1, used_for_kep = true): FleetRow => ({
  weight_class,
  used_for_kep,
  ownership: null,
  vehicles,
});

function facts(over: Partial<Parameters<typeof deriveFacts>[0]> = {}) {
  return deriveFacts({
    profile: null,
    headcount: [],
    fleet: [],
    directors: [],
    gemeinden: [],
    insurers: INSURERS,
    today: "2026-09-28",
    ...over,
  });
}

describe("deriveFacts", () => {
  it("пустая фирма: «есть ли сотрудники» и тяжёлые машины не выдумываются", () => {
    const f = facts();
    expect(f.hasEmployees).toBeNull();
    // Машин в KEPwise нет — пробел данных, а не «тяжёлых нет» (QA 29.09).
    expect(f.heavyVehicles).toBeNull();
    expect(f.route).toBe("documents");
    expect(f.legalPerson).toBeNull();
    expect(f.bnetzaFiled).toBe(false);
  });

  it("ответ фирмы важнее карточек; без ответа — по карточкам", () => {
    expect(facts({ headcount: [hc("full_time", "TK")] }).hasEmployees).toBe(true);
    expect(
      facts({ profile: { has_employees: "no" } as MaCompanyProfile, headcount: [hc("full_time", "TK")] }).hasEmployees,
    ).toBe(false);
  });

  it("кассы: Minijobber → Minijob-Zentrale, частные и одолженные — без справки", () => {
    const f = facts({
      headcount: [hc("full_time", "TK", 3), hc("mini_job", "TK", 2), hc("part_time", null, 1, true), hc("borrowed", "TK")],
    });
    expect(f.insurers).toEqual(["MINIJOB", "TK"]);
  });

  it("слитая касса после последнего дня — справка от преемника", () => {
    expect(facts({ headcount: [hc("full_time", "IKK_BB")], today: "2026-09-30" }).insurers).toEqual(["IKK_BB"]);
    expect(facts({ headcount: [hc("full_time", "IKK_BB")], today: "2026-10-01" }).insurers).toEqual(["IKK_GESUND_PLUS"]);
  });

  it("GF без трудового договора не делает фирму «с сотрудниками»", () => {
    expect(facts({ headcount: [hc("managing_director", "TK")] }).hasEmployees).toBeNull();
  });

  it("машины: тяжёлая на KEP — да; масса неизвестна — не знаем; не на KEP — не считается", () => {
    expect(facts({ fleet: [fleet("heavy")] }).heavyVehicles).toBe(true);
    expect(facts({ fleet: [fleet("light"), fleet("unknown")] }).heavyVehicles).toBeNull();
    expect(facts({ fleet: [fleet("heavy", 1, false), fleet("light")] }).heavyVehicles).toBe(false);
  });

  it("GF: ушедшие не ждут документов; общины — без пустых и повторов", () => {
    const directors = [
      { id: "a", full_name: "A", until: null },
      { id: "b", full_name: "B", until: "2026-01-31" },
    ] as MaDirector[];
    const f = facts({ directors, gemeinden: ["Dortmund", " ", "Dortmund ", "Berlin"] });
    expect(f.directors.map((d) => d.key)).toEqual(["a"]);
    const future = facts({ directors: [{ id: "c", full_name: "C", since: "2027-01-01", until: null }] as MaDirector[] });
    expect(future.directors).toEqual([]);
    expect(f.gemeinden).toEqual(["Berlin", "Dortmund"]);
  });

  it("заказчики — в верхнем регистре, по ним включается список GLS", () => {
    expect(facts({ profile: { clients: [" gls ", "DPD"] } as MaCompanyProfile }).clients).toEqual(["GLS", "DPD"]);
  });
});

describe("пробел «без кассы» в SQL — то же правило, что paysViaInsurer (QA 29.09, J2)", () => {
  it("список PGR «не через кассу» в миграции 210 совпадает с кодом", async () => {
    const { readFileSync, readdirSync } = await import("node:fs");
    const dir = "supabase/migrations";
    const file = readdirSync(dir).find((f) => f.includes("_210_"))!;
    const sql = readFileSync(`${dir}/${file}`, "utf8");
    const m = /then personengruppe not in \(([^)]*)\)/.exec(sql);
    expect(m).not.toBeNull();
    const codes = m![1].split(",").map((x) => x.trim().replace(/'/g, "")).sort();
    expect(codes).toEqual([...PGR_NOT_VIA_INSURER].sort());
  });
});
