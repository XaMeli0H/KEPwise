import { describe, expect, it } from "vitest";
import {
  cardHealth,
  daysUntilExpiry,
  maskCardNumber,
  needsAttention,
  limitProgress,
  limitTone,
  overNorm,
  overspendPct,
} from "./logic";

const today = "2026-09-05";

describe("daysUntilExpiry", () => {
  it("counts days, negative when past", () => {
    expect(daysUntilExpiry("2026-09-20", today)).toBe(15);
    expect(daysUntilExpiry("2026-09-01", today)).toBe(-4);
    expect(daysUntilExpiry(null, today)).toBeNull();
  });
});

describe("cardHealth", () => {
  it("status wins over expiry date", () => {
    expect(cardHealth("blocked", "2027-01-01", today)).toBe("blocked");
    expect(cardHealth("lost", "2027-01-01", today)).toBe("lost");
    expect(cardHealth("archived", "2020-01-01", today)).toBe("archived");
  });
  it("derives expiry state for active cards", () => {
    expect(cardHealth("active", "2027-01-01", today)).toBe("ok");
    expect(cardHealth("active", "2026-09-20", today)).toBe("expiring");
    expect(cardHealth("active", "2026-08-01", today)).toBe("expired");
    expect(cardHealth("active", null, today)).toBe("ok");
  });
  it("respects the warning window", () => {
    expect(cardHealth("active", "2026-10-04", today, 30)).toBe("expiring");
    expect(cardHealth("active", "2026-10-06", today, 30)).toBe("ok");
  });
});

describe("needsAttention", () => {
  it("flags everything except ok and archived", () => {
    expect(needsAttention("ok")).toBe(false);
    expect(needsAttention("archived")).toBe(false);
    expect(needsAttention("expiring")).toBe(true);
    expect(needsAttention("expired")).toBe(true);
    expect(needsAttention("blocked")).toBe(true);
    expect(needsAttention("lost")).toBe(true);
  });
});

describe("maskCardNumber", () => {
  it("shows only the last four digits", () => {
    expect(maskCardNumber("7008123456789012")).toBe("•••• 9012");
    expect(maskCardNumber("9012")).toBe("9012");
  });
});

describe("overspendPct", () => {
  it("computes deviation from the norm", () => {
    expect(overspendPct(12.4, 9.8)).toBe(27);
    expect(overspendPct(8.9, 9.5)).toBe(-6);
    expect(overspendPct(9.5, 9.5)).toBe(0);
  });
  it("is null without actual or norm", () => {
    expect(overspendPct(null, 9.5)).toBeNull();
    expect(overspendPct(9.5, null)).toBeNull();
    expect(overspendPct(9.5, 0)).toBeNull();
  });
});

describe("limitProgress", () => {
  it("limit progress is the share used", () => {
    expect(limitProgress(100, 200)).toBe(50);
    expect(limitProgress(240, 200)).toBe(120);
    expect(limitProgress(0, 200)).toBe(0);
    expect(limitProgress(50, null)).toBeNull();
  });
});

describe("limitTone", () => {
  it("stays calm well inside the limit and warns near the edge", () => {
    expect(limitTone(0)).toBe("success");
    expect(limitTone(79)).toBe("success");
    expect(limitTone(80)).toBe("warning");
    expect(limitTone(100)).toBe("warning");
    expect(limitTone(101)).toBe("danger");
  });
});

import {
  cardConsumptionVerdict,
  cardPositiveOrNull,
  handoverBeforeLast,
  isValidPin,
  monthRange,
  statusTransitionAllowed,
  vehicleOfCardMonth,
  cardRowsOfMonth,
} from "./logic";

describe("ночной аудит 27.09 — топливные карты", () => {
  it("H1: передача раньше последней записи журнала — отказ; тот же день — можно", () => {
    expect(handoverBeforeLast("2026-09-18", "2026-09-20")).toBe(true);
    expect(handoverBeforeLast("2026-09-20", "2026-09-20")).toBe(false);
    expect(handoverBeforeLast("2026-09-21", "2026-09-20")).toBe(false);
    expect(handoverBeforeLast("2026-09-01", null)).toBe(false);
  });

  it("M2: PIN — 4–8 цифр; пустое поле не сохраняется (и не стирает PIN)", () => {
    expect(isValidPin("1234")).toBe(true);
    expect(isValidPin("12345678")).toBe(true);
    expect(isValidPin("")).toBe(false);
    expect(isValidPin("123")).toBe(false);
    expect(isValidPin("123456789")).toBe(false);
    expect(isValidPin("12a4")).toBe(false);
  });

  it("M4: архивная карта — только «в работу»; утерянная — прямо в работу", () => {
    expect(statusTransitionAllowed("archived", "blocked")).toBe(false);
    expect(statusTransitionAllowed("archived", "lost")).toBe(false);
    expect(statusTransitionAllowed("archived", "active")).toBe(true);
    expect(statusTransitionAllowed("lost", "active")).toBe(true);
    expect(statusTransitionAllowed("active", "active")).toBe(false);
  });

  it("M4 (решение 32): перерасход — тем же допуском, что /fuel; +5 % при 15 % — не перерасход", () => {
    const small = cardConsumptionVerdict(10.5, 10, null, 15);
    expect(small.pct).toBe(5);
    expect(small.over).toBe(false);
    const big = cardConsumptionVerdict(12, 10, null, 15);
    expect(big.over).toBe(true);
  });

  it("M4: без нормы карты — норма машины, как на /fuel, и это подписано", () => {
    const v = cardConsumptionVerdict(12, null, 10, 15);
    expect(v.norm).toBe(10);
    expect(v.source).toBe("vehicle");
    expect(v.over).toBe(true);
    expect(cardConsumptionVerdict(12, 11, 10, 15).source).toBe("card");
    expect(cardConsumptionVerdict(12, null, null, 15)).toEqual({ norm: null, source: null, pct: null, over: false });
  });

  it("M4: машина прошлого месяца — по заправкам самой карты, а не держатель сейчас", () => {
    expect(
      vehicleOfCardMonth([
        { vehicle_id: "old", liters: 300 },
        { vehicle_id: "new", liters: 40 },
        { vehicle_id: null, liters: 999 },
      ]),
    ).toBe("old");
    expect(vehicleOfCardMonth([])).toBeNull();
  });

  it("M6: 0 в норме или лимите — «без лимита», минус — ошибка ввода", () => {
    expect(cardPositiveOrNull(0)).toBeNull();
    expect(cardPositiveOrNull(null)).toBeNull();
    expect(cardPositiveOrNull(250)).toBe(250);
    expect(cardPositiveOrNull(-1)).toBe("invalid");
  });

  it("M5: переключатель месяцев — сплошной ряд, новые первыми", () => {
    expect(monthRange("2025-11", "2026-02")).toEqual(["2026-02", "2026-01", "2025-12", "2025-11"]);
    expect(monthRange("2026-09", "2026-09")).toEqual(["2026-09"]);
  });
});

describe("overNorm", () => {
  it("строго выше нормы с допуском — перерасход", () => {
    expect(overNorm(11.6, 10, 15)).toBe(true);
    expect(overNorm(11.5, 10, 15)).toBe(false);
  });
  it("нет факта или нормы — не перерасход", () => {
    expect(overNorm(null, 10, 15)).toBe(false);
    expect(overNorm(12, null, 15)).toBe(false);
  });
});

describe("cardRowsOfMonth — заправки карты за месяц расхода", () => {
  const row = (card_id: string | null, occurred_local: string, vehicle_id: string, product = "diesel") =>
    ({ card_id, occurred_local, vehicle_id, liters: 40, product });
  const rows = [
    row("c1", "2026-09-10T08:00", "v-old"),
    row("c1", "2026-09-28T23:50", "v-old"),
    row("c1", "2026-10-02T08:00", "v-new"),
    row("c2", "2026-09-11T08:00", "v-other"),
    row("c1", "2026-09-12T08:00", "v-old", "adblue"),
    row(null, "2026-09-13T08:00", "v-none"),
  ];
  it("только своя карта, свой продукт и месяц по местному времени", () => {
    expect(cardRowsOfMonth(rows, "c1", "2026-09", "diesel").map((r) => r.occurred_local)).toEqual(["2026-09-10T08:00", "2026-09-28T23:50"]);
  });
  it("машина рядом с расходом — машина месяца расхода, а не выбранного (водитель пересел в октябре)", () => {
    expect(vehicleOfCardMonth(cardRowsOfMonth(rows, "c1", "2026-09", "diesel"))).toBe("v-old");
    expect(vehicleOfCardMonth(cardRowsOfMonth(rows, "c1", "2026-10", "diesel"))).toBe("v-new");
  });
  it("заправок в месяце нет — пусто", () => {
    expect(cardRowsOfMonth(rows, "c1", "2026-08", "diesel")).toEqual([]);
  });
});
