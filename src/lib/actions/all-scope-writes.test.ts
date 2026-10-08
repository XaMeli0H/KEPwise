// «Все локации» — только чтение и для действий мимо canEditModule (08.10).
//
// Справочник ассистента обещает: правку из общего вида (старая вкладка, прямой
// POST) приложение отклонит и ничего не сохранит. Гарды `hasModuleEditRight` и
// `assertCanWrite` закрывают это для модулей, но часть действий проверяет только
// isAdmin + canWrite (подписку) — и проходила в общем режиме:
//   • deleteEmployeeData — необратимое стирание по ст. 17 DSGVO (SG1/I4);
//   • setSupportAccess, setAiEnabled, approve/rejectSupportRequest, acceptAvv —
//     согласия и тумблеры компании, биллингом не гейтятся по замыслу (SG3);
//   • service-plan — отказывал безличным «Forbidden» вместо кода, который
//     объясняет, что сделать; discardUploadedEmployeeFile — отказ явный, не
//     только потому, что canEditModule в общем режиме закрыт.
// Каждое действие в общем режиме отказывает ДО базы; в обычном — идёт в базу,
// как раньше.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/types/database";

/** Сколько раз действие дошло до базы (любой клиент). */
let dbTouched = 0;

/** Клиент, который на любой вызов отвечает собой, а `await` даёт строку `{id}`. */
function anyDb(): unknown {
  const node: unknown = new Proxy(() => {}, {
    get: (_t, prop) => {
      if (prop === "then") return (resolve: (v: unknown) => unknown) => resolve({ data: [{ id: "x" }], error: null });
      return () => node;
    },
    apply: () => node,
  });
  return node;
}

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    dbTouched++;
    return anyDb();
  },
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    dbTouched++;
    return anyDb();
  },
}));

let session: SessionContext;
vi.mock("@/lib/auth/session", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/session")>()),
  getSessionContext: async () => session,
}));

const { deleteEmployeeData } = await import("./employee-data");
const { discardUploadedEmployeeFile } = await import("./personnel");
const org = await import("./organization");
const plan = await import("./service-plan");

const ORG = "11111111-1111-1111-1111-111111111111";
const DEPOT = "22222222-2222-2222-2222-222222222222";

function owner(all: boolean): SessionContext {
  return {
    userId: "u1",
    organization: { id: ORG, parent_id: null, is_demo: false },
    company: { id: ORG },
    depots: [
      { id: ORG, name: "", isHead: true },
      { id: DEPOT, name: "Süd", isHead: false },
    ],
    membership: { is_owner: true, module_access: {} },
    isPlatformAdmin: false,
    observerMode: false,
    supportMode: false,
    billing: null,
    scope: all
      ? { all: true, eligible: true, orgIds: [ORG, DEPOT], access: {} }
      : { all: false, eligible: true },
  } as unknown as SessionContext;
}

/** Код отказа: и из `{ error }`, и из брошенного ActionError (digest). */
async function refusal(run: () => Promise<unknown>): Promise<string | undefined> {
  try {
    const r = (await run()) as { error?: string } | undefined;
    return r?.error;
  } catch (e) {
    return (e as { digest?: string }).digest;
  }
}

beforeEach(() => {
  dbTouched = 0;
});

describe("общий режим: действия мимо canEditModule отказывают до базы", () => {
  beforeEach(() => {
    session = owner(true);
  });

  it("deleteEmployeeData — allLocPickToEdit, ничего не стёрто", async () => {
    expect(await deleteEmployeeData("e1")).toEqual({ ok: false, error: "allLocPickToEdit" });
    expect(dbTouched).toBe(0);
  });

  it("discardUploadedEmployeeFile — отказ, бакет не тронут", async () => {
    expect(await discardUploadedEmployeeFile(`${ORG}/employee-docs/e1/1-scan.pdf`)).toEqual({ ok: false });
    expect(dbTouched).toBe(0);
  });

  it.each([
    ["setSupportAccess", () => org.setSupportAccess(true)],
    ["setAiEnabled", () => org.setAiEnabled(false)],
    ["approveSupportRequest", () => org.approveSupportRequest("r1")],
    ["rejectSupportRequest", () => org.rejectSupportRequest("r1")],
    ["acceptAvv", () => org.acceptAvv()],
  ])("%s — allLocPickToEdit, без записи", async (_name, run) => {
    expect(await refusal(run)).toBe("allLocPickToEdit");
    expect(dbTouched).toBe(0);
  });

  it.each([
    ["saveServicePlanItem", () =>
      plan.saveServicePlanItem({ make: "VW", model: "Crafter", title: "Öl", icon: "oil" as never, intervalKm: 30000, intervalMonths: null })],
    ["setServicePlanItemArchived", () => plan.setServicePlanItemArchived("i1", true)],
    ["setServicePoint", () => plan.setServicePoint({ vehicleId: "v1", itemId: "i1", odometer: 1000 })],
    ["setServicePointSkipped", () => plan.setServicePointSkipped({ vehicleId: "v1", itemId: "i1", skipped: true })],
  ])("регламент: %s — код allLocPickToEdit, не Forbidden", async (_name, run) => {
    expect(await run()).toEqual({ ok: false, error: "allLocPickToEdit" });
    expect(dbTouched).toBe(0);
  });
});

describe("обычный режим: те же действия идут в базу, как раньше", () => {
  beforeEach(() => {
    session = owner(false);
  });

  it.each([
    ["deleteEmployeeData", () => deleteEmployeeData("e1")],
    ["setSupportAccess", () => org.setSupportAccess(true)],
    ["setAiEnabled", () => org.setAiEnabled(false)],
    ["approveSupportRequest", () => org.approveSupportRequest("r1")],
    ["acceptAvv", () => org.acceptAvv()],
    ["setServicePlanItemArchived", () => plan.setServicePlanItemArchived("i1", true)],
  ])("%s — не отказ режима, запрос к базе есть", async (_name, run) => {
    expect(await refusal(run)).not.toBe("allLocPickToEdit");
    expect(dbTouched).toBeGreaterThan(0);
  });
});
