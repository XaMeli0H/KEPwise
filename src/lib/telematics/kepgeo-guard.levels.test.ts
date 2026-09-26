// Уровни гарда KEPgeo (/qa 26.09, T3/U3/R1). Три обещания:
//  1. `undo` — право «изменять» без биллинга: при read_only подписки фирма может
//     разблокировать машину, убрать ночной график, увидеть и отозвать ссылку
//     клиенту (решение 9 и его расширение владельцем 26.09). `edit` — закрыт.
//  2. Каждое действие стоит на своём уровне: «убирающие» — `undo`, «добавляющие» —
//     `edit`. Действие, переехавшее на другой уровень, упадёт здесь.
//  3. Наблюдатель платформы без сессии поддержки получает свой отказ
//     («открой режим поддержки»), а не «нет прав, выдаёт администратор компании».
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/types/database";

let session: Partial<SessionContext> | null = null;
vi.mock("@/lib/auth/session", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/auth/session")>();
  return { ...real, getSessionContext: async () => session };
});
vi.mock("@/lib/telematics/positions-query", () => ({ kepgeoEnabledFor: async () => true }));
vi.mock("@/lib/telematics/sync-server", () => ({ parseCreds: async () => ({ apiKey: "k" }), trimMessage: (e: unknown) => String(e) }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const b = {
        select: () => b,
        eq: () => b,
        maybeSingle: async () => ({
          data:
            table === "telematics_connections"
              ? { provider: "kepgeo", enabled: true, config: { baseUrl: "http://kepgeo.test" } }
              : { organization_id: "org-1", external_id: "veh_1", plate: "B-KW 1", vehicle_id: "v1", lat: 52.5, lon: 13.4 },
          error: null,
        }),
      };
      return b;
    },
  }),
}));

const { firmContext, vehicleContext } = await import("./kepgeo-guard");

const editor = (over: Partial<SessionContext> = {}): Partial<SessionContext> => ({
  userId: "u1",
  email: "disp@firma.de",
  organization: { id: "org-1", timezone: "Europe/Berlin" } as SessionContext["organization"],
  company: null,
  isPlatformAdmin: false,
  observerMode: false,
  supportMode: false,
  membership: { is_owner: false, module_access: { kepgeo: "edit" } } as unknown as SessionContext["membership"],
  billing: { accessLevel: "full" } as SessionContext["billing"],
  ...over,
});
const readOnly = () => editor({ billing: { accessLevel: "read_only" } as SessionContext["billing"] });
const observer = () =>
  editor({ isPlatformAdmin: true, observerMode: true, supportMode: false, membership: null });

const digestOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return "ok";
  } catch (e) {
    return (e as { digest?: string }).digest ?? (e as Error).message;
  }
};

beforeEach(() => {
  session = editor();
});

describe("уровни гарда при read_only подписки", () => {
  it("vehicleContext: view и undo проходят, edit закрыт биллингом", async () => {
    session = readOnly();
    expect(await digestOf(vehicleContext("veh_1", "view"))).toBe("ok");
    expect(await digestOf(vehicleContext("veh_1", "undo"))).toBe("ok");
    expect(await digestOf(vehicleContext("veh_1", "edit"))).toBe("subscription_read_only");
  });

  it("firmContext: то же правило (снятие графика идёт через него)", async () => {
    session = readOnly();
    expect(await digestOf(firmContext("undo"))).toBe("ok");
    expect(await digestOf(firmContext("edit"))).toBe("subscription_read_only");
  });

  it("undo без права «изменять» — отказ правом, не биллингом", async () => {
    session = editor({ membership: { is_owner: false, module_access: { kepgeo: "view" } } as unknown as SessionContext["membership"] });
    expect(await digestOf(vehicleContext("veh_1", "undo"))).toBe("Forbidden");
  });
});

describe("наблюдатель платформы без сессии поддержки", () => {
  it("на любом уровне — свой отказ «открой режим поддержки»", async () => {
    session = observer();
    for (const level of ["view", "undo", "edit"] as const) {
      expect(await digestOf(vehicleContext("veh_1", level))).toBe("kgObserverSupportOnly");
      expect(await digestOf(firmContext(level))).toBe("kgObserverSupportOnly");
    }
  });

  it("с сессией поддержки — проходит", async () => {
    session = editor({ isPlatformAdmin: true, observerMode: true, supportMode: true, membership: null });
    expect(await digestOf(vehicleContext("veh_1", "view"))).toBe("ok");
  });
});

describe("каждое действие — на своём уровне", () => {
  const src = (f: string) => readFileSync(join(process.cwd(), "src/lib/actions", f), "utf8");
  const levelOf = (file: string, fn: string): string | null => {
    const body = src(file).split(`export async function ${fn}(`)[1]?.split(/\nexport /)[0] ?? "";
    return body.match(/(?:vehicleContext|scheduleContext)\([^,]+,\s*"(\w+)"\)/)?.[1] ?? null;
  };

  it.each([
    ["kepgeo.ts", "unblockVehicle", "undo"],
    ["kepgeo.ts", "listVehicleShares", "undo"],
    ["kepgeo.ts", "revokeVehicleShare", "undo"],
    ["kepgeo-events.ts", "clearSchedule", "undo"],
    ["kepgeo.ts", "blockVehicle", "edit"],
    ["kepgeo.ts", "refreshVehicle", "edit"],
    ["kepgeo.ts", "createVehicleShare", "edit"],
    ["kepgeo-events.ts", "saveSchedule", "edit"],
    ["kepgeo.ts", "vehicleAddress", "view"],
    ["kepgeo.ts", "vehicleEta", "view"],
  ])("%s %s → %s", (file, fn, level) => {
    expect(levelOf(file, fn)).toBe(level);
  });
});
