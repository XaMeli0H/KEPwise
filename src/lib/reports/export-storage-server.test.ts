// Уборка выгрузок (report-exports) — досье машины и ведомость инструктажа: при
// выгрузке своя организация, ночным кроном все и оба префикса. Поддельный
// Storage: список по префиксу страницами, удаление пачками.
import { afterEach, describe, expect, it, vi } from "vitest";
import { EXPORT_TTL_MS, removeStaleExports, REPORT_EXPORTS_BUCKET, sweepReportExports } from "./export-storage-server";

const NOW = new Date("2026-09-15T10:00:00Z");
const OLD = new Date(NOW.getTime() - EXPORT_TTL_MS - 60_000).toISOString();
const FRESH = new Date(NOW.getTime() - 60_000).toISOString();

type Entry = { name: string; id: string | null; created_at: string | null };

function fakeStorage(tree: Record<string, Entry[]>, fail: { list?: string[]; remove?: string[] } = {}) {
  const calls = { list: [] as string[], remove: [] as string[][], buckets: [] as string[] };
  const bucket = {
    list: vi.fn(async (prefix: string, o: { limit: number; offset: number; sortBy: { column: string } }) => {
      calls.list.push(prefix);
      if (fail.list?.includes(prefix)) return { data: null, error: { message: `list ${prefix}` } };
      const all = [...(tree[prefix] ?? [])].sort((a, b) =>
        o.sortBy.column === "name" ? a.name.localeCompare(b.name) : (a.created_at ?? "").localeCompare(b.created_at ?? ""),
      );
      return { data: all.slice(o.offset, o.offset + o.limit), error: null };
    }),
    remove: vi.fn(async (paths: string[]) => {
      calls.remove.push(paths);
      if (fail.remove?.some((p) => paths.some((x) => x.startsWith(p)))) return { data: null, error: { message: "remove failed" } };
      return { data: [], error: null };
    }),
  };
  const db = { storage: { from: (b: string) => (calls.buckets.push(b), bucket) } };
  return { db: db as never, bucket, calls };
}

const folder = (name: string): Entry => ({ name, id: null, created_at: null });
const file = (name: string, created_at: string): Entry => ({ name, id: `id-${name}`, created_at });

afterEach(() => vi.restoreAllMocks());

describe("removeStaleExports", () => {
  it("удаляет только файлы старше суток под префиксом организации, страницами", async () => {
    const listed = [...Array.from({ length: 150 }, (_, i) => file(`old-${String(i).padStart(3, "0")}.pdf`, OLD)), file("fresh.pdf", FRESH)];
    const { bucket, calls } = fakeStorage({ "org1/dossier": listed });
    const r = await removeStaleExports(bucket as never, "org1/dossier", NOW);
    const removed = calls.remove.flat();
    expect(r).toEqual({ removed: 150, error: null });
    expect(removed).toHaveLength(150);
    expect(removed[0]).toBe("org1/dossier/old-000.pdf");
    expect(removed).not.toContain("org1/dossier/fresh.pdf");
    expect(calls.list.length).toBeGreaterThanOrEqual(2);
  });

  it("ошибка списка — в результат и лог, без исключения", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const { bucket, calls } = fakeStorage({}, { list: ["org1/dossier"] });
    expect(await removeStaleExports(bucket as never, "org1/dossier", NOW)).toEqual({ removed: 0, error: "list: list org1/dossier" });
    expect(calls.remove).toEqual([]);
    expect(err).toHaveBeenCalled();
  });
});

describe("sweepReportExports — ночной крон", () => {
  it("обходит все организации бакета и убирает у каждой только старое под dossier/", async () => {
    const { db, calls } = fakeStorage({
      "": [folder("org-a"), folder("org-b"), file("stray.pdf", OLD)],
      "org-a/dossier": [file("a1.pdf", OLD), file("a2.pdf", FRESH)],
      "org-b/dossier": [file("b1.xlsx", OLD), file("b2.pdf", OLD)],
    });
    const r = await sweepReportExports(db, NOW);
    expect(calls.buckets.every((b) => b === REPORT_EXPORTS_BUCKET)).toBe(true);
    expect(r).toEqual({ orgs: 2, removed: 3, errors: [] });
    expect(calls.remove.flat().sort()).toEqual(["org-a/dossier/a1.pdf", "org-b/dossier/b1.xlsx", "org-b/dossier/b2.pdf"]);
    // Файл в корне бакета — не папка организации, не трогается.
    expect(calls.list).not.toContain("stray.pdf/dossier");
  });

  it("убирает не только досье: у каждой организации проходятся ОБА префикса", async () => {
    // Ведомость инструктажа кладётся под `<org>/briefing`. Крон — единственный,
    // кто убирает за компанией, которая перестала выгружать, поэтому забытый
    // префикс означает подписи всего штата, лежащие в бакете бессрочно.
    const { db, calls } = fakeStorage({
      "": [folder("org-a")],
      "org-a/dossier": [file("d1.pdf", OLD)],
      "org-a/briefing": [file("Unterweisung_arbeitsschutz_2026-09-17.pdf", OLD), file("fresh.pdf", FRESH)],
    });
    const r = await sweepReportExports(db, NOW);
    expect(calls.list).toContain("org-a/briefing");
    expect(r).toEqual({ orgs: 1, removed: 2, errors: [] });
    expect(calls.remove.flat().sort()).toEqual([
      "org-a/briefing/Unterweisung_arbeitsschutz_2026-09-17.pdf",
      "org-a/dossier/d1.pdf",
    ]);
  });

  it("корень бакета — страницами, но не больше предела", async () => {
    const orgs = Array.from({ length: 6000 }, (_, i) => folder(`org-${String(i).padStart(5, "0")}`));
    const { db, calls } = fakeStorage({ "": orgs });
    const r = await sweepReportExports(db, NOW);
    expect(calls.list.filter((p) => p === "")).toHaveLength(50);
    expect(r.orgs).toBe(5000);
    expect(r.errors).toEqual([]);
  });

  it("сбой одной организации не останавливает остальные; сбой корня — ошибка без исключения", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { db, calls } = fakeStorage(
      {
        "": [folder("org-a"), folder("org-b")],
        "org-a/dossier": [file("a1.pdf", OLD)],
        "org-b/dossier": [file("b1.pdf", OLD)],
      },
      { remove: ["org-a/"] },
    );
    const r = await sweepReportExports(db, NOW);
    expect(r.orgs).toBe(2);
    expect(r.removed).toBe(1);
    // Сообщение несёт ПРЕФИКС, а не только организацию: проходов на компанию
    // теперь два — досье машины и ведомость инструктажа, — и без префикса
    // непонятно, какая именно выгрузка не убралась.
    expect(r.errors).toEqual(["org-a/dossier: remove: remove failed"]);
    expect(calls.remove.flat()).toContain("org-b/dossier/b1.pdf");

    const broken = fakeStorage({}, { list: [""] });
    await expect(sweepReportExports(broken.db, NOW)).resolves.toEqual({ orgs: 0, removed: 0, errors: ["list: list "] });
  });
});
