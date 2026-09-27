import { describe, expect, it } from "vitest";
import { TELEMATICS_FETCH_TIMEOUT_MS, TELEMATICS_SWEEP_BUDGET_MS, deadlineAt, deadlineIn } from "./budget";
import { createRevealDriver } from "./reveal";

describe("бюджет телематики", () => {
  it("срок в будущем — не истёк, остаток считается", () => {
    let t = 1_000;
    const d = deadlineAt(5_000, () => t);
    expect(d.expired()).toBe(false);
    expect(d.remainingMs()).toBe(4_000);
    t = 5_000;
    expect(d.expired()).toBe(true);
    expect(d.remainingMs()).toBe(0);
    t = 9_000;
    expect(d.remainingMs()).toBe(0);
  });

  it("deadlineIn отсчитывает от текущего момента", () => {
    let t = 100;
    const d = deadlineIn(50, () => t);
    t = 149;
    expect(d.expired()).toBe(false);
    t = 150;
    expect(d.expired()).toBe(true);
  });

  it("бюджет и таймаут запроса укладываются в maxDuration = 300 с с запасом на запись прогона", () => {
    // Худший случай Reveal: токен + запрос + повтор после 401 — три таймаута.
    expect(TELEMATICS_SWEEP_BUDGET_MS + 3 * TELEMATICS_FETCH_TIMEOUT_MS).toBeLessThan(300_000);
  });

  it("Reveal: вышло время — следующую машину не запрашиваем", async () => {
    const calls: string[] = [];
    const orig = globalThis.fetch;
    globalThis.fetch = (async (url: string) => {
      calls.push(String(url));
      if (String(url).endsWith("/token")) return new Response("tok");
      return new Response(JSON.stringify({ CurrentOdometer: 1234 }));
    }) as typeof fetch;
    try {
      let n = 0;
      // Истекает после первой машины.
      const deadline = { expired: () => n++ >= 1, remainingMs: () => 0 };
      const driver = createRevealDriver({}, { username: "u", password: "p", appId: "a" });
      const out = await driver.getOdometers(["A", "B", "C"], { deadline });
      expect([...out.keys()]).toEqual(["A"]);
      expect(calls.filter((c) => c.includes("/status"))).toHaveLength(1);
    } finally {
      globalThis.fetch = orig;
    }
  });
});

describe("ночной обход: срок проверяется перед каждой фирмой", () => {
  it("истёкший срок — фирма в skipped, синк не начинается", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync("src/lib/telematics/sync-server.ts", "utf8");
    const loop = src.slice(src.indexOf("for (const c of connections"));
    const check = loop.indexOf("opts.deadline?.expired()");
    const sync = loop.indexOf("syncOrgTelematics(");
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(sync);
    expect(loop.slice(check, sync)).toContain("skipped += 1");
  });
});
