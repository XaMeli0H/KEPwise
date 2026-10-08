// @vitest-environment node
// Граница досье по правам в КАЖДОЙ локации (SG3): session.depots — только список, где
// человек состоит, прав там нет. Право «Отчёты» в одной локации не открывает соседнюю.
import { describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/types/database";
import { reportOrgIdsForUser } from "./report-access-server";

type Row = { organization_id: string; user_id: string; is_owner: boolean; is_active: boolean; module_access: Record<string, string> };

function fakeDb(rows: Row[], error: { message: string } | null = null) {
  const filters: [string, string, unknown][] = [];
  const b: Record<string, unknown> = {};
  Object.assign(b, {
    select: () => b,
    eq: (c: string, v: unknown) => (filters.push(["eq", c, v]), b),
    in: (c: string, v: unknown) => (filters.push(["in", c, v]), b),
    then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => {
      let out: Record<string, unknown>[] = rows;
      for (const [op, c, v] of filters) {
        if (op === "eq") out = out.filter((r) => r[c] === v);
        if (op === "in") out = out.filter((r) => (v as unknown[]).includes(r[c]));
      }
      return Promise.resolve(error ? { data: null, error } : { data: out, error: null }).then(res, rej);
    },
  });
  const from = vi.fn(() => b);
  return { db: { from } as never, from, filters };
}

const session = (over: Partial<SessionContext> = {}) =>
  ({
    userId: "u1",
    membership: { is_owner: false, module_access: { reports: "view" } },
    organization: { id: "d-head" },
    company: { id: "d-head" },
    depots: [
      { id: "d-head", name: "", isHead: true, federal_state: null },
      { id: "d-nord", name: "Nord", isHead: false, federal_state: null },
      { id: "d-sud", name: "Süd", isHead: false, federal_state: null },
      { id: "d-west", name: "West", isHead: false, federal_state: null },
    ],
    isPlatformAdmin: false,
    observerMode: false,
    supportMode: false,
    scope: { all: false, eligible: false },
    ...over,
  }) as unknown as SessionContext;

const m = (org: string, extra: Partial<Row> = {}): Row => ({
  organization_id: org, user_id: "u1", is_owner: false, is_active: true, module_access: {}, ...extra,
});

describe("reportOrgIdsForUser — локации с правом", () => {
  it("локация без права «Отчёты» (только автопарк) не входит в границу", async () => {
    const { db, filters } = fakeDb([
      m("d-head", { module_access: { reports: "view" } }),
      m("d-nord", { module_access: { fleet: "edit" } }),
      m("d-sud", { is_owner: true }),
      m("d-west", { module_access: { admin: "edit" } }),
    ]);
    expect((await reportOrgIdsForUser(db, session())).sort()).toEqual(["d-head", "d-sud", "d-west"]);
    // Чтение ограничено человеком сессии и его депо.
    expect(filters).toContainEqual(["eq", "user_id", "u1"]);
    expect(filters).toContainEqual(["eq", "is_active", true]);
    expect(filters).toContainEqual(["in", "organization_id", ["d-head", "d-nord", "d-sud", "d-west"]]);
  });

  it("выключенное членство и чужой человек не открывают локацию", async () => {
    const { db } = fakeDb([
      m("d-head", { module_access: { reports: "view" } }),
      m("d-nord", { is_active: false, is_owner: true }),
      m("d-sud", { user_id: "someone-else", is_owner: true }),
    ]);
    expect(await reportOrgIdsForUser(db, session())).toEqual(["d-head"]);
  });

  it("reports: none не считается правом", async () => {
    const { db } = fakeDb([m("d-head", { module_access: { reports: "view" } }), m("d-nord", { module_access: { reports: "none" } })]);
    expect(await reportOrgIdsForUser(db, session())).toEqual(["d-head"]);
  });

  it("провайдер-наблюдатель в сессии поддержки — только организация сессии, база не читается", async () => {
    const { db, from } = fakeDb([]);
    const s = session({ membership: null, isPlatformAdmin: true, observerMode: true, supportMode: true, organization: { id: "d-sud" } as never });
    expect(await reportOrgIdsForUser(db, s)).toEqual(["d-sud"]);
    expect(from).not.toHaveBeenCalled();
  });

  it("наблюдатель без сессии поддержки и человек без членства — пусто без запроса", async () => {
    const { db, from } = fakeDb([]);
    expect(await reportOrgIdsForUser(db, session({ membership: null, isPlatformAdmin: true, observerMode: true }))).toEqual([]);
    expect(await reportOrgIdsForUser(db, session({ membership: null }))).toEqual([]);
    expect(await reportOrgIdsForUser(db, session({ depots: [], companies: [] }))).toEqual([]);
    expect(from).not.toHaveBeenCalled();
  });

  it("ошибка чтения — исключение, а не «все депо» (fail-closed)", async () => {
    const { db } = fakeDb([], { message: "boom" });
    await expect(reportOrgIdsForUser(db, session())).rejects.toThrow();
  });
});
