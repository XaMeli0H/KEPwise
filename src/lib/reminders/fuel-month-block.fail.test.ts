// Строка про месяцы топлива не должна ронять ленту напоминаний: любой сбой до чтения
// (клиент сессии, поиск головы компании) — это «молчим», а не исключение наружу.
import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ clientFails: false, headFails: false }));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    if (state.clientFails) throw new Error("cookies unavailable");
    return {};
  },
}));
vi.mock("@/lib/fuel-audit/fuel-org-server", () => ({
  fuelHeadOf: async (id: string) => {
    if (state.headFails) throw new Error("organizations read failed");
    return id;
  },
}));

import { loadFuelBellInputCached } from "./fuel-month-block";

describe("loadFuelBellInputCached — сбой не роняет ленту", () => {
  it("клиент сессии не создался — null", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    state.clientFails = true;
    await expect(loadFuelBellInputCached("org-a", "2026-10-20")).resolves.toBeNull();
    state.clientFails = false;
  });

  it("голова компании не нашлась — null", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    state.headFails = true;
    await expect(loadFuelBellInputCached("org-b", "2026-10-20")).resolves.toBeNull();
    state.headFails = false;
  });
});
