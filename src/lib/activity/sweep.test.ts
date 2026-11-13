import { describe, expect, it, vi } from "vitest";

// Подставной сервисный клиент: любая цепочка вызовов возвращает сама себя и «дожидается»
// ответом по таблице и виду операции. Записываем, что и как трогали.
type Call = { table: string; op: "select" | "delete" | "update"; lt: unknown[][] };
const calls: Call[] = [];
const answers = new Map<string, { id: string }[][]>();
const fake = {
  from(table: string) {
    const call: Call = { table, op: "select", lt: [] };
    calls.push(call);
    const builder: Record<string, unknown> = {};
    const chain = new Proxy(builder, {
      get(_t, prop: string) {
        if (prop === "then") {
          return (resolve: (v: unknown) => void) => {
            const queue = answers.get(`${call.table}:${call.op}`);
            resolve({ data: queue?.shift() ?? [], error: null });
          };
        }
        return (...args: unknown[]) => {
          if (prop === "delete") call.op = "delete";
          if (prop === "update") call.op = "update";
          if (prop === "lt") call.lt.push(args);
          return chain;
        };
      },
    });
    return chain;
  },
  get storage(): never {
    throw new Error("чистка статистики не должна трогать хранилище файлов");
  },
};
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fake }));

import { SWEEP_BATCH, retentionCutoffs, sweepActivity } from "./sweep";

describe("retentionCutoffs", () => {
  it("события — 90 дней, присутствие — 30", () => {
    const now = new Date("2026-09-13T03:00:00Z");
    expect(retentionCutoffs(now)).toEqual({
      events: "2026-06-15T03:00:00.000Z",
      presence: "2026-08-14T03:00:00.000Z",
      samples: "2026-08-14T03:00:00.000Z",
    });
  });
});

describe("SWEEP_BATCH", () => {
  it("список id помещается в URL за шлюзом (Kong 8 КБ, Cloudflare 16 КБ ≈ 400 UUID)", () => {
    expect(SWEEP_BATCH).toBeLessThanOrEqual(150);
  });
});

describe("sweepActivity: граница чистки", () => {
  // Заказ владельца 13.11.2026: фото, загруженные в акт, остаются у клиента всегда. Чистка
  // касается только служебных журналов — ни фото, ни актов, ни файлов.
  it("чистка трогает только служебные журналы — не фото, не акты и не хранилище", async () => {
    calls.length = 0;
    answers.clear();
    await sweepActivity(new Date("2026-11-13T03:00:00Z"));
    const touched = [...new Set(calls.map((c) => c.table))].sort();
    expect(touched).toEqual([
      "ai_query_log", "ai_usage_events", "health_samples", "perf_samples", "presence", "presence_samples", "usage_events",
    ]);
    for (const table of touched) expect(table).not.toMatch(/photo|damage|report|document|file|inspection|handover/);
  });
});
