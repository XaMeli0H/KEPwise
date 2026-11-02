// Выгрузка отсутствий во «Все локации» (07.10): отпуска и больничные всех депо из
// scopeOrgIds по праву «Планирование»; первая колонка — ТЕКУЩАЯ локация сотрудника.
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
      b.then = (resolve: (v: unknown) => unknown) =>
        Promise.resolve({ data: (tables[table] ?? []).filter((r) => filters.every((f) => f(r))), error: null }).then(resolve);
      return b;
    },
  };
}

let session: SessionContext | null = null;
const audit: unknown[] = [];
const sent: { sheets: { headers: string[]; rows: unknown[][] }[]; file: { company: string }; inline?: boolean }[] = [];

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
vi.mock("@/lib/export/send", async (orig) => ({
  ...(await orig<typeof import("@/lib/export/send")>()),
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
  organization: { id: "H", name: "Sigma", parent_id: null, location_name: null, timezone: "Europe/Berlin" },
  company: { id: "H", name: "Sigma" },
  membership: acc({ scheduling: "view" }),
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
    access: { H: acc({ scheduling: "view" }), S: acc({ scheduling: "edit" }), X: acc({ fleet: "view" }) },
  },
} as unknown as SessionContext;
const normal = { ...base, scope: { all: false, eligible: true } } as unknown as SessionContext;

const leave = (id: string, org: string, emp: string, from: string): Row => ({
  id, organization_id: org, employee_id: emp, leave_type: "vacation", starts_on: from, ends_on: from, status: "approved",
});

beforeEach(() => {
  orgReads = [];
  audit.length = 0;
  sent.length = 0;
  tables = {
    employees: [
      { id: "h1", organization_id: "H", full_name: "Anna" },
      // Boris переехал в S: его отпуск переписан на S (так и работает перевод).
      { id: "s1", organization_id: "S", full_name: "Boris" },
      { id: "x1", organization_id: "X", full_name: "Chris" },
    ],
    leaves: [leave("l1", "H", "h1", "2026-03-02"), leave("l2", "S", "s1", "2026-04-06"), leave("l3", "X", "x1", "2026-05-04")],
    sick_leaves: [{ id: "k1", organization_id: "S", employee_id: "s1", starts_on: "2026-02-02", ends_on: "2026-02-03" }],
  };
});

describe("/api/scheduling/export — «Все локации»", () => {
  it("строки H и S с локацией первой колонкой; X без права не читается; журнал в H и S", async () => {
    session = allMode;
    const res = await GET(new Request("http://localhost/api/scheduling/export?format=xlsx"));
    expect(res.status).toBe(200);
    const [sheet] = sent[0].sheets;
    expect(sheet.headers[0]).toBe("Локация (сейчас)");
    // 02.11: порядок — по сотруднику, внутри по дате; колонка «Дни» — рабочие дни периода.
    expect(sheet.rows.map((r) => [r[0], r[1], r[3], r[5]])).toEqual([
      ["Основная", "Anna", "2026-03-02", 1],
      ["Süd", "Boris", "2026-02-02", 2],
      ["Süd", "Boris", "2026-04-06", 1],
    ]);
    expect(orgReads.some((r) => r.includes("X"))).toBe(false);
    expect((audit[0] as { organizationId: string }[]).map((a) => a.organizationId)).toEqual(["H", "S"]);
    expect(sent[0].file.company).toBe("Sigma");
  });

  // «Открыть» (02.11): тот же PDF, но во вкладке — Content-Disposition inline. Только для PDF.
  it("view=1 — PDF отдаётся inline; для Excel флаг не ставится", async () => {
    session = normal;
    await GET(new Request("http://localhost/api/scheduling/export?format=pdf&view=1"));
    expect(sent[0].inline).toBe(true);
    await GET(new Request("http://localhost/api/scheduling/export?format=xlsx&view=1"));
    expect(sent[1].inline).toBeFalsy();
  });

  it("обычный режим — только активная, без колонки локации", async () => {
    session = normal;
    await GET(new Request("http://localhost/api/scheduling/export?format=xlsx"));
    const [sheet] = sent[0].sheets;
    expect(sheet.headers[0]).not.toBe("Локация (сейчас)");
    expect(sheet.rows.map((r) => r[0])).toEqual(["Anna"]);
    expect(orgReads.every((r) => r.endsWith(":H"))).toBe(true);
  });
});
