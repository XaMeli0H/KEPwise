// @vitest-environment node
// Порядок выгрузки досье (спек § 8, § 9, § 11): сессия → право → параметры → сборщик →
// построитель → вложения → журнал (fail-closed) → статистика → файл → хранилище.
import { describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/types/database";
import type { ReportDocument } from "@/lib/reports/document";
import { DossierScopeError } from "./collect-server";
import { dossierFixture } from "./fixtures";
import { exportVehicleDossier, removeStaleExports, withPhotoNotes, type DossierExportDeps } from "./export-server";

const VEH = "6f1c2a4e-1b7d-4c1a-9f3e-2d5b8a7c9e10";
const NOW = new Date("2026-09-15T10:00:00Z");

const session = (over: Partial<SessionContext> = {}) =>
  ({
    userId: "u1",
    profile: { locale: "de" },
    organization: { id: "org1", timezone: "Europe/Berlin" },
    company: { id: "org1", name: "KEP Nord GmbH" },
    membership: { is_owner: true, module_access: {} },
    depots: [{ id: "org1" }],
    isPlatformAdmin: false,
    observerMode: false,
    supportMode: false,
    ...over,
  }) as unknown as SessionContext;

const q = (s = `vehicle=${VEH}&sections=damage,drivers&attachments=all&format=pdf&locale=de`) => new URLSearchParams(s);

function fakeStorage(opts: { uploadError?: boolean; signError?: boolean; listed?: { name: string; created_at: string | null }[] } = {}) {
  const calls = { upload: [] as unknown[][], sign: [] as unknown[][], list: [] as unknown[][], remove: [] as unknown[][], buckets: [] as string[] };
  const bucket = {
    upload: vi.fn(async (...a: unknown[]) => (calls.upload.push(a), { data: opts.uploadError ? null : { path: a[0] }, error: opts.uploadError ? { message: "boom" } : null })),
    createSignedUrl: vi.fn(async (...a: unknown[]) => (calls.sign.push(a), opts.signError ? { data: null, error: { message: "no" } } : { data: { signedUrl: "https://s.example/signed" }, error: null })),
    list: vi.fn(async (...a: unknown[]) => {
      calls.list.push(a);
      const o = (a[1] ?? {}) as { limit?: number; offset?: number };
      const all = opts.listed ?? [];
      return { data: all.slice(o.offset ?? 0, (o.offset ?? 0) + (o.limit ?? 100)), error: null };
    }),
    remove: vi.fn(async (...a: unknown[]) => (calls.remove.push(a), { data: [], error: null })),
  };
  const db = { storage: { from: (b: string) => (calls.buckets.push(b), bucket) } };
  return { db, calls };
}

function deps(over: Partial<DossierExportDeps> = {}, storage = fakeStorage()) {
  const d: DossierExportDeps = {
    adminDb: vi.fn(() => storage.db as never),
    reportOrgIds: vi.fn(async (_db: unknown, s: SessionContext) => s.depots.map((d) => d.id)),
    collect: vi.fn(async () => dossierFixture()),
    loadImages: vi.fn(async () => ({ images: {}, shownPhotos: 0, totalPhotos: 0, failed: [], failedPhotos: [] })),
    audit: vi.fn(async () => true),
    track: vi.fn(async () => undefined),
    renderPdf: vi.fn(async () => Buffer.from("%PDF-1.7")),
    renderXlsx: vi.fn(async () => Buffer.from("PK")),
    now: () => NOW,
    uuid: () => "11111111-2222-4333-8444-555555555555",
    ...over,
  };
  return { d, storage };
}

const body = async (r: Response) => r.json() as Promise<Record<string, unknown>>;

describe("exportVehicleDossier — отказы", () => {
  it("нет сессии — 401, база не трогается", async () => {
    const { d } = deps();
    const r = await exportVehicleDossier(null, q(), d);
    expect(r.status).toBe(401);
    expect(await body(r)).toEqual({ error: "errSessionExpired" });
    expect(r.headers.get("cache-control")).toContain("no-store");
    expect(d.adminDb).not.toHaveBeenCalled();
    expect(d.collect).not.toHaveBeenCalled();
  });

  it("нет права «Отчёты» — 403, сервисный клиент не создаётся", async () => {
    const { d } = deps();
    const r = await exportVehicleDossier(session({ membership: { is_owner: false, module_access: { fleet: "edit" } } as never }), q(), d);
    expect(r.status).toBe(403);
    expect(await body(r)).toEqual({ error: "rptErrNoRight" });
    expect(d.adminDb).not.toHaveBeenCalled();
  });

  it("кривые параметры — 400", async () => {
    const { d } = deps();
    const r = await exportVehicleDossier(session(), q("vehicle=not-a-uuid"), d);
    expect(r.status).toBe(400);
    expect(await body(r)).toEqual({ error: "rptErrParams" });
    expect(d.adminDb).not.toHaveBeenCalled();
    expect(d.collect).not.toHaveBeenCalled();
  });

  it("сервисный клиент не создался (нет ключа) — 500 JSON с кодом", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { d } = deps({ adminDb: vi.fn(() => { throw new Error("SUPABASE_SERVICE_ROLE_KEY is not configured"); }) });
    const r = await exportVehicleDossier(session(), q(), d);
    expect(r.status).toBe(500);
    expect(r.headers.get("content-type")).toContain("application/json");
    expect(await body(r)).toEqual({ error: "rptErrBuild" });
    expect(d.collect).not.toHaveBeenCalled();
    expect(spy.mock.calls.flat().join(" ")).not.toContain("SUPABASE_SERVICE_ROLE_KEY");
    spy.mockRestore();
  });

  it("машина не найдена в границе — 404", async () => {
    const { d } = deps({ collect: vi.fn(async () => null) });
    const r = await exportVehicleDossier(session(), q(), d);
    expect(r.status).toBe(404);
    expect(await body(r)).toEqual({ error: "notFound" });
    expect(d.audit).not.toHaveBeenCalled();
  });

  it("машина не из компании сессии — 404, а не 500", async () => {
    const { d } = deps({ collect: vi.fn(async () => { throw new DossierScopeError(); }) });
    const r = await exportVehicleDossier(session(), q(), d);
    expect(r.status).toBe(404);
    expect(await body(r)).toEqual({ error: "notFound" });
  });

  it("ошибка базы в сборщике — 500 с кодом", async () => {
    const { d } = deps({ collect: vi.fn(async () => { throw new Error("dossier: repairs: timeout"); }) });
    const r = await exportVehicleDossier(session(), q(), d);
    expect(r.status).toBe(500);
    expect(await body(r)).toEqual({ error: "rptErrBuild" });
    expect(d.audit).not.toHaveBeenCalled();
  });

  it("журнал не записан — 503, ни рендера, ни загрузки, ни статистики", async () => {
    const { d, storage } = deps({ audit: vi.fn(async () => false) });
    const r = await exportVehicleDossier(session(), q(), d);
    expect(r.status).toBe(503);
    expect(await body(r)).toEqual({ error: "errReportAuditFailed" });
    expect(d.renderPdf).not.toHaveBeenCalled();
    expect(d.renderXlsx).not.toHaveBeenCalled();
    expect(d.track).not.toHaveBeenCalled();
    expect(storage.calls.upload).toHaveLength(0);
  });

  it("загрузка в хранилище упала — 500 с кодом, ссылки нет", async () => {
    const { d, storage } = deps({}, fakeStorage({ uploadError: true }));
    const r = await exportVehicleDossier(session(), q(), d);
    expect(r.status).toBe(500);
    expect(await body(r)).toEqual({ error: "rptErrStorage" });
    expect(storage.calls.sign).toHaveLength(0);
  });

  it("ссылка не подписалась — 500 с кодом", async () => {
    const { d } = deps({}, fakeStorage({ signError: true }));
    const r = await exportVehicleDossier(session(), q(), d);
    expect(r.status).toBe(500);
    expect(await body(r)).toEqual({ error: "rptErrStorage" });
  });

  it("рендер упал — 500 rptErrBuild, файла в хранилище нет", async () => {
    const { d, storage } = deps({ renderPdf: vi.fn(async () => { throw new Error("layout"); }) });
    const r = await exportVehicleDossier(session(), q(), d);
    expect(r.status).toBe(500);
    expect(await body(r)).toEqual({ error: "rptErrBuild" });
    expect(storage.calls.upload).toHaveLength(0);
  });
});

describe("exportVehicleDossier — успешная выгрузка", () => {
  it("граница из сессии, порядок журнал → статистика → рендер → загрузка, ссылка на 600 с", async () => {
    const order: string[] = [];
    const storage = fakeStorage();
    const { d } = deps(
      {
        collect: vi.fn(async (...a: unknown[]) => (order.push("collect"), void a, dossierFixture())),
        loadImages: vi.fn(async () => (order.push("images"), { images: {}, shownPhotos: 0, totalPhotos: 0, failed: [], failedPhotos: [] })),
        audit: vi.fn(async () => (order.push("audit"), true)),
        track: vi.fn(async () => void order.push("track")),
        renderPdf: vi.fn(async () => (order.push("render"), Buffer.from("%PDF-1.7"))),
      },
      storage,
    );
    // Чужой id компании в адресе игнорируется: граница только из сессии.
    const r = await exportVehicleDossier(session(), q(`vehicle=${VEH}&sections=damage&attachments=all&company=evil&org=evil`), d);
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control")).toBe("private, no-store");
    expect(await body(r)).toEqual({ url: "https://s.example/signed", fileName: "Fahrzeugakte_B-KP-1001_2026-09-15.pdf" });
    expect(order).toEqual(["collect", "images", "audit", "track", "render"]);

    expect(d.collect).toHaveBeenCalledWith(storage.db, { orgIds: ["org1"], companyId: "org1" }, expect.objectContaining({ vehicleId: VEH }));
    const fixture = dossierFixture();
    expect(d.loadImages).toHaveBeenCalledWith(storage.db, ["org1", "org2"], expect.any(Array), fixture.marks);
    expect(d.track).toHaveBeenCalledWith(expect.anything(), "reportExported", "ok");

    const [auditSession, auditInput] = (d.audit as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(auditSession).toMatchObject({ userId: "u1" });
    expect(auditInput).toEqual({
      organizationId: "org1",
      entityType: "vehicle",
      entityId: "veh",
      report: "vehicle_dossier",
      details: {
        sections: ["damage"], attachments: "all", names: false, period: { from: null, to: null },
        locale: "de", format: "pdf", photosShown: 0, photosTotal: 0, photosFailed: 0,
      },
    });

    expect(storage.calls.buckets.every((b) => b === "report-exports")).toBe(true);
    const [path, file, uploadOpts] = storage.calls.upload[0];
    expect(path).toBe("org1/dossier/11111111-2222-4333-8444-555555555555.pdf");
    expect(Buffer.isBuffer(file)).toBe(true);
    expect(uploadOpts).toMatchObject({ contentType: "application/pdf", upsert: false });
    expect(storage.calls.sign[0]).toEqual(["org1/dossier/11111111-2222-4333-8444-555555555555.pdf", 600, { download: "Fahrzeugakte_B-KP-1001_2026-09-15.pdf" }]);
    expect(storage.calls.list[0][0]).toBe("org1/dossier");
  });

  it("машина в другой локации компании — путь, очистка и журнал по организации машины", async () => {
    const storage = fakeStorage();
    const base = dossierFixture();
    const { d } = deps({ collect: vi.fn(async () => dossierFixture({ vehicle: { ...base.vehicle, organization_id: "org2" } })) }, storage);
    const r = await exportVehicleDossier(session({ depots: [{ id: "org1" }, { id: "org2" }] as never }), q(), d);
    expect(r.status).toBe(200);
    expect(d.collect).toHaveBeenCalledWith(storage.db, { orgIds: ["org1", "org2"], companyId: "org1" }, expect.anything());
    expect(String(storage.calls.upload[0][0]).startsWith("org2/dossier/")).toBe(true);
    expect(storage.calls.list[0][0]).toBe("org2/dossier");
    expect((d.audit as ReturnType<typeof vi.fn>).mock.calls[0][1]).toMatchObject({ organizationId: "org2" });
  });

  it("граница — локации с правом из reportOrgIds, а не все депо сессии (SG3)", async () => {
    const storage = fakeStorage();
    const { d } = deps({ reportOrgIds: vi.fn(async () => ["org1"]) }, storage);
    const s = session({ depots: [{ id: "org1" }, { id: "org-no-right" }] as never });
    const r = await exportVehicleDossier(s, q(), d);
    expect(r.status).toBe(200);
    expect(d.reportOrgIds).toHaveBeenCalledWith(storage.db, s);
    expect(d.collect).toHaveBeenCalledWith(storage.db, { orgIds: ["org1"], companyId: "org1" }, expect.anything());
  });

  it("граница не прочиталась — 500 с кодом, сборщик не вызывается", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { d } = deps({ reportOrgIds: vi.fn(async () => { throw new Error("report org ids: boom"); }) });
    const r = await exportVehicleDossier(session(), q(), d);
    expect(r.status).toBe(500);
    expect(await body(r)).toEqual({ error: "rptErrBuild" });
    expect(d.collect).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("Excel — без загрузки картинок, .xlsx и свой тип", async () => {
    const storage = fakeStorage();
    const { d } = deps({}, storage);
    const r = await exportVehicleDossier(session(), q(`vehicle=${VEH}&sections=odometer&format=xlsx&attachments=all`), d);
    expect(r.status).toBe(200);
    expect(d.loadImages).not.toHaveBeenCalled();
    expect(d.renderXlsx).toHaveBeenCalled();
    expect(d.renderPdf).not.toHaveBeenCalled();
    expect(storage.calls.upload[0][0]).toBe("org1/dossier/11111111-2222-4333-8444-555555555555.xlsx");
    expect(storage.calls.upload[0][2]).toMatchObject({ contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  });

  it("PDF без вложений — картинки не качаются", async () => {
    const { d } = deps();
    await exportVehicleDossier(session(), q(`vehicle=${VEH}&sections=damage&attachments=none`), d);
    expect(d.loadImages).not.toHaveBeenCalled();
    expect(d.renderPdf).toHaveBeenCalledWith(expect.anything(), {});
  });

  it("очистка упала — ссылка всё равно отдаётся", async () => {
    const storage = fakeStorage();
    const bucket = storage.db.storage.from("report-exports");
    bucket.list.mockRejectedValueOnce(new Error("list down"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { d } = deps({}, storage);
    const r = await exportVehicleDossier(session(), q(), d);
    expect(r.status).toBe(200);
    spy.mockRestore();
  });

  it("фото сверх лимита и незагруженные — пометки в разделе ДТП перед рендером", async () => {
    const { d } = deps({
      loadImages: vi.fn(async () => ({ images: {}, shownPhotos: 200, totalPhotos: 250, failed: ["photo:a", "photo:b", "sig:c"], failedPhotos: ["photo:a", "photo:b"] })),
    });
    await exportVehicleDossier(session(), q(), d);
    const doc = (d.renderPdf as ReturnType<typeof vi.fn>).mock.calls[0][0] as ReportDocument;
    const damage = doc.sections.find((s) => s.id === "damage")!;
    expect(damage.blocks.slice(0, 2)).toEqual([
      { kind: "note", text: "200 von 250 Fotos gezeigt" },
      { kind: "note", text: "2 Fotos konnten nicht geladen werden" },
    ]);
    const auditInput = (d.audit as ReturnType<typeof vi.fn>).mock.calls[0][1];
    expect(auditInput.details).toMatchObject({ photosShown: 200, photosTotal: 250, photosFailed: 2 });
  });
});

describe("withPhotoNotes", () => {
  const doc = (ids: string[]) =>
    ({ sections: ids.map((id) => ({ id, title: id, internal: false, personal: false, blocks: [{ kind: "note", text: "x" }] })) }) as unknown as ReportDocument;

  it("счётчики в норме — документ тот же", () => {
    const d = doc(["damage"]);
    expect(withPhotoNotes(d, { shownPhotos: 3, totalPhotos: 3, failedPhotos: [] }, "ru")).toBe(d);
  });

  it("исходный документ не меняется", () => {
    const d = doc(["drivers", "damage"]);
    const out = withPhotoNotes(d, { shownPhotos: 200, totalPhotos: 201, failedPhotos: [] }, "ru");
    expect(d.sections[1].blocks).toHaveLength(1);
    expect(out.sections[1].blocks[0]).toEqual({ kind: "note", text: "Показано 200 из 201 фото" });
    expect(out.sections[0]).toBe(d.sections[0]);
  });

  it("без раздела ДТП пометка уходит в раздел передач, где тоже есть фото", () => {
    const out = withPhotoNotes(doc(["drivers"]), { shownPhotos: 0, totalPhotos: 0, failedPhotos: ["hphoto:1"] }, "ru");
    expect(out.sections[0].blocks[0]).toEqual({ kind: "note", text: "Не удалось загрузить фото: 1" });
  });
});

describe("withPhotoNotes — только хронология (IS2)", () => {
  const doc = (ids: string[]) =>
    ({ sections: ids.map((id) => ({ id, title: id, internal: false, personal: false, blocks: [{ kind: "note", text: "x" }] })) }) as unknown as ReportDocument;

  it("выбрана только хронология с фото — пометка в хронологии, а не теряется", () => {
    const out = withPhotoNotes(doc(["summary", "timeline", "odometer"]), { shownPhotos: 200, totalPhotos: 230, failedPhotos: [] }, "ru");
    expect(out.sections[1].blocks[0]).toEqual({ kind: "note", text: "Показано 200 из 230 фото" });
    expect(out.sections[0].blocks).toHaveLength(1);
    expect(out.sections[2].blocks).toHaveLength(1);
  });

  it("порядок поиска: повреждения → водители → хронология", () => {
    const counts = { shownPhotos: 0, totalPhotos: 0, failedPhotos: ["p1"] };
    const both = withPhotoNotes(doc(["timeline", "drivers"]), counts, "ru");
    expect(both.sections[0].blocks).toHaveLength(1);
    expect(both.sections[1].blocks).toHaveLength(2);
    const all = withPhotoNotes(doc(["timeline", "drivers", "damage"]), counts, "ru");
    expect(all.sections[2].blocks).toHaveLength(2);
  });

  it("ни одного раздела с фото — документ без изменений", () => {
    const d = doc(["summary", "odometer"]);
    expect(withPhotoNotes(d, { shownPhotos: 0, totalPhotos: 0, failedPhotos: ["p1"] }, "ru")).toBe(d);
  });
});

describe("removeStaleExports", () => {
  it("удаляет только файлы старше суток под префиксом организации, страницами", async () => {
    const old = (i: number) => ({ name: `old-${i}.pdf`, created_at: "2026-09-14T09:00:00Z" });
    const listed = [...Array.from({ length: 150 }, (_, i) => old(i)), { name: "fresh.pdf", created_at: "2026-09-15T09:30:00Z" }];
    const storage = fakeStorage({ listed });
    const bucket = storage.db.storage.from("report-exports");
    await removeStaleExports(bucket as never, "org1/dossier", NOW);
    const removed = storage.calls.remove.flatMap((c) => c[0] as string[]);
    expect(removed).toHaveLength(150);
    expect(removed[0]).toBe("org1/dossier/old-0.pdf");
    expect(removed).not.toContain("org1/dossier/fresh.pdf");
    expect(storage.calls.list.length).toBeGreaterThanOrEqual(2);
  });
});
