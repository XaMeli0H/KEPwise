// Гард правки «Инвентаря» (task 4, 08.10): инвентарь общий на фирму, поэтому «Все локации»
// правку не закрывает; отказ без права — прежний, read-only подписки — своя ошибка.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/types/database";

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
}));

let session: SessionContext;
vi.mock("@/lib/auth/session", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/session")>()),
  getSessionContext: async () => session,
}));

const { requireInventoryEdit } = await import("./require-server");
const { SubscriptionReadOnlyError } = await import("@/lib/auth/session");

const ORG = "11111111-1111-1111-1111-111111111111";

function member(opts: { all?: boolean; level?: "edit" | "view"; accessLevel?: "full" | "read_only" }): SessionContext {
  const module_access = { inventory: opts.level ?? "edit" };
  return {
    userId: "u1",
    organization: { id: ORG, parent_id: null, is_demo: false },
    company: { id: ORG },
    depots: [{ id: ORG, name: "", isHead: true }],
    membership: { id: "m1", is_owner: false, module_access },
    isPlatformAdmin: false,
    observerMode: false,
    supportMode: false,
    billing: opts.accessLevel ? { accessLevel: opts.accessLevel } : null,
    scope: opts.all
      ? { all: true, eligible: true, orgIds: [ORG], access: { [ORG]: { is_owner: false, module_access } } }
      : { all: false, eligible: true },
  } as unknown as SessionContext;
}

async function refusal(): Promise<unknown> {
  try {
    await requireInventoryEdit();
  } catch (e) {
    return e;
  }
  return null;
}

describe("requireInventoryEdit", () => {
  beforeEach(() => {
    session = member({});
  });

  it("право есть — сессия", async () => {
    expect(await refusal()).toBeNull();
  });

  it("«Все локации» правку не закрывает", async () => {
    session = member({ all: true });
    expect(await refusal()).toBeNull();
  });

  it("нет права — errNoRightsHere, в общем режиме тоже (не allLocPickToEdit: правка не закрыта режимом)", async () => {
    session = member({ level: "view" });
    expect((await refusal() as { digest?: string }).digest).toBe("errNoRightsHere");
    session = member({ all: true, level: "view" });
    expect((await refusal() as { digest?: string }).digest).toBe("errNoRightsHere");
  });

  it("подписка только для чтения — SubscriptionReadOnlyError, в общем режиме тоже", async () => {
    session = member({ accessLevel: "read_only" });
    expect(await refusal()).toBeInstanceOf(SubscriptionReadOnlyError);
    session = member({ all: true, accessLevel: "read_only" });
    expect(await refusal()).toBeInstanceOf(SubscriptionReadOnlyError);
  });

  it("нет права и read-only — всё равно «нет прав»", async () => {
    session = member({ level: "view", accessLevel: "read_only" });
    expect((await refusal() as { digest?: string }).digest).toBe("errNoRightsHere");
  });
});
