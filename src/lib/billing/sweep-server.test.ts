import { describe, expect, it, vi } from "vitest";

const results: { data: unknown; error: { message: string } | null }[] = [];

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => {
      const res = results.shift() ?? { data: [], error: null };
      const chain: Record<string, unknown> = {};
      for (const k of ["select", "eq", "not", "lte"]) chain[k] = () => chain;
      chain.then = (ok: (v: unknown) => unknown) => Promise.resolve(res).then(ok);
      return chain;
    },
  }),
}));
vi.mock("@/lib/billing/mutate-server", () => ({ setSubscriptionState: vi.fn() }));

import { sweepSubscriptions } from "./sweep-server";

describe("sweepSubscriptions", () => {
  it("падает, если чтение просроченных триалов провалилось, а не отдаёт 0/0", async () => {
    results.length = 0;
    results.push({ data: null, error: { message: "boom" } }, { data: [], error: null });
    await expect(sweepSubscriptions()).rejects.toThrow(/read failed/);
  });
  it("падает, если провалилось чтение активных", async () => {
    results.length = 0;
    results.push({ data: [], error: null }, { data: null, error: { message: "boom" } });
    await expect(sweepSubscriptions()).rejects.toThrow(/read failed/);
  });
  it("без ошибок читает и возвращает нули", async () => {
    results.length = 0;
    await expect(sweepSubscriptions()).resolves.toEqual({ toReadOnly: 0, errors: 0 });
  });
});
