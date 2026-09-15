import { describe, it, expect } from "vitest";
import {
  planKey,
  itemAppliesTo,
  dueFor,
  withoutStartingPoint,
  coverage,
  rangedItemsWithoutYear,
  severityCounts,
  serviceDueDate,
  repairPointTransition,
  snapshotOf,
  snapshotForApply,
  restoreAction,
  type RepairPointState,
  type VehicleLite,
} from "@/lib/workshop/service-plan";
import type { ServicePlanItem, VehicleServicePoint } from "@/types/database";

const item = (over: Partial<ServicePlanItem> = {}): ServicePlanItem => ({
  id: "i1",
  company_id: "c1",
  make: "Mercedes-Benz",
  model: "Sprinter",
  make_key: "mercedesbenz",
  model_key: "sprinter",
  title: "Zahnriemen",
  title_key: "zahnriemen",
  icon: "belt",
  year_from: null,
  year_to: null,
  interval_km: 150_000,
  interval_months: null,
  archived_at: null,
  created_at: "",
  updated_at: "",
  ...over,
});

const point = (over: Partial<VehicleServicePoint> = {}): VehicleServicePoint => ({
  company_id: "c1",
  vehicle_id: "v1",
  item_id: "i1",
  last_done_odometer: 100_000,
  last_done_on: "2026-01-10",
  set_by_repair_id: null,
  skipped_at: null,
  skip_reason: "",
  created_at: "",
  updated_at: "",
  ...over,
});

const van = (over: Partial<VehicleLite> = {}): VehicleLite => ({
  id: "v1",
  make: "Mercedes-Benz",
  model: "Sprinter",
  year: 2020,
  current_odometer: 200_000,
  ...over,
});

describe("planKey", () => {
  it("регистр и знаки не должны рвать связь", () => {
    expect(planKey("Sprinter")).toBe(planKey(" sprinter "));
    expect(planKey("Mercedes-Benz")).toBe(planKey("mercedes benz"));
  });

  it("разные модели остаются разными", () => {
    expect(planKey("Sprinter")).not.toBe(planKey("Sprinter 316"));
  });
});

describe("itemAppliesTo", () => {
  it("совпали марка и модель — подходит", () => {
    expect(itemAppliesTo(item(), van())).toBe(true);
  });

  it("другое написание модели не подходит: человек должен это увидеть, а не гадать", () => {
    expect(itemAppliesTo(item(), van({ model: "Sprinter 316" }))).toBe(false);
  });

  it("машина без модели не попадает никуда", () => {
    expect(itemAppliesTo(item(), van({ model: null }))).toBe(false);
    expect(itemAppliesTo(item(), van({ model: "" }))).toBe(false);
  });

  it("архивный пункт не применяется", () => {
    expect(itemAppliesTo(item({ archived_at: "2026-09-01" }), van())).toBe(false);
  });
});

describe("dueFor", () => {
  it("точки отсчёта нет — молчим, а не выдумываем срок", () => {
    expect(dueFor(item(), null, 200_000, "2026-09-14").state).toBe("not_set");
    expect(dueFor(item(), point({ last_done_odometer: null }), 200_000, "2026-09-14").state).toBe("not_set");
  });

  it("пункт помечен «не применяется» — тоже тишина, но состояние другое", () => {
    const d = dueFor(item(), point({ skipped_at: "2026-09-01" }), 200_000, "2026-09-14");
    expect(d.state).toBe("skipped");
    expect(d.severity).toBe("green");
  });

  it("считает остаток от точки отсчёта, а не от нуля", () => {
    const d = dueFor(item(), point(), 200_000, "2026-09-14");
    expect(d.kmLeft).toBe(50_000); // 100 000 + 150 000 − 200 000
    expect(d.severity).toBe("green");
  });

  it("пороги те же, что у ТО: 2000 жёлтое, 500 красное", () => {
    expect(dueFor(item(), point(), 248_000, "2026-09-14").severity).toBe("yellow");
    expect(dueFor(item(), point(), 249_600, "2026-09-14").severity).toBe("red");
  });

  it("просрочено — красное и отрицательный остаток", () => {
    const d = dueFor(item(), point(), 260_000, "2026-09-14");
    expect(d.kmLeft).toBe(-10_000);
    expect(d.severity).toBe("red");
  });

  it("месяцы считаются, только если интервал по месяцам задан", () => {
    expect(dueFor(item(), point(), 100_000, "2026-09-14").daysLeft).toBeNull();
    const oil = item({ interval_km: 30_000, interval_months: 12 });
    const d = dueFor(oil, point({ last_done_on: "2026-01-10" }), 100_000, "2026-09-14");
    expect(d.daysLeft).toBe(118); // до 10.01.2027
  });

  it("берётся то, что наступит раньше — километры или время", () => {
    const oil = item({ interval_km: 30_000, interval_months: 12 });
    // По километрам далеко, по времени срок завтра.
    const d = dueFor(oil, point({ last_done_odometer: 199_000, last_done_on: "2025-09-15" }), 200_000, "2026-09-14");
    expect(d.severity).toBe("red");
  });
});

describe("withoutStartingPoint", () => {
  it("считает машины модели без точки отсчёта; пропущенные не в счёт", () => {
    const vans = [van({ id: "v1" }), van({ id: "v2" }), van({ id: "v3" }), van({ id: "v4", model: "Crafter" })];
    const points = [
      point({ vehicle_id: "v1" }),
      point({ vehicle_id: "v2", last_done_odometer: null, skipped_at: "2026-09-01" }),
    ];
    // v1 задана, v2 «не применяется», v3 без точки, v4 другой модели.
    expect(withoutStartingPoint(item(), vans, points)).toBe(1);
  });
});

describe("coverage", () => {
  it("показывает, сколько машин марки пункт покрывает и какие написания мимо", () => {
    const vans = [
      van({ id: "v1" }),
      van({ id: "v2" }),
      van({ id: "v3", model: "Sprinter 316" }),
      van({ id: "v4", model: "Sprinter 316" }),
      van({ id: "v5", model: "Vito" }),
    ];
    const c = coverage(item(), vans);
    expect(c.matched).toBe(2);
    expect(c.sameMake).toBe(5);
    expect(c.otherSpellings[0]).toEqual({ model: "Sprinter 316", count: 2 });
  });
});

describe("рестайлинг — диапазон годов", () => {
  const belt2019 = item({ year_from: 2019, year_to: null });
  const belt2013 = item({ year_from: 2013, year_to: 2018 });

  it("машина своего поколения подходит, чужого — нет", () => {
    expect(itemAppliesTo(belt2019, van({ year: 2020 }))).toBe(true);
    expect(itemAppliesTo(belt2019, van({ year: 2016 }))).toBe(false);
    expect(itemAppliesTo(belt2013, van({ year: 2016 }))).toBe(true);
    expect(itemAppliesTo(belt2013, van({ year: 2020 }))).toBe(false);
  });

  it("границы включительно", () => {
    expect(itemAppliesTo(belt2013, van({ year: 2013 }))).toBe(true);
    expect(itemAppliesTo(belt2013, van({ year: 2018 }))).toBe(true);
  });

  it("год не указан — пункт с диапазоном её не берёт, а не берёт наугад", () => {
    expect(itemAppliesTo(belt2019, van({ year: null }))).toBe(false);
    // Пункт без диапазона действует на все годы, включая неизвестный.
    expect(itemAppliesTo(item(), van({ year: null }))).toBe(true);
  });
});

describe("точка отсчёта выше текущего пробега (E5)", () => {
  it("не даёт уверенного зелёного срока", () => {
    // Импорт без колонки пробега: у машины 0, точка 240 000.
    const d = dueFor(item(), point({ last_done_odometer: 240_000 }), 0, "2026-09-14");
    expect(d.state).toBe("ahead");
    expect(d.kmLeft).toBeNull();
  });

  it("ноль — законный пробег: точка 0 у новой машины считается как обычно", () => {
    const d = dueFor(item(), point({ last_done_odometer: 0 }), 0, "2026-09-14");
    expect(d.state).toBe("due");
    expect(d.kmLeft).toBe(150_000);
    expect(d.severity).toBe("green");
  });

  it("точка равна пробегу — это не «выше»", () => {
    expect(dueFor(item(), point({ last_done_odometer: 200_000 }), 200_000, "2026-09-14").state).toBe("due");
  });

  it("в счёт красных и жёлтых не попадает — напоминания нет", () => {
    const vans = [van({ id: "v1", current_odometer: 0 })];
    const pts = [point({ vehicle_id: "v1", last_done_odometer: 240_000 })];
    expect(severityCounts(item(), vans, pts, "2026-09-14")).toEqual({ red: 0, yellow: 0 });
  });
});

describe("месячный интервал зажимает конец месяца (E9)", () => {
  it.each([
    ["2026-08-31", 6, "2027-02-28"],
    ["2027-01-31", 1, "2027-02-28"],
    ["2028-02-29", 12, "2029-02-28"],
    ["2026-03-31", 1, "2026-04-30"],
  ])("%s + %i мес. = %s", (from, months, expected) => {
    expect(serviceDueDate(from, months)).toBe(expected);
  });

  it("dueFor считает дни от зажатой даты, а не от перескочившей", () => {
    const oil = item({ interval_km: 30_000, interval_months: 6 });
    const d = dueFor(oil, point({ last_done_odometer: 199_000, last_done_on: "2026-08-31" }), 200_000, "2027-02-28");
    expect(d.daysLeft).toBe(0); // 03.03 дало бы 3 дня и жёлтое вместо красного
    expect(d.severity).toBe("red");
  });
});

describe("машина без года выпуска (E4)", () => {
  const ranged = item({ year_from: 2019, year_to: null });

  it("охват не пишет «подходит 3 из 3», если одну пункт не берёт", () => {
    const vans = [van({ id: "v1" }), van({ id: "v2" }), van({ id: "v3", year: null })];
    const c = coverage(ranged, vans);
    expect(c.matched).toBe(2);
    expect(c.sameMake).toBe(3);
    expect(c.withoutYear).toBe(1);
  });

  it("у пункта без диапазона машина без года в охвате и не отдельной строкой", () => {
    const c = coverage(item(), [van({ year: null })]);
    expect(c.matched).toBe(1);
    expect(c.withoutYear).toBe(0);
  });

  it("карточка машины узнаёт, сколько пунктов прошли мимо из-за года", () => {
    const items = [ranged, item({ id: "i2", title_key: "oel" }), item({ id: "i3", year_to: 2018, archived_at: "2026-09-01" })];
    expect(rangedItemsWithoutYear(items, van({ year: null }))).toBe(1);
    expect(rangedItemsWithoutYear(items, van({ year: 2020 }))).toBe(0);
    expect(rangedItemsWithoutYear(items, van({ year: null, model: "Vito" }))).toBe(0);
  });
});

describe("severityCounts — предпросмотр смены интервала (§ 8)", () => {
  it("тот же парк и точки: короче интервал — больше красных", () => {
    const vans = [
      van({ id: "v1", current_odometer: 200_000 }),
      van({ id: "v2", current_odometer: 229_000 }),
      van({ id: "v3", current_odometer: 150_000 }),
    ];
    const pts = [
      point({ vehicle_id: "v1", last_done_odometer: 100_000 }),
      point({ vehicle_id: "v2", last_done_odometer: 100_000 }),
      point({ vehicle_id: "v3", last_done_odometer: 100_000 }),
    ];
    expect(severityCounts(item(), vans, pts, "2026-09-14")).toEqual({ red: 0, yellow: 0 });
    // 130 000: v1 осталось 30 000, v2 — 1000 (жёлтое), v3 — 80 000.
    expect(severityCounts(item({ interval_km: 130_000 }), vans, pts, "2026-09-14")).toEqual({ red: 0, yellow: 1 });
    // 100 000: v1 −0 → красное, v2 просрочено, v3 50 000.
    expect(severityCounts(item({ interval_km: 100_000 }), vans, pts, "2026-09-14")).toEqual({ red: 2, yellow: 0 });
  });
});

describe("обратный путь ремонта (A3)", () => {
  const r = (over: Partial<RepairPointState> = {}): RepairPointState => ({
    status: "done",
    service_item_id: "oil",
    odometer: 112_400,
    occurred_on: "2026-09-10",
    ...over,
  });

  describe("repairPointTransition", () => {
    it("закрытие ставит точку", () => {
      expect(repairPointTransition(r({ status: "open" }), r())).toEqual({ restoreItemId: null, applyItemId: "oil", mode: "fresh" });
    });

    it("новый ремонт, сразу «готов», ставит точку", () => {
      expect(repairPointTransition(null, r())).toEqual({ restoreItemId: null, applyItemId: "oil", mode: "fresh" });
    });

    it("правка стоимости у закрытого — ничего (второй раз не двигаем)", () => {
      expect(repairPointTransition(r(), r())).toEqual({ restoreItemId: null, applyItemId: null, mode: null });
    });

    it("возврат в работу откатывает", () => {
      expect(repairPointTransition(r(), r({ status: "in_progress" }))).toEqual({ restoreItemId: "oil", applyItemId: null, mode: null });
      expect(repairPointTransition(r(), r({ status: "open" })).restoreItemId).toBe("oil");
    });

    it("смена пункта у закрытого: вернуть старый, поставить новый", () => {
      expect(repairPointTransition(r(), r({ service_item_id: "belt" }))).toEqual({ restoreItemId: "oil", applyItemId: "belt", mode: "fresh" });
    });

    it("пункт сняли у закрытого — только откат", () => {
      expect(repairPointTransition(r(), r({ service_item_id: null }))).toEqual({ restoreItemId: "oil", applyItemId: null, mode: null });
    });

    it("удаление закрытого откатывает", () => {
      expect(repairPointTransition(r(), null)).toEqual({ restoreItemId: "oil", applyItemId: null, mode: null });
    });

    it("удаление открытого — ничего", () => {
      expect(repairPointTransition(r({ status: "open" }), null)).toEqual({ restoreItemId: null, applyItemId: null, mode: null });
    });

    it("поправили пробег или дату закрытого — обновить точку", () => {
      expect(repairPointTransition(r(), r({ odometer: 110_000 })).mode).toBe("refresh");
      expect(repairPointTransition(r(), r({ occurred_on: "2026-09-01" })).mode).toBe("refresh");
    });

    it("открытый ремонт без пункта — ничего", () => {
      expect(repairPointTransition(r({ status: "open", service_item_id: null }), r({ service_item_id: null }))).toEqual({ restoreItemId: null, applyItemId: null, mode: null });
    });
  });

  describe("snapshotOf / snapshotForApply", () => {
    it("точки не было — existed: false", () => {
      expect(snapshotOf(null)).toEqual({
        existed: false,
        last_done_odometer: null,
        last_done_on: null,
        set_by_repair_id: null,
        skipped_at: null,
        skip_reason: "",
      });
    });

    it("точка была — снимок её полей", () => {
      const s = snapshotOf(point({ last_done_odometer: 60_000, last_done_on: "2026-01-02", set_by_repair_id: "r0" }));
      expect(s).toMatchObject({ existed: true, last_done_odometer: 60_000, last_done_on: "2026-01-02", set_by_repair_id: "r0" });
    });

    it("повтор после сбоя не перезаписывает исходный снимок значением самого ремонта", () => {
      const original = snapshotOf(point({ last_done_odometer: 60_000 }));
      const alreadyMoved = point({ last_done_odometer: 112_400, set_by_repair_id: "r1" });
      expect(snapshotForApply(alreadyMoved, "r1", original)).toBe(original);
      expect(snapshotForApply(alreadyMoved, "r2", original).last_done_odometer).toBe(112_400);
    });
  });

  describe("restoreAction", () => {
    const moved = point({ last_done_odometer: 112_400, last_done_on: "2026-09-10", set_by_repair_id: "r1" });

    it("масло к замене на 90 000: откат возвращает 60 000, а не молчание на 22 400 км", () => {
      const snap = snapshotOf(point({ last_done_odometer: 60_000, last_done_on: "2025-12-01", set_by_repair_id: null }));
      expect(restoreAction(moved, snap, "r1", false)).toEqual({
        kind: "update",
        values: { last_done_odometer: 60_000, last_done_on: "2025-12-01", set_by_repair_id: null, skipped_at: null, skip_reason: "" },
      });
    });

    it("точки до ремонта не было — строку удалить («не задано»)", () => {
      expect(restoreAction(moved, snapshotOf(null), "r1", false)).toEqual({ kind: "delete" });
    });

    it("точку с тех пор правили — не трогаем", () => {
      const edited = point({ last_done_odometer: 115_000, set_by_repair_id: null });
      expect(restoreAction(edited, snapshotOf(null), "r1", false)).toEqual({ kind: "skip" });
      const byOther = point({ set_by_repair_id: "r9" });
      expect(restoreAction(byOther, snapshotOf(null), "r1", false)).toEqual({ kind: "skip" });
    });

    it("снимка нет или точки нет — не трогаем", () => {
      expect(restoreAction(moved, null, "r1", false)).toEqual({ kind: "skip" });
      expect(restoreAction(null, snapshotOf(null), "r1", false)).toEqual({ kind: "skip" });
    });

    it("ссылка на прежний ремонт: живой — сохраняем, удалённый — null", () => {
      const snap = snapshotOf(point({ set_by_repair_id: "r0" }));
      const alive = restoreAction(moved, snap, "r1", true);
      const gone = restoreAction(moved, snap, "r1", false);
      expect(alive.kind === "update" && alive.values.set_by_repair_id).toBe("r0");
      expect(gone.kind === "update" && gone.values.set_by_repair_id).toBeNull();
    });

    it("возвращает и «не применяется», если оно было", () => {
      const snap = snapshotOf(point({ skipped_at: "2026-09-01T00:00:00Z", skip_reason: "Kette" }));
      const a = restoreAction(moved, snap, "r1", false);
      expect(a.kind === "update" && a.values.skipped_at).toBe("2026-09-01T00:00:00Z");
      expect(a.kind === "update" && a.values.skip_reason).toBe("Kette");
    });
  });
});
