import { describe, expect, it } from "vitest";
import {
  buildHeadcount,
  countOn,
  monthEnd,
  parseHeadcountYears,
  type HeadcountCounts,
  type HeadcountEmployee,
} from "./model";

const emp = (over: Partial<HeadcountEmployee>): HeadcountEmployee => ({
  employment_type: "full_time",
  job_role: "driver",
  employed_since: "2024-01-01",
  employed_until: null,
  archived_on: null,
  internship_started_on: null,
  job_role_since: null,
  ...over,
});

function reconciles(c: HeadcountCounts) {
  expect(c.fullTime).toBe(c.kepFull + c.interns + c.officeFull + c.managingDirector);
  expect(c.partTime).toBe(c.kepPart + c.officePart + c.miniJob);
  expect(c.total).toBe(c.fullTime + c.partTime);
}

const mixed: HeadcountEmployee[] = [
  emp({}),
  emp({ job_role: "foreman" }),
  emp({ job_role: "dispatcher" }),
  emp({ employment_type: "part_time" }),
  emp({ employment_type: "part_time", job_role: "office" }),
  emp({ employment_type: "mini_job", job_role: "driver" }),
  emp({ employment_type: "managing_director", job_role: "management" }),
  emp({ employment_type: "unknown", job_role: "mechanic" }),
  emp({ employment_type: "temporary" }),
  emp({ employed_since: null, internship_started_on: "2024-02-01", employment_type: "part_time" }),
  emp({ employed_since: "2024-03-10", employed_until: "2024-06-15" }),
  emp({ archived_on: "2024-05-20" }),
];

describe("численность по месяцам", () => {
  it("суммы сходятся в каждом месяце и в среднем", () => {
    const r = buildHeadcount(mixed, 2024, 2024, "2024-12-31");
    for (const c of r.years[0].months) if (c && c !== "x") reconciles(c);
    // Среднее — тоже сумма долей, но округление до 2 знаков может дать ±0,01.
    const a = r.years[0].average!;
    expect(Math.abs(a.total - (a.fullTime + a.partTime))).toBeLessThan(0.02);
  });

  it("категории: KEP только водитель и бригадир, диспетчер — Büro, unknown — Vollzeit", () => {
    const c = countOn(mixed.slice(0, 9), "2024-01-31");
    expect(c.kepFull).toBe(3); // водитель, бригадир, temporary-водитель
    expect(c.officeFull).toBe(2); // диспетчер, механик с unknown
    expect(c.kepPart).toBe(1);
    expect(c.officePart).toBe(1);
    expect(c.miniJob).toBe(1);
    expect(c.managingDirector).toBe(1);
    expect(c.total).toBe(9);
  });

  it("стажёр с видом part_time — Praktikanten, то есть Vollzeit", () => {
    const c = countOn([emp({ employed_since: null, internship_started_on: "2024-01-05", employment_type: "part_time" })], "2024-01-31");
    expect(c.interns).toBe(1);
    expect(c.kepPart).toBe(0);
    expect(c.fullTime).toBe(1);
    expect(c.partTime).toBe(0);
  });

  it("стажёр становится сотрудником: до контракта — Praktikanten, после — по виду", () => {
    const e = emp({ internship_started_on: "2024-01-10", employed_since: "2024-03-01", employment_type: "part_time" });
    const r = buildHeadcount([e], 2024, 2024, "2024-04-15");
    const [jan, feb, mar] = r.years[0].months as HeadcountCounts[];
    expect(jan.interns).toBe(1);
    expect(feb.interns).toBe(1);
    expect(mar.interns).toBe(0);
    expect(mar.kepPart).toBe(1);
  });

  it("архив посреди месяца — на конец месяца уже не считается", () => {
    const r = buildHeadcount([emp({ employed_since: "2024-01-01", archived_on: "2024-03-15" })], 2024, 2024, "2024-12-31");
    const m = r.years[0].months as HeadcountCounts[];
    expect(m[1].total).toBe(1);
    expect(m[2].total).toBe(0);
  });

  it("employed_until в последний день месяца — ещё считается, в предпоследний — нет", () => {
    const last = buildHeadcount([emp({ employed_until: "2024-04-30" })], 2024, 2024, "2024-12-31");
    expect((last.years[0].months[3] as HeadcountCounts).total).toBe(1);
    expect((last.years[0].months[4] as HeadcountCounts).total).toBe(0);
    const before = buildHeadcount([emp({ employed_until: "2024-04-29" })], 2024, 2024, "2024-12-31");
    expect((before.years[0].months[3] as HeadcountCounts).total).toBe(0);
  });

  it("employed_until важнее даты архива (coalesce как в ma_headcount)", () => {
    const r = buildHeadcount([emp({ employed_until: "2024-06-30", archived_on: "2024-03-01" })], 2024, 2024, "2024-12-31");
    expect((r.years[0].months[4] as HeadcountCounts).total).toBe(1);
  });

  it("месяцы до первого приёма фирмы — «x», месяц приёма уже считается", () => {
    const r = buildHeadcount([emp({ employed_since: "2023-05-17" })], 2023, 2024, "2024-12-31");
    expect(r.years[0].months.slice(0, 4)).toEqual(["x", "x", "x", "x"]);
    expect((r.years[0].months[4] as HeadcountCounts).total).toBe(1);
    // Среднее 2023 — только по заполненным месяцам (май…декабрь), «x» не тянет вниз.
    expect(r.years[0].average!.total).toBe(1);
  });

  it("будущие месяцы — пусто, текущий — на сегодня", () => {
    const people = [emp({ employed_since: "2024-01-01" }), emp({ employed_since: "2024-10-20" })];
    const r = buildHeadcount(people, 2024, 2024, "2024-10-03");
    const months = r.years[0].months;
    expect(months.slice(10)).toEqual([null, null]);
    // Октябрь — на 03.10: второй ещё не пришёл, хотя к 31.10 придёт.
    expect((months[9] as HeadcountCounts).total).toBe(1);
    // Среднее — по десяти заполненным месяцам.
    expect(r.years[0].average!.total).toBe(1);
  });

  it("среднее — два знака", () => {
    const r = buildHeadcount([emp({ employed_since: "2024-01-01" }), emp({ employed_since: "2024-12-01" })], 2024, 2024, "2024-12-31");
    expect(r.years[0].average!.total).toBe(1.08);
  });

  it("пустая фирма — все месяцы «x», empty, без среднего", () => {
    const r = buildHeadcount([], 2024, 2024, "2024-06-10");
    expect(r.empty).toBe(true);
    expect(r.years[0].months.slice(0, 6)).toEqual(["x", "x", "x", "x", "x", "x"]);
    expect(r.years[0].months.slice(6)).toEqual([null, null, null, null, null, null]);
    expect(r.years[0].average).toBeNull();
  });

  it("примечания: без даты, импорт с водителем по умолчанию, unknown, Geschäftsführung без GF, смена должности", () => {
    const r = buildHeadcount(
      [
        emp({ employed_since: null }),
        emp({ employed_since: null, archived_on: "2020-01-01" }), // ушёл до периода — не считаем
        emp({ imported_default_role: true }),
        emp({ employment_type: "unknown" }),
        emp({ job_role: "management", employment_type: "full_time" }),
        emp({ job_role: "dispatcher", job_role_since: "2024-08-01" }),
        emp({ job_role_since: "2024-01-01" }), // день приёма — не смена
        emp({ employed_since: "2019-01-01", employed_until: "2019-12-31", employment_type: "unknown" }), // вне периода
      ],
      2024,
      2024,
      "2024-12-31",
    );
    expect(r.notes).toEqual({
      noStartDate: 1,
      importedDefaultDriver: 1,
      unknownType: 1,
      managementWithoutGf: 1,
      positionChanges: 1,
    });
  });

  it("monthEnd учитывает високосный февраль", () => {
    expect(monthEnd(2024, 2)).toBe("2024-02-29");
    expect(monthEnd(2025, 2)).toBe("2025-02-28");
    expect(monthEnd(2025, 12)).toBe("2025-12-31");
  });

  it("годы из адреса: по умолчанию текущий, перестановка, потолок 15 лет, не в будущее", () => {
    expect(parseHeadcountYears(null, null, "2026-10-03")).toEqual({ from: 2026, to: 2026 });
    expect(parseHeadcountYears("2026", "2023", "2026-10-03")).toEqual({ from: 2023, to: 2026 });
    expect(parseHeadcountYears("2000", "2026", "2026-10-03")).toEqual({ from: 2012, to: 2026 });
    expect(parseHeadcountYears("2023", "2030", "2026-10-03")).toEqual({ from: 2023, to: 2026 });
    expect(parseHeadcountYears("abc", "2025", "2026-10-03")).toEqual({ from: 2025, to: 2025 });
  });
});
