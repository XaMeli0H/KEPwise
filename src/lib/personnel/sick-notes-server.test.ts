// Подписанные ссылки на фото сотрудников — из памяти процесса между
// обновлениями колонки (T-3, 04.10): тот же путь в окне срока → тот же URL
// (браузер берёт фото из кэша), после окна — новая подпись.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const createSignedUrls = vi.fn();
let signCounter = 0;
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async () => ({ data: ["org-1", "org-2"], error: null }),
    storage: {
      from: () => ({
        createSignedUrls: (paths: string[], ttl: number) => {
          createSignedUrls(paths, ttl);
          signCounter += 1;
          return Promise.resolve({
            data: paths.map((path) => ({ path, signedUrl: `https://s/${path}?token=${signCounter}` })),
          });
        },
      }),
    },
  }),
}));

const { employeePhotoSignedUrls, PHOTO_URL_REUSE_MS, PHOTO_URL_TTL_S, resetPhotoUrlCacheForTests } = await import(
  "./sick-notes-server"
);

const org = { id: "org-1", parent_id: null };
const rows = [{ id: "emp-1", photo_path: "org-2/employees/emp-1/photo.jpg" }];

beforeEach(() => {
  resetPhotoUrlCacheForTests();
  createSignedUrls.mockClear();
  signCounter = 0;
});
afterEach(() => resetPhotoUrlCacheForTests());

describe("employeePhotoSignedUrls — память подписей", () => {
  it("второй вызов в окне срока отдаёт тот же URL без новой подписи", async () => {
    const t0 = 1_700_000_000_000;
    const a = await employeePhotoSignedUrls(org, rows, t0);
    const b = await employeePhotoSignedUrls(org, rows, t0 + 10 * 60_000);
    expect(createSignedUrls).toHaveBeenCalledTimes(1);
    expect(createSignedUrls).toHaveBeenCalledWith([rows[0].photo_path], PHOTO_URL_TTL_S);
    expect(a.get(rows[0].photo_path)).toBe("https://s/org-2/employees/emp-1/photo.jpg?token=1");
    expect(b.get(rows[0].photo_path)).toBe(a.get(rows[0].photo_path));
  });

  it("когда ссылке жить меньше запаса — подписывается заново, URL новый", async () => {
    const t0 = 1_700_000_000_000;
    const a = await employeePhotoSignedUrls(org, rows, t0);
    const later = t0 + PHOTO_URL_TTL_S * 1000 - PHOTO_URL_REUSE_MS + 1;
    const b = await employeePhotoSignedUrls(org, rows, later);
    expect(createSignedUrls).toHaveBeenCalledTimes(2);
    expect(b.get(rows[0].photo_path)).not.toBe(a.get(rows[0].photo_path));
  });

  it("подписываются только недостающие пути; путь вне папки сотрудника в память не попадает", async () => {
    const t0 = 1_700_000_000_000;
    await employeePhotoSignedUrls(org, rows, t0);
    const more = [...rows, { id: "emp-2", photo_path: "org-1/employees/emp-2/p.jpg" }, { id: "emp-3", photo_path: "org-9/employees/emp-3/p.jpg" }];
    const out = await employeePhotoSignedUrls(org, more, t0 + 1000);
    expect(createSignedUrls).toHaveBeenCalledTimes(2);
    expect(createSignedUrls).toHaveBeenLastCalledWith(["org-1/employees/emp-2/p.jpg"], PHOTO_URL_TTL_S);
    expect(out.size).toBe(2);
    expect(out.has("org-9/employees/emp-3/p.jpg")).toBe(false);
  });
});
