// Момент ДТП (M3 ночного аудита 27.09): правится только до подписей и бланка,
// не в будущее, с прежним значением в журнале; без права — ни одного запроса.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { table: string; op: string; payload?: unknown };
const calls: Call[] = [];
const audit: unknown[] = [];
let canEdit = true;
let signatureCount = 0;
let reportBuiltAt: string | null = null;
let reportedOn: string | null = null;

const ROW = () => ({
  id: "a1",
  vehicle_id: "v1",
  driver_id: null,
  occurred_at: "2026-06-12T21:50:00Z",
  voided_at: null,
  report_built_at: reportBuiltAt,
  insurer_reported_on: reportedOn,
  settled_on: null,
});

function fakeDb() {
  return {
    from(table: string) {
      const call: Call = { table, op: "select" };
      let one = false;
      const builder = {
        select: () => builder,
        insert: (p: unknown) => { call.op = "insert"; call.payload = p; return builder; },
        update: (p: unknown) => { call.op = "update"; call.payload = p; return builder; },
        eq: () => builder,
        is: () => builder,
        not: () => builder,
        in: () => builder,
        order: () => builder,
        range: () => builder,
        maybeSingle: () => { one = true; return builder; },
        single: () => { one = true; return builder; },
        then: (resolve: (r: { data: unknown; error: null; count: number }) => unknown) => {
          calls.push(call);
          if (call.op === "update") return resolve({ data: [{ id: "a1" }], error: null, count: 0 });
          if (table === "accident_signatures") return resolve({ data: null, error: null, count: signatureCount });
          return resolve({ data: one ? ROW() : [ROW()], error: null, count: 0 });
        },
      };
      return builder;
    },
  };
}

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeDb() }));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: vi.fn(async (e: unknown) => { audit.push(e); }) }));
vi.mock("@/lib/activity/track-server", () => ({ trackAction: vi.fn() }));
vi.mock("@/lib/reports/unfallbericht/build-server", () => ({ buildUnfallberichtFile: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => ({
    userId: "u1",
    profile: { locale: "ru" },
    organization: { id: "org-1", timezone: "Europe/Berlin" },
    membership: { module_access: {} },
    isPlatformAdmin: false,
  }),
  hasOrgContext: () => true,
  // Отказ гарда правки (U3): в этих тестах общего режима нет — код как есть.
  refuseEdit: (_s: unknown, code = "Forbidden") => Object.assign(new Error(code), { name: "ActionError", digest: code }),
  editRefusalCode: (_s: unknown, code = "Forbidden") => code,
  canEditModule: () => canEdit,
  hasModuleAccess: () => canEdit,
}));

const { setAccidentOccurredAt, createAccident } = await import("./accidents");
const updates = () => calls.filter((c) => c.op === "update");

beforeEach(() => {
  calls.length = 0;
  audit.length = 0;
  canEdit = true;
  signatureCount = 0;
  reportBuiltAt = null;
  reportedOn = null;
});

describe("момент ДТП правится до того, как по ДТП что-то ушло наружу", () => {
  it("без подписей и бланка — правка и прежнее значение в журнале", async () => {
    await setAccidentOccurredAt("a1", "2026-06-12T20:15");
    expect(updates()).toHaveLength(1);
    expect(updates()[0].payload).toEqual({ occurred_at: "2026-06-12T18:15:00.000Z" });
    expect(audit[0]).toMatchObject({
      action: "accident_moment_changed",
      payload: { previous: "2026-06-12T21:50:00Z", next: "2026-06-12T18:15:00.000Z" },
    });
  });

  it("есть подпись — отказ accMomentLocked, записи нет", async () => {
    signatureCount = 1;
    await expect(setAccidentOccurredAt("a1", "2026-06-12T20:15")).rejects.toMatchObject({ digest: "accMomentLocked" });
    expect(updates()).toEqual([]);
  });

  it("бланк собран — отказ accMomentLocked", async () => {
    reportBuiltAt = "2026-06-13T08:00:00Z";
    await expect(setAccidentOccurredAt("a1", "2026-06-12T20:15")).rejects.toMatchObject({ digest: "accMomentLocked" });
    expect(updates()).toEqual([]);
  });

  it("сдвиг позже уже стоящей даты сообщения страховой — отказ", async () => {
    reportedOn = "2026-06-13";
    await expect(setAccidentOccurredAt("a1", "2026-06-14T09:00")).rejects.toMatchObject({ digest: "date_before_offence" });
  });

  it("момент в будущем — отказ и при правке, и при заведении", async () => {
    await expect(setAccidentOccurredAt("a1", "2099-01-01T10:00")).rejects.toMatchObject({ digest: "date_in_future" });
    const form = new FormData();
    form.set("vehicle_id", "v1");
    form.set("occurred_at", "2099-01-01T10:00");
    await expect(createAccident(form)).rejects.toMatchObject({ digest: "date_in_future" });
    expect(calls.filter((c) => c.op === "insert")).toEqual([]);
  });

  it("без права «ДТП и штрафы» — ни одного запроса", async () => {
    canEdit = false;
    await expect(setAccidentOccurredAt("a1", "2026-06-12T20:15")).rejects.toMatchObject({ digest: "Forbidden" });
    expect(calls).toEqual([]);
  });
});
