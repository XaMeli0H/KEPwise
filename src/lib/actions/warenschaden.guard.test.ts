// Сторож действий Warenschaden / UHB (спек 2026-10-18, уточнения прогулки п. 1–15).
//
// - Без права `claims: edit` ни одно действие не трогает ни базу, ни бакет; каждое
//   экспортированное действие начинается с requireClaimsAccess().
// - Приход бумаги: жалоба ищется по всей компании (п. 3), чужое депо — отказ; дубль
//   Schaden-Nr. — `warenschaden_exists:<id>`; ожидаемое дополняется, а не дублируется;
//   побочные действия над жалобой — ровно по таблице «Автопроверка».
// - Итоги: переходы по allowedWarenschadenActions, запись с условием на прежний статус,
//   доли по правилам головной организации (п. 7, 10); «Вернуть в поиск» из «Найдено»
//   убирает файл подписи (п. 14).
// - Удаление: `.select("id")`, журнал, файлы служебным ключом — только пути компании.
// - Жалобы: closeComplaint(«потеряна») рождает ожидаемое, reopen/delete — убирают.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { searchDueAt } from "@/lib/warenschaden/deadline";

type Call = { table: string; op: string; client: "user" | "admin"; payload?: unknown; filters: string[]; opts?: unknown };
const calls: Call[] = [];
const removed: string[][] = [];
const audit: Array<Record<string, unknown>> = [];

let canEdit = true;
let admin = false;
type Source = unknown[] | ((filters: string[]) => unknown[]);
/** Что отдаёт `.maybeSingle()`/`.single()` при чтении по таблице. */
let single: Record<string, unknown | ((filters: string[]) => unknown)> = {};
/** Что отдаёт список по таблице. */
let rows: Record<string, Source> = {};
/** Что отдаёт запись с `.select(...)` (delete/update/upsert); по умолчанию одна строка. */
let mutated: Record<string, unknown[]> = {};
let insertError: Record<string, { message: string; code?: string } | undefined> = {};
let company: Record<string, unknown> | null = null;

const ORG = "org-1";
const SIBLING = "org-depot-2";
const OWN = `${ORG}/warenschaden/a.pdf`;
const OWN2 = `${ORG}/warenschaden/proof.jpg`;
const SIBLING_FILE = `${SIBLING}/warenschaden/s.pdf`;
const FOREIGN = "org-2/warenschaden/b.pdf";

function fakeDb(client: "user" | "admin") {
  return {
    rpc: async (name: string) => {
      calls.push({ table: `rpc:${name}`, op: "rpc", client, filters: [] });
      if (name === "company_org_ids") return { data: [ORG, SIBLING], error: null };
      return { data: [], error: null };
    },
    from(table: string) {
      let op = "select";
      let one = false;
      let call: Call | null = null;
      const record = (o: string, payload?: unknown, opts?: unknown) => {
        op = o;
        call = { table, op: o, client, payload, filters: [], opts };
        calls.push(call);
      };
      const filter = (name: string) => (col: string, val?: unknown) => {
        if (!call) record("select");
        call!.filters.push(`${name}:${col}=${JSON.stringify(val)}`);
        return builder;
      };
      const builder = {
        select: () => {
          if (op === "select" && !call) record("select");
          return builder;
        },
        insert: (p: unknown) => { record("insert", p); return builder; },
        update: (p: unknown) => { record("update", p); return builder; },
        upsert: (p: unknown, o?: unknown) => { record("upsert", p, o); return builder; },
        delete: () => { record("delete"); return builder; },
        eq: filter("eq"),
        neq: filter("neq"),
        in: filter("in"),
        is: filter("is"),
        overlaps: filter("ov"),
        order: () => builder,
        range: () => builder,
        limit: () => builder,
        single: () => { one = true; return builder; },
        maybeSingle: () => { one = true; return builder; },
        then: (resolve: (r: { data: unknown; error: unknown }) => unknown) => {
          const filters = call?.filters ?? [];
          if (op === "delete" || op === "update" || op === "upsert") {
            return resolve({ data: mutated[table] ?? [{ id: "w1", parcel_number: "P" }], error: null });
          }
          if (op === "insert") {
            if (insertError[table]) return resolve({ data: null, error: insertError[table] });
            return resolve({ data: one ? { id: "new" } : [{ id: "new" }], error: null });
          }
          if (filters.some((f) => f.startsWith("ov:"))) return resolve({ data: [], error: null });
          if (one) {
            const v = single[table];
            return resolve({ data: typeof v === "function" ? (v as (f: string[]) => unknown)(filters) : (v ?? null), error: null });
          }
          const list = rows[table];
          return resolve({ data: typeof list === "function" ? list(filters) : (list ?? []), error: null });
        },
      };
      return builder;
    },
    storage: {
      from: () => ({
        remove: async (paths: string[]) => {
          removed.push(paths);
          calls.push({ table: "storage", op: "remove", client, filters: [] });
          return { error: null };
        },
      }),
    },
  };
}

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Map() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb("user") }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeDb("admin") }));
vi.mock("@/lib/audit/log", () => ({
  recordAuditEvent: vi.fn(async (e: Record<string, unknown>) => {
    audit.push(e);
    calls.push({ table: "audit_log", op: "insert", client: "user", filters: [] });
  }),
}));
vi.mock("@/lib/complaints/people-server", () => ({
  getComplaintPeople: vi.fn(async () => []),
  getComplaintPeopleNames: vi.fn(async () => new Map([["e1", "Anna Fahrer"]])),
  getComplaintTours: vi.fn(async () => []),
  orgHolidays: vi.fn(async () => ({ holidays: new Map(), stateMissing: true })),
  resolveDriverServer: vi.fn(async () => {
    calls.push({ table: "rpc:complaint_driver_evidence", op: "rpc", client: "user", filters: [] });
    return { status: "none" };
  }),
}));
vi.mock("@/lib/personnel/sick-notes-server", () => ({
  companyOrgIdsOf: vi.fn(async () => [ORG, SIBLING]),
}));
vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => ({
    userId: "u1",
    organization: { id: ORG, timezone: "Europe/Berlin", parent_id: null, warenschaden_fault_required: true },
    membership: { module_access: {} },
    profile: { locale: "ru" },
    company,
    depots: [
      { id: ORG, name: "", isHead: true, federal_state: null },
      { id: SIBLING, name: "Erfurt", isHead: false, federal_state: null },
    ],
    isPlatformAdmin: false,
  }),
  hasOrgContext: () => true,
  refuseEdit: (_s: unknown, code = "Forbidden") => Object.assign(new Error(code), { name: "ActionError", digest: code }),
  canEditModule: () => canEdit,
  canAdmin: () => admin,
  isAdmin: () => admin,
  assertCanWrite: () => {},
  assertNotDemo: () => {},
}));

const ws = await import("./warenschaden");
const {
  addWarenschaden,
  updateWarenschaden,
  closeWarenschaden,
  reopenWarenschaden,
  setWarenschadenSplit,
  addWarenschadenComment,
  cancelWarenschadenComment,
  saveWarenschadenMonth,
  deleteWarenschaden,
  expectWarenschaden,
  previewWarenschadenLink,
  previewSearchDue,
  previewWarenschadenDriver,
} = ws;
const { setWarenschadenRules } = await import("./organization");
const { closeComplaint, reopenComplaint, deleteComplaint } = await import("./complaints");

const of = (table: string, op: string) => calls.filter((c) => c.table === table && c.op === op);
const payloads = (table: string, op: string) => of(table, op).map((c) => c.payload as Record<string, unknown>);

const PAPER = {
  parcelNumber: "92209146503",
  receivedOn: "2026-10-16", // пятница
  kind: "lost" as const,
  amountEur: 419.75,
  clientClaimNo: "DE0000551299",
};

const CLAIM = {
  id: "w1",
  status: "open",
  complaint_id: null,
  parcel_number: "92209146503",
  received_on: "2026-10-16",
  search_due_at: "2026-10-21T21:59:59.000Z",
  kind: "lost",
  amount_eur: 100,
  client_claim_no: "DE1",
  client_tour_no: "",
  driver_id: "e1",
  driver_source: "complaint",
  no_prior_complaint: false,
  prior_signature: false,
  source_file_paths: [OWN],
  source_file_kinds: { [OWN]: "uhb" },
  proof_file_paths: [],
  split_file_paths: [],
  company_eur: null,
  driver_eur: null,
  fault_level: null,
  split_comment: "",
  closing_note: "",
};

const hit = (over: Record<string, unknown> = {}) => ({
  id: "c1",
  organization_id: ORG,
  status: "lost",
  occurred_on: "2026-09-01",
  driver_id: "e1",
  client_tour_no: "6402",
  delivered_at: null,
  ...over,
});

/** Списки по таблицам для прихода бумаги: жалобы по посылке и ожидаемые. */
function paperWorld(opts: { complaints?: unknown[]; waiting?: unknown[]; dupKey?: unknown } = {}) {
  rows.complaints = (f) => (f.some((x) => x.startsWith("in:parcel_base")) ? (opts.complaints ?? []) : []);
  rows.complaint_parcels = [];
  rows.warenschaden_parcels = [];
  rows.warenschaden_claims = (f) => (f.some((x) => x.startsWith("in:parcel_base")) ? (opts.waiting ?? []) : []);
  single.warenschaden_claims = (f: string[]) =>
    f.some((x) => x.startsWith("eq:client_claim_key")) ? (opts.dupKey ?? null) : { ...CLAIM };
}

beforeEach(() => {
  calls.length = 0;
  removed.length = 0;
  audit.length = 0;
  canEdit = true;
  admin = false;
  mutated = {};
  insertError = {};
  company = null;
  rows = {};
  single = {
    warenschaden_claims: { ...CLAIM },
    warenschaden_comments: { id: "m1", claim_id: "w1", author_id: "u1", file_paths: [OWN, SIBLING_FILE, FOREIGN], removed_at: null },
  };
});

describe("гард", () => {
  it("каждое экспортированное действие начинается с requireClaimsAccess()", () => {
    const src = readFileSync("src/lib/actions/warenschaden.ts", "utf8");
    const bad: string[] = [];
    const lines = src.split("\n");
    lines.forEach((line, i) => {
      const name = /^export async function (\w+)/.exec(line)?.[1];
      if (!name) return;
      // Конец подписи — строка с нулевым отступом, кончающаяся «{», когда круглые скобки
      // параметров закрыты (подпись бывает многострочной, а параметры и ответ — с «{»).
      let j = i;
      let depth = 0;
      for (; j < lines.length; j++) {
        for (const ch of lines[j]) depth += ch === "(" ? 1 : ch === ")" ? -1 : 0;
        if (depth === 0 && /^\S/.test(lines[j]) && lines[j].trimEnd().endsWith("{")) break;
      }
      if (!lines[j + 1]?.includes("await requireClaimsAccess()")) bad.push(name);
    });
    expect(bad).toEqual([]);
    expect(src.match(/export async function/g)?.length).toBe(13);
  });

  it("без права «Жалобы» каждое действие — Forbidden, ни базы, ни бакета", async () => {
    canEdit = false;
    for (const call of [
      () => addWarenschaden(PAPER),
      () => updateWarenschaden({ id: "w1", depotCode: "DE 160" }),
      () => closeWarenschaden("w1", { action: "rejected", note: "x" }),
      () => reopenWarenschaden("w1"),
      () => setWarenschadenSplit("w1", { preset: "company" }),
      () => addWarenschadenComment("w1", "x", []),
      () => cancelWarenschadenComment("m1"),
      () => saveWarenschadenMonth("2026-10", { companyPaidEur: 10 }),
      () => deleteWarenschaden("w1"),
      () => expectWarenschaden("c1"),
      () => previewWarenschadenLink({ parcelNumbers: ["1"], kind: "lost" }),
      () => previewSearchDue("2026-10-16"),
      () => previewWarenschadenDriver({ receivedOn: "2026-10-16", tourNumbers: [] }),
    ]) {
      await expect(call()).rejects.toMatchObject({ digest: "Forbidden" });
    }
    expect(calls).toEqual([]);
  });

  it("delete в действиях Warenschaden — всегда с .select", () => {
    for (const file of ["src/lib/actions/warenschaden.ts", "src/lib/warenschaden/expect-server.ts"]) {
      const src = readFileSync(file, "utf8");
      for (const m of src.matchAll(/\.delete\(\)([\s\S]*?);/g)) expect(m[1], file).toMatch(/\.select\(/);
    }
  });

  it("жалобы: «потеряна» рождает ожидаемое, «вернуть в работу» и удаление — убирают", () => {
    const src = readFileSync("src/lib/actions/complaints.ts", "utf8");
    const body = (name: string) => {
      const start = src.indexOf(`export async function ${name}(`);
      const next = src.indexOf("\nexport async function", start + 1);
      return src.slice(start, next === -1 ? undefined : next);
    };
    expect(body("closeComplaint")).toContain("expectWarenschadenForComplaint(");
    expect(body("reopenComplaint")).toContain("dropExpectedForComplaint(");
    expect(body("deleteComplaint")).toContain("dropExpectedForComplaint(");
  });
});

describe("приход бумаги", () => {
  it("кривой вход — коды формы до первого запроса", async () => {
    await expect(addWarenschaden({ ...PAPER, parcelNumber: " " })).rejects.toMatchObject({ digest: "parcel_required" });
    await expect(addWarenschaden({ ...PAPER, amountEur: NaN })).rejects.toMatchObject({ digest: "invalid_payload" });
    await expect(addWarenschaden({ ...PAPER, receivedOn: "2026-02-31" })).rejects.toMatchObject({ digest: "invalid_date" });
    await expect(addWarenschaden({ ...PAPER, sourceFilePaths: [OWN, FOREIGN] })).rejects.toMatchObject({
      digest: "invalid_file_path",
    });
    await expect(addWarenschaden({ ...PAPER, kind: "stolen" as "lost" })).rejects.toMatchObject({ digest: "invalid_payload" });
    expect(calls).toEqual([]);
  });

  it("жалоба нашлась только в другом депо — warenschaden_other_depot, без записи (п. 3)", async () => {
    paperWorld({ complaints: [hit({ organization_id: SIBLING })] });
    await expect(addWarenschaden(PAPER)).rejects.toMatchObject({ digest: "warenschaden_other_depot" });
    expect(calls.some((c) => c.op !== "select")).toBe(false);
    // поиск — по всей компании
    const search = of("complaints", "select")[0];
    expect(search.filters).toContain(`in:organization_id=${JSON.stringify([ORG, SIBLING])}`);
  });

  it("тот же Schaden-Nr. уже есть — warenschaden_exists:<id>, без записи", async () => {
    paperWorld({ dupKey: { id: "w9" } });
    await expect(addWarenschaden({ ...PAPER, clientClaimNo: "de 0000 551299" })).rejects.toMatchObject({
      digest: "warenschaden_exists:w9",
    });
    expect(calls.some((c) => c.op === "insert" || c.op === "update")).toBe(false);
    const dup = of("warenschaden_claims", "select").find((c) => c.filters.some((f) => f.startsWith("eq:client_claim_key")));
    expect(dup?.filters).toContain('eq:client_claim_key="DE0000551299"');
  });

  it("без жалобы — новая `open`, красное «без жалобы», срок пт + 3 р.д. → среда", async () => {
    paperWorld();
    const res = await addWarenschaden({ ...PAPER, sourceFilePaths: [OWN], sourceFileKinds: { [OWN]: "uhb" } });
    expect(res).toMatchObject({ id: "new", completedExpected: false, link: { tone: "red" } });
    const [row] = payloads("warenschaden_claims", "insert");
    expect(row).toMatchObject({
      organization_id: ORG,
      status: "open",
      kind: "lost",
      amount_eur: 419.75,
      client_claim_no: "DE0000551299",
      no_prior_complaint: true,
      complaint_id: null,
      source_file_paths: [OWN],
      source_file_kinds: { [OWN]: "uhb" },
    });
    expect(row.search_due_at).toBe(searchDueAt("2026-10-16", new Map(), "Europe/Berlin"));
    expect(row.search_due_at).toBe("2026-10-21T21:59:59.000Z");
    expect(audit.find((e) => e.action === "warenschaden_status_changed")?.payload).toEqual({ from: null, to: "open", note: null });
    expect(of("complaints", "update")).toEqual([]);
  });

  it("жалоба «потеряна» — связь, водитель и тур из жалобы, жалобу не трогаем", async () => {
    paperWorld({ complaints: [hit()] });
    await addWarenschaden(PAPER);
    const [row] = payloads("warenschaden_claims", "insert");
    expect(row).toMatchObject({ complaint_id: "c1", driver_id: "e1", driver_source: "complaint", client_tour_no: "6402", no_prior_complaint: false });
    expect(of("complaints", "update")).toEqual([]);
    expect(of("complaint_comments", "insert")).toEqual([]);
  });

  it("жалоба в работе + Verlust — жалоба закрывается «потеряна» с записью в ленте и событием", async () => {
    paperWorld({ complaints: [hit({ status: "waiting_client" })] });
    await addWarenschaden(PAPER);
    const [upd] = of("complaints", "update");
    expect(upd.payload).toMatchObject({ status: "lost", resolution: "lost" });
    expect(upd.filters).toContain('eq:status="waiting_client"');
    expect(payloads("complaint_comments", "insert")[0]).toMatchObject({ complaint_id: "c1", body: "UHB от Auftraggeber получен" });
    expect(audit.find((e) => e.entityType === "complaint")).toMatchObject({
      action: "complaint_status_changed",
      payload: { from: "waiting_client", to: "lost" },
    });
  });

  it("жалоба в работе + beschädigt — только запись в ленте, статус жалобы не меняется", async () => {
    paperWorld({ complaints: [hit({ status: "open" })] });
    await addWarenschaden({ ...PAPER, kind: "damaged" });
    expect(of("complaints", "update")).toEqual([]);
    expect(payloads("complaint_comments", "insert")).toHaveLength(1);
  });

  it("жалоба с подписью + Verlust — жёлтое prior_signature, жалобу не трогаем", async () => {
    paperWorld({ complaints: [hit({ status: "resolved" })] });
    const res = await addWarenschaden(PAPER);
    expect(res.link.tone).toBe("yellow");
    expect(payloads("warenschaden_claims", "insert")[0]).toMatchObject({ prior_signature: true, complaint_id: "c1" });
    expect(of("complaints", "update")).toEqual([]);
  });

  it("сбой побочного действия над жалобой не превращает записанную бумагу в ошибку", async () => {
    paperWorld({ complaints: [hit({ status: "open" })] });
    insertError.complaint_comments = { message: "boom" };
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(addWarenschaden(PAPER)).resolves.toMatchObject({ id: "new" });
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it("ожидаемое по посылке дополняется: update в `open`, крестик бумаги перезаписывает kind (п. 15)", async () => {
    paperWorld({
      complaints: [hit()],
      waiting: [{ id: "w5", status: "expected", complaint_id: "c1", parcel_number: "92209146503", driver_id: "e1", driver_source: "complaint", client_tour_no: "6402", source_file_paths: [], source_file_kinds: {}, created_at: "2026-09-02" }],
    });
    const res = await addWarenschaden({ ...PAPER, kind: "damaged", sourceFilePaths: [OWN] });
    expect(res).toMatchObject({ id: "w5", completedExpected: true });
    expect(of("warenschaden_claims", "insert")).toEqual([]);
    const [upd] = of("warenschaden_claims", "update");
    expect(upd.payload).toMatchObject({ status: "open", kind: "damaged", received_on: "2026-10-16", closed_at: null, source_file_paths: [OWN] });
    expect(upd.filters).toContain('eq:status="expected"');
    expect(audit.find((e) => e.action === "warenschaden_status_changed")?.payload).toMatchObject({ from: "expected", to: "open" });
  });

  it("бумага нашла другую жалобу, чем у ожидаемого, — событие warenschaden_relinked {from, to}", async () => {
    paperWorld({ complaints: [hit({ id: "c2", occurred_on: "2026-10-01" })] });
    single.warenschaden_claims = (f: string[]) =>
      f.some((x) => x.startsWith("eq:client_claim_key")) ? null : { ...CLAIM, id: "w7", status: "expected", complaint_id: "c1" };
    await addWarenschaden(PAPER, "w7");
    expect(payloads("warenschaden_claims", "update")[0]).toMatchObject({ complaint_id: "c2" });
    expect(audit.find((e) => e.action === "warenschaden_relinked")?.payload).toEqual({ from: "c1", to: "c2" });
  });

  it("та же жалоба — без relinked", async () => {
    paperWorld({ complaints: [hit()] });
    single.warenschaden_claims = (f: string[]) =>
      f.some((x) => x.startsWith("eq:client_claim_key")) ? null : { ...CLAIM, id: "w7", status: "expected", complaint_id: "c1" };
    await addWarenschaden(PAPER, "w7");
    expect(audit.some((e) => e.action === "warenschaden_relinked")).toBe(false);
  });

  it("«без последствий» дополняется, жалоба из no_consequence — обратно «потеряна»", async () => {
    paperWorld({
      complaints: [hit({ status: "no_consequence" })],
      waiting: [{ id: "w6", status: "no_consequence", complaint_id: "c1", parcel_number: "92209146503", driver_id: null, driver_source: null, client_tour_no: "", source_file_paths: [], source_file_kinds: {}, created_at: "2026-08-01" }],
    });
    await addWarenschaden(PAPER);
    expect(of("warenschaden_claims", "update")[0].filters).toContain('eq:status="no_consequence"');
    const [upd] = of("complaints", "update");
    expect(upd.payload).toEqual({ status: "lost" });
    expect(upd.filters).toContain('eq:status="no_consequence"');
  });

  it("гонка: ожидаемое сменили между чтением и записью — warenschaden_bad_transition", async () => {
    paperWorld({
      waiting: [{ id: "w5", status: "expected", complaint_id: null, parcel_number: "92209146503", driver_id: null, driver_source: null, client_tour_no: "", source_file_paths: [], source_file_kinds: {}, created_at: "2026-09-02" }],
    });
    mutated.warenschaden_claims = [];
    await expect(addWarenschaden(PAPER)).rejects.toMatchObject({ digest: "warenschaden_bad_transition" });
  });

  it("«Внести вручную» у конкретного ожидаемого: только expected / no_consequence своей фирмы", async () => {
    paperWorld();
    single.warenschaden_claims = (f: string[]) => (f.some((x) => x.startsWith("eq:client_claim_key")) ? null : { ...CLAIM, status: "lost" });
    await expect(addWarenschaden(PAPER, "w1")).rejects.toMatchObject({ digest: "warenschaden_bad_transition" });
    single.warenschaden_claims = () => null;
    await expect(addWarenschaden(PAPER, "w404")).rejects.toMatchObject({ digest: "warenschaden_not_found" });
    single.warenschaden_claims = (f: string[]) => (f.some((x) => x.startsWith("eq:client_claim_key")) ? null : { ...CLAIM, id: "w7", status: "expected" });
    await expect(addWarenschaden(PAPER, "w7")).resolves.toMatchObject({ id: "w7", completedExpected: true });
  });

  it("доп. посылки: без дублей и без основной, пакетом", async () => {
    paperWorld();
    await addWarenschaden({ ...PAPER, extraParcels: ["922091465031", "555", "555"] });
    expect(payloads("warenschaden_parcels", "insert")[0]).toEqual([{ organization_id: ORG, claim_id: "new", parcel_number: "555" }]);
  });

  it("инвариант базы (268) — тот же код ActionError; неизменяемая колонка — invalid_payload", async () => {
    paperWorld();
    insertError.warenschaden_claims = { message: "warenschaden_bad_transition" };
    await expect(addWarenschaden(PAPER)).rejects.toMatchObject({ digest: "warenschaden_bad_transition" });
    insertError.warenschaden_claims = { message: "warenschaden_immutable" };
    await expect(addWarenschaden(PAPER)).rejects.toMatchObject({ digest: "invalid_payload" });
  });

  it("водитель не этой компании (страж базы) — driver_not_found", async () => {
    paperWorld();
    insertError.warenschaden_claims = { message: "warenschaden_driver_foreign" };
    await expect(addWarenschaden({ ...PAPER, driverId: "e-x" })).rejects.toMatchObject({ digest: "driver_not_found" });
  });
});

describe("правка", () => {
  it("ноль строк — warenschaden_not_found, а не «сохранено»", async () => {
    mutated.warenschaden_claims = [];
    await expect(updateWarenschaden({ id: "w1", depotCode: "DE 160" })).rejects.toMatchObject({ digest: "warenschaden_not_found" });
    expect(of("warenschaden_claims", "update")[0].filters).toContain('eq:status="open"');
  });

  it("срок пересчитывается только при смене даты поступления", async () => {
    await updateWarenschaden({ id: "w1", receivedOn: "2026-10-16", depotCode: "DE 160" });
    expect(payloads("warenschaden_claims", "update")[0]).not.toHaveProperty("search_due_at");
    await updateWarenschaden({ id: "w1", receivedOn: "2026-10-19" });
    expect(payloads("warenschaden_claims", "update")[1]).toMatchObject({
      received_on: "2026-10-19",
      search_due_at: searchDueAt("2026-10-19", new Map(), "Europe/Berlin"),
    });
  });

  it("смена номера посылки заново считает связь — без побочных действий над жалобой (п. 4)", async () => {
    rows.complaints = (f) => (f.some((x) => x.startsWith("in:parcel_base")) ? [hit({ status: "open" })] : []);
    await updateWarenschaden({ id: "w1", parcelNumber: "11111111111" });
    expect(payloads("warenschaden_claims", "update")[0]).toMatchObject({
      parcel_number: "11111111111",
      complaint_id: "c1",
      no_prior_complaint: false,
      prior_signature: false,
    });
    expect(payloads("warenschaden_claims", "update")[0]).not.toHaveProperty("driver_id");
    expect(of("complaints", "update")).toEqual([]);
    expect(of("complaint_comments", "insert")).toEqual([]);
  });

  it("те же посылки (форма шлёт их каждый раз) — связь не пересчитывается", async () => {
    rows.complaints = () => [hit({ organization_id: SIBLING })];
    await updateWarenschaden({ id: "w1", parcelNumber: "92209146503", extraParcels: [] });
    expect(payloads("warenschaden_claims", "update")[0]).not.toHaveProperty("complaint_id");
    expect(of("complaints", "select")).toEqual([]);
  });

  it("новая посылка ведёт в другое депо — warenschaden_other_depot", async () => {
    rows.complaints = () => [hit({ organization_id: SIBLING })];
    await expect(updateWarenschaden({ id: "w1", parcelNumber: "11111111111" })).rejects.toMatchObject({
      digest: "warenschaden_other_depot",
    });
    expect(of("warenschaden_claims", "update")).toEqual([]);
  });

  it("смена водителя без источника — manual и событие {from,to,source}", async () => {
    await updateWarenschaden({ id: "w1", driverId: "e2" });
    expect(payloads("warenschaden_claims", "update")[0]).toMatchObject({ driver_id: "e2", driver_source: "manual" });
    expect(audit.find((e) => e.action === "warenschaden_driver_changed")?.payload).toEqual({ from: "e1", to: "e2", source: "manual" });
  });

  it("у «Потеряно» сумму и водителя не править — warenschaden_split_locked; прочие поля можно", async () => {
    single.warenschaden_claims = { ...CLAIM, status: "lost", company_eur: 50, driver_eur: 50, fault_level: "gross" };
    for (const patch of [{ amountEur: 120 }, { amountEur: null }, { driverId: "e2" }, { driverId: null }]) {
      await expect(updateWarenschaden({ id: "w1", ...patch })).rejects.toMatchObject({ digest: "warenschaden_split_locked" });
    }
    expect(of("warenschaden_claims", "update")).toEqual([]);
    // Форма шлёт прежние сумму и водителя при каждом сохранении — это не правка.
    await updateWarenschaden({ id: "w1", amountEur: 100, driverId: "e1", depotCode: "DE 160" });
    expect(payloads("warenschaden_claims", "update")[0]).toMatchObject({ depot_code: "DE 160", amount_eur: 100 });
  });

  it("новые доп. посылки записываются до строки со связью", async () => {
    await updateWarenschaden({ id: "w1", extraParcels: ["555"] });
    const order = calls.map((c) => `${c.table}:${c.op}`);
    expect(order.indexOf("warenschaden_parcels:insert")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("warenschaden_parcels:insert")).toBeLessThan(order.indexOf("warenschaden_claims:update"));
  });

  it("добавленные бумаги дописываются к прежним с метками; чужой путь — invalid_file_path", async () => {
    await updateWarenschaden({ id: "w1", addSourceFiles: [{ path: OWN2, kind: "rve" }] });
    expect(payloads("warenschaden_claims", "update")[0]).toMatchObject({
      source_file_paths: [OWN, OWN2],
      source_file_kinds: { [OWN]: "uhb", [OWN2]: "rve" },
    });
    await expect(updateWarenschaden({ id: "w1", addSourceFiles: [{ path: FOREIGN, kind: "rve" }] })).rejects.toMatchObject({
      digest: "invalid_file_path",
    });
  });
});

describe("итоги", () => {
  it("«Найдено» без файла — proof_required; «Отклонено» без причины — reason_required", async () => {
    await expect(closeWarenschaden("w1", { action: "found", proofPaths: [] })).rejects.toMatchObject({ digest: "warenschaden_proof_required" });
    await expect(closeWarenschaden("w1", { action: "rejected", note: "  " })).rejects.toMatchObject({ digest: "warenschaden_reason_required" });
    await expect(closeWarenschaden("w1", { action: "won" } as never)).rejects.toMatchObject({ digest: "invalid_payload" });
    expect(calls).toEqual([]);
  });

  it("у ожидаемого итога нет — warenschaden_bad_transition", async () => {
    single.warenschaden_claims = { ...CLAIM, status: "expected" };
    await expect(closeWarenschaden("w1", { action: "rejected", note: "x" })).rejects.toMatchObject({ digest: "warenschaden_bad_transition" });
    expect(of("warenschaden_claims", "update")).toEqual([]);
  });

  it("«Найдено»: файл подписи, условие на прежний статус, событие, комментарий в ленту без файла", async () => {
    await closeWarenschaden("w1", { action: "found", proofPaths: [OWN2], note: "Nachbar" });
    const [upd] = of("warenschaden_claims", "update");
    expect(upd.payload).toMatchObject({ status: "found", proof_file_paths: [OWN2], closing_note: "Nachbar" });
    expect((upd.payload as Record<string, unknown>).closed_at).toBeTruthy();
    expect(upd.filters).toContain('eq:status="open"');
    expect(audit.find((e) => e.action === "warenschaden_status_changed")?.payload).toMatchObject({ from: "open", to: "found", note: "Nachbar" });
    expect(payloads("warenschaden_comments", "insert")[0]).toMatchObject({ body: "Nachbar", file_paths: [] });
  });

  it("гонка: статус сменили в соседней вкладке — warenschaden_bad_transition", async () => {
    mutated.warenschaden_claims = [];
    await expect(closeWarenschaden("w1", { action: "rejected", note: "x" })).rejects.toMatchObject({ digest: "warenschaden_bad_transition" });
    expect(payloads("warenschaden_comments", "insert")).toEqual([]);
  });

  it("«Потеряно» без суммы — amount_required; сумма из формы ложится в требование (п. 10)", async () => {
    single.warenschaden_claims = { ...CLAIM, amount_eur: null };
    await expect(closeWarenschaden("w1", { action: "lost", split: { preset: "company" } })).rejects.toMatchObject({
      digest: "warenschaden_amount_required",
    });
    await closeWarenschaden("w1", { action: "lost", split: { preset: "company" }, amountEur: 74.99 });
    expect(payloads("warenschaden_claims", "update")[0]).toMatchObject({
      status: "lost",
      amount_eur: 74.99,
      company_eur: 74.99,
      driver_eur: 0,
      fault_level: null,
      split_decided_by: "u1",
    });
    expect(payloads("warenschaden_claims", "update")[0].split_decided_at).toBeTruthy();
  });

  it("«Потеряно»: сумма с бумаги уже есть, а форма прислала другую — invalid_payload; та же — проходит", async () => {
    await expect(closeWarenschaden("w1", { action: "lost", split: { preset: "company" }, amountEur: 99 })).rejects.toMatchObject({
      digest: "invalid_payload",
    });
    expect(of("warenschaden_claims", "update")).toEqual([]);
    await closeWarenschaden("w1", { action: "lost", split: { preset: "company" }, amountEur: 100 });
    expect(payloads("warenschaden_claims", "update")[0]).not.toHaveProperty("amount_eur");
  });

  it("«Потеряно» 50/50 без степени вины — fault_required по правилу головной, NaN — invalid_payload", async () => {
    await expect(closeWarenschaden("w1", { action: "lost", split: { preset: "half" } })).rejects.toMatchObject({
      digest: "warenschaden_fault_required",
    });
    await expect(closeWarenschaden("w1", { action: "lost", split: { preset: "custom", companyEur: NaN } })).rejects.toMatchObject({
      digest: "invalid_payload",
    });
    // В депо правило читается от головной (п. 7): у головной выключено — проходит.
    company = { id: "head", name: "Firma", warenschaden_fault_required: false };
    await closeWarenschaden("w1", { action: "lost", split: { preset: "half" } });
    expect(payloads("warenschaden_claims", "update")[0]).toMatchObject({ company_eur: 50, driver_eur: 50, fault_level: null });
  });

  it("доля водителя без водителя — no_driver_share; «Другая» больше суммы — split_mismatch", async () => {
    single.warenschaden_claims = { ...CLAIM, driver_id: null };
    await expect(closeWarenschaden("w1", { action: "lost", split: { preset: "driver" } })).rejects.toMatchObject({
      digest: "warenschaden_no_driver_share",
    });
    await expect(closeWarenschaden("w1", { action: "lost", split: { preset: "custom", companyEur: 120 } })).rejects.toMatchObject({
      digest: "warenschaden_split_mismatch",
    });
    expect(of("warenschaden_claims", "update")).toEqual([]);
  });

  it("«Вернуть в поиск» из «Найдено»: open, новый срок, подпись снята и файл удалён (п. 14)", async () => {
    single.warenschaden_claims = { ...CLAIM, status: "found", proof_file_paths: [OWN2, SIBLING_FILE, FOREIGN] };
    await reopenWarenschaden("w1");
    const [upd] = of("warenschaden_claims", "update");
    expect(upd.payload).toMatchObject({ status: "open", closed_at: null, proof_file_paths: [], company_eur: null, driver_eur: null });
    expect(upd.filters).toContain('eq:status="found"');
    expect(removed).toEqual([[OWN2, SIBLING_FILE]]);
    expect(of("storage", "remove")[0].client).toBe("admin");
  });

  it("«Вернуть в поиск» из «Потеряно» — доли, комментарий и лист в null; лист удалён; событие хранит прежние", async () => {
    single.warenschaden_claims = {
      ...CLAIM,
      status: "lost",
      company_eur: 50,
      driver_eur: 50,
      fault_level: "gross",
      split_comment: "Blatt unterschrieben",
      split_file_paths: [OWN2, FOREIGN],
    };
    await reopenWarenschaden("w1");
    expect(payloads("warenschaden_claims", "update")[0]).toMatchObject({ split_comment: "", split_file_paths: [], fault_level: null });
    expect(audit.find((e) => e.action === "warenschaden_split_changed")?.payload).toEqual({
      from: { company_eur: 50, driver_eur: 50, fault_level: "gross", split_comment: "Blatt unterschrieben", files: 2 },
      to: null,
    });
    expect(removed).toEqual([[OWN2]]);
  });

  it("«Вернуть в поиск» открытого или «без последствий» без бумаги — bad_transition", async () => {
    await expect(reopenWarenschaden("w1")).rejects.toMatchObject({ digest: "warenschaden_bad_transition" });
    single.warenschaden_claims = { ...CLAIM, status: "no_consequence", received_on: null };
    await expect(reopenWarenschaden("w1")).rejects.toMatchObject({ digest: "warenschaden_bad_transition" });
    expect(of("warenschaden_claims", "update")).toEqual([]);
  });

  it("«Изменить доли» — только у «Потеряно», событие {from, to}", async () => {
    await expect(setWarenschadenSplit("w1", { preset: "company" })).rejects.toMatchObject({ digest: "warenschaden_bad_transition" });
    single.warenschaden_claims = { ...CLAIM, status: "lost", company_eur: 100, driver_eur: 0 };
    await setWarenschadenSplit("w1", { preset: "custom", companyEur: 70, faultLevel: "light" });
    expect(of("warenschaden_claims", "update")[0].filters).toContain('eq:status="lost"');
    expect(audit.find((e) => e.action === "warenschaden_split_changed")?.payload).toEqual({
      from: { company_eur: 100, driver_eur: 0, fault_level: null, split_comment: "" },
      to: { company_eur: 70, driver_eur: 30, fault_level: "light", split_comment: "" },
    });
  });
});

describe("лента", () => {
  it("пустой комментарий не пишется; к чужому требованию — warenschaden_not_found", async () => {
    await expect(addWarenschadenComment("w1", " ", [])).rejects.toMatchObject({ digest: "comment_empty" });
    single.warenschaden_claims = null;
    await expect(addWarenschadenComment("w1", "x", [])).rejects.toMatchObject({ digest: "warenschaden_not_found" });
    expect(of("warenschaden_comments", "insert")).toEqual([]);
  });

  it("чужой комментарий не-админом — comment_cancel_denied, служебный ключ не трогаем", async () => {
    single.warenschaden_comments = { id: "m1", claim_id: "w1", author_id: "u2", file_paths: [], removed_at: null };
    await expect(cancelWarenschadenComment("m1")).rejects.toMatchObject({ digest: "comment_cancel_denied" });
    expect(calls.some((c) => c.client === "admin")).toBe(false);
  });

  it("автор отменяет: служебным ключом, журнал до уборки, удаляются только файлы компании", async () => {
    await cancelWarenschadenComment("m1");
    const [upd] = of("warenschaden_comments", "update");
    expect(upd.client).toBe("admin");
    expect(upd.filters).toContain("is:removed_at=null");
    expect(audit.find((e) => e.action === "warenschaden_comment_removed")?.payload).toEqual({ comment_id: "m1", files: 2 });
    expect(removed).toEqual([[OWN, SIBLING_FILE]]);
    const order = calls.map((c) => c.table);
    expect(order.indexOf("audit_log")).toBeLessThan(order.indexOf("storage"));
  });
});

describe("месяц", () => {
  it("кривой месяц — invalid_month; сумма NaN — invalid_payload", async () => {
    await expect(saveWarenschadenMonth("2026-13", { companyPaidEur: 1 })).rejects.toMatchObject({ digest: "invalid_month" });
    await expect(saveWarenschadenMonth("2026-10", { companyPaidEur: NaN })).rejects.toMatchObject({ digest: "invalid_payload" });
    expect(calls).toEqual([]);
  });

  it("upsert по (организация, месяц); убранный файл выписки удаляется", async () => {
    single.warenschaden_months = { id: "mo1", file_paths: [OWN, OWN2] };
    await saveWarenschadenMonth("2026-10", { companyPaidEur: 350.5, paidOn: "2026-11-05", filePaths: [OWN] });
    const [up] = of("warenschaden_months", "upsert");
    expect(up.payload).toMatchObject({ organization_id: ORG, month: "2026-10-01", company_paid_eur: 350.5, paid_on: "2026-11-05", file_paths: [OWN], entered_by: "u1" });
    expect(up.opts).toEqual({ onConflict: "organization_id,month" });
    expect(removed).toEqual([[OWN2]]);
  });
});

describe("удаление", () => {
  it("отказ политики (ноль строк) — delete_denied; ни журнала, ни уборки", async () => {
    mutated.warenschaden_claims = [];
    await expect(deleteWarenschaden("w1")).rejects.toMatchObject({ digest: "delete_denied" });
    expect(audit).toEqual([]);
    expect(removed).toEqual([]);
  });

  it("удаление — служебным ключом и только в своей организации (delete у authenticated отозван, 268)", async () => {
    await deleteWarenschaden("w1");
    const del = of("warenschaden_claims", "delete");
    expect(del).toHaveLength(1);
    expect(del[0].client).toBe("admin");
    expect(del[0].filters).toEqual(expect.arrayContaining(['eq:id="w1"', `eq:organization_id="${ORG}"`]));
    // Строка прочитана под сессией (RLS своей организации) до удаления.
    expect(of("warenschaden_claims", "select")[0].client).toBe("user");
  });

  it("чужое или удалённое — warenschaden_not_found, до удаления не доходит", async () => {
    single.warenschaden_claims = null;
    await expect(deleteWarenschaden("w1")).rejects.toMatchObject({ digest: "warenschaden_not_found" });
    expect(of("warenschaden_claims", "delete")).toEqual([]);
  });

  it("файлы ленты читаются до удаления, журнал после, уборка — только пути компании", async () => {
    single.warenschaden_claims = { ...CLAIM, source_file_paths: [OWN, FOREIGN], proof_file_paths: [OWN2] };
    rows.warenschaden_comments = [{ file_paths: [SIBLING_FILE] }];
    await deleteWarenschaden("w1");
    const order = calls.map((c) => `${c.table}:${c.op}`);
    expect(order.indexOf("warenschaden_comments:select")).toBeLessThan(order.indexOf("warenschaden_claims:delete"));
    expect(audit.find((e) => e.action === "warenschaden_deleted")?.payload).toMatchObject({ parcel_number: "92209146503", status: "open", files: 3 });
    expect(removed).toEqual([[OWN, OWN2, SIBLING_FILE]]);
  });
});

describe("ожидаемое из жалобы", () => {
  it("«Ожидать UHB» у жалобы не «потеряна» — complaint_not_found", async () => {
    single.complaints = { id: "c1", status: "open" };
    await expect(expectWarenschaden("c1")).rejects.toMatchObject({ digest: "complaint_not_found" });
    expect(of("warenschaden_claims", "insert")).toEqual([]);
  });

  it("у жалобы уже есть требование любого статуса — второго не рождаем (п. 1)", async () => {
    single.complaints = { id: "c1", status: "lost", parcel_number: "P1", client_tour_no: "6402", driver_id: "e1" };
    rows.warenschaden_claims = [{ id: "w2", status: "lost" }];
    await expect(expectWarenschaden("c1")).resolves.toBeNull();
    rows.warenschaden_claims = [{ id: "w3", status: "expected", organization_id: ORG }];
    await expect(expectWarenschaden("c1")).resolves.toBe("w3");
    expect(of("warenschaden_claims", "insert")).toEqual([]);
  });

  it("требование жалобы ищется по всей компании служебным ключом; ожидаемое другого депо — не наше id (268)", async () => {
    single.complaints = { id: "c1", status: "lost", parcel_number: "P1", client_tour_no: "6402", driver_id: "e1" };
    rows.warenschaden_claims = [{ id: "w9", status: "expected", organization_id: SIBLING }];
    await expect(expectWarenschaden("c1")).resolves.toBeNull();
    expect(of("warenschaden_claims", "insert")).toEqual([]);
    const read = of("warenschaden_claims", "select").find((c) => c.client === "admin");
    expect(read?.filters).toEqual(expect.arrayContaining(['eq:complaint_id="c1"', `in:organization_id=${JSON.stringify([ORG, SIBLING])}`]));
  });

  it("рождается expected: посылки жалобы, kind lost, водитель «из жалобы», событие", async () => {
    single.complaints = { id: "c1", status: "lost", parcel_number: "922091465031", client_tour_no: "6402", driver_id: "e1" };
    rows.complaint_parcels = [{ parcel_number: "92209146503" }, { parcel_number: "555" }];
    await expect(expectWarenschaden("c1")).resolves.toBe("new");
    expect(payloads("warenschaden_claims", "insert")[0]).toMatchObject({
      complaint_id: "c1",
      status: "expected",
      kind: "lost",
      client_tour_no: "6402",
      driver_id: "e1",
      driver_source: "complaint",
    });
    expect(payloads("warenschaden_parcels", "insert")[0]).toEqual([{ organization_id: ORG, claim_id: "new", parcel_number: "555" }]);
    expect(audit.find((e) => e.action === "warenschaden_expected")).toMatchObject({ entityType: "warenschaden", payload: { complaint_id: "c1" } });
  });

  it("closeComplaint(«потеряна») рождает ожидаемое; сбой не роняет закрытие", async () => {
    single.complaints = { id: "c1", status: "open", parcel_number: "P1", client_tour_no: "", driver_id: null };
    // После закрытия жалоба читается уже «потеряна».
    let reads = 0;
    single.complaints = () => (reads++ === 0
      ? { id: "c1", status: "open", kind: "not_received", occurred_on: "2026-10-01", due_at: null, due_from_document: false, due_legacy: false, driver_id: null, parcel_number: "P1" }
      : { id: "c1", status: "lost", parcel_number: "P1", client_tour_no: "", driver_id: null });
    await closeComplaint("c1", "lost");
    expect(payloads("warenschaden_claims", "insert")[0]).toMatchObject({ complaint_id: "c1", status: "expected" });

    calls.length = 0;
    reads = 0;
    insertError.warenschaden_claims = { message: "boom" };
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(closeComplaint("c1", "lost")).resolves.toBeUndefined();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it("закрытие «подпись получена» ожидаемого не рождает", async () => {
    single.complaints = { id: "c1", status: "open", kind: "not_received", occurred_on: "2026-10-01", due_at: null, due_from_document: false, due_legacy: false, driver_id: null, parcel_number: "P1" };
    await closeComplaint("c1", "signature");
    expect(calls.some((c) => c.table === "warenschaden_claims")).toBe(false);
  });

  it("«Вернуть в работу» и удаление жалобы убирают только expected, с .select", async () => {
    single.complaints = { id: "c1", status: "lost", kind: "not_received", occurred_on: "2026-10-01", due_at: null, due_from_document: false, due_legacy: false, driver_id: null, parcel_number: "P1", value: 0, source_photo_paths: [] };
    rows.warenschaden_claims = [{ id: "w5" }];
    await reopenComplaint("c1", {});
    const [del] = of("warenschaden_claims", "delete");
    expect(del.filters).toEqual(expect.arrayContaining(['in:id=["w5"]', 'eq:status="expected"']));
    expect(audit.find((e) => e.action === "warenschaden_deleted")?.payload).toMatchObject({ complaint_id: "c1", status: "expected" });

    // Удаление жалобы: id ожидаемого — до, удаление ожидаемого — после удаления жалобы.
    calls.length = 0;
    await deleteComplaint("c1");
    const order = calls.map((c) => `${c.table}:${c.op}`);
    const read = calls.findIndex((c) => c.table === "warenschaden_claims" && c.op === "select" && c.filters.includes('eq:status="expected"'));
    expect(read).toBeGreaterThanOrEqual(0);
    expect(read).toBeLessThan(order.indexOf("complaints:delete"));
    expect(order.indexOf("warenschaden_claims:delete")).toBeGreaterThan(order.indexOf("complaints:delete"));
    expect(of("warenschaden_claims", "delete")[0].filters).toContain('in:id=["w5"]');
  });

  it("удаление жалобы отказано политикой — ожидаемое остаётся", async () => {
    single.complaints = { id: "c1", status: "lost", parcel_number: "P1", occurred_on: "2026-10-01", kind: "not_received", value: 0, source_photo_paths: [] };
    rows.warenschaden_claims = [{ id: "w5" }];
    mutated.complaints = [];
    await expect(deleteComplaint("c1")).rejects.toMatchObject({ digest: "delete_denied" });
    expect(of("warenschaden_claims", "delete")).toEqual([]);
  });

  it("ожидаемого нет — reopen ничего не удаляет и не пишет в журнал Warenschaden", async () => {
    single.complaints = { id: "c1", status: "lost", kind: "not_received", occurred_on: "2026-10-01", due_at: null, due_from_document: false, due_legacy: false, driver_id: null, parcel_number: "P1" };
    rows.warenschaden_claims = [];
    await reopenComplaint("c1", {});
    expect(of("warenschaden_claims", "delete")).toEqual([]);
    expect(audit.some((e) => e.entityType === "warenschaden")).toBe(false);
  });
});

describe("подсказки формы", () => {
  it("связь: последняя жалоба по дате, остальные ссылками, имя водителя", async () => {
    rows.complaints = (f) =>
      f.some((x) => x.startsWith("in:parcel_base")) ? [hit({ id: "c-old", occurred_on: "2026-09-01" }), hit({ id: "c-new", occurred_on: "2026-09-10" })] : [];
    const res = await previewWarenschadenLink({ parcelNumbers: ["922091465031"], kind: "lost" });
    expect(res).toMatchObject({ complaintId: "c-new", others: ["c-old"], complaint: { id: "c-new", driverName: "Anna Fahrer" } });
    expect(of("complaints", "select")[0].filters).toContain('in:parcel_base=["92209146503"]');
  });

  it("жалоба в другом депо — тон other_depot и имя депо из сессии, без записи", async () => {
    rows.complaints = (f) => (f.some((x) => x.startsWith("in:parcel_base")) ? [hit({ organization_id: SIBLING })] : []);
    const res = await previewWarenschadenLink({ parcelNumbers: ["92209146503"], kind: "lost" });
    expect(res).toMatchObject({ tone: "other_depot", otherDepotOrgId: SIBLING, otherDepotName: "Erfurt", complaint: null });
    expect(calls.some((c) => c.op !== "select")).toBe(false);
  });

  it("срок до сохранения и водитель — тем же расчётом", async () => {
    await expect(previewSearchDue("2026-10-16")).resolves.toEqual({ dueAt: "2026-10-21T21:59:59.000Z", stateMissing: true });
    await expect(previewSearchDue("16.10.2026")).rejects.toMatchObject({ digest: "invalid_date" });
    await previewWarenschadenDriver({ receivedOn: "2026-10-16", tourNumbers: ["6402"], deliveredAt: "2026-10-08T12:30:00.000Z" });
    expect(calls.some((c) => c.table === "rpc:complaint_driver_evidence")).toBe(true);
  });
});

describe("правила фирмы", () => {
  it("только головная организация — head_only; срок 7…365 целым", async () => {
    company = { id: "head", name: "Firma" };
    await expect(setWarenschadenRules({ faultRequired: false, expectDays: 60 })).rejects.toMatchObject({ digest: "head_only" });
    company = { id: ORG, name: "Firma" };
    for (const d of [6, 366, 30.5, NaN]) {
      await expect(setWarenschadenRules({ faultRequired: true, expectDays: d })).rejects.toMatchObject({ digest: "invalid_payload" });
    }
    expect(of("organizations", "update")).toEqual([]);
    await setWarenschadenRules({ faultRequired: false, expectDays: 45 });
    const [upd] = of("organizations", "update");
    expect(upd.payload).toEqual({ warenschaden_fault_required: false, warenschaden_expect_days: 45 });
    expect(upd.filters).toContain(`eq:id="${ORG}"`);
  });
});
