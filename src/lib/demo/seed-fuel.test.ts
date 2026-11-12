// Чистая часть засева топлива демо (seed-fuel.ts): раскладка литров месяца по заправкам,
// половины счёта, цены и станции. Ошибка здесь не падает в засеве — она даёт ЛИШНЮЮ находку
// аудита на витрине («долив на глазок», «больше бака») или расхождение месяца с ручной
// строкой. Находки на демо с 10.11 нужны (правило «ничего красного» снято владельцем), но
// ровно те, что заказаны: перерасход и заказные заправки (OVER_NORM_PLAN, PLANTED).
import { describe, expect, it } from "vitest";
import { splitStation } from "@/lib/fuel-audit/providers";
import {
  COMPANY_STATIONS,
  DEPOT_STATIONS,
  LITERS_MAX,
  LITERS_MIN,
  OVER_NORM_PLAN,
  PLANTED,
  contractNetPrice,
  demoCloseNotes,
  demoVerdict,
  halvesCovering,
  hash01,
  lastClosedHalf,
  lastDayOfMonth,
  monthFactor,
  monthlyKm,
  monthsBack,
  pickEvenly,
  pickStation,
  refuelCount,
  splitLiters,
} from "./seed-fuel";

describe("refuelCount", () => {
  it("около 48 л на заправку", () => {
    expect(refuelCount(28_800, 20)).toBe(6);
  });
  it("не меньше, чем влезает в бак, и не больше доступных дней", () => {
    expect(refuelCount(30_000, 20)).toBe(6);
    expect(refuelCount(30_000, 5)).toBe(5);
    expect(refuelCount(30_000, 4)).toBeNull();
  });
  it("литров меньше одной полноценной заправки — не раскладываем", () => {
    expect(refuelCount(2_000, 10)).toBeNull();
    expect(refuelCount(0, 10)).toBeNull();
  });
});

describe("splitLiters", () => {
  it.each([
    [28_843, 6],
    [30_112, 5],
    [2_500, 1],
    [6_800, 1],
    [21_999, 4],
  ])("%i сотых литра на %i заправок: сумма точная, каждая в 25–68 л", (total, n) => {
    for (const salt of ["a", "b", "c", "d"]) {
      const parts = splitLiters(total, n, (j) => hash01(salt, j) * 2 - 1);
      expect(parts).toHaveLength(n);
      expect(parts.reduce((a, b) => a + b, 0)).toBe(total);
      for (const p of parts) {
        expect(p).toBeGreaterThanOrEqual(LITERS_MIN);
        expect(p).toBeLessThanOrEqual(LITERS_MAX);
        expect(Number.isInteger(p)).toBe(true);
      }
    }
  });
  it("перекос у границы — ровная раскладка", () => {
    const parts = splitLiters(13_500, 2, () => 1);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(13_500);
    expect(Math.max(...parts)).toBeLessThanOrEqual(LITERS_MAX);
  });
});

describe("pickEvenly", () => {
  it("равномерно по списку и без повторов", () => {
    const days = Array.from({ length: 20 }, (_, i) => i);
    const picked = pickEvenly(days, 5);
    expect(picked).toEqual([2, 6, 10, 14, 18]);
    expect(new Set(picked).size).toBe(5);
  });
  it("просим больше, чем есть, — весь список", () => {
    expect(pickEvenly([1, 2], 5)).toEqual([1, 2]);
    expect(pickEvenly([], 3)).toEqual([]);
  });
});

describe("половины счёта", () => {
  it("накрывают период через год и февраль", () => {
    const halves = halvesCovering("2025-12-20", "2026-03-02");
    expect(halves[0]).toEqual({ from: "2025-12-16", to: "2025-12-31" });
    expect(halves).toContainEqual({ from: "2026-02-16", to: "2026-02-28" });
    expect(halves[halves.length - 1]).toEqual({ from: "2026-03-01", to: "2026-03-15" });
    for (let i = 1; i < halves.length; i++) expect(halves[i].from > halves[i - 1].to).toBe(true);
  });
  it("последняя закрытая — до текущей", () => {
    expect(lastClosedHalf("2026-10-04")).toEqual({ from: "2026-09-16", to: "2026-09-30" });
    expect(lastClosedHalf("2026-10-16")).toEqual({ from: "2026-10-01", to: "2026-10-15" });
    expect(lastClosedHalf("2026-01-01")).toEqual({ from: "2025-12-16", to: "2025-12-31" });
  });
  it("последний день месяца", () => {
    expect(lastDayOfMonth("2028-02-01")).toBe("2028-02-29");
    expect(lastDayOfMonth("2026-04-17")).toBe("2026-04-30");
  });
});

describe("договорная цена", () => {
  it("правдоподобна (1,38–1,52 €/л) и с четырьмя знаками на 30 половин", () => {
    for (let k = 0; k < 30; k++) {
      const p = contractNetPrice(k);
      expect(p).toBeGreaterThanOrEqual(1.38);
      expect(p).toBeLessThanOrEqual(1.52);
      expect(p.toFixed(4)).toBe(String(p).padEnd(6, "0"));
    }
  });
});

describe("станции", () => {
  it.each([...COMPANY_STATIONS, ...DEPOT_STATIONS])("$short_name — как разберёт импорт выписки", (s) => {
    const parts = splitStation(s.name_raw);
    expect({ address: s.address, postal_code: s.postal_code, city: s.city, is_partner: s.is_partner }).toEqual({
      address: parts.address,
      postal_code: parts.postalCode,
      city: parts.city,
      is_partner: parts.isPartner,
    });
  });
  it("веса в сумме 1, выбор покрывает все станции", () => {
    for (const list of [COMPANY_STATIONS, DEPOT_STATIONS]) {
      expect(list.reduce((a, s) => a + s.weight, 0)).toBeCloseTo(1, 6);
      expect(pickStation(list, 0)).toBe(list[0]);
      expect(pickStation(list, 0.999)).toBe(list[list.length - 1]);
    }
  });
});

describe("monthlyKm", () => {
  const pt = (day: string, odometer: number) => ({ odometer, recorded_at: `${day}T15:00:00.000Z` });
  const TZ = "Europe/Berlin";

  it("пробег — разность месячных точек соседних месяцев", () => {
    const km = monthlyKm([pt("2026-07-31", 10_000), pt("2026-08-31", 11_800), pt("2026-09-30", 13_500)], TZ, "2026-10-11");
    expect(km).toEqual([{ month: "2026-08", km: 1_800 }, { month: "2026-09", km: 1_700 }]);
  });

  it("месяц «сегодня» не считается — он идёт; нет точки на оба конца — нет месяца", () => {
    const km = monthlyKm([pt("2026-08-31", 11_800), pt("2026-09-30", 13_500), pt("2026-10-31", 15_000)], TZ, "2026-10-11");
    expect(km).toEqual([{ month: "2026-09", km: 1_700 }]);
  });

  it("не месячные точки (ручное показание, не последний день) игнорируются", () => {
    const manual = { odometer: 99_999, recorded_at: "2026-09-30T10:12:44.000Z" };
    const midMonth = pt("2026-09-15", 12_000);
    const km = monthlyKm([pt("2026-08-31", 11_800), midMonth, manual, pt("2026-09-30", 13_500)], TZ, "2026-10-11");
    expect(km).toEqual([{ month: "2026-09", km: 1_700 }]);
  });

  it("глубже года назад не берём; не растущий одометр пропускаем", () => {
    const old = monthlyKm([pt("2025-08-31", 1_000), pt("2025-09-30", 2_000)], TZ, "2026-10-11");
    expect(old).toEqual([]);
    expect(monthlyKm([pt("2026-08-31", 5_000), pt("2026-09-30", 5_000)], TZ, "2026-10-11")).toEqual([]);
  });

  it("через границу года", () => {
    const km = monthlyKm([pt("2025-12-31", 20_000), pt("2026-01-31", 21_500)], TZ, "2026-03-05");
    expect(km).toEqual([{ month: "2026-01", km: 1_500 }]);
  });
});

describe("перерасход машин демо (OVER_NORM_PLAN)", () => {
  const TODAY = "2026-11-10";

  it("monthsBack: 0 — идущий месяц, 1 — последний завершённый, через границу года", () => {
    expect(monthsBack("2026-11", TODAY)).toBe(0);
    expect(monthsBack("2026-10-01", TODAY)).toBe(1);
    expect(monthsBack("2025-12", TODAY)).toBe(11);
  });

  it("последний завершённый месяц у каждой машины плана выше допуска 15 % — реестр карт покажет «Mehrverbrauch»", () => {
    for (const plate of Object.keys(OVER_NORM_PLAN)) {
      for (const salt of ["a", "b", "c", "d", "e"]) {
        expect(monthFactor(plate, salt, "2026-10", TODAY)).toBeGreaterThan(1.17);
      }
    }
  });

  it("остальные месяцы плана и все прочие машины — ниже допуска, находок нормы они не дают", () => {
    for (const [plate, steps] of Object.entries(OVER_NORM_PLAN)) {
      for (const st of steps.filter((x) => x.back !== 1)) expect(st.to).toBeLessThan(1.11);
      expect(monthFactor(plate, "x", "2026-04", TODAY)).toBeLessThan(1);
    }
    for (const salt of ["a", "b", "c", "d", "e"]) {
      const f = monthFactor("B-DT 2001", salt, "2026-10", TODAY);
      expect(f).toBeGreaterThanOrEqual(0.9);
      expect(f).toBeLessThanOrEqual(0.98);
    }
  });

  it("детерминированно", () => {
    expect(monthFactor("B-DT 2003", "veh", "2026-10", TODAY)).toBe(monthFactor("B-DT 2003", "veh", "2026-10", TODAY));
  });
});

describe("заказные находки (PLANTED) и решения", () => {
  it("открытые — только в последнем завершённом и идущем месяце, закрытые — глубже", () => {
    for (const p of PLANTED) {
      if (p.exact) expect(p.back).toBeLessThanOrEqual(1);
      else expect(p.back).toBeGreaterThanOrEqual(2);
    }
  });

  it("каждое правило отвечает статусом приложения и непустой заметкой (жёсткая находка требует её)", () => {
    const statuses = new Set<string>();
    for (const rule of ["A1", "A4", "A5", "A6", "A7", "A11", "N", "K"]) {
      for (const n of [0, 1]) {
        const v = demoVerdict(rule, n);
        expect(["ok", "wrong_vehicle", "violation"]).toContain(v.status);
        expect(v.note.trim()).not.toBe("");
        statuses.add(v.status);
      }
    }
    expect(statuses).toEqual(new Set(["ok", "wrong_vehicle", "violation"]));
  });
});

describe("заметки аудитора к закрытым месяцам демо (demoCloseNotes)", () => {
  type Mini = Parameters<typeof demoCloseNotes>[0][number];
  const m = (month: string, violations: number, people: number, ok: number, halves: string[] = ["matches", "matches"]): Mini => ({
    month,
    counts: { violations, peopleWithViolations: people },
    outcome: { ok, wrongVehicle: 0, violation: violations, byRule: [] },
    data: { halves: halves.map((state, i) => ({ half: (i + 1) as 1 | 2, state: state as "matches" })) },
  });

  it("месяц с наибольшим числом нарушений — число и с кем говорили; ничья — ранний", () => {
    const notes = demoCloseNotes([m("2026-01", 1, 1, 0), m("2026-02", 2, 2, 1), m("2026-03", 2, 1, 0, ["matches", "accepted"])]);
    expect(notes.get("2026-02")).toBe("2 Verstöße bestätigt und mit den Fahrern besprochen.");
    // У 2026-03 столько же нарушений, но он позже — заметку о нарушениях не получает.
    expect(notes.has("2026-03")).toBe(false);
  });

  it("одно нарушение одного водителя — единственное число", () => {
    const notes = demoCloseNotes([m("2026-01", 1, 1, 0), m("2026-02", 0, 0, 0)]);
    expect(notes.get("2026-01")).toBe("1 Verstoß bestätigt und mit dem Fahrer besprochen.");
  });

  it("последний месяц без нарушений, но с проверенными находками — «geprüft, in Ordnung»", () => {
    const notes = demoCloseNotes([m("2026-01", 0, 0, 3), m("2026-02", 0, 0, 1), m("2026-03", 0, 0, 0)]);
    expect(notes.get("2026-02")).toBe("1 Auffälligkeit geprüft, in Ordnung – kein Verstoß.");
    expect(notes.has("2026-01")).toBe(false);
    const plural = demoCloseNotes([m("2026-01", 0, 0, 3)]);
    expect(plural.get("2026-01")).toBe("3 Auffälligkeiten geprüft, in Ordnung – kein Verstoß.");
  });

  it("последний закрытый месяц со сведёнными половинами — про счёт, если на нём ещё нет заметки", () => {
    const notes = demoCloseNotes([m("2026-01", 1, 1, 0), m("2026-02", 0, 0, 0)]);
    expect(notes.get("2026-02")).toBe("Hoyer-Rechnung für beide Monatshälften abgeglichen, keine Differenz.");
    const open = demoCloseNotes([m("2026-01", 1, 1, 0), m("2026-02", 0, 0, 0, ["matches", "accepted"])]);
    expect(open.has("2026-02")).toBe(false);
  });

  it("не больше трёх заметок, и у каждого месяца не больше одной; пусто — пусто", () => {
    const notes = demoCloseNotes([m("2026-01", 2, 1, 2), m("2026-02", 0, 0, 2), m("2026-03", 0, 0, 0), m("2026-04", 0, 0, 0)]);
    expect(notes.size).toBe(3);
    expect([...notes.keys()].sort()).toEqual(["2026-01", "2026-02", "2026-04"]);
    expect(demoCloseNotes([]).size).toBe(0);
  });
});
