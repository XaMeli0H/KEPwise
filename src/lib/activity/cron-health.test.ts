import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { CRON_STALE_HOURS, cronTrailersOk, isCronStale, trailerFailed } from "./cron-health";

// Ночной аудит 27.09, INFRA M2/M3: прогон горел зелёным, когда прицеп
// сообщал о сбое массивом или счётчиком, а не ключом `error`.
describe("cronTrailersOk", () => {
  const clean = {
    subscriptions: { toReadOnly: 0, errors: 0 },
    telematics: { orgs: 2, updated: 5, errors: 0, skipped: 0 },
    imports: { runs: 1, deleted: 1, errors: [] },
    activity: { events: 0, presence: 0, perf: 0, health: 0, pings: 0, errors: [] },
    vehicleDays: { companies: 3, errors: 0 },
    reportExports: { orgs: 0, removed: 0, errors: [] },
    dismissals: { archived: 1, notReleased: 0, failed: 0 },
    sickNotes: { orgs: 2, removed: 0, errors: 0 },
  };

  it("всё чисто — зелёный", () => {
    expect(cronTrailersOk(clean)).toBe(true);
  });

  it("ключ error (свой catch роута) — красный", () => {
    expect(cronTrailersOk({ ...clean, imports: { error: "failed" } })).toBe(false);
  });

  it("непустой массив errors — красный", () => {
    expect(cronTrailersOk({ ...clean, imports: { runs: 1, deleted: 0, errors: ["x"] } })).toBe(false);
    expect(cronTrailersOk({ ...clean, reportExports: { orgs: 1, removed: 0, errors: ["y"] } })).toBe(false);
  });

  it("счётчик errors у сканов больничных — красный", () => {
    expect(cronTrailersOk({ ...clean, sickNotes: { orgs: 2, removed: 0, errors: 1 } })).toBe(false);
  });

  it("счётчик errors у телематики и замера парка — красный", () => {
    expect(cronTrailersOk({ ...clean, telematics: { orgs: 1, updated: 0, errors: 1, skipped: 0 } })).toBe(false);
    expect(cronTrailersOk({ ...clean, vehicleDays: { companies: 1, errors: 2 } })).toBe(false);
  });

  it("телематика не успела фирмы по бюджету — красный", () => {
    expect(cronTrailersOk({ ...clean, telematics: { orgs: 3, updated: 0, errors: 0, skipped: 2 } })).toBe(false);
  });

  it("кадровый прицеп: failed или notReleased — красный", () => {
    expect(cronTrailersOk({ ...clean, dismissals: { archived: 0, notReleased: 1, failed: 0 } })).toBe(false);
    expect(cronTrailersOk({ ...clean, dismissals: { archived: 0, notReleased: 0, failed: 1 } })).toBe(false);
    // Уволенный в архиве, а вход открыт (197) — тоже сбой, а не зелёный прогон.
    expect(cronTrailersOk({ ...clean, dismissals: { archived: 1, notReleased: 0, failed: 0, accessClosed: 0, accessNotClosed: 1 } })).toBe(false);
    expect(cronTrailersOk({ ...clean, dismissals: { archived: 1, notReleased: 0, failed: 0, accessClosed: 1, accessNotClosed: 0 } })).toBe(true);
  });

  it("сбой самого биллинга — красный", () => {
    expect(cronTrailersOk({ ...clean, subscriptions: { toReadOnly: 0, errors: 3 } })).toBe(false);
  });

  it("незапущенный прицеп (null) не считается сбоем", () => {
    expect(trailerFailed(null)).toBe(false);
    expect(trailerFailed(undefined)).toBe(false);
  });
});

describe("isCronStale", () => {
  const now = new Date("2026-09-27T12:00:00Z");
  it("прогон этой ночью — свежий", () => {
    expect(isCronStale("2026-09-27T03:00:05Z", now)).toBe(false);
  });
  it(`ровно ${CRON_STALE_HOURS} ч — ещё свежий, дольше — протух`, () => {
    expect(isCronStale("2026-09-26T10:00:00Z", now)).toBe(false);
    expect(isCronStale("2026-09-26T09:59:00Z", now)).toBe(true);
  });
  it("пропущенная ночь — протух", () => {
    expect(isCronStale("2026-09-26T03:00:00Z", new Date("2026-09-27T06:00:00Z"))).toBe(true);
  });
  it("нет прогона или мусор вместо даты — протух", () => {
    expect(isCronStale(null, now)).toBe(true);
    expect(isCronStale("не дата", now)).toBe(true);
  });
});

describe("ночной крон: порядок и полнота", () => {
  const src = readFileSync("src/app/api/platform/subscriptions-sweep/route.ts", "utf8");
  const code = src.replace(/^\s*\/\/.*$/gm, "");

  it("биллинг, увольнения и сканы больничных идут до телематики, запись прогона — тоже", () => {
    const tele = code.indexOf("runTelematicsSweep(");
    for (const first of ["sweepSubscriptions(", "sweepDueDismissals(", "sweepOrphanSickNotes(", "recordCronRun("]) {
      expect(code.indexOf(first), first).toBeGreaterThan(-1);
      expect(code.indexOf(first), first).toBeLessThan(tele);
    }
  });

  it("уборка копий передачи — последний прицеп до записи прогона", () => {
    const sweep = code.indexOf("sweepTransferOrphans(");
    expect(sweep).toBeGreaterThan(code.indexOf("sweepWorktime("));
    expect(sweep).toBeLessThan(code.indexOf("recordCronRun("));
  });

  it("телематика получает срок, а итог считается через cronTrailersOk", () => {
    expect(code).toMatch(/runTelematicsSweep\(\{\s*deadline:/);
    expect(code).toContain("cronTrailersOk(");
    expect(code).not.toMatch(/"error" in r\b/);
  });

  it("в итог попадают все прицепы, включая сканы больничных", () => {
    const done = code.slice(code.indexOf("const done ="), code.indexOf("};", code.indexOf("const done =")));
    for (const k of ["subscriptions", "dismissals", "sickNotes", "transferOrphans", "imports", "fuelStatements", "activity", "vehicleDays", "reportExports"]) {
      expect(done, k).toContain(k);
    }
  });
});

describe("драйвер KEPgeo: таймаут на каждый запрос", () => {
  for (const f of ["src/lib/telematics/kepgeo.ts"]) {
    it(f, () => {
      const s = readFileSync(f, "utf8");
      const fetches = s.match(/await fetch\(/g)?.length ?? 0;
      const timeouts = s.match(/signal: AbortSignal\.timeout\(/g)?.length ?? 0;
      expect(fetches).toBeGreaterThan(0);
      expect(timeouts).toBe(fetches);
    });
  }
});
