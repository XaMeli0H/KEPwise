// /employees/<id>/photo — постоянный адрес фото (25.10): гард, сверка папки, кэш на сутки, 304.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/types/database";

let session: SessionContext | null = null;
vi.mock("@/lib/auth/session", () => ({ getSessionContext: async () => session }));
vi.mock("@/lib/personnel/sick-notes-server", () => ({ companyOrgIdsOf: async () => ["H", "S"] }));

let photoPath: string | null = "S/employees/11111111-1111-4111-8111-111111111111/1700-ab12-photo.jpg";
const download = vi.fn(async () => ({ data: new Blob([new Uint8Array([1, 2, 3])], { type: "image/jpeg" }), error: null }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ in: () => ({ maybeSingle: async () => ({ data: photoPath ? { photo_path: photoPath } : null }) }) }) }),
    }),
    storage: { from: () => ({ download }) },
  }),
}));

const { GET } = await import("./route");
const EMP = "11111111-1111-4111-8111-111111111111";
const call = (id = EMP, headers?: Record<string, string>) =>
  GET(new Request(`http://localhost:3000/employees/${id}/photo?v=x`, { headers }), { params: Promise.resolve({ id }) });

beforeEach(() => {
  download.mockClear();
  photoPath = `S/employees/${EMP}/1700-ab12-photo.jpg`;
  session = {
    userId: "u1",
    organization: { id: "H" },
    membership: { is_owner: false, module_access: { fleet: "view" } },
    isPlatformAdmin: false,
    observerMode: false,
  } as unknown as SessionContext;
});

describe("/employees/[id]/photo", () => {
  it("участник компании получает фото с кэшем на сутки и ETag-версией", async () => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(res.headers.get("cache-control")).toBe("private, max-age=604800, immutable");
    expect(res.headers.get("etag")).toBe('"1700-ab12-photo.jpg"');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("сохранённый тип не из растровых (SVG под видом фото) отдаётся как JPEG, без исполнения", async () => {
    download.mockImplementationOnce(async () => ({ data: new Blob(["<svg onload=alert(1)/>"], { type: "image/svg+xml" }), error: null }));
    const res = await call();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
    expect(res.headers.get("content-disposition")).toContain("inline");
  });

  it("If-None-Match с той же версией — 304 без скачивания файла", async () => {
    const res = await call(EMP, { "if-none-match": '"1700-ab12-photo.jpg"' });
    expect(res.status).toBe(304);
    expect(download).not.toHaveBeenCalled();
  });

  it("без сессии — 401, без кэша", async () => {
    session = null;
    const res = await call();
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("вошедший без членства и без платформенной роли — 403", async () => {
    session = { ...session!, membership: null } as unknown as SessionContext;
    expect((await call()).status).toBe(403);
  });

  it("платформенный аккаунт в контексте компании — фото отдаётся", async () => {
    session = { ...session!, membership: null, isPlatformAdmin: true } as unknown as SessionContext;
    expect((await call()).status).toBe(200);
  });

  it("путь не из папки этого сотрудника под локациями компании — 404, файл не трогаем", async () => {
    photoPath = `X/employees/${EMP}/photo.jpg`;
    expect((await call()).status).toBe(404);
    photoPath = `S/employees/22222222-2222-4222-8222-222222222222/photo.jpg`;
    expect((await call()).status).toBe(404);
    expect(download).not.toHaveBeenCalled();
  });

  it("фото нет или id не UUID — 404", async () => {
    photoPath = null;
    expect((await call()).status).toBe(404);
    expect((await call("nope")).status).toBe(404);
  });
});
