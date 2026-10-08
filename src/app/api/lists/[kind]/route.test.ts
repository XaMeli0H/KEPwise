// PDF-список раздела во «Все локации» (07.10): строки всех депо из scopeOrgIds — и
// ничего из запроса; первая колонка «Локация»; фирма в имени файла — компания.
// Гард и журнал — настоящий beginReportExport; база — подставная, применяет eq/in.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/types/database";

type Row = Record<string, unknown>;
let tables: Record<string, Row[]> = {};
let orgReads: string[] = [];
function fakeDb() {
  return {
    from(table: string) {
      const filters: ((r: Row) => boolean)[] = [];
      const b: Record<string, unknown> = {};
      const pass = () => b;
      b.select = pass;
      b.order = pass;
      b.range = pass;
      b.eq = (c: string, v: unknown) => {
        if (c === "organization_id") orgReads.push(`${table}:${String(v)}`);
        filters.push((r) => r[c] === v);
        return b;
      };
      b.in = (c: string, v: unknown[]) => {
        if (c === "organization_id") orgReads.push(`${table}:${v.join(",")}`);
        filters.push((r) => v.includes(r[c]));
        return b;
      };
      b.is = (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), b);
      b.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve({ data: (tables[table] ?? []).filter((r) => filters.every((f) => f(r))), error: null }).then(resolve);
      return b;
    },
  };
}

let session: SessionContext | null = null;
const audit: unknown[] = [];
const sent: { sheets: { headers: string[]; rows: unknown[][] }[]; file: { company: string } }[] = [];

vi.mock("@/lib/auth/session", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/session")>()),
  getSessionContext: async () => session,
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeDb() }));
vi.mock("@/lib/reports/audit-server", () => ({
  recordReportExport: async (_s: unknown, input: unknown) => (audit.push(input), true),
}));
vi.mock("@/lib/activity/track-server", () => ({ trackAction: async () => {} }));
vi.mock("@/lib/export/send", () => ({
  sendSheets: async (o: (typeof sent)[number]) => (sent.push(o), new Response("ok")),
}));

const { GET } = await import("./route");

const acc = (m: Record<string, string>) => ({ is_owner: false, module_access: m });
const depots = [
  { id: "H", name: "", isHead: true, federal_state: null },
  { id: "S", name: "Süd", isHead: false, federal_state: null },
  { id: "X", name: "Nord", isHead: false, federal_state: null },
];
const base = {
  userId: "u1",
  profile: { locale: "ru" },
  organization: { id: "H", name: "Sigma", parent_id: null, location_name: "Berlin", timezone: "Europe/Berlin" },
  company: { id: "H", name: "Sigma" },
  membership: acc({ hr: "view" }),
  isPlatformAdmin: false,
  observerMode: false,
  supportMode: false,
  depots,
};
const allMode = {
  ...base,
  scope: {
    all: true,
    eligible: true,
    orgIds: ["H", "S", "X"],
    // В X прав на кадры и автопарк нет — его люди не уходят в файл.
    access: { H: acc({ hr: "view" }), S: acc({ hr: "edit" }), X: acc({ claims: "view" }) },
  },
} as unknown as SessionContext;
const normal = { ...base, scope: { all: false, eligible: true } } as unknown as SessionContext;

const emp = (id: string, org: string, name: string): Row => ({
  id,
  organization_id: org,
  full_name: name,
  last_name: name,
  first_name: "",
  archived_at: null,
});
const call = (kind: string, query = "org=X") =>
  GET(new Request(`http://localhost/api/lists/${kind}?${query}`), { params: Promise.resolve({ kind }) });

beforeEach(() => {
  orgReads = [];
  audit.length = 0;
  sent.length = 0;
  tables = {
    employees: [emp("h1", "H", "Anna"), emp("s1", "S", "Boris"), emp("x1", "X", "Chris")],
    vehicles: [],
    tours: [],
  };
});

describe("/api/lists/employees — «Все локации»", () => {
  it("люди депо с правом, первой колонкой локация; X не читается; журнал в H и S", async () => {
    session = allMode;
    const res = await call("employees");
    expect(res.status).toBe(200);
    const [sheet] = sent[0].sheets;
    expect(sheet.headers[0]).toBe("Локация");
    expect(sheet.rows.map((r) => [r[0], r[2]])).toEqual([
      ["Основная", "Anna"],
      ["Süd", "Boris"],
    ]);
    expect(orgReads.some((r) => r.includes("X"))).toBe(false);
    expect((audit[0] as { organizationId: string }[]).map((a) => a.organizationId)).toEqual(["H", "S"]);
    // Файл — про все локации: в имени компания, не скрытая активная «Berlin».
    expect(sent[0].file.company).toBe("Sigma");
  });

  it("право только в одном депо — файл по нему одному и подписан им, а не компанией", async () => {
    session = {
      ...allMode,
      scope: { ...allMode.scope, access: { H: acc({ claims: "view" }), S: acc({ hr: "view" }), X: acc({ claims: "view" }) } },
    } as unknown as SessionContext;
    await call("employees");
    const [sheet] = sent[0].sheets;
    expect(sheet.headers[0]).not.toBe("Локация");
    expect(sheet.rows.map((r) => r[1])).toEqual(["Boris"]);
    expect(sent[0].file.company).toBe("Sigma · Süd");
  });

  it("обычный режим — только активная локация, без колонки локации; ?org= из запроса не значит ничего", async () => {
    session = normal;
    await call("employees");
    const [sheet] = sent[0].sheets;
    expect(sheet.headers[0]).not.toBe("Локация");
    expect(sheet.rows.map((r) => r[1])).toEqual(["Anna"]);
    expect(orgReads.every((r) => r.endsWith(":H"))).toBe(true);
    expect(sent[0].file.company).toBe("Sigma · Berlin");
  });
});

// U5 (/qa 08.10): выбран чип локации — файл только по ней (`?loc=`). Значение
// из адреса лишь сужает область сессии: чужое депо или депо без права — 403 без
// записи в журнал; в обычном режиме `loc` не значит ничего.
describe("/api/lists/employees — чип локации (?loc=)", () => {
  it("?loc=S — только люди Süd, журнал только в Süd, файл подписан локацией", async () => {
    session = allMode;
    const res = await call("employees", "loc=S");
    expect(res.status).toBe(200);
    const [sheet] = sent[0].sheets;
    expect(sheet.rows.map((r) => r[1])).toEqual(["Boris"]);
    expect(orgReads.some((r) => r.includes("H"))).toBe(false);
    expect((audit[0] as { organizationId: string }[]).map((a) => a.organizationId)).toEqual(["S"]);
    expect(sent[0].file.company).toBe("Sigma · Süd");
  });

  it.each([
    ["чужая фирма", "FOREIGN"],
    ["депо без права на раздел", "X"],
  ])("?loc= — %s: 403, ничего не читается и не журналируется", async (_name, loc) => {
    session = allMode;
    const res = await call("employees", `loc=${loc}`);
    expect(res.status).toBe(403);
    expect(sent).toHaveLength(0);
    expect(audit).toHaveLength(0);
    expect(orgReads).toEqual([]);
  });

  it("обычный режим — ?loc= не значит ничего, только активная", async () => {
    session = normal;
    await call("employees", "loc=S");
    expect(sent[0].sheets[0].rows.map((r) => r[1])).toEqual(["Anna"]);
    expect(orgReads.every((r) => r.endsWith(":H"))).toBe(true);
  });
});
