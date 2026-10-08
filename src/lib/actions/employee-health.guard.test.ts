// Сторож Schwerbehinderung (215, спек 01.10 «Права и три момента»).
//
// - Пишет только право «Кадры: изменять» (или админ фирмы — у него edit по
//   любому модулю). `fleet: edit` карточку правит, а этого поля — нет: отказ
//   ActionError до любого запроса к базе.
// - Провайдер (платформенный админ, и в режиме поддержки тоже) — отказ: данные
//   ст. 9 ему закрыты и политикой, и здесь.
// - Ноль строк от upsert — отказ, а не «сохранено».
// - Журнал: событие без значения — в audit_log данные ст. 9 не пишем.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { table: string; op: string; payload?: unknown; options?: unknown };
const calls: Call[] = [];
const audit: Array<Record<string, unknown>> = [];

type Session = {
  userId: string;
  organization: { id: string; timezone: string };
  membership: { module_access: Record<string, string>; is_owner: boolean } | null;
  isPlatformAdmin: boolean;
  observerMode: boolean;
  supportMode: boolean;
  billing: null;
  scope: { all: false; eligible: boolean };
};
let session: Session;
let employeeRow: unknown = { id: "e1" };
let healthRow: unknown = null;
let upserted: unknown[] = [{ id: "h1" }];

const ORG = "org-1";

function fakeDb() {
  return {
    from(table: string) {
      let op = "select";
      const builder = {
        select: () => builder,
        upsert: (payload: unknown, options: unknown) => {
          op = "upsert";
          calls.push({ table, op, payload, options });
          return builder;
        },
        eq: () => builder,
        maybeSingle: () => {
          calls.push({ table, op: "select" });
          return builder;
        },
        then: (resolve: (r: { data: unknown; error: null }) => unknown) => {
          if (op === "upsert") return resolve({ data: upserted, error: null });
          return resolve({ data: table === "employees" ? employeeRow : healthRow, error: null });
        },
      };
      return builder;
    },
  };
}

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => {
    throw new Error("служебный ключ здесь не нужен: чтение и запись — под RLS пользователя");
  },
}));
vi.mock("@/lib/audit/log", () => ({
  recordAuditEvent: vi.fn(async (e: Record<string, unknown>) => {
    audit.push(e);
  }),
}));
vi.mock("@/lib/auth/session", async (orig) => {
  const real = await orig<typeof import("@/lib/auth/session")>();
  return { ...real, getSessionContext: async () => session };
});

const { setSevereDisability } = await import("./employee-health");

const member = (access: Record<string, string>, isOwner = false): Session => ({
  userId: "u1",
  organization: { id: ORG, timezone: "Europe/Berlin" },
  membership: { module_access: access, is_owner: isOwner },
  isPlatformAdmin: false,
  observerMode: false,
  supportMode: false,
  billing: null,
  scope: { all: false, eligible: false },
});

beforeEach(() => {
  calls.length = 0;
  audit.length = 0;
  employeeRow = { id: "e1" };
  healthRow = null;
  upserted = [{ id: "h1" }];
  session = member({ hr: "edit" });
});

async function rejectsWith(p: Promise<unknown>, code: string) {
  await expect(p).rejects.toMatchObject({ name: "ActionError", digest: code });
}

describe("кто может отметить Schwerbehinderung", () => {
  it("fleet: edit без hr — forbidden, база не тронута", async () => {
    session = member({ fleet: "edit" });
    await rejectsWith(setSevereDisability("e1", true), "forbidden");
    expect(calls).toEqual([]);
    expect(audit).toEqual([]);
  });

  it("hr: view — forbidden (читать можно, менять нельзя)", async () => {
    session = member({ hr: "view" });
    await rejectsWith(setSevereDisability("e1", true), "forbidden");
    expect(calls).toEqual([]);
  });

  it("платформенный админ — forbidden и в режиме поддержки", async () => {
    session = { ...member({}), membership: null, isPlatformAdmin: true, observerMode: true, supportMode: true };
    await rejectsWith(setSevereDisability("e1", true), "forbidden");
    session = { ...member({}), membership: null, isPlatformAdmin: true };
    await rejectsWith(setSevereDisability("e1", false), "forbidden");
    expect(calls).toEqual([]);
  });

  it("hr: edit — upsert по employee_id с организацией и автором", async () => {
    await setSevereDisability("e1", true);
    const up = calls.find((c) => c.op === "upsert");
    expect(up?.table).toBe("employee_hr_health");
    expect(up?.payload).toMatchObject({
      organization_id: ORG,
      employee_id: "e1",
      severe_disability: true,
      updated_by: "u1",
    });
    expect(up?.options).toMatchObject({ onConflict: "employee_id" });
  });

  it("админ фирмы без отдельного hr — может", async () => {
    session = member({ admin: "edit" });
    await setSevereDisability("e1", false);
    expect(calls.some((c) => c.op === "upsert")).toBe(true);
  });

  it("сброс в «не указано» — null, а не false", async () => {
    healthRow = { severe_disability: true };
    await setSevereDisability("e1", null);
    expect(calls.find((c) => c.op === "upsert")?.payload).toMatchObject({ severe_disability: null });
  });
});

describe("тихие отказы", () => {
  it("сотрудник не из этой организации — отказ, без записи", async () => {
    employeeRow = null;
    await rejectsWith(setSevereDisability("e-foreign", true), "errNoRightsHere");
    expect(calls.some((c) => c.op === "upsert")).toBe(false);
  });

  it("upsert вернул ноль строк — отказ, журнал не пишется", async () => {
    upserted = [];
    await rejectsWith(setSevereDisability("e1", true), "errNoRightsHere");
    expect(audit).toEqual([]);
  });

  it("значение не изменилось — ни записи, ни строки журнала", async () => {
    healthRow = { severe_disability: true };
    await setSevereDisability("e1", true);
    expect(calls.some((c) => c.op === "upsert")).toBe(false);
    expect(audit).toEqual([]);
  });
});

describe("журнал без значения (ст. 9 DSGVO)", () => {
  it("severe_disability_changed с payload только { employee_id }", async () => {
    await setSevereDisability("e1", true);
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ action: "severe_disability_changed", entityId: "e1" });
    expect(audit[0].payload).toEqual({ employee_id: "e1" });
    expect(JSON.stringify(audit[0])).not.toMatch(/severe_disability"|true|false/);
  });
});
