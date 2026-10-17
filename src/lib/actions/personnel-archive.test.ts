// Ветки archiveEmployee со сканом увольнения: порядок «путь → архив → документ».
// Чужой путь не должен дойти до архива; упавший архив — до документа; упавший
// документ после архива — не бросает, а возвращает documentSaved:false и пишет
// это в журнал. Supabase — записывающая заглушка, остальное — моки модулей.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
/** Увольняет админ (по умолчанию) или кадровик без админ-области (SEC1a/R2). */
let callerIsAdmin = true;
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
  isAdmin: () => callerIsAdmin,
}));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: (...a: unknown[]) => recordAuditEvent(...a) }));
vi.mock("@/lib/activity/track-server", () => ({ trackAction: async () => {} }));
vi.mock("@/lib/personnel/release-server", () => ({
  releaseEmployeeHoldings: (...a: unknown[]) => releaseEmployeeHoldings(...a),
}));
vi.mock("./ownership", () => ({ assertOwned: async () => {} }));
// Машины за человеком (17.10) читаются служебным ключом; здесь — сценарий.
const vehiclesHeldBy = vi.fn();
vi.mock("@/lib/personnel/held-vehicles-server", async (orig) => ({
  ...(await orig<typeof import("@/lib/personnel/held-vehicles-server")>()),
  vehiclesHeldBy: (...a: unknown[]) => vehiclesHeldBy(...a),
}));
const checkDismissalAccess = vi.fn();
const closeDismissalAccess = vi.fn();
const dismissalAccessHold = vi.fn();
vi.mock("@/lib/personnel/dismissal-access-server", async (orig) => ({
  ...(await orig<typeof import("@/lib/personnel/dismissal-access-server")>()),
  checkDismissalAccess: (...a: unknown[]) => checkDismissalAccess(...a),
  closeDismissalAccess: (...a: unknown[]) => closeDismissalAccess(...a),
  dismissalAccessHold: (...a: unknown[]) => dismissalAccessHold(...a),
}));

const { archiveEmployee } = await import("./personnel");

const EMP = "emp-1";
const OWN_PATH = `org-1/employee-docs/${EMP}/1-scan.pdf`;

// Часы зафиксированы (QA 30.09): «увольнение в будущем» сравнивается с сегодняшним
// днём, и зашитые даты взрывались в полночь — 30.09.2026 уже случилось, 31.12.2026 ждало.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-09-15T10:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  calls.length = 0;
  recordAuditEvent.mockReset();
  releaseEmployeeHoldings.mockReset().mockResolvedValue({ failed: [] });
  vehiclesHeldBy.mockReset().mockResolvedValue({ plates: [], error: null });
  checkDismissalAccess.mockReset().mockResolvedValue("will_close");
  closeDismissalAccess.mockReset().mockResolvedValue("closed");
  dismissalAccessHold.mockReset().mockResolvedValue(null);
  callerIsAdmin = true;
  updateResult = { data: [{ id: EMP }], error: null };
  insertResult = { data: { id: "doc-1" }, error: null };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("archiveEmployee со сканом", () => {
  it("(a) путь вне <org>/employee-docs/<employee>/ — Forbidden, архив не трогаем", async () => {
    for (const path of [`org-2/employee-docs/${EMP}/x.pdf`, `org-1/employee-docs/other/x.pdf`, `org-1/employees/${EMP}/x.jpg`]) {
      await expect(
        archiveEmployee({ id: EMP, termination_type: "employer", employed_until: "2030-09-30", document_path: path }),
      ).rejects.toMatchObject({ digest: "Forbidden" });
    }
    expect(calls.filter((c) => c.op !== "select")).toEqual([]);
  });

  it("(b) архив не прошёл — документ не вставляется", async () => {
    updateResult = { data: [], error: null }; // отказ политики: ноль строк
    await expect(
      archiveEmployee({ id: EMP, termination_type: "employer", employed_until: "2030-09-30", document_path: OWN_PATH }),
    ).rejects.toMatchObject({ digest: "errNoRightsHere" });
    updateResult = { data: null, error: { message: "boom" } };
    await expect(
      archiveEmployee({ id: EMP, termination_type: "employer", employed_until: "2030-09-30", document_path: OWN_PATH }),
    ).rejects.toBeInstanceOf(Error);
    expect(calls.some((c) => c.op === "insert")).toBe(false);
  });

  it("(c) документ не вставился после архива — без исключения, documentSaved:false и saved:false в журнале", async () => {
    insertResult = { data: null, error: { message: "insert denied" } };
    const r = await archiveEmployee({
      id: EMP, termination_type: "employee", employed_until: "2030-09-30", document_path: OWN_PATH,
    });
    // Дата 30.09 — будущая, поэтому увольнение назначено, а не проведено.
    expect(r).toEqual({ scheduled: true, notReleased: [], documentSaved: false, accessNotClosed: false });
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
      id: EMP, termination_type: "mutual_agreement", employed_until: "2030-09-30", document_path: OWN_PATH,
    });
    expect(r).toEqual({ scheduled: true, notReleased: [], documentSaved: true, accessNotClosed: false });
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
    expect(insert.issued_on).toBe("2030-09-30");
    expect(recordAuditEvent.mock.calls[0][0].payload.dismissal_document).toEqual({ path: OWN_PATH, saved: true, document_id: "doc-1" });
  });

  it("без скана — прежнее поведение: документа нет, в журнале нет dismissal_document", async () => {
    const r = await archiveEmployee({ id: EMP, termination_type: "employer" });
    expect(r.documentSaved).toBe(false);
    expect(calls.some((c) => c.op === "insert")).toBe(false);
    expect(recordAuditEvent.mock.calls[0][0].payload).not.toHaveProperty("dismissal_document");
  });
});

// Вход в фирму при увольнении (решение владельца 28.09, 197).
describe("archiveEmployee: вход уволенного", () => {
  it("увольнение «сегодня/прошло» закрывает вход ПОСЛЕ архива", async () => {
    const r = await archiveEmployee({ id: EMP, termination_type: "employer", employed_until: "2025-01-31" });
    expect(closeDismissalAccess).toHaveBeenCalledWith({ kind: "service" }, EMP, "u1");
    expect(r.accessNotClosed).toBe(false);
    expect(recordAuditEvent.mock.calls[0][0].payload.access).toBe("closed");
  });

  it("назначенное увольнение вход сегодня НЕ закрывает — закроет ночь в день архива", async () => {
    await archiveEmployee({ id: EMP, termination_type: "employer", employed_until: "2026-12-31" });
    expect(checkDismissalAccess).toHaveBeenCalledTimes(1);
    expect(closeDismissalAccess).not.toHaveBeenCalled();
  });

  it("владелец и последний админ — отказ ДО архива, ничего не записано", async () => {
    for (const [status, code] of [["owner", "errDismissOwnerAccount"], ["last_admin", "errDismissLastAdmin"]] as const) {
      calls.length = 0;
      checkDismissalAccess.mockResolvedValue(status);
      await expect(
        archiveEmployee({ id: EMP, termination_type: "employer", employed_until: "2025-01-31" }),
      ).rejects.toMatchObject({ digest: code });
      expect(calls.filter((c) => c.op !== "select")).toEqual([]);
    }
    expect(closeDismissalAccess).not.toHaveBeenCalled();
  });

  it("архив без основания (откат импорта) — не увольнение, вход не трогаем", async () => {
    await archiveEmployee({ id: EMP, employed_until: "2025-01-31" });
    expect(checkDismissalAccess).not.toHaveBeenCalled();
    expect(closeDismissalAccess).not.toHaveBeenCalled();
  });

  it("вход закрыть не удалось — увольнение проведено, карточка получает флаг", async () => {
    closeDismissalAccess.mockResolvedValue("error");
    const r = await archiveEmployee({ id: EMP, termination_type: "employer", employed_until: "2025-01-31" });
    expect(r.scheduled).toBe(false);
    expect(r.accessNotClosed).toBe(true);
  });
});

// SEC1a / R2 (/qa 28.09): не-админ не закрывает вход тому, кого сам в «Команде
// и правах» тронуть не может; отказ владельцу/последнему админу — со своим советом.
describe("archiveEmployee: увольняет не-админ", () => {
  beforeEach(() => {
    callerIsAdmin = false;
  });

  it("цель под правилом 149 — увольнение проходит, вход НЕ закрывается, карточка и журнал это знают", async () => {
    dismissalAccessHold.mockResolvedValue("errAdminProtected");
    const r = await archiveEmployee({ id: EMP, termination_type: "employer", employed_until: "2025-01-31" });
    expect(r.scheduled).toBe(false);
    expect(closeDismissalAccess).not.toHaveBeenCalled();
    expect(r.accessNotClosed).toBe(true);
    const payload = recordAuditEvent.mock.calls[0][0].payload;
    expect(payload.access).toBe("held");
    expect(payload.access_hold).toBe("errAdminProtected");
  });

  it("назначенное — решение уходит в событие назначения для ночной задачи", async () => {
    dismissalAccessHold.mockResolvedValue("errTeamHolderProtected");
    await archiveEmployee({ id: EMP, termination_type: "employer", employed_until: "2026-12-31" });
    const ev = recordAuditEvent.mock.calls[0][0];
    expect(ev.action).toBe("dismissal_scheduled");
    expect(ev.payload.access_hold).toBe("errTeamHolderProtected");
  });

  it("обычного сотрудника закрывает как админ", async () => {
    const r = await archiveEmployee({ id: EMP, termination_type: "employer", employed_until: "2025-01-31" });
    expect(closeDismissalAccess).toHaveBeenCalledTimes(1);
    expect(r.accessNotClosed).toBe(false);
  });

  it("правило цели спрашивается только когда вход вообще закрывался бы", async () => {
    checkDismissalAccess.mockResolvedValue("no_account");
    await archiveEmployee({ id: EMP, termination_type: "employer", employed_until: "2025-01-31" });
    expect(dismissalAccessHold).not.toHaveBeenCalled();
  });

  it("владелец и последний админ — отказ с советом «попроси админа»", async () => {
    for (const [status, code] of [["owner", "errDismissOwnerAccountAsk"], ["last_admin", "errDismissLastAdminAsk"]] as const) {
      calls.length = 0;
      checkDismissalAccess.mockResolvedValue(status);
      await expect(
        archiveEmployee({ id: EMP, termination_type: "employer", employed_until: "2025-01-31" }),
      ).rejects.toMatchObject({ digest: code });
      expect(calls.filter((c) => c.op !== "select")).toEqual([]);
    }
  });
});

// T3 (/qa 28.09): увольнение задним числом снимает технику днём после ухода.
describe("archiveEmployee: дата освобождения", () => {
  it("дата ухода в прошлом — освобождение со дня после неё и пометкой на случай «сегодня»", async () => {
    await archiveEmployee({ id: EMP, termination_type: "employer", employed_until: "2025-01-31" });
    const args = releaseEmployeeHoldings.mock.calls[0];
    expect(args[7]).toMatchObject({ releaseOn: "2025-02-01" });
    expect(typeof args[7].lateNote).toBe("string");
    expect(args[7].lateNote.length).toBeGreaterThan(0);
  });

  it("архив без основания (откат импорта) — как раньше, сегодня", async () => {
    await archiveEmployee({ id: EMP, employed_until: "2025-01-31" });
    expect(releaseEmployeeHoldings.mock.calls[0][7]).toBeUndefined();
  });
});

// Решение владельца 17.10: машина уходит от водителя только актом возврата.
describe("archiveEmployee: машина за человеком", () => {
  it("увольнение «сегодня» с машиной — отказ с госномером ДО любой записи", async () => {
    vehiclesHeldBy.mockResolvedValue({ plates: ["B-KW 101"], error: null });
    await expect(archiveEmployee({ id: EMP, termination_type: "employer", employed_until: "2026-09-15" })).rejects.toMatchObject({
      digest: "errDismissReturnVehicle:B-KW 101",
    });
    // Служебным ключом, адресно: эта организация, этот человек.
    expect(vehiclesHeldBy).toHaveBeenCalledWith({ kind: "service" }, "org-1", EMP);
    expect(calls.filter((c) => c.op !== "select")).toEqual([]);
    expect(releaseEmployeeHoldings).not.toHaveBeenCalled();
    expect(checkDismissalAccess).not.toHaveBeenCalled();
    expect(closeDismissalAccess).not.toHaveBeenCalled();
    expect(recordAuditEvent).not.toHaveBeenCalled();
  });

  it("задним числом и архив без основания — то же правило", async () => {
    vehiclesHeldBy.mockResolvedValue({ plates: ["B-KW 101", "B-KW 102"], error: null });
    await expect(archiveEmployee({ id: EMP, termination_type: "employer", employed_until: "2025-01-31" })).rejects.toMatchObject({
      digest: "errDismissReturnVehicle:B-KW 101, B-KW 102",
    });
    await expect(archiveEmployee({ id: EMP })).rejects.toMatchObject({ digest: /^errDismissReturnVehicle:/ });
    expect(calls.filter((c) => c.op !== "select")).toEqual([]);
  });

  it("машины не прочитались — отказ, а не «машин нет»", async () => {
    vehiclesHeldBy.mockResolvedValue({ plates: [], error: "down" });
    await expect(archiveEmployee({ id: EMP, termination_type: "employer", employed_until: "2026-09-15" })).rejects.toMatchObject({
      digest: "error",
    });
    expect(calls.filter((c) => c.op !== "select")).toEqual([]);
  });

  it("назначенное увольнение с машиной проходит — машину проверит ночь", async () => {
    vehiclesHeldBy.mockResolvedValue({ plates: ["B-KW 101"], error: null });
    const r = await archiveEmployee({ id: EMP, termination_type: "employer", employed_until: "2026-12-31" });
    expect(r.scheduled).toBe(true);
    expect(vehiclesHeldBy).not.toHaveBeenCalled();
    expect(recordAuditEvent.mock.calls[0][0].action).toBe("dismissal_scheduled");
  });

  it("без машины — увольнение «сегодня» проходит как раньше", async () => {
    const r = await archiveEmployee({ id: EMP, termination_type: "employer", employed_until: "2026-09-15" });
    expect(r.scheduled).toBe(false);
    expect(releaseEmployeeHoldings).toHaveBeenCalledTimes(1);
  });
});
