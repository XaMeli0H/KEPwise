import { describe, expect, it } from "vitest";
import {
  IDLE,
  RELOAD_COOLDOWN_MS,
  STUCK_AFTER_MS,
  loadingKindOf,
  reloadAllowed,
  stuckTick,
  type StuckInput,
  type StuckState,
  type StuckStep,
} from "./stuck-watch";

const base: StuckInput = { loading: "page", visible: true, dt: 1000, reloadAllowed: true, resumed: false };

/** Гоняем тики, пока не выйдет действие; возвращаем его и состояние. */
function run(s: StuckState, ticks: number, input: Partial<StuckInput> = {}, last: StuckStep | null = null) {
  const outs = [];
  for (let i = 0; i < ticks; i++) {
    const r = stuckTick(s, { ...base, ...input }, last);
    s = r.state;
    outs.push(r.out);
    if (r.out.do === "refresh" || r.out.do === "reload") last = r.out.do;
  }
  return { s, outs: outs.filter((o) => o.do !== null), last };
}

describe("stuckTick", () => {
  it("быстрая загрузка — сторож молчит", () => {
    const { outs } = run(IDLE, 3);
    expect(outs).toEqual([]);
    expect(stuckTick({ ...IDLE, waited: 3000 }, { ...base, loading: null }, null).out).toEqual({ do: null });
  });

  it("весь экран висит 8 с — повтор, ещё 8 с — перезагрузка, дальше тишина", () => {
    const { outs } = run(IDLE, 30);
    expect(outs).toEqual([
      { do: "refresh", resume: false },
      { do: "reload", resume: false },
    ]);
    expect(STUCK_AFTER_MS).toBe(8000);
  });

  it("висит кусок экрана — без перезагрузки: под ним может быть форма с вводом", () => {
    const { outs } = run(IDLE, 30, { loading: "part" });
    expect(outs).toEqual([
      { do: "refresh", resume: false },
      { do: "refresh", resume: false },
    ]);
  });

  it("перезагрузка этого адреса была только что — второй раз не перезагружаем (без петли)", () => {
    const { outs } = run(IDLE, 30, { reloadAllowed: false });
    expect(outs.map((o) => o.do)).toEqual(["refresh", "refresh"]);
  });

  it("в фоне время не идёт: минута в кармане — не зависание", () => {
    const { s, outs } = run(IDLE, 60, { visible: false });
    expect(outs).toEqual([]);
    expect(s.waited).toBe(0);
    expect(s.wasHidden).toBe(true);
  });

  it("вернулись из фона посреди загрузки — повтор сразу, не через 8 с", () => {
    const r = stuckTick(IDLE, { ...base, resumed: true }, null);
    expect(r.out).toEqual({ do: "refresh", resume: true });
    expect(r.state.wasHidden).toBe(true);
  });

  it("загрузка закончилась после нашего шага — записываем, что помогло", () => {
    const { s, last } = run(IDLE, 9);
    expect(last).toBe("refresh");
    expect(stuckTick(s, { ...base, loading: null }, last).out).toEqual({ do: "recovered", by: "refresh" });
  });
});

describe("reloadAllowed", () => {
  it("другой адрес или минута прошла — можно", () => {
    expect(reloadAllowed(null, "/fleet", 0)).toBe(true);
    expect(reloadAllowed({ path: "/employees", at: 1000 }, "/fleet", 1500)).toBe(true);
    expect(reloadAllowed({ path: "/fleet", at: 0 }, "/fleet", RELOAD_COOLDOWN_MS)).toBe(true);
  });
  it("тот же адрес меньше минуты назад — нельзя", () => {
    expect(reloadAllowed({ path: "/fleet", at: 0 }, "/fleet", RELOAD_COOLDOWN_MS - 1)).toBe(false);
  });
});

describe("loadingKindOf", () => {
  it("весь раздел важнее куска; пусто — ничего не ждём", () => {
    expect(loadingKindOf([])).toBeNull();
    expect(loadingKindOf(["part", "part"])).toBe("part");
    expect(loadingKindOf(["part", "page"])).toBe("page");
  });
});
