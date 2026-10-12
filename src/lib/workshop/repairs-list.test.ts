import { describe, expect, it } from "vitest";
import { capDone, closeFormHref, openDays, repairsHref, repairsListView } from "./repairs-list";

const rows = (n: number) => [
  { status: "new" as const },
  ...Array.from({ length: n }, () => ({ status: "done" as const })),
];

describe("capDone", () => {
  it("обрезает завершённые до предела, остальные не трогает", () => {
    const r = capDone(rows(60), { all: false, vehicleFiltered: false });
    expect(r.shown.filter((x) => x.status === "done")).toHaveLength(50);
    expect(r.shown.filter((x) => x.status === "new")).toHaveLength(1);
    expect(r.hidden).toBe(10);
  });
  it("all=1 и фильтр по машине показывают всё", () => {
    expect(capDone(rows(60), { all: true, vehicleFiltered: false }).hidden).toBe(0);
    expect(capDone(rows(60), { all: false, vehicleFiltered: true }).hidden).toBe(0);
  });
});

describe("capDone: число в «Показать все»", () => {
  it("считает завершённые, а не все ремонты списка", () => {
    const list = [{ status: "new" as const }, { status: "in_progress" as const }, ...rows(60).slice(1)];
    expect(capDone(list, { all: false, vehicleFiltered: false })).toMatchObject({ hidden: 10, done: 60 });
    expect(capDone(list, { all: true, vehicleFiltered: false }).done).toBe(60);
  });
});

describe("repairsListView", () => {
  const base = {
    shown: 0,
    anyInCompany: true,
    cancelled: 0,
    stage: undefined,
    vehicleFiltered: false,
    orgFiltered: false,
    warranty: false,
  };

  it("у фирмы нет ни одного ремонта — пустой экран без фильтров", () => {
    expect(repairsListView({ ...base, anyInCompany: false })).toEqual({
      view: "empty",
      cancelledLink: false,
      onlyCancelled: false,
    });
  });

  it("единственный ремонт отменён — фильтры есть, и строка ведёт к отменённым", () => {
    expect(repairsListView({ ...base, cancelled: 1 })).toEqual({ view: "list", cancelledLink: true, onlyCancelled: true });
  });

  it("машина из ссылки карточки: ремонтов не было вовсе — своё пустое состояние", () => {
    expect(repairsListView({ ...base, vehicleFiltered: true }).view).toBe("vehicle_empty");
    expect(repairsListView({ ...base, vehicleFiltered: true, anyInCompany: false }).view).toBe("vehicle_empty");
  });

  it("у выбранной машины только отменённый ремонт — список с фильтрами, а не «ремонтов не было»", () => {
    expect(repairsListView({ ...base, vehicleFiltered: true, cancelled: 2 })).toEqual({
      view: "list",
      cancelledLink: true,
      onlyCancelled: true,
    });
  });

  it("есть живые и отменённые — строка «Отменённые», список не «только отменённые»", () => {
    expect(repairsListView({ ...base, shown: 3, cancelled: 1 })).toEqual({
      view: "list",
      cancelledLink: true,
      onlyCancelled: false,
    });
  });

  it("под фильтром «Отменён» строки-ссылки нет; под другим этапом пусто — это «фильтр ничего не нашёл»", () => {
    expect(repairsListView({ ...base, shown: 1, cancelled: 1, stage: "cancelled" }).cancelledLink).toBe(false);
    expect(repairsListView({ ...base, cancelled: 1, stage: "new" })).toEqual({
      view: "list",
      cancelledLink: true,
      onlyCancelled: false,
    });
    expect(repairsListView({ ...base, cancelled: 1, warranty: true }).onlyCancelled).toBe(false);
  });

  it("отменённых нет — строки нет", () => {
    expect(repairsListView({ ...base, shown: 5 }).cancelledLink).toBe(false);
  });
});

describe("repairsHref", () => {
  it("сохраняет заданные параметры и пропускает пустые", () => {
    expect(repairsHref({ stage: "done", org: undefined, warranty: "1", all: "1" })).toBe(
      "/workshop/repairs?stage=done&warranty=1&all=1",
    );
    expect(repairsHref({})).toBe("/workshop/repairs");
  });
});

describe("closeFormHref — «Отмена» в форме списка", () => {
  it("убирает только параметр формы, фильтры остаются", () => {
    expect(closeFormHref("/workshop/repairs", "stage=done&vehicle=v1&year=2025&all=1&new=1")).toBe(
      "/workshop/repairs?stage=done&vehicle=v1&year=2025&all=1",
    );
    expect(closeFormHref("/workshop/repairs", "recorded=1&org=o1&warranty=1")).toBe("/workshop/repairs?org=o1&warranty=1");
  });
  it("без фильтров — чистый адрес списка", () => {
    expect(closeFormHref("/workshop/repairs", "new=1")).toBe("/workshop/repairs");
    expect(closeFormHref("/workshop/repairs", "")).toBe("/workshop/repairs");
  });
});

describe("openDays", () => {
  const TZ = "Europe/Berlin";

  it("день записи — в поясе фирмы, а не по UTC: 00:30 по Берлину в тот же день — «сегодня»", () => {
    // 12.10 00:30 по Берлину (летнее время, UTC+2) — это ещё 11.10 22:30 по UTC.
    expect(openDays("2026-10-11T22:30:00Z", "2026-10-12", TZ)).toBe(0);
    expect(openDays("2026-10-11T22:30:00+00:00", "2026-10-13", TZ)).toBe(1);
    // Тот же момент для фирмы в Лиссабоне — ещё 11.10.
    expect(openDays("2026-10-11T22:30:00Z", "2026-10-12", "Europe/Lisbon")).toBe(1);
  });

  it("обычный случай, голая дата и мусор", () => {
    expect(openDays("2026-09-28T08:00:00Z", "2026-10-12", TZ)).toBe(14);
    expect(openDays("2026-10-01", "2026-10-12", TZ)).toBe(11);
    expect(openDays("2026-10-20T08:00:00Z", "2026-10-12", TZ)).toBe(0);
    expect(openDays("", "2026-10-12", TZ)).toBe(0);
    expect(openDays("not-a-date", "2026-10-12", TZ)).toBe(0);
  });
});
