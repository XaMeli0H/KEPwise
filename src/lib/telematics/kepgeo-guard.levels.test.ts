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
// Организация найденной точки и список, по которому её искали (`in`), — для «Hauptstandort».
let rowOrg = "org-1";
let searchedIn: string[] = [];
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
        in: (_c: string, ids: string[]) => {
          if (table === "vehicle_positions") searchedIn = ids;
          return b;
        },
        limit: () => b,
        maybeSingle: async () => ({
          data:
            table === "telematics_connections"
              ? { provider: "kepgeo", enabled: true, config: { baseUrl: "http://kepgeo.test" } }
              : { organization_id: rowOrg, external_id: "veh_1", plate: "B-KW 1", vehicle_id: "v1", lat: 52.5, lon: 13.4 },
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
  scope: { all: false, eligible: false },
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
  rowOrg = "org-1";
  searchedIn = [];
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
    ["kepgeo.ts", "blockVehicle", "edit"],
    ["kepgeo.ts", "refreshVehicle", "edit"],
  ])("%s %s → %s", (file, fn, level) => {
    expect(levelOf(file, fn)).toBe(level);
  });
});

// 29.10 (владелец): в «Hauptstandort» карта — машины всех депо. Команда машине депо
// решается правом в ЭТОМ депо: «изменять» в головной чужое депо не открывает, а
// «смотреть» там — не повод для блокировки.
describe("«Hauptstandort»: машины всех депо", () => {
  const head = () =>
    editor({
      organization: { id: "head", timezone: "Europe/Berlin" } as SessionContext["organization"],
      company: { id: "head" } as SessionContext["company"],
      scope: {
        all: true,
        eligible: true,
        viaHead: true,
        pick: false,
        orgIds: ["head", "dep-edit", "dep-view", "dep-none"],
        access: {
          head: { is_owner: false, module_access: { kepgeo: "edit" } },
          "dep-edit": { is_owner: false, module_access: { kepgeo: "edit" } },
          "dep-view": { is_owner: false, module_access: { kepgeo: "view" } },
          "dep-none": { is_owner: false, module_access: { fleet: "edit" } },
        },
      } as SessionContext["scope"],
    });

  it("машину ищут во всех депо с правом «KEPgeo», без права — нет", async () => {
    session = head();
    rowOrg = "dep-view";
    expect(await digestOf(vehicleContext("veh_1", "view"))).toBe("ok");
    expect(searchedIn).toEqual(["head", "dep-edit", "dep-view"]);
  });

  it("блокировать — только где «изменять» в депо машины", async () => {
    session = head();
    rowOrg = "dep-edit";
    expect(await digestOf(vehicleContext("veh_1", "edit"))).toBe("ok");
    rowOrg = "dep-view";
    expect(await digestOf(vehicleContext("veh_1", "edit"))).toBe("Forbidden");
    expect(await digestOf(vehicleContext("veh_1", "undo"))).toBe("Forbidden");
  });

  // Ревью безопасности 29.10: «изменять» в одном депо не открывает из «Hauptstandort»
  // действий всей фирмы (зоны и пр.) — только команды машине и график, где каждая
  // машина затем сверяется с её депо.
  it("право только в депо: действия фирмы закрыты, команды машине этого депо — нет", async () => {
    const s = head();
    session = { ...s, membership: { is_owner: false, module_access: { kepgeo: "view" } } as unknown as SessionContext["membership"] };
    expect(await digestOf(firmContext("edit"))).toBe("Forbidden");
    expect(await digestOf(firmContext("edit", undefined, { perVehicle: true }))).toBe("ok");
    rowOrg = "dep-edit";
    expect(await digestOf(vehicleContext("veh_1", "edit"))).toBe("ok");
  });

  it("обычная локация — как раньше: только своя организация", async () => {
    session = editor();
    expect(await digestOf(vehicleContext("veh_1", "edit"))).toBe("ok");
    expect(searchedIn).toEqual(["org-1"]);
  });
});
