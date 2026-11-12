// Скачивание PDF итога месяца: порядок проверок (право и «есть итог» — до журнала выгрузок),
// файл от закрытия, которое показывает экран, «на момент скачивания», отказы кодом словаря.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SUMMARY_VERSION } from "@/lib/fuel-audit/month-summary";
import { pdfInput } from "@/lib/fuel-audit/month-summary-pdf.fixtures";

let fuelRight = true;
let sessionNull = false;
let noOrg = false;
let observer = false;
const beginReportExport = vi.fn();
const loadMonthViews = vi.fn();
const loadSummaryScreen = vi.fn();
const loadSummaryReportInput = vi.fn();
const renderMonthSummaryPdf = vi.fn();
const getFindings = vi.fn();

vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () =>
    sessionNull
      ? null
      : {
          userId: "u1",
          profile: { locale: "de" },
          organization: noOrg ? null : { id: "dep1", name: "Depot", timezone: "Europe/Berlin" },
          company: { id: "head1", name: "Spedition Müller" },
        },
}));
vi.mock("@/lib/fuel-audit/finding-details-server", () => ({ canReadFuel: () => fuelRight }));
vi.mock("@/lib/auth/report-access", () => ({ isObserverWithoutSupport: () => observer }));
vi.mock("@/lib/reports/export-db-server", () => ({ beginReportExport: (...a: unknown[]) => beginReportExport(...a) }));
vi.mock("@/lib/fuel-audit/month-server", () => ({
  loadMonthViews: (...a: unknown[]) => loadMonthViews(...a),
  actorNames: async () => new Map([["actor1", "Anna Weber"]]),
}));
vi.mock("@/lib/fuel-audit/month-summary-server", () => ({ loadSummaryScreen: (...a: unknown[]) => loadSummaryScreen(...a) }));
vi.mock("@/lib/fuel-audit/month-summary-report-server", () => ({ loadSummaryReportInput: (...a: unknown[]) => loadSummaryReportInput(...a) }));
vi.mock("@/lib/fuel-audit/month-summary-report", () => ({ buildSummaryReport: () => ({ built: true }) }));
vi.mock("@/lib/fuel-audit/findings-query", () => ({ getFindings: (...a: unknown[]) => getFindings(...a) }));
vi.mock("@/lib/fuel-audit/month-summary-pdf", () => ({
  renderMonthSummaryPdf: (...a: unknown[]) => renderMonthSummaryPdf(...a),
  summaryPdfFileName: (m: string) => `kepwise-fuel-summary-${m}.pdf`,
}));

const { GET } = await import("./route");
const req = (q = "month=2026-10") => new Request(`http://x/api/fuel/audit/summary-pdf?${q}`);

const snapshotDetails = () => ({ summary: pdfInput().model.summary, actor_name: "Anna W." });
const closed = (details: Record<string, unknown> = snapshotDetails()) => ({
  id: "e1", kind: "closed", actor_id: "actor1", created_at: "2026-11-02T22:30:00.000Z", reason: "Всё сверено", details,
});
const view = (status: string, events: unknown[]) => ({ month: "2026-10", status, input: { events } });

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  fuelRight = true;
  sessionNull = false;
  noOrg = false;
  observer = false;
  beginReportExport.mockResolvedValue({ ok: true, orgId: "dep1", orgIds: ["dep1"], db: {}, reader: "user" });
  loadMonthViews.mockResolvedValue([view("closed", [closed()])]);
  getFindings.mockResolvedValue([]);
  loadSummaryScreen.mockResolvedValue({ marker: "model", people: { shown: [{ k: 1 }], hidden: [{ k: 2 }] }, signedBy: null });
  loadSummaryReportInput.mockResolvedValue({ marker: "input" });
  renderMonthSummaryPdf.mockResolvedValue(Buffer.from("%PDF-1.7 test"));
});

describe("GET /api/fuel/audit/summary-pdf", () => {
  it("без сессии — 401; без организации — 403", async () => {
    sessionNull = true;
    expect((await GET(req())).status).toBe(401);
    sessionNull = false;
    noOrg = true;
    expect((await GET(req())).status).toBe(403);
    expect(beginReportExport).not.toHaveBeenCalled();
  });

  it("право проверяется раньше разбора месяца: без права и с негодным месяцем — 403, а не 404", async () => {
    fuelRight = false;
    const res = await GET(req("month=2026-13"));
    expect(res.status).toBe(403);
    expect(res.headers.get("x-error-code")).toBe("dlErrNoRight");
    expect(loadMonthViews).not.toHaveBeenCalled();
    expect(beginReportExport).not.toHaveBeenCalled();
  });

  it("наблюдатель провайдера без сессии поддержки — 403 с причиной ДО чтения месяца и журнала", async () => {
    observer = true;
    const res = await GET(req());
    expect(res.status).toBe(403);
    expect(res.headers.get("x-error-code")).toBe("rptSupportOnly");
    expect(loadMonthViews).not.toHaveBeenCalled();
    expect(beginReportExport).not.toHaveBeenCalled();
    expect(renderMonthSummaryPdf).not.toHaveBeenCalled();
  });

  it("без права «Топливо» — 403 dlErrNoRight, журнал выгрузок не пишется, месяц не читается", async () => {
    fuelRight = false;
    const res = await GET(req());
    expect(res.status).toBe(403);
    expect(res.headers.get("x-error-code")).toBe("dlErrNoRight");
    expect(beginReportExport).not.toHaveBeenCalled();
    expect(loadMonthViews).not.toHaveBeenCalled();
  });

  it("месяц не разобран — 404 notFound, журнал выгрузок не пишется", async () => {
    for (const q of ["month=2026-13", "month=2026-10-01", "month=", ""]) {
      const res = await GET(req(q));
      expect(res.status).toBe(404);
      expect(res.headers.get("x-error-code")).toBe("notFound");
    }
    expect(beginReportExport).not.toHaveBeenCalled();
    expect(loadMonthViews).not.toHaveBeenCalled();
  });

  it("нет итога: открыт снова, закрыт без итога, не закрыт, раньше аудита — 409, журнал не пишется", async () => {
    const reopened = { id: "e2", kind: "reopened", actor_id: "actor1", created_at: "2026-11-03T08:00:00.000Z", reason: "", details: {} };
    const cases = [
      view("reopened", [closed(), reopened]),
      view("closed", [closed({})]),
      view("in_work", []),
      view("before_start", []),
    ];
    for (const v of cases) {
      loadMonthViews.mockResolvedValue([v]);
      const res = await GET(req());
      expect(res.status).toBe(409);
      expect(res.headers.get("x-error-code")).toBe("fuelSumPdfNone");
    }
    expect(beginReportExport).not.toHaveBeenCalled();
    expect(renderMonthSummaryPdf).not.toHaveBeenCalled();
  });

  it("месяц не прочитался — 500 dlErrBuild со строкой в журнале сервера, журнал выгрузок не пишется", async () => {
    loadMonthViews.mockRejectedValue(new Error("db down"));
    const res = await GET(req());
    expect(res.status).toBe(500);
    expect(res.headers.get("x-error-code")).toBe("dlErrBuild");
    expect(console.error).toHaveBeenCalledWith("[fuel-month] summary pdf download:", "2026-10", "db down");
    expect(beginReportExport).not.toHaveBeenCalled();
  });

  it("отказ журнала выгрузок отдаётся как есть; читатель — сервисный ключ: 403, файла нет", async () => {
    beginReportExport.mockResolvedValue({ ok: false, response: new Response("x", { status: 503 }) });
    expect((await GET(req())).status).toBe(503);
    beginReportExport.mockResolvedValue({ ok: true, orgId: "dep1", orgIds: ["dep1"], db: {}, reader: "service" });
    const res = await GET(req());
    expect(res.status).toBe(403);
    expect(res.headers.get("x-error-code")).toBe("dlErrNoRight");
    expect(renderMonthSummaryPdf).not.toHaveBeenCalled();
  });

  it("обычный запрос: файл, заголовки, «на момент» скачивания, язык из адреса, журнал выгрузок один раз", async () => {
    const before = Date.now();
    const res = await GET(req("month=2026-10&locale=ru"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-disposition")).toContain("kepwise-fuel-summary-2026-10.pdf");
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe("%PDF-1.7 test");

    expect(beginReportExport).toHaveBeenCalledTimes(1);
    expect(beginReportExport.mock.calls[0][1]).toMatchObject({
      module: "fuel",
      report: "fuel_month_summary_pdf",
      allScope: true,
      details: { format: "pdf", month: "2026-10", documentLocale: "ru", names: true },
    });
    // Находки читаются один раз и делятся между итогом и полным отчётом (голова компании).
    expect(getFindings).toHaveBeenCalledTimes(1);
    expect(getFindings.mock.calls[0][0]).toBe("head1");
    expect(loadSummaryScreen.mock.calls[0][3]).toBe(loadSummaryReportInput.mock.calls[0][2]);
    // Подпись — из события закрытия, имя — из справочника.
    expect(loadSummaryScreen.mock.calls[0][2]).toMatchObject({
      summary: expect.objectContaining({ v: SUMMARY_VERSION }),
      stamp: { note: "Всё сверено", signedAt: "2026-11-02T22:30:00.000Z", collected: false },
    });
    const input = renderMonthSummaryPdf.mock.calls[0][0] as {
      locale: string; asOf: string; report: unknown; companyName: string; timezone: string; model: { signedBy: string };
    };
    expect(input.locale).toBe("ru");
    expect(input.report).toEqual({ built: true });
    expect(input.companyName).toBe("Spedition Müller");
    expect(input.timezone).toBe("Europe/Berlin");
    expect(input.model.signedBy).toBe("Anna Weber");
    expect(Date.parse(input.asOf)).toBeGreaterThanOrEqual(before);
    expect(Date.parse(input.asOf)).toBeLessThanOrEqual(Date.now());
  });

  it("язык мусором или чужой — язык профиля", async () => {
    for (const q of ["month=2026-10&locale=xx", "month=2026-10&locale=", "month=2026-10"]) {
      renderMonthSummaryPdf.mockClear();
      expect((await GET(req(q))).status).toBe(200);
      expect((renderMonthSummaryPdf.mock.calls[0][0] as { locale: string }).locale).toBe("de");
    }
  });

  it("сбой сборки (чтение, отчёт, рендер) — 500 dlErrBuild без короткого PDF; журнал выгрузок остаётся", async () => {
    loadSummaryReportInput.mockRejectedValue(new Error("report boom"));
    let res = await GET(req());
    expect(res.status).toBe(500);
    expect(res.headers.get("x-error-code")).toBe("dlErrBuild");
    expect(renderMonthSummaryPdf).not.toHaveBeenCalled();
    expect(beginReportExport).toHaveBeenCalledTimes(1);
    loadSummaryReportInput.mockResolvedValue({ marker: "input" });
    renderMonthSummaryPdf.mockRejectedValue(new Error("render boom"));
    res = await GET(req());
    expect(res.status).toBe(500);
    // Один вызов рендера на запрос: запасного короткого PDF нет.
    expect(renderMonthSummaryPdf).toHaveBeenCalledTimes(1);
  });

  it("пустой PDF — 500, а не пустой файл", async () => {
    renderMonthSummaryPdf.mockResolvedValue(Buffer.alloc(0));
    const res = await GET(req());
    expect(res.status).toBe(500);
    expect(res.headers.get("x-error-code")).toBe("dlErrBuild");
  });
});
