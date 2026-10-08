// «Это в другой твоей локации» (/qa 08.10, U2): поиск записи перед notFound()
// карточки — только по своим локациям, кроме активной, и только когда их больше одной.
import { describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/types/database";
import { otherDepots, recordInOtherDepot } from "./record-elsewhere";

const UUID = "11111111-1111-4111-8111-111111111111";
const session = {
  organization: { id: "H" },
  depots: [
    { id: "H", name: "", isHead: true },
    { id: "S", name: "Süd", isHead: false },
    { id: "N", name: "Nord", isHead: false },
  ],
} as unknown as SessionContext;

/** Цепочка PostgREST, запоминающая вызовы; отвечает `row`. */
function fakeClient(row: { organization_id: string } | null) {
  const calls: unknown[][] = [];
  const chain = {
    select: (...a: unknown[]) => (calls.push(["select", ...a]), chain),
    eq: (...a: unknown[]) => (calls.push(["eq", ...a]), chain),
    in: (...a: unknown[]) => (calls.push(["in", ...a]), chain),
    maybeSingle: async () => ({ data: row, error: null }),
  };
  const from = vi.fn((table: string) => (calls.push(["from", table]), chain));
  return { client: { from } as never, calls, from };
}

describe("otherDepots", () => {
  it("свои локации без активной", () => {
    expect(otherDepots(session).map((d) => d.id)).toEqual(["S", "N"]);
  });
});

describe("recordInOtherDepot", () => {
  it("запись в другой своей локации — эта локация; ищем только среди своих, кроме активной", async () => {
    const { client, calls } = fakeClient({ organization_id: "S" });
    expect((await recordInOtherDepot(client, "vehicles", UUID, session))?.name).toBe("Süd");
    expect(calls).toContainEqual(["from", "vehicles"]);
    expect(calls).toContainEqual(["eq", "id", UUID]);
    expect(calls).toContainEqual(["in", "organization_id", ["S", "N"]]);
  });

  it("не нашлась (или RLS не показала) — null", async () => {
    const { client } = fakeClient(null);
    expect(await recordInOtherDepot(client, "employees", UUID, session)).toBeNull();
  });

  it("строка из локации не из списка — null (чужие фирмы — не этот помощник)", async () => {
    const { client } = fakeClient({ organization_id: "X" });
    expect(await recordInOtherDepot(client, "employees", UUID, session)).toBeNull();
  });

  it("одна локация или id не uuid — без запроса", async () => {
    const one = { organization: { id: "H" }, depots: [{ id: "H", name: "", isHead: true }] } as unknown as SessionContext;
    const a = fakeClient({ organization_id: "H" });
    expect(await recordInOtherDepot(a.client, "vehicles", UUID, one)).toBeNull();
    expect(a.from).not.toHaveBeenCalled();
    const b = fakeClient({ organization_id: "S" });
    expect(await recordInOtherDepot(b.client, "vehicles", "new", session)).toBeNull();
    expect(b.from).not.toHaveBeenCalled();
  });
});

describe("карточки зовут поиск перед notFound()", () => {
  it("автопарк и сотрудники", async () => {
    const { readFileSync } = await import("node:fs");
    const fleet = readFileSync("src/app/(app)/fleet/[id]/page.tsx", "utf8");
    const emp = readFileSync("src/app/(app)/employees/[id]/page.tsx", "utf8");
    expect(fleet).toMatch(/recordInOtherDepot\(supabase, "vehicles", id, session\)/);
    expect(emp).toMatch(/recordInOtherDepot\(supabase, "employees", id, session\)/);
  });
});
