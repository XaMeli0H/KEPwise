// Частота точек KEPgeo (28.09): 30 с, пока кто-то в KEPgeo, 5 минут — никого.
import { describe, expect, it } from "vitest";
import {
  IDLE_SCREEN_POLL_MS,
  IDLE_SYNC_MS,
  LIVE_SYNC_MS,
  SCREEN_POLL_MS,
  SECOND_PASS_AT_MS,
  STALE_AFTER_MS,
  VIEWER_WINDOW_MS,
  dueTargets,
  freshnessStamp,
  isDue,
  lastAttempt,
  liveRequestIsActive,
  screenPollPlan,
  secondPassWait,
  viewerSince,
} from "./positions-cadence";
import { ACTIVE_WINDOW_MS } from "@/lib/activity/idle";
import { SWEEP_FUNCTION_LIMIT_MS, SWEEP_ORG_HEADROOM_MS, canStartNextOrg } from "./positions-sync";

const NOW = Date.parse("2026-09-28T10:00:00Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();

describe("шаги обновления — решение владельца", () => {
  it("30 с со зрителем, 5 минут без него; экран спрашивает раз в 30 с", () => {
    expect(LIVE_SYNC_MS).toBe(30_000);
    expect(IDLE_SYNC_MS).toBe(5 * 60_000);
    expect(SCREEN_POLL_MS).toBe(30_000);
    expect(SECOND_PASS_AT_MS).toBe(30_000);
  });

  it("зритель живёт дольше двух опросов экрана — один пропущенный опрос его не теряет", () => {
    expect(VIEWER_WINDOW_MS).toBeGreaterThan(2 * SCREEN_POLL_MS);
    expect(VIEWER_WINDOW_MS).toBeLessThan(IDLE_SYNC_MS);
    expect(viewerSince(NOW)).toBe(ago(VIEWER_WINDOW_MS));
  });

  it("второй проход крона успевает до лимита функции", () => {
    expect(canStartNextOrg(SECOND_PASS_AT_MS)).toBe(true);
    expect(SECOND_PASS_AT_MS + SWEEP_ORG_HEADROOM_MS).toBeLessThanOrEqual(SWEEP_FUNCTION_LIMIT_MS);
    expect(secondPassWait(4_000)).toBe(26_000);
    expect(secondPassWait(40_000)).toBe(0);
  });

  it("жёлтая «не обновлялись» — позже шага без зрителя", () => {
    expect(STALE_AFTER_MS).toBeGreaterThan(IDLE_SYNC_MS);
  });
});

describe("пора ли синкать фирму", () => {
  it("последняя попытка — позднее из успеха и ошибки", () => {
    expect(lastAttempt(null, null)).toBeNull();
    expect(lastAttempt(ago(60_000), ago(10_000))).toBe(NOW - 10_000);
    expect(lastAttempt(ago(10_000), null)).toBe(NOW - 10_000);
    expect(lastAttempt("мусор", ago(5_000))).toBe(NOW - 5_000);
  });

  it("без зрителя — раз в 5 минут, дрожь крона не сдвигает шаг в 6 минут", () => {
    expect(isDue(null, IDLE_SYNC_MS, NOW)).toBe(true);
    expect(isDue(NOW - 60_000, IDLE_SYNC_MS, NOW)).toBe(false);
    expect(isDue(NOW - 4 * 60_000, IDLE_SYNC_MS, NOW)).toBe(false);
    expect(isDue(NOW - (5 * 60_000 - 2_000), IDLE_SYNC_MS, NOW)).toBe(true);
  });

  it("со зрителем — раз в 30 с; синк 10 с назад (кнопка) второй раз не идёт", () => {
    expect(isDue(NOW - 10_000, LIVE_SYNC_MS, NOW)).toBe(false);
    expect(isDue(NOW - 28_000, LIVE_SYNC_MS, NOW)).toBe(true);
    expect(isDue(NOW - 60_000, LIVE_SYNC_MS, NOW)).toBe(true);
  });

  it("проход выбирает фирмы по их шагу", () => {
    const { due, live } = dueTargets(
      [
        { organizationId: "watched-fresh", syncedAt: ago(10_000), errorAt: null },
        { organizationId: "watched-old", syncedAt: ago(40_000), errorAt: null },
        { organizationId: "idle-fresh", syncedAt: ago(2 * 60_000), errorAt: null },
        { organizationId: "idle-old", syncedAt: ago(6 * 60_000), errorAt: null },
        { organizationId: "idle-new", syncedAt: null, errorAt: null },
        { organizationId: "idle-failing", syncedAt: ago(60 * 60_000), errorAt: ago(60_000) },
      ],
      new Set(["watched-fresh", "watched-old"]),
      NOW,
    );
    expect(live).toEqual(["watched-fresh", "watched-old"]);
    expect(due).toEqual(["watched-old", "idle-old", "idle-new"]);
  });
});

describe("отпечаток свежести экрана", () => {
  it("меняется от успеха, ошибки и статуса — и только от них", () => {
    const a = freshnessStamp({ syncedAt: "2026-09-28T10:00:00Z", errorAt: null, status: "ok" });
    expect(freshnessStamp({ syncedAt: "2026-09-28T10:00:00Z", errorAt: null, status: "ok" })).toBe(a);
    expect(freshnessStamp({ syncedAt: "2026-09-28T10:00:30Z", errorAt: null, status: "ok" })).not.toBe(a);
    expect(freshnessStamp({ syncedAt: "2026-09-28T10:00:00Z", errorAt: "2026-09-28T10:00:30Z", status: "error" })).not.toBe(a);
  });
});

describe("зритель — только тот, кто что-то делает (владелец 28.09: «10 минут без действий → медленно»)", () => {
  const T = NOW;
  it("ввод моложе 10 минут — зритель, опрос каждый тик", () => {
    expect(screenPollPlan(T - 60_000, T - SCREEN_POLL_MS, T)).toEqual({ poll: true, active: true });
    expect(screenPollPlan(T - ACTIVE_WINDOW_MS, T - SCREEN_POLL_MS, T)).toEqual({ poll: true, active: true });
  });

  it("10 минут без ввода — не зритель, опрос раз в минуту", () => {
    const idle = T - ACTIVE_WINDOW_MS - 1;
    expect(screenPollPlan(idle, T - SCREEN_POLL_MS, T)).toEqual({ poll: false, active: false });
    expect(screenPollPlan(idle, T - IDLE_SCREEN_POLL_MS, T)).toEqual({ poll: true, active: false });
    // Дрожь таймера: 59 с вместо 60 — всё равно пора.
    expect(screenPollPlan(idle, T - IDLE_SCREEN_POLL_MS + 1_000, T).poll).toBe(true);
  });

  it("ввода не было вовсе — не зритель; первый опрос всё равно идёт", () => {
    expect(screenPollPlan(0, 0, T)).toEqual({ poll: true, active: false });
  });

  it("медленный опрос экрана реже быстрого, но чаще шага крона без зрителя", () => {
    expect(IDLE_SCREEN_POLL_MS).toBeGreaterThan(SCREEN_POLL_MS);
    expect(IDLE_SCREEN_POLL_MS).toBeLessThan(IDLE_SYNC_MS);
  });

  it("маршрут считает зрителем только явное active=1", () => {
    expect(liveRequestIsActive(new URLSearchParams("device=phone&active=1"))).toBe(true);
    expect(liveRequestIsActive(new URLSearchParams("device=phone&active=0"))).toBe(false);
    expect(liveRequestIsActive(new URLSearchParams("device=desktop"))).toBe(false);
  });
});
