// src/lib/pqkep/headcount.test.ts
import { describe, expect, it } from "vitest";
import { annualAverageHeadcount, applyHeadcountOverrides, emptyYearHeadcounts } from "./headcount";
import type { HeadcountEmployee } from "./headcount";

const base: HeadcountEmployee = {
  employment_type: "full_time",
  is_kep: true,
  employed_since: null,
  employed_until: null,
  archived_at: null,
};

describe("annualAverageHeadcount", () => {
  it("считает сотрудника, работавшего весь прошлый год, как 1/1", () => {
    const r = annualAverageHeadcount([base], 2025, "2026-07-20");
    expect(r.full_time).toEqual({ total: 1, kep: 1 });
  });

  it("нанятый в октябре прошлого года даёт 3/12 → 0", () => {
    const r = annualAverageHeadcount(
      [{ ...base, employed_since: "2025-10-01" }],
      2025,
      "2026-07-20",
    );
    expect(r.full_time).toEqual({ total: 0, kep: 0 });
  });

  it("уволенный 30 июня даёт 6/12 → 1 (округление к ближайшему)", () => {
    const r = annualAverageHeadcount(
      [{ ...base, employed_until: "2025-06-30" }],
      2025,
      "2026-07-20",
    );
    expect(r.full_time).toEqual({ total: 1, kep: 1 });
  });

  it("is_kep=false попадает в gesamt, но не в KEP", () => {
    const r = annualAverageHeadcount([{ ...base, is_kep: false }], 2025, "2026-07-20");
    expect(r.full_time).toEqual({ total: 1, kep: 0 });
  });

  it("текущий год усредняет только прошедшие месяцы", () => {
    // today: 2026-07-20 → 7 месяцев в знаменателе; работает все 7 → 1.
    const r = annualAverageHeadcount([base], 2026, "2026-07-20");
    expect(r.full_time).toEqual({ total: 1, kep: 1 });
  });

  it("архив без employed_until работает как дата увольнения (fallback)", () => {
    const r = annualAverageHeadcount(
      [{ ...base, archived_at: "2025-03-31T10:00:00Z" }],
      2025,
      "2026-07-20",
    );
    // 3 месяца из 12 → 0.25 → 0
    expect(r.full_time).toEqual({ total: 0, kep: 0 });
  });

  it("категории считаются раздельно, включая новые из анкеты", () => {
    const r = annualAverageHeadcount(
      [
        base,
        { ...base, employment_type: "mini_job" },
        { ...base, employment_type: "managing_director" },
        { ...base, employment_type: "unknown" },
      ],
      2025,
      "2026-07-20",
    );
    expect(r.full_time.total).toBe(1);
    expect(r.mini_job.total).toBe(1);
    expect(r.managing_director.total).toBe(1);
    expect(r.unknown.total).toBe(1);
    expect(r.part_time.total).toBe(0);
  });

  it("будущий год даёт нули", () => {
    const r = annualAverageHeadcount([base], 2027, "2026-07-20");
    expect(r.full_time).toEqual({ total: 0, kep: 0 });
  });
});

describe("applyHeadcountOverrides", () => {
  it("непустые значения переопределяют, null оставляет расчёт", () => {
    const computed = emptyYearHeadcounts();
    computed.full_time = { total: 5, kep: 5 };
    const out = applyHeadcountOverrides(computed, [
      { category: "full_time", total_count: 12, kep_count: null },
      { category: "mini_job", total_count: 2, kep_count: 2 },
    ]);
    expect(out.full_time).toEqual({ total: 12, kep: 5 });
    expect(out.mini_job).toEqual({ total: 2, kep: 2 });
  });
});
