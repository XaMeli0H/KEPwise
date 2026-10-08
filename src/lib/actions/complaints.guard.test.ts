// Сторож действий по жалобам (ночной прогон 27.09: H2, M8, L21).
//
// - Без права `claims: edit` ни одно действие не трогает ни базу, ни бакет.
// - Удаление: отказ политики (ноль строк) — ActionError, а не «удалено»; после
//   удалённой строки — событие в audit_log и уборка фото служебным ключом,
//   причём ТОЛЬКО путей в папке жалоб своей фирмы.
// - Правка: ноль строк — ActionError, а не молчаливое «сохранено».
// - Id водителя/тура и пути фото из браузера сверяются с фирмой.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { table: string; op: string; client: "user" | "admin" };
const calls: Call[] = [];
const removed: string[][] = [];
const audit: Array<Record<string, unknown>> = [];

let canEdit = true;
/** Что отдаёт `.maybeSingle()` по таблице (null — «не нашлось»). */
let single: Record<string, unknown> = {};
/** Что отдаёт запись с `.select("id")` (delete/update). */
let mutated: unknown[] = [{ id: "c1" }];

const ORG = "org-1";
const OWN = `${ORG}/complaints/a.jpg`;
const FOREIGN = "org-2/complaints/b.jpg";

function fakeDb(client: "user" | "admin") {
  return {
    from(table: string) {
      let op = "select";
      let one = false;
      const record = (o: string) => {
        op = o;
        calls.push({ table, op: o, client });
      };
      const builder = {
        select: () => {
          if (op === "select") record("select");
          return builder;
        },
        insert: () => { record("insert"); return builder; },
        update: () => { record("update"); return builder; },
        delete: () => { record("delete"); return builder; },
        eq: () => builder,
        neq: () => builder,
        gte: () => builder,
        order: () => builder,
        range: () => builder,
        single: () => { one = true; return builder; },
        maybeSingle: () => { one = true; return builder; },
        then: (resolve: (r: { data: unknown; error: null }) => unknown) => {
          if (op === "delete" || op === "update") return resolve({ data: mutated, error: null });
          if (op === "insert") return resolve({ data: { id: "new" }, error: null });
          return resolve({ data: one ? (single[table] ?? null) : [], error: null });
        },
      };
      return builder;
    },
    storage: {
      from: () => ({
        remove: async (paths: string[]) => {
          removed.push(paths);
          calls.push({ table: "storage", op: "remove", client });
          return { error: null };
        },
      }),
    },
  };
}

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb("user") }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeDb("admin") }));
vi.mock("@/lib/audit/log", () => ({
  recordAuditEvent: vi.fn(async (e: Record<string, unknown>) => {
    audit.push(e);
    calls.push({ table: "audit_log", op: "insert", client: "user" });
  }),
}));
vi.mock("@/lib/tours/resolve", () => ({ findOrCreateTour: vi.fn(async () => ({ id: "t1" })) }));
vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => ({
    userId: "u1",
    organization: { id: ORG, timezone: "Europe/Berlin" },
    membership: { module_access: {} },
    isPlatformAdmin: false,
  }),
  hasOrgContext: () => true,
  // Отказ гарда правки (U3): в этих тестах общего режима нет — код как есть.
  refuseEdit: (_s: unknown, code = "Forbidden") => Object.assign(new Error(code), { name: "ActionError", digest: code }),
  editRefusalCode: (_s: unknown, code = "Forbidden") => code,
  canEditModule: () => canEdit,
}));

const { addComplaint, updateComplaint, deleteComplaint } = await import("./complaints");

const input = {
  occurredOn: "2026-09-27",
  type: "damage" as const,
  description: "Karton nass",
  glsStatus: "open" as const,
  internalStatus: "open" as const,
  value: 10,
};

beforeEach(() => {
  calls.length = 0;
  removed.length = 0;
  audit.length = 0;
  canEdit = true;
  mutated = [{ id: "c1" }];
  single = {
    complaints: { id: "c1", parcel_number: "P1", occurred_on: "2026-09-01", type: "damage", value: 5, gls_status: "open", internal_status: "open", source_photo_paths: [OWN, FOREIGN] },
    employees: { id: "e1" },
    tours: { id: "t1" },
  };
});

describe("без права «Жалобы» действие не трогает данные", () => {
  it("добавление, правка и удаление отказывают Forbidden и не зовут ни базу, ни бакет", async () => {
    canEdit = false;
    for (const call of [
      () => addComplaint(input),
      () => updateComplaint({ id: "c1", glsStatus: "accepted" }),
      () => deleteComplaint("c1"),
    ]) {
      await expect(call()).rejects.toMatchObject({ digest: "Forbidden" });
    }
    expect(calls).toEqual([]);
  });
});

describe("удаление жалобы", () => {
  it("отказ политики (ноль строк) — delete_denied; ни журнала, ни уборки фото", async () => {
    mutated = [];
    await expect(deleteComplaint("c1")).rejects.toMatchObject({ digest: "delete_denied" });
    expect(audit).toEqual([]);
    expect(removed).toEqual([]);
    expect(calls.some((c) => c.client === "admin")).toBe(false);
  });

  it("чужая или уже удалённая жалоба — complaint_not_found, до удаления не доходит", async () => {
    single.complaints = null;
    await expect(deleteComplaint("c1")).rejects.toMatchObject({ digest: "complaint_not_found" });
    expect(calls.some((c) => c.op === "delete")).toBe(false);
  });

  it("пишет событие в журнал и убирает только свои фото — служебным ключом и после удаления строки", async () => {
    await deleteComplaint("c1");
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      organizationId: ORG,
      actorId: "u1",
      entityType: "complaint",
      entityId: "c1",
      action: "complaint_deleted",
    });
    expect(audit[0].payload).toMatchObject({ parcel_number: "P1", photos: 1 });
    expect(removed).toEqual([[OWN]]);
    const order = calls.map((c) => `${c.client}:${c.table}:${c.op}`);
    const del = order.indexOf("user:complaints:delete");
    const rm = order.indexOf("admin:storage:remove");
    expect(del).toBeGreaterThanOrEqual(0);
    expect(rm).toBeGreaterThan(del);
    expect(order.indexOf("user:audit_log:insert")).toBeGreaterThan(del);
  });
});

describe("правка жалобы", () => {
  it("ноль изменённых строк — complaint_not_found, а не молчаливое «сохранено»", async () => {
    mutated = [];
    await expect(updateComplaint({ id: "c1", glsStatus: "accepted" })).rejects.toMatchObject({
      digest: "complaint_not_found",
    });
  });

  it("водитель не этой фирмы — driver_not_found, запись не идёт", async () => {
    single.employees = null;
    await expect(updateComplaint({ id: "c1", driverId: "e-foreign" })).rejects.toMatchObject({
      digest: "driver_not_found",
    });
    expect(calls.some((c) => c.op === "update")).toBe(false);
  });

  it("тур не этой фирмы — tour_not_found", async () => {
    single.tours = null;
    await expect(updateComplaint({ id: "c1", tourId: "t-foreign" })).rejects.toMatchObject({
      digest: "tour_not_found",
    });
    expect(calls.some((c) => c.op === "update")).toBe(false);
  });
});

describe("добавление жалобы", () => {
  it("путь фото вне папки жалоб своей фирмы — invalid_photo_path, без вставки", async () => {
    await expect(addComplaint({ ...input, sourcePhotoPaths: [OWN, FOREIGN] })).rejects.toMatchObject({
      digest: "invalid_photo_path",
    });
    expect(calls.some((c) => c.op === "insert")).toBe(false);
  });

  it("водитель не этой фирмы — driver_not_found", async () => {
    single.employees = null;
    await expect(addComplaint({ ...input, driverId: "e-foreign" })).rejects.toMatchObject({
      digest: "driver_not_found",
    });
    expect(calls.some((c) => c.op === "insert")).toBe(false);
  });

  it("свои водитель, тур и фото — жалоба записывается", async () => {
    await expect(
      addComplaint({ ...input, driverId: "e1", tourId: "t1", sourcePhotoPaths: [OWN] }),
    ).resolves.toBe("new");
  });
});
