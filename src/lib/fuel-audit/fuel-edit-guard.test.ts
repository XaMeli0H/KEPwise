// Гард записи в «Топливо» называет ПРИЧИНУ отказа. Человек с правом записи, у фирмы которого
// подписка в режиме чтения, должен прочитать про подписку, а не «на этот раздел у тебя нет
// прав… выдаёт администратор» — права у него есть, и администратор ему не поможет.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/types/database";

vi.mock("server-only", () => ({}));

let session: SessionContext | null;
vi.mock("@/lib/auth/session", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/session")>()),
  getSessionContext: async () => session,
}));

const { requireFuelEdit } = await import("./fuel-edit-guard");

const ORG = "11111111-1111-1111-1111-111111111111";
function member(fuel: "edit" | "view", over: Partial<SessionContext> = {}): SessionContext {
  return {
    userId: "u1",
    organization: { id: ORG, parent_id: null, is_demo: false },
    company: { id: ORG },
    depots: [{ id: ORG, name: "", isHead: true }],
    membership: { id: "m1", is_owner: false, module_access: { fuel } },
    isPlatformAdmin: false,
    observerMode: false,
    supportMode: false,
    ...over,
  } as unknown as SessionContext;
}
const digestOf = async () => {
  try {
    await requireFuelEdit();
    return null;
  } catch (e) {
    return (e as { digest?: string }).digest ?? String(e);
  }
};

describe("requireFuelEdit — причина отказа", () => {
  beforeEach(() => {
    session = null;
  });

  it("право записи и подписка в порядке — сессия", async () => {
    session = member("edit");
    await expect(requireFuelEdit()).resolves.toBe(session);
  });

  it("право есть, подписка только для чтения — код подписки, а не «нет прав»", async () => {
    session = member("edit", { billing: { accessLevel: "read_only" } } as Partial<SessionContext>);
    expect(await digestOf()).toBe("subscription_read_only");
  });

  it("права записи нет — «нет прав», какой бы ни была подписка", async () => {
    session = member("view");
    expect(await digestOf()).toBe("Forbidden");
    session = member("view", { billing: { accessLevel: "read_only" } } as Partial<SessionContext>);
    expect(await digestOf()).toBe("Forbidden");
  });

  it("сессии нет — Unauthorized", async () => {
    expect(await digestOf()).toBe("Unauthorized");
  });
});
