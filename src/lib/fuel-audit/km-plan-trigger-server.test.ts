import { beforeEach, describe, expect, it, vi } from "vitest";

const scheduled = vi.hoisted(() => ({ callbacks: [] as (() => unknown)[], throws: false }));
const recompute = vi.hoisted(() => ({ recomputeFindingsQuietly: vi.fn(async () => {}) }));
vi.mock("next/server", () => ({
  after: (cb: () => unknown) => {
    if (scheduled.throws) throw new Error("`after` was called outside a request scope");
    scheduled.callbacks.push(cb);
  },
}));
vi.mock("./findings-server", async () => {
  const real = await vi.importActual<typeof import("./findings-server")>("./findings-server");
  return { kWindowMonths: real.kWindowMonths, recomputeFindingsQuietly: recompute.recomputeFindingsQuietly };
});

const { kHalvesTouched, recomputeKmPlanLater } = await import("./km-plan-trigger-server");

beforeEach(() => {
  scheduled.callbacks.length = 0;
  scheduled.throws = false;
  vi.clearAllMocks();
});

describe("kHalvesTouched — какие месяцы окна K задевает правка", () => {
  const today = "2026-11-12";
  it("день текущего месяца — обе половины ноября", () => {
    expect(kHalvesTouched(today, [{ from: "2026-11-20", to: "2026-11-20" }])).toEqual(["2026-11-H1", "2026-11-H2"]);
  });
  it("отрезок через границу месяцев — октябрь и ноябрь", () => {
    expect(kHalvesTouched(today, [{ from: "2026-10-30", to: "2026-11-02" }])).toEqual(["2026-10-H1", "2026-10-H2", "2026-11-H1", "2026-11-H2"]);
  });
  it("до прошлого месяца и после текущего — ничего", () => {
    expect(kHalvesTouched(today, [{ from: "2026-09-01", to: "2026-09-30" }, { from: "2026-12-01", to: "2026-12-05" }])).toEqual([]);
  });
  it("открытый больничный с сентября задевает оба месяца окна", () => {
    expect(kHalvesTouched(today, [{ from: "2026-09-20", to: null }])).toEqual(["2026-10-H1", "2026-10-H2", "2026-11-H1", "2026-11-H2"]);
  });
  it("перевёрнутый отрезок считается как прямой; мусор отброшен", () => {
    expect(kHalvesTouched(today, [{ from: "2026-10-31", to: "2026-10-01" }, { from: "x", to: null }])).toEqual(["2026-10-H1", "2026-10-H2"]);
  });
  it("январь: прошлый месяц — декабрь прошлого года", () => {
    expect(kHalvesTouched("2027-01-05", [{ from: "2026-12-31", to: "2026-12-31" }])).toEqual(["2026-12-H1", "2026-12-H2"]);
  });
});

describe("recomputeKmPlanLater — пересчёт после ответа", () => {
  it("правка в окне — пересчёт запланирован, а не выполнен сразу", async () => {
    recomputeKmPlanLater("org-1", "Europe/Berlin", "2026-11-12", "personnel: sick", [{ from: "2026-11-03", to: "2026-11-04" }]);
    expect(recompute.recomputeFindingsQuietly).not.toHaveBeenCalled();
    expect(scheduled.callbacks).toHaveLength(1);
    await scheduled.callbacks[0]();
    expect(recompute.recomputeFindingsQuietly).toHaveBeenCalledWith("org-1", "Europe/Berlin", "personnel: sick", { halves: ["2026-11-H1", "2026-11-H2"] });
  });
  it("правка вне окна — ничего не планируется", () => {
    recomputeKmPlanLater("org-1", "Europe/Berlin", "2026-11-12", "x", [{ from: "2026-03-01", to: "2026-03-02" }]);
    expect(scheduled.callbacks).toHaveLength(0);
  });
  it("вне запроса — действие не падает, строка в логе", () => {
    scheduled.throws = true;
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => recomputeKmPlanLater("org-1", "Europe/Berlin", "2026-11-12", "x", [{ from: "2026-11-03", to: null }])).not.toThrow();
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });
});
