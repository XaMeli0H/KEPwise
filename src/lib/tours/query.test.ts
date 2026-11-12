import { describe, expect, it } from "vitest";
import { byTourNumber } from "./query";

describe("byTourNumber — порядок туров в списках", () => {
  it("номер — как число: T2 раньше T10", () => {
    const tours = ["T1", "T10", "T11", "T12", "T2", "T3", "FLEX", "t4"].map((tour_number) => ({ tour_number }));
    expect(tours.sort(byTourNumber).map((t) => t.tour_number)).toEqual(["FLEX", "T1", "T2", "T3", "t4", "T10", "T11", "T12"]);
  });
});

// ── getFlexNorm: сбой чтения не выдаём за «норма не задана» ──────────────────
import { vi } from "vitest";

const flexRead = vi.hoisted(() => ({ result: { data: null, error: null } as { data: unknown; error: unknown } }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => flexRead.result }) }) }),
  }),
}));

import { getFlexNorm } from "./query";

describe("getFlexNorm — норма курьеров без тура", () => {
  it("строка есть — число", async () => {
    flexRead.result = { data: { flex_km_norm: 200 }, error: null };
    expect(await getFlexNorm("org")).toEqual({ norm: 200, failed: false });
  });
  it("строки нет — не задана, это не сбой", async () => {
    flexRead.result = { data: null, error: null };
    expect(await getFlexNorm("org")).toEqual({ norm: null, failed: false });
  });
  it("сбой чтения — failed, а не «не задана»", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    flexRead.result = { data: null, error: { message: "boom" } };
    expect(await getFlexNorm("org")).toEqual({ norm: null, failed: true });
    spy.mockRestore();
  });
});
