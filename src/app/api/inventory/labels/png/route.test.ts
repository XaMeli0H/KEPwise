// PNG наклейки для приложения Brother — единственный путь печати ленты (PDF ленты нет с 07.10).
// Картинка рисуется по-настоящему (tape-png.ts) — ответ проверяем как PNG. `items=` — лента
// до 10 наклеек одной картинкой в порядке запроса.
import { beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import type { SessionContext } from "@/types/database";

const PID = "3f2b8c1e-5a7d-4e90-8b1c-2d4f6a8c0e12";
const IID = "7a1b8c1e-5a7d-4e90-8b1c-2d4f6a8c0e99";
const iid = (n: number) => `7a1b8c1e-5a7d-4e90-8b1c-${String(n).padStart(12, "0")}`;

let session: Partial<SessionContext> | null = null;
let profile: Record<string, unknown> | null = null;
let observer = false;
let items: unknown[] = [];
const eqs: Array<[string, unknown]> = [];
const logged: unknown[] = [];
const loadCalls: unknown[] = [];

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
          return { data: visible ? profile : null, error: null };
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
  loadLabelItems: async (_s: unknown, ids: string[]) => {
    loadCalls.push(ids);
    return items;
  },
}));

const { GET } = await import("./route");

const member = (access: Record<string, string> = { inventory: "view" }): Partial<SessionContext> => ({
  userId: "u1",
  organization: { id: "org-1", parent_id: null, name: "Depot", timezone: "Europe/Berlin" } as SessionContext["organization"],
  company: null,
  isPlatformAdmin: false,
  membership: { is_owner: false, role: "operations", module_access: access } as unknown as SessionContext["membership"],
  billing: { accessLevel: "full" } as SessionContext["billing"],
});

const UPDATED = "2026-10-07T10:00:00+00:00";
const goodProfile = () => ({ id: PID, model: "PT-P750W", tape_mm: 12, updated_at: UPDATED });
const url = (q: Record<string, string> = {}) => {
  const p = new URLSearchParams({ item: IID, profile: PID, v: "2026-10-07T10:00:00Z", ...q });
  return `http://localhost/api/inventory/labels/png?${p}`;
};
const stripUrl = (ids: string[], q: Record<string, string> = {}) => {
  const p = new URLSearchParams({ items: ids.join(","), profile: PID, v: "2026-10-07T10:00:00Z", ...q });
  return `http://localhost/api/inventory/labels/png?${p}`;
};
const call = (u = url(), headers: Record<string, string> = {}) => GET(new Request(u, { headers }));
const fileName = (r: Response) => decodeURIComponent((r.headers.get("content-disposition") ?? "").split("UTF-8''")[1] ?? "");
const errorOf = async (r: Response) => ((await r.json()) as { error: string }).error;

describe("GET /api/inventory/labels/png", () => {
  beforeEach(() => {
    session = member();
    profile = goodProfile();
    observer = false;
    items = [{ id: IID, inventory_number: "INV-00001", name: "Bohrer", qr_code: "7KM2QX9A" }];
    eqs.length = 0;
    logged.length = 0;
    loadCalls.length = 0;
  });

  it("без сессии — 401", async () => {
    session = null;
    const r = await call();
    expect(r.status).toBe(401);
    expect(await errorOf(r)).toBe("errSessionExpired");
  });

  it("без права «Инвентарь» — 403, профиль не читается", async () => {
    session = member({ fleet: "edit" });
    const r = await call();
    expect(r.status).toBe(403);
    expect(await errorOf(r)).toBe("errNoRightsHere");
    expect(eqs).toHaveLength(0);
  });

  it("наблюдатель без поддержки — 403, журнал пуст", async () => {
    observer = true;
    const r = await call();
    expect(r.status).toBe(403);
    expect(await errorOf(r)).toBe("rptSupportOnly");
    expect(eqs).toHaveLength(0);
    expect(logged).toHaveLength(0);
  });

  it("запрос с чужого сайта (Sec-Fetch-Site) — 403 до журнала; свой сайт и прямой переход — можно", async () => {
    for (const site of ["cross-site", "same-site"]) {
      const r = await call(url(), { "sec-fetch-site": site });
      expect(r.status).toBe(403);
      expect(await errorOf(r)).toBe("errNoRightsHere");
    }
    expect(eqs).toHaveLength(0);
    expect(logged).toHaveLength(0);
    expect((await call(url(), { "sec-fetch-site": "same-origin" })).status).toBe(200);
    expect((await call(url(), { "sec-fetch-site": "none" })).status).toBe(200);
    expect(logged).toHaveLength(2);
  });

  it("негодные параметры — 400", async () => {
    expect((await call(url({ item: "x" }))).status).toBe(400);
    expect((await call(url({ profile: "x" }))).status).toBe(400);
    expect((await call(url({ v: "" }))).status).toBe(400);
    expect(logged).toHaveLength(0);
  });

  it("профиль чужой фирмы — 404 invLblProfileGone, журнал пуст", async () => {
    profile = { ...goodProfile(), organization_id: "org-OTHER" };
    const r = await call();
    expect(r.status).toBe(404);
    expect(await errorOf(r)).toBe("invLblProfileGone");
    expect(eqs).toContainEqual(["organization_id", "org-1"]);
    expect(logged).toHaveLength(0);
  });

  it("профиль изменили после превью (v устарел) — 409", async () => {
    const r = await call(url({ v: "2026-10-07T09:00:00Z" }));
    expect(r.status).toBe(409);
    expect(await errorOf(r)).toBe("invLblProfileChanged");
    expect(logged).toHaveLength(0);
  });

  it("лента вне каталога — 422", async () => {
    profile = { ...goodProfile(), tape_mm: 6 };
    const r = await call();
    expect(r.status).toBe(422);
    expect(await errorOf(r)).toBe("invLblProfileUnsupported");
  });

  it("вещь не видна (чужая локация или списана) — 404 errRecordGone", async () => {
    items = [];
    const r = await call();
    expect(r.status).toBe(404);
    expect(await errorOf(r)).toBe("errRecordGone");
  });

  it("успех: image/png нужного размера, имя с лентой, журнал tape-png", async () => {
    const r = await call();
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toBe("image/png");
    expect(r.headers.get("cache-control")).toBe("private, no-store");
    const cd = r.headers.get("content-disposition") ?? "";
    expect(decodeURIComponent(cd.split("UTF-8''")[1] ?? "")).toBe("INV-00001 · 12 mm.png");
    const meta = await sharp(Buffer.from(await r.arrayBuffer())).metadata();
    expect(meta.format).toBe("png");
    expect(meta.height).toBe(70 * 2);
    expect(loadCalls).toEqual([[IID]]);
    expect(logged).toEqual([
      expect.objectContaining({ details: { target: "tape-png", model: "PT-P750W", tape: 12, count: 1 } }),
    ]);
  });

  describe("лента: items=", () => {
    const stripItem = (n: number, number = `INV-${String(n).padStart(5, "0")}`) => ({
      id: iid(n),
      inventory_number: number,
      name: "x",
      qr_code: "ABCDEFG" + "23456789ABCDEFGHJK"[n],
    });

    it("порядок ленты — как в запросе, а не по номеру; имя — первый … последний; журнал с числом", async () => {
      // loadLabelItems отдаёт по номеру — маршрут обязан вернуть порядок запроса.
      items = [stripItem(1), stripItem(2), stripItem(3)];
      const ids = [iid(3), iid(1), iid(2)];
      const r = await call(stripUrl(ids));
      expect(r.status).toBe(200);
      expect(r.headers.get("content-type")).toBe("image/png");
      expect(fileName(r)).toBe("INV-00003 … INV-00002 · 12 mm.png");
      expect(loadCalls).toEqual([ids]);
      expect(logged).toEqual([
        expect.objectContaining({ details: { target: "tape-png", model: "PT-P750W", tape: 12, count: 3 } }),
      ]);
      const meta = await sharp(Buffer.from(await r.arrayBuffer())).metadata();
      expect(meta.height).toBe(70 * 2);
    });

    it("пропавшая вещь выпадает из ленты; не осталось ни одной — 404 errRecordGone", async () => {
      items = [stripItem(1), stripItem(3)];
      const r = await call(stripUrl([iid(1), iid(2), iid(3)]));
      expect(r.status).toBe(200);
      expect(fileName(r)).toBe("INV-00001 … INV-00003 · 12 mm.png");
      items = [];
      const gone = await call(stripUrl([iid(1), iid(2)]));
      expect(gone.status).toBe(404);
      expect(await errorOf(gone)).toBe("errRecordGone");
    });

    it("одна вещь в items= — одиночное имя файла", async () => {
      items = [stripItem(4)];
      const r = await call(stripUrl([iid(4)]));
      expect(r.status).toBe(200);
      expect(fileName(r)).toBe("INV-00004 · 12 mm.png");
    });

    it("повтор id — одна наклейка; больше 10, пустой, негодный id или item= вместе с items= — 400", async () => {
      items = [stripItem(1)];
      expect((await call(stripUrl([iid(1), iid(1)]))).status).toBe(200);
      expect(loadCalls.at(-1)).toEqual([iid(1)]);
      const before = logged.length;
      const eleven = Array.from({ length: 11 }, (_, i) => iid(i + 1));
      expect((await call(stripUrl(eleven))).status).toBe(400);
      expect((await call(stripUrl([]))).status).toBe(400);
      expect((await call(stripUrl([iid(1), "x"]))).status).toBe(400);
      expect((await call(stripUrl([iid(1)], { item: IID }))).status).toBe(400);
      expect(logged).toHaveLength(before);
    });

    it("десять — можно", async () => {
      items = Array.from({ length: 10 }, (_, i) => stripItem(i + 1));
      const r = await call(stripUrl(items.map((x) => (x as { id: string }).id)));
      expect(r.status).toBe(200);
      expect(fileName(r)).toBe("INV-00001 … INV-00010 · 12 mm.png");
    }, 20_000);

    it("те же гарды: без права — 403 до профиля и журнала", async () => {
      session = member({ fleet: "edit" });
      const r = await call(stripUrl([iid(1)]));
      expect(r.status).toBe(403);
      expect(eqs).toHaveLength(0);
      expect(logged).toHaveLength(0);
    });
  });
});
