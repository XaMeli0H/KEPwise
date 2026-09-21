import { describe, it, expect } from "vitest";
import { bucketOf, coverageMap, dueWithin } from "./coverage";
import type { BriefingEmployee, CoverageCandidate } from "./rules";
import type { BriefingCategory } from "@/types/database";

const today = "2026-09-20";

const employee = (over: Partial<BriefingEmployee> = {}): BriefingEmployee => ({
  id: "e1",
  job_role: "driver",
  is_active: true,
  birth_date: null,
  employed_since: "2020-01-01",
  internship_started_on: null,
  employed_until: null,
  archived_at: null,
  ...over,
});

const signed = (
  employee_id: string,
  category: BriefingCategory,
  briefing_date: string,
  over: Partial<CoverageCandidate> = {},
): CoverageCandidate => ({
  employee_id,
  category,
  briefing_date,
  cycle_months: 12,
  participant_status: "signed",
  briefing_status: "closed",
  ...over,
});

/** Все четыре обязательные темы одним днём — «у человека всё подписано». */
const allFour = (employee_id: string, date: string): CoverageCandidate[] => [
  signed(employee_id, "gesamtunterweisung", date),
  signed(employee_id, "datenschutz", date),
  signed(employee_id, "gleichbehandlung", date),
  signed(employee_id, "ausweispflicht", date),
];

const cell = (map: ReturnType<typeof coverageMap>, employeeId: string, category: BriefingCategory) =>
  map.rows.find((r) => r.employeeId === employeeId)!.cells.find((c) => c.category === category)!;

describe("coverageMap", () => {
  it("фирма без сотрудников — ни строк, ни цифр, а не нули по несуществующим людям", () => {
    const map = coverageMap([], [], today);
    expect(map.rows).toEqual([]);
    // Колонки остаются (они от справочника тем, а не от штата), но пусты.
    expect(map.totals.map((t) => t.category)).toEqual([
      "gesamtunterweisung",
      "datenschutz",
      "gleichbehandlung",
      "ausweispflicht",
    ]);
    expect(map.totals.every((t) => t.ok + t.due_soon + t.overdue + t.never === 0)).toBe(true);
  });

  it("у кого всё подписано — четыре зелёные клетки, дата последней и срок только у годовой", () => {
    const map = coverageMap([employee()], allFour("e1", "2026-06-01"), today);
    const row = map.rows[0];
    expect(row.cells.map((c) => c.status)).toEqual(["ok", "ok", "ok", "ok"]);
    expect(row.worst).toBe("ok");
    expect(cell(map, "e1", "gesamtunterweisung").lastOn).toBe("2026-06-01");
    // Годовая тема истекает через год; разовая срока не имеет вовсе — подписал
    // при приёме, и повтора закон не требует.
    expect(cell(map, "e1", "gesamtunterweisung").nextDueOn).toBe("2027-06-01");
    expect(cell(map, "e1", "ausweispflicht").nextDueOn).toBeNull();
    expect(map.totals.every((t) => t.ok === 1)).toBe(true);
  });

  it("ни разу не инструктированный — четыре «никогда», без выдуманного срока", () => {
    const map = coverageMap([employee()], [], today);
    const row = map.rows[0];
    expect(row.cells.map((c) => c.status)).toEqual(["never", "never", "never", "never"]);
    expect(row.cells.every((c) => c.lastOn === null && c.nextDueOn === null)).toBe(true);
    expect(row.worst).toBe("never");
    expect(map.totals.every((t) => t.never === 1)).toBe(true);
  });

  it("действие по клетке: годовую проводят, разовые оформляют при приёме", () => {
    const map = coverageMap([employee()], [], today);
    expect(cell(map, "e1", "gesamtunterweisung").action).toBe("run");
    expect(cell(map, "e1", "datenschutz").action).toBe("hire");
    expect(cell(map, "e1", "gleichbehandlung").action).toBe("hire");
    expect(cell(map, "e1", "ausweispflicht").action).toBe("hire");
  });

  it("срок через 20 дней — «скоро», и человек попадает в окно 30 дней, но не 10", () => {
    // 2025-10-10 + 12 месяцев = 2026-10-10, сегодня 2026-09-20 → ровно 20 дней.
    const map = coverageMap([employee()], [signed("e1", "gesamtunterweisung", "2025-10-10")], today);
    expect(cell(map, "e1", "gesamtunterweisung").status).toBe("due_soon");
    expect(cell(map, "e1", "gesamtunterweisung").nextDueOn).toBe("2026-10-10");

    expect(dueWithin(map, 30)).toEqual([
      { employeeId: "e1", category: "gesamtunterweisung", dueOn: "2026-10-10" },
    ]);
    expect(dueWithin(map, 10)).toEqual([]);
  });

  it("просроченный в окно «истекает» не попадает: его цикл уже кончился", () => {
    const map = coverageMap([employee()], [signed("e1", "gesamtunterweisung", "2025-01-10")], today);
    expect(cell(map, "e1", "gesamtunterweisung").status).toBe("overdue");
    expect(dueWithin(map, 30)).toEqual([]);
  });

  it("окно отсортировано по дате: первым тот, у кого срок раньше", () => {
    const map = coverageMap(
      [employee(), employee({ id: "e2" })],
      [signed("e1", "gesamtunterweisung", "2025-10-15"), signed("e2", "gesamtunterweisung", "2025-09-25")],
      today,
    );
    expect(dueWithin(map, 30).map((d) => d.employeeId)).toEqual(["e2", "e1"]);
  });

  it("должности сведены в три группы: водители, мастерская, офис", () => {
    expect(bucketOf("driver")).toBe("driver");
    expect(bucketOf("foreman")).toBe("driver");
    expect(bucketOf("transport_manager")).toBe("office");
    expect(bucketOf("mechanic")).toBe("workshop");
    expect(bucketOf("warehouse")).toBe("workshop");
    expect(bucketOf("dispatcher")).toBe("office");
    expect(bucketOf("accountant")).toBe("office");
    expect(bucketOf("management")).toBe("office");
    expect(bucketOf("other")).toBe("office");

    const map = coverageMap(
      [
        employee({ id: "office-1", job_role: "hr" }),
        employee({ id: "wh-1", job_role: "warehouse" }),
        employee({ id: "drv-1", job_role: "driver" }),
      ],
      [],
      today,
    );
    // Порядок групп на экране фиксирован, не зависит от порядка выборки.
    expect(map.rows.map((r) => r.bucket)).toEqual(["driver", "workshop", "office"]);
  });

  it("внутри группы сверху то, что горит", () => {
    const map = coverageMap(
      [employee({ id: "ok-1" }), employee({ id: "late-1" }), employee({ id: "soon-1" })],
      [
        ...allFour("ok-1", "2026-06-01"),
        // У этих двоих разовые темы подписаны, а годовая — старая: разница
        // между ними только в том, кончился её цикл или вот-вот кончится.
        ...allFour("soon-1", "2026-06-01").filter((r) => r.category !== "gesamtunterweisung"),
        signed("soon-1", "gesamtunterweisung", "2025-10-10"),
        ...allFour("late-1", "2026-06-01").filter((r) => r.category !== "gesamtunterweisung"),
        signed("late-1", "gesamtunterweisung", "2025-01-10"),
      ],
      today,
    );
    expect(map.rows.map((r) => r.employeeId)).toEqual(["late-1", "soon-1", "ok-1"]);
  });

  it("архивный и ещё не вышедший на работу в карту не попадают — правилом worksOn", () => {
    // Своего фильтра здесь нет намеренно: состав ведомости, блок долгов и карта
    // должны отвечать на «кто работает» одинаково.
    const map = coverageMap(
      [
        employee(),
        employee({ id: "archived", archived_at: "2026-01-05" }),
        employee({ id: "inactive", is_active: false }),
        employee({ id: "future", employed_since: "2026-10-01" }),
        employee({ id: "left", employed_until: "2026-08-31" }),
      ],
      [],
      today,
    );
    expect(map.rows.map((r) => r.employeeId)).toEqual(["e1"]);
    expect(map.totals.every((t) => t.never === 1)).toBe(true);
  });

  it("стажёр без контракта считается работающим: инструктируют того, кто работает", () => {
    const map = coverageMap(
      [employee({ id: "intern", employed_since: null, internship_started_on: "2026-09-01" })],
      [],
      today,
    );
    expect(map.rows.map((r) => r.employeeId)).toEqual(["intern"]);
  });

  it("подпись в незакрытой ведомости охватом не считается — правило одно с rules.ts", () => {
    const map = coverageMap(
      [employee()],
      [signed("e1", "gesamtunterweisung", today, { briefing_status: "draft" })],
      today,
    );
    expect(cell(map, "e1", "gesamtunterweisung").status).toBe("never");
  });

  it("несовершеннолетнему срок считается по циклу из ведомости — полгода, а не год", () => {
    const map = coverageMap(
      [employee({ birth_date: "2010-05-01" })],
      [signed("e1", "gesamtunterweisung", "2026-05-10", { cycle_months: 6 })],
      today,
    );
    expect(cell(map, "e1", "gesamtunterweisung").nextDueOn).toBe("2026-11-10");
  });
});
