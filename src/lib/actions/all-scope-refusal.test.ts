// Устаревшая вкладка в «Все локации»: отказ гарда правки называет режим (/qa 08.10, U3).
//
// Вкладка открыта в одной локации, в соседней включили общий вид — кука одна на
// браузер, и сохранение из первой вкладки приходит уже в общем режиме. Гарды на
// canEditModule отказывали «Forbidden», и человек с правом правки читал «На этот
// раздел у тебя нет прав… выдаёт администратор». Теперь — `allLocPickToEdit`
// («выбери локацию…»), до базы. В обычном режиме отказ без права — прежний код.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/types/database";

let dbTouched = 0;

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

const fleet = await import("./fleet");
const personnel = await import("./personnel");
const employees = await import("./employees");
const photo = await import("./employee-photo");
const health = await import("./employee-health");
const data = await import("./employee-data");
const fuel = await import("./fuel-prices");
const imports = await import("./import");
const dfz = await import("./dfz");

const ORG = "11111111-1111-1111-1111-111111111111";
const DEPOT = "22222222-2222-2222-2222-222222222222";

/** Диспетчер (не админ): автопарк и кадры — «изменять», топливо — «изменять». */
function member(all: boolean, level: "edit" | "view"): SessionContext {
  const module_access = { fleet: level, hr: level, fuel: level };
  return {
    userId: "u1",
    organization: { id: ORG, parent_id: null, is_demo: false },
    company: { id: ORG },
    depots: [
      { id: ORG, name: "", isHead: true },
      { id: DEPOT, name: "Süd", isHead: false },
    ],
    membership: { id: "m1", is_owner: false, module_access },
    isPlatformAdmin: false,
    observerMode: false,
    supportMode: false,
    billing: null,
    scope: all
      ? { all: true, eligible: true, orgIds: [ORG, DEPOT], access: { [ORG]: { is_owner: false, module_access }, [DEPOT]: { is_owner: false, module_access } } }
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

const GUARDS: [string, () => Promise<unknown>][] = [
  ["fleet.ts requireFleetAccess (recordOdometer)", () => fleet.recordOdometer("v1", 1000)],
  ["personnel.ts requirePersonnelAccess (addEmployeeDocument)", () =>
    personnel.addEmployeeDocument({ employee_id: "e1" } as never)],
  ["employees.ts requireEmployeeAccess (createEmployee)", () => employees.createEmployee({ full_name: "X" })],
  ["employee-photo.ts requireEmployeeAccess (setEmployeePhoto)", () =>
    photo.setEmployeePhoto({ employee_id: "e1", path: `${ORG}/employees/e1/a.jpg` })],
  ["employee-health.ts setSevereDisability", () => health.setSevereDisability("e1", true)],
  ["employee-data.ts exportEmployeeData", () => data.exportEmployeeData("e1")],
  ["fuel-prices.ts requireFuelEdit (то же правило в остальных гардах)", () =>
    fuel.deletePrice("p1")],
  ["dfz.ts requireFleetAccess (issueDfzCopy)", () =>
    dfz.issueDfzCopy({ vehicleId: "v1", employeeId: "e1", on: "2026-11-05", linkSent: false })],
];

beforeEach(() => {
  dbTouched = 0;
});

describe("общий режим, право правки есть: отказ — «выбери локацию», не «нет прав»", () => {
  beforeEach(() => {
    session = member(true, "edit");
  });

  it.each(GUARDS)("%s — allLocPickToEdit, до базы", async (_name, run) => {
    expect(await refusal(run)).toBe("allLocPickToEdit");
    expect(dbTouched).toBe(0);
  });
});

describe("обычный режим, права правки нет: отказ прежний", () => {
  beforeEach(() => {
    session = member(false, "view");
  });

  it.each(GUARDS)("%s — Forbidden/forbidden, как раньше", async (_name, run) => {
    expect(await refusal(run)).toMatch(/^(Forbidden|forbidden)$/);
    expect(dbTouched).toBe(0);
  });
});

// C7 (ревью Batch A, 08.10): импорт в общем режиме. Раньше секции получали отказ
// строкой в `errors` — мастер показывал её как есть, и человек читал буквальное
// «allLocPickToEdit». Теперь importAll отказывает целиком в самом начале, кодом
// ActionError (клиент его переводит), до архива и до базы.
describe("importAll в «Все локации»", () => {
  const payload = {
    vehicles: [],
    employees: [{ full_name: "Anna" }],
    cards: [],
    fuel: [],
    leaves: [],
    damages: [],
    inventory: [],
  } as never;

  it("отказ allLocPickToEdit брошенным кодом, до базы", async () => {
    session = member(true, "edit");
    expect(await refusal(() => imports.importAll(payload))).toBe("allLocPickToEdit");
    expect(dbTouched).toBe(0);
  });

  it("обычный режим без права — прежняя сводка секции, не брошенный код", async () => {
    session = member(false, "view");
    const r = (await imports.importAll(payload)) as { employees?: { errors: string[] } };
    expect(r.employees?.errors).toEqual(["no permission"]);
  });
});
