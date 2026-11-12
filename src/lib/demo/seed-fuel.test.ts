// Чистая часть засева топлива демо (seed-fuel.ts): раскладка литров месяца по заправкам,
// половины счёта, цены и станции. Ошибка здесь не падает в засеве — она даёт ЛИШНЮЮ находку
// аудита на витрине («долив на глазок», «больше бака») или расхождение месяца с ручной
// строкой. Находки на демо с 10.11 нужны (правило «ничего красного» снято владельцем), но
// ровно те, что заказаны: перерасход и заказные заправки (OVER_NORM_PLAN, PLANTED).
import { describe, expect, it } from "vitest";
import { splitStation } from "@/lib/fuel-audit/providers";
import { addMonths, demoMonthPlan } from "@/lib/fuel-audit/seed-months";
import { holidaysBetween } from "@/lib/scheduling/holidays";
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
  plantMonths,
  refuelCount,
  splitLiters,
  demoStoryNotes,
  storyWarnings,
  STORY_OVER_NORM_PLATE,
  STORY_OVERSPEND_PLATE,
} from "./seed-fuel";
import { demoStoryRoles, storyRoleBack } from "./summary-story";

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

  it("остальные месяцы плана (кроме back 2 у Крафтера 2003) и все прочие машины — ниже допуска", () => {
    for (const [plate, steps] of Object.entries(OVER_NORM_PLAN)) {
      // Исключения: последний завершённый месяц (реестр карт) и у Крафтера 2003 — последний
      // закрытый (итог месяца показывает «Перерасход, оценка», раунд 2 от 12.11).
      // И у Крафтера 2008 — месяц роли «только перерасход» (заказ 12.11).
      const story = (x: { back: number }) => (plate === "B-DT 2003" && x.back === 2) || (plate === STORY_OVERSPEND_PLATE && x.back === storyRoleBack("overspend"));
      for (const st of steps.filter((x) => x.back !== 1 && !story(x))) expect(st.to).toBeLessThan(1.11);
      expect(monthFactor(plate, "x", "2026-02", TODAY)).toBeLessThan(1);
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
      if (p.back <= 1) expect(p.exact, `${p.plate} ${p.kind}`).toBe(true);
      // Прибиты к закрытому месяцу только строки истории итога (раунд 3 и заказ 12.11): повторы ночью, «две подряд», воскресенье.
      else if (p.exact) expect([`${p.plate} ${p.kind}`]).toEqual(expect.arrayContaining([expect.stringMatching(/^(B-DT 2010 night|B-DT 2005 double|B-DT 2004 night|B-DT 2009 sunday)$/)]));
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
  const m = (
    month: string, violations: number, people: number, ok: number,
    halves: string[] = ["matches", "matches"], streaks: number[] = Array.from({ length: people }, () => 1),
  ): Mini => ({
    month,
    counts: { violations, peopleWithViolations: people },
    outcome: { ok, wrongVehicle: 0, violation: violations, byRule: [] },
    data: { halves: halves.map((state, i) => ({ half: (i + 1) as 1 | 2, state: state as "matches" })) },
    people: streaks.map((streak) => ({ streak, kind: "person" as const })),
  });

  it("последние три месяца с нарушениями говорят о повторе: 1, 2, 3 месяца подряд", () => {
    const notes = demoCloseNotes([
      m("2026-06", 0, 0, 2),
      m("2026-07", 1, 1, 0, undefined, [1]),
      m("2026-08", 1, 1, 1, undefined, [2]),
      m("2026-09", 3, 2, 2, undefined, [3, 1]),
    ]);
    expect(notes.get("2026-07")).toBe("1 Verstoß bestätigt und mit dem Fahrer besprochen.");
    expect(notes.get("2026-08")).toBe("1 Verstoß; derselbe Fahrer im zweiten Monat in Folge – schriftlich ermahnt.");
    expect(notes.get("2026-09")).toBe("3 Verstöße bei 2 Personen; derselbe Fahrer 3 Monate in Folge – Personalgespräch angesetzt.");
    // Ранние месяцы без заметки: «год почти чистый», заметки — о том, что показывает итог.
    expect(notes.has("2026-06")).toBe(false);
    expect(notes.size).toBe(3);
    // Второй человек последнего месяца — перерасход машины: заправок и денег у его блока нет
    // (0 €), поэтому заметка про деньги людей молчит (раунд 3, п. 5).
    for (const note of notes.values()) expect(note).not.toMatch(/€|EUR|Euro|Kosten|Betrag/);
  });

  it("нарушение старше трёх последних месяцев заметку о нарушениях не получает", () => {
    const notes = demoCloseNotes([m("2026-05", 2, 2, 0), m("2026-06", 0, 0, 0), m("2026-07", 1, 1, 0), m("2026-08", 0, 0, 0)]);
    expect([...notes.keys()]).toEqual(["2026-07"]);
    expect(notes.get("2026-07")).toBe("1 Verstoß bestätigt und mit dem Fahrer besprochen.");
  });

  it("без нарушений в последних трёх — прежний выбор: худший месяц, спокойный месяц, счёт", () => {
    const notes = demoCloseNotes([m("2026-01", 2, 2, 0), m("2026-02", 0, 0, 1), m("2026-03", 0, 0, 0), m("2026-04", 0, 0, 0), m("2026-05", 0, 0, 0)]);
    expect(notes.get("2026-01")).toBe("2 Verstöße bei 2 Personen bestätigt und mit den Fahrern besprochen.");
    expect(notes.get("2026-02")).toBe("1 Auffälligkeit geprüft, in Ordnung – kein Verstoß.");
    expect(notes.get("2026-05")).toBe("Hoyer-Rechnung für beide Monatshälften abgeglichen, keine Differenz.");
    const open = demoCloseNotes([m("2026-01", 0, 0, 3), m("2026-02", 0, 0, 0, ["matches", "accepted"])]);
    expect([...open.entries()]).toEqual([["2026-01", "3 Auffälligkeiten geprüft, in Ordnung – kein Verstoß."]]);
  });

  it("пусто — пусто", () => {
    expect(demoCloseNotes([]).size).toBe(0);
  });
});

describe("история итога месяца в демо (раунд 2)", () => {
  it("ночные заправки одной машины — в трёх закрытых месяцах подряд", () => {
    const night = PLANTED.filter((p) => p.kind === "night" && p.plate === "B-DT 2010").map((p) => [p.plate, p.back]);
    expect(night).toEqual([["B-DT 2010", 4], ["B-DT 2010", 3], ["B-DT 2010", 2]]);
  });
  it("история всех месяцев (заказ 12.11): заправки и перерасход лежат в месяцах своих ролей", () => {
    const back = (plate: string, kind: string) => PLANTED.filter((p) => p.plate === plate && p.kind === kind && p.exact).map((p) => p.back);
    // Повторщик 1-2-3 — роли streak1…streak3; второй водитель — otherStreak1/2; воскресенье — accepted.
    expect(back("B-DT 2010", "night")).toEqual([storyRoleBack("streak1"), storyRoleBack("streak2"), storyRoleBack("streak3")]);
    expect(back("B-DT 2004", "night")).toEqual([storyRoleBack("otherStreak1"), storyRoleBack("otherStreak2")]);
    expect(back("B-DT 2009", "sunday")).toEqual([storyRoleBack("accepted")]);
    // Праздничная заправка тянется к старым месяцам и не прибита к ролям с находками.
    const holiday = PLANTED.find((p) => p.kind === "holiday")!;
    expect(holiday.exact).toBeFalsy();
    expect(holiday.back).toBeGreaterThan(storyRoleBack("otherStreak1"));
    // Перерасход «только перерасход»: Крафтер 2008 выше допуска ровно в месяце роли overspend.
    const over = (m: number) => OVER_NORM_PLAN[STORY_OVERSPEND_PLATE].find((s) => s.back === m);
    expect(over(storyRoleBack("overspend"))?.from).toBeGreaterThan(1.17);
    expect(STORY_OVERSPEND_PLATE).not.toBe(STORY_OVER_NORM_PLATE);
  });
  it("Крафтер 2003 выше допуска и в последнем закрытом месяце (back 2)", () => {
    for (const salt of ["a", "b", "c", "d", "e"]) {
      expect(monthFactor("B-DT 2003", salt, "2026-09", "2026-11-10")).toBeGreaterThan(1.17);
    }
  });
});

describe("история итога держится в любой день сброса (раунд 3, 366 дат подряд)", () => {
  // Год с 29 февраля, обоими переходами на летнее/зимнее время (28.03 и 31.10.2027), концами и
  // первыми числами всех месяцев: 2027-03-01 … 2028-02-29.
  const dates: string[] = [];
  for (let t = Date.UTC(2027, 2, 1); dates.length < 366; t += 86_400_000) dates.push(new Date(t).toISOString().slice(0, 10));
  const nights = PLANTED.filter((p) => p.kind === "night" && p.plate === "B-DT 2010");
  const double = PLANTED.find((p) => p.kind === "double" && p.plate === "B-DT 2005")!;
  const holidays = holidaysBetween(2026, 2028, "BE");

  it("диапазон: 366 дат, с 29.02 и днями перехода времени", () => {
    expect(dates).toHaveLength(366);
    expect(dates).toEqual(expect.arrayContaining(["2028-02-29", "2027-03-28", "2027-10-31", "2027-12-31", "2028-01-01"]));
  });

  it("ночные заправки повторщика — ровно в трёх последних закрытых месяцах, каждая в своём, без запасного месяца", () => {
    const broken: string[] = [];
    for (const today of dates) {
      // Цели литров у машины — год месяцев до идущего (как `monthlyKm`) и сам идущий.
      const months = Array.from({ length: 14 }, (_, k) => addMonths(today.slice(0, 7), -k));
      const closed = demoMonthPlan(today, months.slice(1)).closed;
      const placed = nights.map((p) => plantMonths(p, months, today));
      const landed = placed.map((list) => list[0]);
      const ok = placed.every((list) => list.length === 1)
        && new Set(landed).size === 3
        && [...landed].sort().join() === closed.slice(-3).join()
        && plantMonths(double, months, today).join() === closed[closed.length - 2];
      if (!ok) broken.push(`${today}: ${placed.map((l) => l.join("|")).join(" / ")} vs ${closed.slice(-3).join(",")}`);
    }
    expect(broken.slice(0, 5)).toEqual([]);
    expect(broken).toHaveLength(0);
  });

  it("перерасход Крафтера 2003 выше допуска среди закрытых месяцев — только в последнем закрытом", () => {
    for (const today of dates) {
      const months = Array.from({ length: 13 }, (_, k) => addMonths(today.slice(0, 7), -(k + 1)));
      const closed = demoMonthPlan(today, months).closed;
      const over = closed.filter((m) => monthFactor("B-DT 2003", "veh", m, today) > 1.15);
      expect(over, today).toEqual([closed[closed.length - 1]]);
    }
  });

  it("в прибитом месяце всегда есть дни для ночной заправки: будни, не праздник Берлина, не последний день", () => {
    let fewest = 99;
    for (const today of dates) {
      for (const p of nights) {
        const m = addMonths(today.slice(0, 7), -p.back);
        const last = lastDayOfMonth(`${m}-01`);
        let days = 0;
        for (let t = Date.parse(`${m}-01T00:00:00Z`); new Date(t).toISOString().slice(0, 10) <= last; t += 86_400_000) {
          const d = new Date(t).toISOString().slice(0, 10);
          const wd = new Date(t).getUTCDay();
          if (wd === 0 || wd === 6 || holidays.has(d) || d === last) continue;
          days++;
        }
        fewest = Math.min(fewest, days);
      }
    }
    // Отпуск или акт выбивают дни, но не три недели будней разом.
    expect(fewest).toBeGreaterThanOrEqual(15);
  });
});

describe("предупреждения об истории итога (раунд 4)", () => {
  const night = (month: string, landed: boolean, driver: string | null = "emp-1") =>
    ({ plate: "B-DT 2010", kind: "night" as const, month, landed, driver: landed ? driver : null });

  it("всё легло, один водитель, перерасход у другого — тишина", () => {
    expect(storyWarnings({ pinned: [night("2026-07", true), night("2026-08", true), night("2026-09", true)], overNormDriver: "emp-2" })).toEqual([]);
  });

  it("прибитая строка без подходящего дня — строка с машиной и месяцем, а не молчание", () => {
    const w = storyWarnings({ pinned: [night("2026-07", true), night("2026-08", false), night("2026-09", true)], overNormDriver: "emp-2" });
    expect(w).toEqual(["demo fuel story: B-DT 2010 night not planted in 2026-08 (no fitting day)"]);
  });

  it("ночные заправки у разных людей — повтор порвётся, сказано", () => {
    const w = storyWarnings({ pinned: [night("2026-07", true, "emp-1"), night("2026-08", true, "emp-3"), night("2026-09", true, "emp-1")], overNormDriver: "emp-2" });
    expect(w).toEqual(["demo fuel story: night fills of B-DT 2010 resolve to 2 different people — the repeat streak breaks"]);
  });

  it("водитель перерасхода — тот же повторщик: второго человека не будет, сказано", () => {
    const w = storyWarnings({ pinned: [night("2026-07", true), night("2026-08", true), night("2026-09", true)], overNormDriver: "emp-1" });
    expect(w).toEqual(["demo fuel story: the over-norm driver is the repeat driver — the latest month shows one person, not two"]);
  });

  it("второй повторщик: другой человек — тишина, тот же человек — сказано", () => {
    const other = (month: string, driver: string) => ({ plate: "B-DT 2004", kind: "night" as const, month, landed: true, driver });
    const main = [night("2026-07", true), night("2026-08", true), night("2026-09", true)];
    expect(storyWarnings({ pinned: [other("2025-12", "emp-5"), other("2026-01", "emp-5"), ...main], overNormDriver: "emp-2" })).toEqual([]);
    expect(storyWarnings({ pinned: [other("2025-12", "emp-1"), other("2026-01", "emp-1"), ...main], overNormDriver: "emp-2" }))
      .toEqual(["demo fuel story: the second repeat driver is the same person as the first — the other streak is not a different driver"]);
    // Порядок машин в журнале не важен: повторщик — у кого ночь позже.
    expect(storyWarnings({ pinned: [...main, other("2025-12", "emp-5"), other("2026-01", "emp-5")], overNormDriver: "emp-1" }))
      .toEqual(["demo fuel story: the over-norm driver is the repeat driver — the latest month shows one person, not two"]);
  });

  it("машина перерасхода истории — та, что выше допуска в последнем закрытом месяце", () => {
    expect(STORY_OVER_NORM_PLATE).toBe("B-DT 2003");
    expect(monthFactor(STORY_OVER_NORM_PLATE, "veh", "2026-09", "2026-11-10")).toBeGreaterThan(1.17);
  });

  it("«derselbe Fahrer» — про того, у кого серия, и только если это человек", () => {
    const base = {
      month: "2026-09",
      counts: { violations: 2, peopleWithViolations: 2 },
      outcome: { ok: 0, wrongVehicle: 0, violation: 2, byRule: [] },
      data: { halves: [] },
    };
    const person = demoCloseNotes([{ ...base, people: [{ streak: 1, kind: "person" }, { streak: 3, kind: "person" }] }]);
    expect(person.get("2026-09")).toBe("2 Verstöße bei 2 Personen; derselbe Fahrer 3 Monate in Folge – Personalgespräch angesetzt.");
    // Серия у карты вне реестра — «тот же водитель» сказать нельзя.
    const card = demoCloseNotes([{ ...base, people: [{ streak: 3, kind: "card" }, { streak: 1, kind: "person" }] }]);
    expect(card.get("2026-09")).toBe("2 Verstöße bei 2 Personen bestätigt und mit den Fahrern besprochen.");
  });
});

describe("заметки по ролям истории (заказ 12.11)", () => {
  const snap = (month: string, violations: number, ok: number, streaks: number[] = []) => ({
    month,
    counts: { violations, peopleWithViolations: streaks.length },
    outcome: { ok, wrongVehicle: 0, violation: violations, byRule: [] },
    data: { halves: [{ half: 1 as const, state: "matches" as const }, { half: 2 as const, state: "matches" as const }] },
    people: streaks.map((streak) => ({ streak, kind: "person" as const })),
  });
  // Девять закрытых месяцев 2026-01…2026-09 по ролям: otherStreak1 … streak3.
  const closed = ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09"];
  const summaries = [
    snap("2026-01", 1, 0, [1]), snap("2026-02", 1, 0, [2]), snap("2026-03", 0, 0), snap("2026-04", 1, 0, [1]),
    snap("2026-05", 0, 1), snap("2026-06", 0, 0), snap("2026-07", 1, 0, [1]), snap("2026-08", 1, 0, [2]), snap("2026-09", 2, 0, [3, 1]),
  ];
  const notes = demoStoryNotes(closed, summaries);

  it("чистый месяц — заметка «без замечаний»; принятая находка; перерасход; второй водитель; счёт", () => {
    expect(notes.get("2026-06")).toBe("Keine Auffälligkeiten – Monat ohne Befund abgeschlossen.");
    expect(notes.get("2026-05")).toBe("1 Auffälligkeit geprüft, in Ordnung – kein Verstoß.");
    expect(notes.get("2026-04")).toMatch(/^Mehrverbrauch/);
    expect(notes.get("2026-02")).toBe("1 Verstoß; derselbe Fahrer im zweiten Monat in Folge – schriftlich ermahnt.");
    expect(notes.get("2026-01")).toMatch(/Differenz von 2,10 €/);
  });
  it("«собран позже» заметки не получает, три последних — прежние", () => {
    expect(notes.has("2026-03")).toBe(false);
    expect(notes.get("2026-09")).toMatch(/3 Monate in Folge/);
    expect(notes.get("2026-07")).toBe("1 Verstoß bestätigt und mit dem Fahrer besprochen.");
  });
  it("роль без снимка — без заметки", () => {
    expect(demoStoryNotes(closed, summaries.filter((x) => x.month !== "2026-06")).has("2026-06")).toBe(false);
  });
});

describe("история месяцев сходится с календарём (366 дат подряд)", () => {
  const dates: string[] = [];
  for (let t = Date.UTC(2027, 2, 1); dates.length < 366; t += 86_400_000) dates.push(new Date(t).toISOString().slice(0, 10));
  const holidays = holidaysBetween(2026, 2028, "BE");

  it("последний закрытый месяц — всегда 2 назад: роли и прибитые заправки ложатся на одни и те же месяцы", () => {
    for (const today of dates) {
      // Целый год счетов до последнего завершённого месяца, как у демо с годом истории.
      const months = Array.from({ length: 13 }, (_, k) => addMonths(today.slice(0, 7), -(k + 1)));
      const closed = demoMonthPlan(today, months).closed;
      expect(closed[closed.length - 1], today).toBe(addMonths(today.slice(0, 7), -2));
      const roles = demoStoryRoles(closed);
      for (const [month, role] of roles) {
        expect(monthsBack(month, today), `${today} ${role}`).toBe(storyRoleBack(role));
      }
      expect(roles.size, today).toBe(9);
    }
  });

  it("в прибитых месяцах новых ролей есть дни для заправки: воскресенье и ночь второго водителя", () => {
    let fewestNights = 99;
    for (const today of dates) {
      for (const p of PLANTED.filter((x) => x.exact && x.back >= 2 && (x.plate === "B-DT 2004" || x.kind === "sunday"))) {
        const m = addMonths(today.slice(0, 7), -p.back);
        const last = lastDayOfMonth(`${m}-01`);
        let days = 0;
        for (let t = Date.parse(`${m}-01T00:00:00Z`); new Date(t).toISOString().slice(0, 10) <= last; t += 86_400_000) {
          const d = new Date(t).toISOString().slice(0, 10);
          const wd = new Date(t).getUTCDay();
          if (p.kind === "sunday" ? wd === 0 : !(wd === 0 || wd === 6 || holidays.has(d) || d === last)) days++;
        }
        if (p.kind === "night") fewestNights = Math.min(fewestNights, days);
        else expect(days, `${today} sunday`).toBeGreaterThanOrEqual(4);
      }
    }
    expect(fewestNights).toBeGreaterThanOrEqual(15);
  });

  it("перерасход Крафтера 2008 выше допуска в закрытых месяцах — только в месяце роли overspend", () => {
    for (const today of dates) {
      const months = Array.from({ length: 13 }, (_, k) => addMonths(today.slice(0, 7), -(k + 1)));
      const closed = demoMonthPlan(today, months).closed;
      const over = closed.filter((m) => monthFactor(STORY_OVERSPEND_PLATE, "veh", m, today) > 1.15);
      // Последний закрытый месяц у 2008 выше допуска не бывает (там перерасход у Крафтера 2003).
      expect(over, today).toEqual([addMonths(today.slice(0, 7), -storyRoleBack("overspend"))]);
    }
  });
});
