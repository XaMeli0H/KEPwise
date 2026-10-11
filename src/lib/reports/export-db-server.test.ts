// Порядок общего входа выгрузок: гард → журнал → читатель. Отказ гарда не пишет
// журнал; незаписанный журнал не отдаёт клиента чтения (fail-closed, спек § 9).
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/types/database";

const chooseExportReader = vi.fn();
const recordReportExport = vi.fn();
const trackAction = vi.fn();
const userDb = { kind: "user-db" };
const serviceDb = { kind: "service-db" };

vi.mock("@/lib/auth/report-access", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/report-access")>()),
  chooseExportReader: (...a: unknown[]) => chooseExportReader(...a),
}));
vi.mock("@/lib/reports/audit-server", () => ({ recordReportExport: (...a: unknown[]) => recordReportExport(...a) }));
vi.mock("@/lib/activity/track-server", () => ({ trackAction: (...a: unknown[]) => trackAction(...a) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => userDb }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => serviceDb }));

const { beginReportExport, REPORT_AUDIT_FAILED } = await import("./export-db-server");

const session = {
  userId: "u1",
  profile: { locale: "ru" },
  organization: { id: "org-1", name: "Firma" },
  isPlatformAdmin: false,
  scope: { all: false, eligible: false },
} as unknown as SessionContext;

const opts = { module: "fuel", report: "fuel_transactions_export", details: { format: "xlsx" } };

beforeEach(() => {
  chooseExportReader.mockReset();
  recordReportExport.mockReset();
  trackAction.mockReset();
});

describe("beginReportExport", () => {
  it("гард отказал — 403, журнал не пишется, статистика тоже", async () => {
    chooseExportReader.mockReturnValue("forbidden");
    const r = await beginReportExport(session, opts);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.response.status).toBe(403);
    expect(recordReportExport).not.toHaveBeenCalled();
    expect(trackAction).not.toHaveBeenCalled();
  });

  it("журнал не записался — 503 с кодом, клиента чтения нет", async () => {
    chooseExportReader.mockReturnValue("service");
    recordReportExport.mockResolvedValue(false);
    const r = await beginReportExport(session, opts);
    expect(r.ok).toBe(false);
    expect(r).not.toHaveProperty("db");
    expect(r).not.toHaveProperty("reader");
    if (!r.ok) {
      expect(r.response.status).toBe(503);
      expect(r.response.headers.get("x-error-code")).toBe(REPORT_AUDIT_FAILED);
      expect(await r.response.text()).not.toBe(REPORT_AUDIT_FAILED); // текст словами, не код
    }
    expect(trackAction).not.toHaveBeenCalled();
  });

  it("наблюдатель без сессии поддержки — 403 с причиной rptSupportOnly, журнал не пишется (/qa 02.10)", async () => {
    const observer = { ...session, isPlatformAdmin: true, observerMode: true, supportMode: false } as SessionContext;
    const r = await beginReportExport(observer, opts);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.response.status).toBe(403);
      expect(r.response.headers.get("x-error-code")).toBe("rptSupportOnly");
    }
    expect(recordReportExport).not.toHaveBeenCalled();
  });

  it("сессия без организации — 403 до гарда", async () => {
    const r = await beginReportExport({ ...session, organization: null } as SessionContext, opts);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.response.status).toBe(403);
    expect(chooseExportReader).not.toHaveBeenCalled();
    expect(recordReportExport).not.toHaveBeenCalled();
  });

  it("журнал записан — читатель отдан после записи, с организацией гарда", async () => {
    const order: string[] = [];
    chooseExportReader.mockImplementation(() => (order.push("guard"), "service"));
    recordReportExport.mockImplementation(async () => (order.push("audit"), true));
    trackAction.mockImplementation(async () => void order.push("track"));
    const r = await beginReportExport(session, opts);
    expect(r).toEqual({ ok: true, orgId: "org-1", orgIds: ["org-1"], db: serviceDb, reader: "service" });
    expect(order).toEqual(["guard", "audit", "track"]);
    expect(recordReportExport).toHaveBeenCalledWith(session, {
      organizationId: "org-1",
      entityType: "organization",
      entityId: "org-1",
      report: "fuel_transactions_export",
      details: { reader: "service", locale: "ru", format: "xlsx" },
    });
    expect(trackAction).toHaveBeenCalledWith(session, "reportExported", "ok");
  });

  it("право модуля — обычный клиент (RLS)", async () => {
    chooseExportReader.mockReturnValue("user");
    recordReportExport.mockResolvedValue(true);
    const r = await beginReportExport(session, opts);
    expect(r).toEqual({ ok: true, orgId: "org-1", orgIds: ["org-1"], db: userDb, reader: "user" });
  });
});

// «Все локации» (07.10): выгрузка общего режима читает депо ТОЛЬКО из сессии
// (scopeOrgIds), журнал — по строке в каждом депо, чьи данные ушли (одной вставкой).
describe("beginReportExport — «Все локации»", () => {
  const acc = (m: Record<string, string>) => ({ is_owner: false, module_access: m });
  const allSession = (access: Record<string, ReturnType<typeof acc>>) =>
    ({
      ...session,
      organization: { id: "H", name: "Firma" },
      membership: access.H,
      depots: [
        { id: "H", name: "", isHead: true, federal_state: null },
        { id: "S", name: "Süd", isHead: false, federal_state: null },
        { id: "X", name: "Nord", isHead: false, federal_state: null },
      ],
      scope: { all: true, eligible: true, orgIds: ["H", "S", "X"], access },
    }) as unknown as SessionContext;
  const sched = { module: "scheduling", report: "scheduling_export", details: { format: "xlsx" }, allScope: true as const };

  it("общая выгрузка: id обоих депо, журнал — по событию в каждом (одной вставкой)", async () => {
    chooseExportReader.mockReturnValue("user");
    recordReportExport.mockResolvedValue(true);
    const s = allSession({ H: acc({ scheduling: "view" }), S: acc({ scheduling: "edit" }), X: acc({ scheduling: "view" }) });
    const r = await beginReportExport(s, sched);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.orgIds).toEqual(["H", "S", "X"]);
    expect(recordReportExport).toHaveBeenCalledTimes(1);
    const rows = recordReportExport.mock.calls[0][1];
    expect(rows).toEqual(
      ["H", "S", "X"].map((id) => ({
        organizationId: id,
        entityType: "organization",
        entityId: id,
        report: "scheduling_export",
        details: { reader: "user", locale: "ru", format: "xlsx", scope: "all" },
      })),
    );
  });

  it("рассинхрон: депо без права на модуль не читается и не журналируется", async () => {
    chooseExportReader.mockReturnValue("user");
    recordReportExport.mockResolvedValue(true);
    const s = allSession({ H: acc({ scheduling: "view" }), S: acc({ scheduling: "view" }), X: acc({ fleet: "view" }) });
    const r = await beginReportExport(s, sched);
    if (!r.ok) throw new Error("ожидали ok");
    expect(r.orgIds).toEqual(["H", "S"]);
    expect((recordReportExport.mock.calls[0][1] as { organizationId: string }[]).map((x) => x.organizationId)).toEqual(["H", "S"]);
  });

  it("только право «Отчёты» (сервисный ключ): депо — где есть «Отчёты», не модуль", async () => {
    chooseExportReader.mockReturnValue("service");
    recordReportExport.mockResolvedValue(true);
    const s = allSession({ H: acc({ reports: "view", fleet: "view" }), S: acc({ reports: "view" }), X: acc({ fleet: "view" }) });
    const r = await beginReportExport(s, sched);
    if (!r.ok) throw new Error("ожидали ok");
    expect(r.orgIds).toEqual(["H", "S"]);
    expect(r.db).toBe(serviceDb);
  });

  it("пустой список депо — 403 как «нет права», журнал не пишется", async () => {
    chooseExportReader.mockReturnValue("user");
    const s = allSession({ H: acc({ fleet: "view" }), S: acc({ fleet: "view" }), X: acc({ fleet: "view" }) });
    const r = await beginReportExport(s, sched);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.response.status).toBe(403);
    expect(recordReportExport).not.toHaveBeenCalled();
  });

  it("выгрузка без allScope в общем режиме читает только активную — и журнал один, как сегодня", async () => {
    chooseExportReader.mockReturnValue("user");
    recordReportExport.mockResolvedValue(true);
    const s = allSession({ H: acc({ fuel: "view" }), S: acc({ fuel: "view" }), X: acc({ fuel: "view" }) });
    const r = await beginReportExport(s, opts);
    if (!r.ok) throw new Error("ожидали ok");
    expect(r.orgIds).toEqual(["H"]);
    expect(recordReportExport).toHaveBeenCalledWith(s, {
      organizationId: "H",
      entityType: "organization",
      entityId: "H",
      report: "fuel_transactions_export",
      details: { reader: "user", locale: "ru", format: "xlsx" },
    });
  });

  // U5 (/qa 08.10): PDF-список при выбранном чипе локации — только она. `onlyOrg`
  // лишь сужает список депо из сессии (пересечение ДО журнала): журнал — только
  // депо, чьи данные в файле; чужое или недоступное депо — 403 без записи.
  it("onlyOrg сужает до одного депо — и журнал только в нём", async () => {
    chooseExportReader.mockReturnValue("user");
    recordReportExport.mockResolvedValue(true);
    const s = allSession({ H: acc({ scheduling: "view" }), S: acc({ scheduling: "edit" }), X: acc({ scheduling: "view" }) });
    const r = await beginReportExport(s, { ...sched, onlyOrg: "S" });
    if (!r.ok) throw new Error("ожидали ok");
    expect(r.orgIds).toEqual(["S"]);
    expect((recordReportExport.mock.calls[0][1] as { organizationId: string }[]).map((x) => x.organizationId)).toEqual(["S"]);
  });

  it.each([
    ["чужая фирма", "FOREIGN"],
    ["депо без права на модуль", "X"],
  ])("onlyOrg — %s: 403, журнал не пишется", async (_name, onlyOrg) => {
    chooseExportReader.mockReturnValue("user");
    recordReportExport.mockResolvedValue(true);
    const s = allSession({ H: acc({ scheduling: "view" }), S: acc({ scheduling: "view" }), X: acc({ fleet: "view" }) });
    const r = await beginReportExport(s, { ...sched, onlyOrg });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.response.status).toBe(403);
    expect(recordReportExport).not.toHaveBeenCalled();
  });

  it("onlyOrg в обычном режиме ничего не меняет — только активная", async () => {
    chooseExportReader.mockReturnValue("user");
    recordReportExport.mockResolvedValue(true);
    const r = await beginReportExport(session, { ...sched, onlyOrg: "S" });
    if (!r.ok) throw new Error("ожидали ok");
    expect(r.orgIds).toEqual(["org-1"]);
  });

  it("обычный режим с allScope — только активная, одно событие без пометки scope", async () => {
    chooseExportReader.mockReturnValue("user");
    recordReportExport.mockResolvedValue(true);
    const r = await beginReportExport(session, sched);
    if (!r.ok) throw new Error("ожидали ok");
    expect(r.orgIds).toEqual(["org-1"]);
    expect(recordReportExport.mock.calls[0][1]).toEqual({
      organizationId: "org-1",
      entityType: "organization",
      entityId: "org-1",
      report: "scheduling_export",
      details: { reader: "user", locale: "ru", format: "xlsx" },
    });
  });
});
