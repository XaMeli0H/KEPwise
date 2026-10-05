import { describe, it, expect } from "vitest";
import { absenceSeries, clipAtArchive, weekAbsences, weekLineDays } from "./absences";
import { trendMonths } from "./months";

const months = trendMonths("2026-10-05");
const noHol = new Set<string>();

describe("absenceSeries", () => {
  it("отпуск через границу месяца делится по рабочим дням", () => {
    const s = absenceSeries(
      [{ employee_id: "a", kind: "vacation", starts_on: "2026-08-27", ends_on: "2026-09-04" }],
      months,
      "mon_fri",
      noHol,
    );
    // чт 27, пт 28, пн 31 (решение контроллера R1: 3, не 2)
    expect(s.vacation[months.findIndex((m) => m.month === "2026-08")]).toBe(3);
    expect(s.vacation[months.findIndex((m) => m.month === "2026-09")]).toBe(4); // вт 1 – пт 4
  });

  it("больничный тоже в рабочих днях, открытый — по сегодня", () => {
    const s = absenceSeries(
      [{ employee_id: "a", kind: "sick", starts_on: "2026-10-01", ends_on: null }],
      months,
      "mon_fri",
      noHol,
    );
    expect(s.sick[12]).toBe(3); // чт 1, пт 2, пн 5
  });

  it("unpaid и other — в «прочее»", () => {
    const s = absenceSeries(
      [
        { employee_id: "a", kind: "unpaid", starts_on: "2026-09-07", ends_on: "2026-09-07" },
        { employee_id: "b", kind: "other", starts_on: "2026-09-08", ends_on: "2026-09-08" },
      ],
      months,
      "mon_fri",
      noHol,
    );
    expect(s.other[months.findIndex((m) => m.month === "2026-09")]).toBe(2);
  });

  it("праздник не считается рабочим днём", () => {
    const s = absenceSeries(
      [{ employee_id: "a", kind: "vacation", starts_on: "2026-10-01", ends_on: "2026-10-05" }],
      months,
      "mon_fri",
      new Set(["2026-10-02"]),
    );
    expect(s.vacation[12]).toBe(2); // чт 1, пн 5
  });
});

describe("weekAbsences", () => {
  it("в пятницу — две недели вперёд (до пятницы через одну), прошедшее не показываем", () => {
    const rows = [
      { employee_id: "a", kind: "vacation" as const, starts_on: "2026-10-01", ends_on: "2026-10-08" },
      { employee_id: "b", kind: "vacation" as const, starts_on: "2026-09-28", ends_on: "2026-10-01" },
      { employee_id: "c", kind: "vacation" as const, starts_on: "2026-10-16", ends_on: "2026-10-20" },
      { employee_id: "d", kind: "vacation" as const, starts_on: "2026-10-17", ends_on: "2026-10-20" },
    ];
    const names = new Map([["a", "Ciobotaru"], ["b", "Drozdz"], ["c", "Plesca"], ["d", "Rusu"]]);
    const w = weekAbsences(rows, names, [], "2026-10-02");
    expect(w.map((l) => [l.name, l.from, l.to])).toEqual([
      ["Ciobotaru", "2026-10-02", "2026-10-08"],
      ["Plesca", "2026-10-16", "2026-10-16"],
    ]);
  });

  it("1-е число месяца — окно от дня фирмы", () => {
    const w = weekAbsences(
      [{ employee_id: "a", kind: "sick", starts_on: "2026-10-31", ends_on: "2026-10-31" }],
      new Map([["a", "X"]]),
      [],
      "2026-11-01",
    );
    expect(w).toEqual([]);
  });

  it("день рождения в окне", () => {
    const w = weekAbsences([], new Map(), [{ id: "p", name: "Plesca", birth_date: "1990-10-08" }], "2026-10-05");
    expect(w).toEqual([{ employeeId: "p", name: "Plesca", kind: "birthday", from: "2026-10-08", to: "2026-10-08", openEnd: false }]);
  });

  it("день рождения через границу года и вне окна", () => {
    const w = weekAbsences(
      [],
      new Map(),
      [
        { id: "a", name: "A", birth_date: "1990-01-03" },
        { id: "b", name: "B", birth_date: "1990-01-20" },
        { id: "c", name: "C", birth_date: null },
      ],
      "2026-12-30",
    );
    expect(w.map((l) => [l.name, l.from])).toEqual([["A", "2027-01-03"]]);
  });

  it("открытый больничный — до конца окна; сортировка по дате, затем по имени", () => {
    const w = weekAbsences(
      [
        { employee_id: "b", kind: "sick", starts_on: "2026-09-30", ends_on: null },
        { employee_id: "a", kind: "other", starts_on: "2026-10-05", ends_on: "2026-10-05" },
      ],
      new Map([["a", "Zed"], ["b", "Abel"]]),
      [],
      "2026-10-05",
    );
    expect(w.map((l) => [l.name, l.from, l.to])).toEqual([
      ["Abel", "2026-10-05", "2026-10-19"],
      ["Zed", "2026-10-05", "2026-10-05"],
    ]);
  });

  it("сотрудник без имени в карте (архив) пропускается", () => {
    const w = weekAbsences(
      [{ employee_id: "gone", kind: "vacation", starts_on: "2026-10-05", ends_on: "2026-10-06" }],
      new Map(),
      [],
      "2026-10-05",
    );
    expect(w).toEqual([]);
  });
});

describe("«Нет в ближайшие 14 дней» — отсутствие дальше окна", () => {
  const today = "2026-10-05"; // понедельник, окно до пн 19.10 (владелец 05.10: 14 дней)
  const names = new Map([["s", "Abel"], ["v", "Brandt"], ["c", "Cole"], ["l", "Dorn"], ["e", "Eck"]]);
  const w = weekAbsences(
    [
      { employee_id: "s", kind: "sick", starts_on: "2026-09-30", ends_on: null },
      { employee_id: "v", kind: "vacation", starts_on: "2026-10-05", ends_on: "2026-10-20" },
      { employee_id: "l", kind: "vacation", starts_on: "2026-10-08", ends_on: "2026-10-20" },
      { employee_id: "c", kind: "vacation", starts_on: "2026-10-06", ends_on: "2026-10-12" },
      { employee_id: "e", kind: "vacation", starts_on: "2026-10-15", ends_on: "2026-10-19" },
    ],
    names,
    [],
    today,
  );
  const text = (name: string) => {
    const l = w.find((x) => x.name === name)!;
    return weekLineDays(l.from, l.to, "ru", l.openEnd);
  };

  it("открытый больничный — «с Пн 5», а не «Пн 5–Пн 12»", () => {
    expect(w.find((l) => l.name === "Abel")?.openEnd).toBe(true);
    expect(text("Abel")).toBe("с Пн 5");
  });

  it("отпуск 5–20 октября, смотрим 5-го — дальше 19-го, «с Пн 5»", () => {
    expect(text("Brandt")).toBe("с Пн 5");
  });

  it("начинается внутри окна и идёт дальше — «с Чт 8»", () => {
    expect(text("Dorn")).toBe("с Чт 8");
  });

  it("закрытый внутри окна — диапазон с числами", () => {
    expect(w.find((l) => l.name === "Cole")?.openEnd).toBe(false);
    expect(text("Cole")).toBe("Вт 6–Пн 12");
  });

  it("кончается последним днём окна (+14) — закрыт, обычный диапазон", () => {
    expect(w.find((l) => l.name === "Eck")?.openEnd).toBe(false);
    expect(text("Eck")).toBe("Чт 15–Пн 19");
  });

  it("немецкий: «ab Do 8»", () => {
    const l = w.find((x) => x.name === "Dorn")!;
    expect(weekLineDays(l.from, l.to, "de", l.openEnd)).toBe("ab Do 8");
  });
});

describe("weekLineDays", () => {
  // Окно «сегодня … +14» — пятнадцать дней: каждый день недели в нём дважды,
  // поэтому день всегда с числом. «Пн» для отпуска со следующего понедельника
  // читался бы как «сегодня» (прогон 05.10: Petra Lange, отпуск с 12.10).
  it("один день — с числом", () => {
    expect(weekLineDays("2026-10-12", "2026-10-12", "ru")).toBe("Пн 12");
    expect(weekLineDays("2026-10-05", "2026-10-05", "ru")).toBe("Пн 5");
  });

  it("диапазон — числа на обоих концах", () => {
    expect(weekLineDays("2026-10-07", "2026-10-09", "ru")).toBe("Ср 7–Пт 9");
    expect(weekLineDays("2026-10-09", "2026-10-12", "de")).toBe("Fr 9–Mo 12");
  });
});

describe("clipAtArchive — отсутствия ушедших до дня архива", () => {
  it("открытый больничный человека в архиве 3 месяца: после месяца архива — ноль", () => {
    // Архив 15.07.2026 (ср): последний день — вт 14.07.
    const rows = clipAtArchive(
      [{ employee_id: "gone", kind: "sick", starts_on: "2026-07-01", ends_on: null }],
      new Map([["gone", "2026-07-15"]]),
    );
    const s = absenceSeries(rows, months, "mon_fri", noHol);
    const jul = months.findIndex((m) => m.month === "2026-07");
    expect(s.sick[jul]).toBe(10); // ср 1 – вт 14: 1,2,3,6,7,8,9,10,13,14
    expect(s.sick.slice(jul + 1)).toEqual([0, 0, 0]); // август, сентябрь, октябрь
  });

  it("день архива не считается; отсутствие после архива выпадает; активные — как есть", () => {
    const rows = clipAtArchive(
      [
        { employee_id: "gone", kind: "vacation", starts_on: "2026-07-13", ends_on: "2026-07-24" },
        { employee_id: "gone", kind: "vacation", starts_on: "2026-08-03", ends_on: "2026-08-07" },
        { employee_id: "gone", kind: "vacation", starts_on: "2026-07-01", ends_on: "2026-07-03" },
        { employee_id: "here", kind: "sick", starts_on: "2026-07-01", ends_on: null },
      ],
      new Map([["gone", "2026-07-15"]]),
    );
    expect(rows).toEqual([
      { employee_id: "gone", kind: "vacation", starts_on: "2026-07-13", ends_on: "2026-07-14" },
      { employee_id: "gone", kind: "vacation", starts_on: "2026-07-01", ends_on: "2026-07-03" },
      { employee_id: "here", kind: "sick", starts_on: "2026-07-01", ends_on: null },
    ]);
  });
});
