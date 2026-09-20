// Ветки archiveEmployee со сканом увольнения: порядок «путь → архив → документ».
// Чужой путь не должен дойти до архива; упавший архив — до документа; упавший
// документ после архива — не бросает, а возвращает documentSaved:false и пишет
// это в журнал. Supabase — записывающая заглушка, остальное — моки модулей.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Result = { data: unknown; error: { message: string; code?: string } | null };
type Call = { table: string; op: "select" | "update" | "insert"; payload?: unknown };

const calls: Call[] = [];
let updateResult: Result;
let insertResult: Result;

function fakeDb() {
  return {
    from(table: string) {
      let op: Call["op"] = "select";
      const builder = {
        select: () => builder,
        eq: () => builder,
        update: (payload: unknown) => { op = "update"; calls.push({ table, op, payload }); return builder; },
        insert: (payload: unknown) => { op = "insert"; calls.push({ table, op, payload }); return builder; },
        single: () => builder,
        then: (resolve: (r: Result) => unknown) =>
          resolve(
            op === "update" ? updateResult
              : op === "insert" ? insertResult
                : { data: { employed_until: null }, error: null },
          ),
      };
      return builder;
    },
  };
}

const recordAuditEvent = vi.fn();
const releaseEmployeeHoldings = vi.fn();
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ kind: "service" }) }));
vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => ({
    userId: "u1",
    profile: { locale: "ru" },
    organization: { id: "org-1", timezone: "Europe/Berlin" },
    isPlatformAdmin: false,
  }),
  hasOrgContext: () => true,
  canEditModule: () => true,
}));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: (...a: unknown[]) => recordAuditEvent(...a) }));
vi.mock("@/lib/activity/track-server", () => ({ trackAction: async () => {} }));
vi.mock("@/lib/personnel/release-server", () => ({
  releaseEmployeeHoldings: (...a: unknown[]) => releaseEmployeeHoldings(...a),
}));
vi.mock("./ownership", () => ({ assertOwned: async () => {} }));

const { archiveEmployee } = await import("./personnel");

const EMP = "emp-1";
const OWN_PATH = `org-1/employee-docs/${EMP}/1-scan.pdf`;

beforeEach(() => {
  calls.length = 0;
  recordAuditEvent.mockReset();
  releaseEmployeeHoldings.mockReset().mockResolvedValue({ failed: [] });
  updateResult = { data: [{ id: EMP }], error: null };
  insertResult = { data: { id: "doc-1" }, error: null };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("archiveEmployee со сканом", () => {
  it("(a) путь вне <org>/employee-docs/<employee>/ — Forbidden, архив не трогаем", async () => {
    for (const path of [`org-2/employee-docs/${EMP}/x.pdf`, `org-1/employee-docs/other/x.pdf`, `org-1/employees/${EMP}/x.jpg`]) {
      await expect(
        archiveEmployee({ id: EMP, termination_type: "employer", employed_until: "2026-09-30", document_path: path }),
      ).rejects.toMatchObject({ digest: "Forbidden" });
    }
    expect(calls.filter((c) => c.op !== "select")).toEqual([]);
  });

  it("(b) архив не прошёл — документ не вставляется", async () => {
    updateResult = { data: [], error: null }; // отказ политики: ноль строк
    await expect(
      archiveEmployee({ id: EMP, termination_type: "employer", employed_until: "2026-09-30", document_path: OWN_PATH }),
    ).rejects.toMatchObject({ digest: "errNoRightsHere" });
    updateResult = { data: null, error: { message: "boom" } };
    await expect(
      archiveEmployee({ id: EMP, termination_type: "employer", employed_until: "2026-09-30", document_path: OWN_PATH }),
    ).rejects.toBeInstanceOf(Error);
    expect(calls.some((c) => c.op === "insert")).toBe(false);
  });

  it("(c) документ не вставился после архива — без исключения, documentSaved:false и saved:false в журнале", async () => {
    insertResult = { data: null, error: { message: "insert denied" } };
    const r = await archiveEmployee({
      id: EMP, termination_type: "employee", employed_until: "2026-09-30", document_path: OWN_PATH,
    });
    // Дата 30.09 — будущая, поэтому увольнение назначено, а не проведено.
    expect(r).toEqual({ scheduled: true, notReleased: [], documentSaved: false });
    expect(calls.map((c) => `${c.table}:${c.op}`)).toEqual(["employees:update", "employee_documents:insert"]);
    const payload = recordAuditEvent.mock.calls[0][0].payload;
    expect(payload.dismissal_document).toEqual({ path: OWN_PATH, saved: false, document_id: null });
  });

  it("(e) дата в будущем — увольнение НАЗНАЧЕНО: архива нет и технику не снимаем", async () => {
    // Человек работает до своего последнего дня: отобрать у него машину сегодня
    // значит оставить тур без ответственного на две недели вперёд.
    const r = await archiveEmployee({ id: EMP, termination_type: "employer", employed_until: "2026-12-31" });
    expect(r.scheduled).toBe(true);
    const update = calls.find((c) => c.op === "update")!.payload as Record<string, unknown>;
    expect(update).toEqual({ termination_type: "employer", employed_until: "2026-12-31" });
    expect(releaseEmployeeHoldings).not.toHaveBeenCalled();
    expect(recordAuditEvent.mock.calls[0][0].action).toBe("dismissal_scheduled");
  });

  it("(f) дата прошла — архив сразу, техника освобождается", async () => {
    const r = await archiveEmployee({ id: EMP, termination_type: "employer", employed_until: "2025-01-31" });
    expect(r.scheduled).toBe(false);
    const update = calls.find((c) => c.op === "update")!.payload as Record<string, unknown>;
    expect(update.archived_at).toBeTruthy();
    expect(releaseEmployeeHoldings).toHaveBeenCalledTimes(1);
    expect(recordAuditEvent.mock.calls[0][0].action).toBe("archived");
  });

  it("(d) успех — строка «Прочее» с немецким термином, датой увольнения и путём", async () => {
    const r = await archiveEmployee({
      id: EMP, termination_type: "mutual_agreement", employed_until: "2026-09-30", document_path: OWN_PATH,
    });
    expect(r).toEqual({ scheduled: true, notReleased: [], documentSaved: true });
    const update = calls.find((c) => c.op === "update")!.payload as Record<string, unknown>;
    const insert = calls.find((c) => c.op === "insert")!.payload as Record<string, unknown>;
    expect(insert).toMatchObject({
      organization_id: "org-1",
      employee_id: EMP,
      doc_type: "other",
      number: "Aufhebungsvereinbarung",
      issued_on: update.employed_until,
      file_path: OWN_PATH,
    });
    expect(insert.issued_on).toBe("2026-09-30");
    expect(recordAuditEvent.mock.calls[0][0].payload.dismissal_document).toEqual({ path: OWN_PATH, saved: true, document_id: "doc-1" });
  });

  it("без скана — прежнее поведение: документа нет, в журнале нет dismissal_document", async () => {
    const r = await archiveEmployee({ id: EMP, termination_type: "employer" });
    expect(r.documentSaved).toBe(false);
    expect(calls.some((c) => c.op === "insert")).toBe(false);
    expect(recordAuditEvent.mock.calls[0][0].payload).not.toHaveProperty("dismissal_document");
  });
});
