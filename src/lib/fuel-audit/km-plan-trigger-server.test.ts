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

// Голова компании: локации «loc-a» и «loc-b» — одной фирмы «head-1»; остальные — сами себе голова.
const heads = vi.hoisted(() => ({ fuelHeadOf: vi.fn(async (orgId: string) => (orgId.startsWith("loc-") ? "head-1" : orgId)) }));
vi.mock("./fuel-org-server", () => heads);

const { kHalvesTouched, recomputeKmPlanLater, runKmPlanRecompute } = await import("./km-plan-trigger-server");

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


describe("runKmPlanRecompute — правки подряд не запускают проходы разом", () => {
  /** Проход, который заканчивается, когда скажут. */
  function gated() {
    const gates: (() => void)[] = [];
    recompute.recomputeFindingsQuietly.mockImplementation(() => new Promise<void>((resolve) => gates.push(resolve)));
    return gates;
  }
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const NOV = ["2026-11-H1", "2026-11-H2"];
  const OCT = ["2026-10-H1", "2026-10-H2"];

  it("три правки, пока идёт первый проход, — один догоняющий проход с объединением половин", async () => {
    const gates = gated();
    const first = runKmPlanRecompute("org-1", "Europe/Berlin", "a", NOV);
    await runKmPlanRecompute("org-1", "Europe/Berlin", "b", NOV);
    await runKmPlanRecompute("org-1", "Europe/Berlin", "c", OCT);
    await runKmPlanRecompute("org-1", "Europe/Berlin", "d", NOV);
    expect(recompute.recomputeFindingsQuietly).toHaveBeenCalledTimes(1);
    gates[0]();
    await tick();
    expect(recompute.recomputeFindingsQuietly).toHaveBeenCalledTimes(2);
    expect(recompute.recomputeFindingsQuietly).toHaveBeenLastCalledWith("org-1", "Europe/Berlin", "a", { halves: [...OCT, ...NOV] });
    gates[1]();
    await first;
    expect(recompute.recomputeFindingsQuietly).toHaveBeenCalledTimes(2);
  });

  it("проход закончился — следующая правка запускает новый", async () => {
    const gates = gated();
    const first = runKmPlanRecompute("org-1", "Europe/Berlin", "a", NOV);
    await tick();
    gates[0]();
    await first;
    const second = runKmPlanRecompute("org-1", "Europe/Berlin", "b", NOV);
    await tick();
    expect(recompute.recomputeFindingsQuietly).toHaveBeenCalledTimes(2);
    gates[1]();
    await second;
  });

  it("разные компании друг друга не ждут", async () => {
    const gates = gated();
    const a = runKmPlanRecompute("org-1", "Europe/Berlin", "a", NOV);
    const b = runKmPlanRecompute("org-2", "Europe/Berlin", "b", NOV);
    await tick();
    expect(recompute.recomputeFindingsQuietly).toHaveBeenCalledTimes(2);
    gates.forEach((g) => g());
    await Promise.all([a, b]);
  });

  it("две локации одной компании — один проход и один догоняющий, а не два разом", async () => {
    const gates = gated();
    const a = runKmPlanRecompute("loc-a", "Europe/Berlin", "a", NOV);
    await runKmPlanRecompute("loc-b", "Europe/Berlin", "b", OCT);
    expect(recompute.recomputeFindingsQuietly).toHaveBeenCalledTimes(1);
    gates[0]();
    await tick();
    expect(recompute.recomputeFindingsQuietly).toHaveBeenCalledTimes(2);
    expect(recompute.recomputeFindingsQuietly).toHaveBeenLastCalledWith("loc-a", "Europe/Berlin", "a", { halves: OCT });
    gates[1]();
    await a;
  });

  it("голову узнать не удалось — проход всё равно состоится", async () => {
    heads.fuelHeadOf.mockRejectedValueOnce(new Error("no org"));
    recompute.recomputeFindingsQuietly.mockResolvedValue(undefined);
    await runKmPlanRecompute("loc-a", "Europe/Berlin", "a", NOV);
    expect(recompute.recomputeFindingsQuietly).toHaveBeenCalledWith("loc-a", "Europe/Berlin", "a", { halves: NOV });
  });

  it("проход упал — накопленные поводы не потеряны, замок снят", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    let fail: (e: Error) => void = () => {};
    recompute.recomputeFindingsQuietly.mockImplementationOnce(() => new Promise<void>((_, reject) => { fail = reject; }));
    recompute.recomputeFindingsQuietly.mockResolvedValue(undefined);
    const first = runKmPlanRecompute("org-1", "Europe/Berlin", "a", NOV);
    await tick();
    await runKmPlanRecompute("org-1", "Europe/Berlin", "b", OCT);
    fail(new Error("boom"));
    await first;
    expect(recompute.recomputeFindingsQuietly).toHaveBeenCalledTimes(2);
    expect(recompute.recomputeFindingsQuietly).toHaveBeenLastCalledWith("org-1", "Europe/Berlin", "a", { halves: OCT });
    expect(log).toHaveBeenCalledTimes(1);
    await runKmPlanRecompute("org-1", "Europe/Berlin", "c", NOV);
    expect(recompute.recomputeFindingsQuietly).toHaveBeenCalledTimes(3);
    log.mockRestore();
  });
});
