// Лента P-touch в маршруте наклеек (спек 2026-10-07-ptouch-labels § 5, § 8): профиль
// читается по RLS пользователя; нет — 404, изменился после превью — 409, модель или
// лента вне каталога — 422. Журнал пишется только для годного профиля и с моделью/лентой.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/types/database";

const PID = "3f2b8c1e-5a7d-4e90-8b1c-2d4f6a8c0e12";
const IID = "7a1b8c1e-5a7d-4e90-8b1c-2d4f6a8c0e99";

let session: Partial<SessionContext> | null = null;
let profile: Record<string, unknown> | null = null;
let observer = false;
let renderError: Error | null = null;
const eqs: Array<[string, unknown]> = [];
let profileError: { message: string } | null = null;
const logged: unknown[] = [];
const tapeCalls: unknown[] = [];
const stored: unknown[] = [];

vi.mock("@/lib/auth/session", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/auth/session")>();
  return { ...real, getSessionContext: async () => session };
});
vi.mock("@/lib/auth/report-access", () => ({ isObserverWithoutSupport: () => observer }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      expect(table).toBe("inventory_label_profiles");
      const q = {
        select: () => q,
        eq: (col: string, val: unknown) => {
          eqs.push([col, val]);
          return q;
        },
        // Имитация RLS-выборки: профиль чужой фирмы фильтр organization_id не пропускает.
        maybeSingle: async () => {
          const orgFilter = eqs.find(([c]) => c === "organization_id")?.[1];
          const visible = profile && (profile.organization_id === undefined || profile.organization_id === orgFilter);
          return { data: visible ? profile : null, error: profileError };
        },
      };
      return q;
    },
  }),
}));
vi.mock("@/lib/reports/audit-server", () => ({
  recordReportExport: async (_s: unknown, row: unknown) => {
    logged.push(row);
    return true;
  },
}));
vi.mock("@/lib/inventory/export-rows-server", () => ({
  loadLabelItems: async () => [{ id: IID, inventory_number: "INV-1", name: "Bohrer", qr_code: "abc" }],
  storeInventoryFile: async (...a: unknown[]) => {
    stored.push(a);
    return "https://signed/x.pdf";
  },
}));
vi.mock("@/lib/inventory/tape-pdf", () => ({
  renderTapeLabels: async (o: unknown) => {
    tapeCalls.push(o);
    if (renderError) throw renderError;
    return Buffer.from("pdf");
  },
}));
vi.mock("@/lib/inventory/label-sheet-pdf", () => ({ renderLabelSheet: async () => Buffer.from("pdf") }));

const { POST } = await import("./route");

const member = (): Partial<SessionContext> => ({
  userId: "u1",
  organization: { id: "org-1", parent_id: null, name: "Depot", timezone: "Europe/Berlin" } as SessionContext["organization"],
  company: null,
  isPlatformAdmin: false,
  membership: { is_owner: false, module_access: { inventory: "view" } } as unknown as SessionContext["membership"],
  billing: { accessLevel: "full" } as SessionContext["billing"],
});

const UPDATED = "2026-10-07T10:00:00+00:00";
const tapeBody = (updatedAt = "2026-10-07T10:00:00Z") => ({
  ids: [IID],
  target: { kind: "tape", profileId: PID, profileUpdatedAt: updatedAt },
});
const call = (body: unknown) =>
  POST(new Request("http://localhost/api/inventory/labels", { method: "POST", body: JSON.stringify(body) }));
const goodProfile = () => ({ id: PID, model: "PT-P750W", tape_mm: 12, show_name: true, updated_at: UPDATED });

describe("/api/inventory/labels — цель «лента»", () => {
  beforeEach(() => {
    session = member();
    profile = goodProfile();
    profileError = null;
    logged.length = 0;
    tapeCalls.length = 0;
    stored.length = 0;
    eqs.length = 0;
    observer = false;
    renderError = null;
  });

  it("годный профиль: PDF по профилю, журнал с моделью и лентой", async () => {
    const r = await call(tapeBody());
    expect(r.status).toBe(200);
    expect(tapeCalls[0]).toMatchObject({ model: "PT-P750W", tape: 12, showName: true });
    expect(logged[0]).toMatchObject({ details: { target: "tape", model: "PT-P750W", tape: 12, count: 1 } });
    expect(((await r.json()) as { fileName: string }).fileName).toContain("PT-P750W 12 mm");
  });

  it("профиль ищется по id И по фирме текущей локации", async () => {
    await call(tapeBody());
    expect(eqs).toContainEqual(["id", PID]);
    expect(eqs).toContainEqual(["organization_id", "org-1"]);
  });

  it("локация: фирма — головная организация (parent_id), а не сама локация", async () => {
    session = { ...member(), organization: { id: "loc-2", parent_id: "org-1", name: "Depot 2", timezone: "Europe/Berlin" } as SessionContext["organization"] };
    expect((await call(tapeBody())).status).toBe(200);
    expect(eqs).toContainEqual(["organization_id", "org-1"]);
  });

  it("профиль другой фирмы — 404, журнал пуст", async () => {
    profile = { ...goodProfile(), organization_id: "org-OTHER" };
    const r = await call(tapeBody());
    expect(r.status).toBe(404);
    expect(((await r.json()) as { error: string }).error).toBe("invLblProfileGone");
    expect(logged).toHaveLength(0);
  });

  it("наблюдатель без поддержки — 403, профиль не читается, журнал пуст", async () => {
    observer = true;
    const r = await call(tapeBody());
    expect(r.status).toBe(403);
    expect(((await r.json()) as { error: string }).error).toBe("rptSupportOnly");
    expect(eqs).toHaveLength(0);
    expect(logged).toHaveLength(0);
  });

  it("каталог разошёлся с профилем при сборке (ActionError invLblErr*) — 422, не 500", async () => {
    const { ActionError } = await import("@/lib/actions/action-error");
    renderError = new ActionError("invLblErrTapeNoQr");
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const r = await call(tapeBody());
      expect(r.status).toBe(422);
      expect(((await r.json()) as { error: string }).error).toBe("invLblProfileUnsupported");
      // Отказ не молчит: в логе модель, лента и причина.
      const line = spy.mock.calls.map((c) => c.join(" ")).join("\n");
      expect(line).toContain("PT-P750W");
      expect(line).toContain("12 mm");
      expect(line).toContain("invLblErrTapeNoQr");
    } finally {
      spy.mockRestore();
    }
  });

  it("прочий сбой сборки — 500", async () => {
    renderError = new Error("boom");
    expect((await call(tapeBody())).status).toBe(500);
  });

  it("ссылка не влезла в QR годной ленты (длинный NEXT_PUBLIC_SITE_URL) — 500 rptErrBuild с причиной в логе", async () => {
    renderError = new Error("Короткая ссылка вещи не помещается в QR ленты PT-P750W 12 mm: слишком длинный NEXT_PUBLIC_SITE_URL");
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const r = await call(tapeBody());
      expect(r.status).toBe(500);
      expect(((await r.json()) as { error: string }).error).toBe("rptErrBuild");
      const line = spy.mock.calls.map((c) => c.join(" ")).join("\n");
      expect(line).toContain("NEXT_PUBLIC_SITE_URL");
      expect(line).toContain("PT-P750W 12 mm");
    } finally {
      spy.mockRestore();
    }
  });

  it("tape_mm строкой из numeric нормализуется в число", async () => {
    profile = { ...goodProfile(), tape_mm: "12.0" };
    expect((await call(tapeBody())).status).toBe(200);
    expect(tapeCalls[0]).toMatchObject({ tape: 12 });
  });

  it("профиля нет (удалён или чужой по RLS) — 404, журнал пуст", async () => {
    profile = null;
    const r = await call(tapeBody());
    expect(r.status).toBe(404);
    expect(((await r.json()) as { error: string }).error).toBe("invLblProfileGone");
    expect(logged).toHaveLength(0);
  });

  it("профиль изменили после превью — 409", async () => {
    const r = await call(tapeBody("2026-10-07T09:00:00Z"));
    expect(r.status).toBe(409);
    expect(((await r.json()) as { error: string }).error).toBe("invLblProfileChanged");
    expect(logged).toHaveLength(0);
  });

  it("непарсируемая метка времени — тоже 409", async () => {
    expect((await call(tapeBody("не дата"))).status).toBe(409);
  });

  it("модель или лента вне каталога — 422", async () => {
    profile = { ...goodProfile(), model: "PT-X999" };
    let r = await call(tapeBody());
    expect(r.status).toBe(422);
    expect(((await r.json()) as { error: string }).error).toBe("invLblProfileUnsupported");
    profile = { ...goodProfile(), tape_mm: 7 };
    r = await call(tapeBody());
    expect(r.status).toBe(422);
    expect(logged).toHaveLength(0);
  });

  it("сбой чтения профиля — 500, а не «профиля нет»", async () => {
    profile = null;
    profileError = { message: "boom" };
    const r = await call(tapeBody());
    expect(r.status).toBe(500);
    expect(logged).toHaveLength(0);
  });

  it("негодная цель — 400", async () => {
    expect((await call({ ids: [IID], target: { kind: "tape" } })).status).toBe(400);
    expect((await call({ ids: [IID], format: "99x99" })).status).toBe(400);
  });

  it("прежнее тело { ids, format } печатает лист", async () => {
    const r = await call({ ids: [IID], format: "70x37" });
    expect(r.status).toBe(200);
    expect(logged[0]).toMatchObject({ details: { format: "70x37", start: 1, count: 1, frame: false } });
    expect(tapeCalls).toHaveLength(0);
  });
});
