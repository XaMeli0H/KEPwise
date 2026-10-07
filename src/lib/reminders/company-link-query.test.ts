import { beforeEach, describe, expect, it, vi } from "vitest";

const state = { links: [] as unknown[], error: null as { message: string } | null, queried: 0, names: [] as unknown[] };
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    state.queried++;
    const q: Record<string, unknown> = {};
    for (const m of ["select", "eq", "or", "order"]) q[m] = () => q;
    q.limit = async () => ({ data: state.links, error: state.error });
    return { from: () => q };
  },
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: () => ({ select: () => ({ in: async () => ({ data: state.names }) }) }) }),
}));

const { pendingCompanyLinkReminders } = await import("./company-link-query");

const row = (over: Record<string, unknown>) => ({
  id: "l1", company_a: "A", company_b: "B", status: "proposed", a_confirmed_at: null, b_confirmed_at: null, ...over,
});
const run = (companyId: string, isOwner = true) => pendingCompanyLinkReminders({ companyId, isOwner, canWrite: true });

beforeEach(() => {
  state.links = [];
  state.error = null;
  state.queried = 0;
  state.names = [{ id: "A", name: "Firma A" }, { id: "B", name: "Firma B" }];
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("напоминание о связке: чьи строки", () => {
  it("мы сторона B: ждёт наша отметка b, имя берём у стороны A", async () => {
    state.links = [row({ a_confirmed_at: "2026-10-08T09:00:00Z" })];
    const [r] = await run("B");
    expect(r.key).toBe("company-link-l1");
    expect(r.titleParams).toEqual({ name: "Firma A" });
  });

  it("мы сторона A и уже подтвердили — строки нет", async () => {
    state.links = [row({ a_confirmed_at: "2026-10-08T09:00:00Z" })];
    expect(await run("A")).toEqual([]);
  });

  it("мы сторона A, ждём нас — имя берём у стороны B", async () => {
    state.links = [row({ b_confirmed_at: "2026-10-08T09:00:00Z" })];
    const [r] = await run("A");
    expect(r.titleParams).toEqual({ name: "Firma B" });
  });

  it("не собственник — чтение не делается вовсе", async () => {
    state.links = [row({})];
    expect(await run("A", false)).toEqual([]);
    expect(state.queried).toBe(0);
  });

  it("ошибка чтения не роняет ленту: пусто и запись в консоль", async () => {
    state.error = { message: "relation company_links does not exist" };
    expect(await run("A")).toEqual([]);
    expect(console.error).toHaveBeenCalled();
  });
});
