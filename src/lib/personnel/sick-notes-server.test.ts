// Постоянные адреса фото сотрудников (25.10): тот же путь → тот же адрес на любом
// экземпляре (браузер берёт фото из кэша), путь не из папки сотрудника под
// локациями компании адреса не получает. До 25.10 здесь жила память подписанных
// ссылок (T-3, 04.10) — на Vercel у каждого экземпляра она была своя, и фото всё
// равно качались заново.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: async () => ({ data: ["org-1", "org-2"], error: null }) }),
}));

const { employeePhotoHrefs } = await import("./sick-notes-server");

const org = { id: "org-1", parent_id: null };

describe("employeePhotoHrefs", () => {
  it("адрес на сайте с версией файла, одинаковый при каждом вызове", async () => {
    const rows = [{ id: "emp-1", photo_path: "org-2/employees/emp-1/1700-ab-photo.jpg" }];
    const a = await employeePhotoHrefs(org, rows);
    const b = await employeePhotoHrefs(org, rows);
    expect(a.get(rows[0].photo_path)).toBe("/employees/emp-1/photo?v=1700-ab-photo.jpg");
    expect(b.get(rows[0].photo_path)).toBe(a.get(rows[0].photo_path));
  });

  it("путь вне папки этого сотрудника под локациями компании адреса не получает", async () => {
    const out = await employeePhotoHrefs(org, [
      { id: "emp-1", photo_path: "org-2/employees/emp-1/p.jpg" },
      { id: "emp-2", photo_path: "org-9/employees/emp-2/p.jpg" },
      { id: "emp-3", photo_path: "org-1/employees/emp-4/p.jpg" },
      { id: "emp-5", photo_path: null },
    ]);
    expect([...out.keys()]).toEqual(["org-2/employees/emp-1/p.jpg"]);
  });

  it("без фото — пустой ответ без запросов", async () => {
    expect((await employeePhotoHrefs(org, [{ id: "e", photo_path: null }])).size).toBe(0);
  });
});
