// Сторож действий по жалобам (ночной прогон 27.09: H2, M8, L21; ядро GLS 14.10).
//
// - Без права `claims: edit` ни одно действие не трогает ни базу, ни бакет.
// - Удаление: отказ политики (ноль строк) — ActionError, а не «удалено»; после
//   удалённой строки — событие в audit_log и уборка файлов (фото бумаг и ленты)
//   служебным ключом, причём ТОЛЬКО путей в папке жалоб локаций своей компании.
// - Правка: ноль строк — ActionError, а не молчаливое «сохранено»; смена водителя
//   пишется в журнал; срок пересчитывает сервер.
// - Переходы статуса — по allowedActions; отменить комментарий может автор или админ.
// - Id водителя/тура и пути фото из браузера сверяются с фирмой (триггер базы → код).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { computeDueAt, endOfDayIn } from "@/lib/complaints/deadline";

type Call = { table: string; op: string; client: "user" | "admin"; payload?: unknown; filters: string[] };
const calls: Call[] = [];
const removed: string[][] = [];
const audit: Array<Record<string, unknown>> = [];

let canEdit = true;
let admin = false;
/** Что отдаёт `.maybeSingle()` по таблице (null — «не нашлось»). */
let single: Record<string, unknown> = {};
/** Что отдаёт список по таблице (функция — по фильтрам запроса). */
let rows: Record<string, unknown[] | ((filters: string[]) => unknown[])> = {};
/** Что отдаёт запись с `.select("id")` (delete/update) по таблице; по умолчанию одна строка. */
let mutated: Record<string, unknown[]> = {};
/** Ошибка вставки по таблице. */
let insertError: Record<string, { message: string; code?: string } | undefined> = {};
/** Ошибка правки по таблице. */
let updateError: Record<string, { message: string; code?: string } | undefined> = {};
/** Служебный ключ бакета падает исключением (нет ключа, сеть). */
let removeThrows = false;

const ORG = "org-1";
const SIBLING = "org-depot-2";
const OWN = `${ORG}/complaints/a.jpg`;
const SIBLING_FILE = `${SIBLING}/complaints/s.jpg`;
const FOREIGN = "org-2/complaints/b.jpg";

/** Ссылки на файлы, которые видит проверка перед уборкой (`&&` по путям, служебный ключ). */
let refRows: Record<string, Record<string, unknown>[]> = {};

function fakeDb(client: "user" | "admin") {
  return {
    rpc: async (name: string) => {
      calls.push({ table: `rpc:${name}`, op: "rpc", client, filters: [] });
      // Локации компании для проверки ссылок перед уборкой файлов.
      if (name === "company_org_ids") return { data: [ORG, SIBLING], error: null };
      return { data: [], error: null };
    },
    from(table: string) {
      let op = "select";
      let one = false;
      let call: Call | null = null;
      const record = (o: string, payload?: unknown) => {
        op = o;
        call = { table, op: o, client, payload, filters: [] };
        calls.push(call);
      };
      const filter = (name: string) => (col: string, val?: unknown) => {
        if (!call) record("select");
        call!.filters.push(`${name}:${col}=${JSON.stringify(val)}`);
        return builder;
      };
      const builder = {
        select: () => {
          if (op === "select" && !call) record("select");
          return builder;
        },
        insert: (p: unknown) => { record("insert", p); return builder; },
        update: (p: unknown) => { record("update", p); return builder; },
        delete: () => { record("delete"); return builder; },
        eq: filter("eq"),
        neq: filter("neq"),
        in: filter("in"),
        is: filter("is"),
        gte: filter("gte"),
        or: filter("or"),
        overlaps: filter("ov"),
        order: () => builder,
        range: () => builder,
        limit: () => builder,
        single: () => { one = true; return builder; },
        maybeSingle: () => { one = true; return builder; },
        then: (resolve: (r: { data: unknown; error: unknown }) => unknown) => {
          if (op === "delete") return resolve({ data: mutated[table] ?? [{ id: "x1" }], error: null });
          if (op === "update") {
            if (updateError[table]) return resolve({ data: null, error: updateError[table] });
            return resolve({ data: mutated[table] ?? [{ id: "c1" }], error: null });
          }
          if (op === "insert") {
            if (insertError[table]) return resolve({ data: null, error: insertError[table] });
            return resolve({ data: one ? { id: "new" } : [{ id: "new" }], error: null });
          }
          if (call?.filters.some((f) => f.startsWith("ov:"))) {
            return resolve({ data: refRows[table] ?? [], error: null });
          }
          const list = rows[table];
          const many = typeof list === "function" ? list(call?.filters ?? []) : (list ?? []);
          return resolve({ data: one ? (single[table] ?? null) : many, error: null });
        },
      };
      return builder;
    },
    storage: {
      from: () => ({
        remove: async (paths: string[]) => {
          if (removeThrows) throw new Error("storage down");
          removed.push(paths);
          calls.push({ table: "storage", op: "remove", client, filters: [] });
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
    calls.push({ table: "audit_log", op: "insert", client: "user", filters: [] });
  }),
}));
vi.mock("@/lib/complaints/people-server", () => ({
  getComplaintTours: vi.fn(async () => {
    calls.push({ table: "rpc:complaint_tours", op: "rpc", client: "user", filters: [] });
    return [
      { id: "t-arch", tour_number: "6402", is_archived: true },
      { id: "t1", tour_number: "6402", is_archived: false },
      { id: "t2", tour_number: "7100", is_archived: false },
    ];
  }),
  orgHolidays: vi.fn(async () => ({ holidays: new Map(), stateMissing: true })),
  resolveDriverServer: vi.fn(async () => {
    calls.push({ table: "rpc:complaint_driver_evidence", op: "rpc", client: "user", filters: [] });
    return { status: "none" };
  }),
}));
vi.mock("@/lib/personnel/sick-notes-server", () => ({
  companyOrgIdsOf: vi.fn(async () => [ORG, SIBLING]),
}));
vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => ({
    userId: "u1",
    organization: { id: ORG, timezone: "Europe/Berlin", parent_id: null },
    membership: { module_access: {} },
    isPlatformAdmin: false,
  }),
  hasOrgContext: () => true,
  // Отказ гарда правки (U3): в этих тестах общего режима нет — код как есть.
  refuseEdit: (_s: unknown, code = "Forbidden") => Object.assign(new Error(code), { name: "ActionError", digest: code }),
  editRefusalCode: (_s: unknown, code = "Forbidden") => code,
  canEditModule: () => canEdit,
  canAdmin: () => admin,
}));

const {
  addComplaint,
  updateComplaint,
  deleteComplaint,
  markAnswered,
  closeComplaint,
  reopenComplaint,
  addComplaintComment,
  cancelComplaintComment,
  findComplaintDuplicates,
  previewDriver,
  previewDueAt,
  previewPeople,
} = await import("./complaints");

const input = {
  parcelNumber: "123456789012",
  occurredOn: "2026-10-09", // пятница
  kind: "not_received" as const,
  description: "Kunde hat nichts",
  value: 10,
};

const inserted = (table: string) =>
  calls.filter((c) => c.table === table && c.op === "insert").map((c) => c.payload as Record<string, unknown>);
const updated = (table: string) =>
  calls.filter((c) => c.table === table && c.op === "update").map((c) => c.payload as Record<string, unknown>);

const COMPLAINT_ROW = {
  id: "c1",
  parcel_number: "P1",
  occurred_on: "2026-10-09",
  kind: "not_received",
  type: "loss",
  value: 5,
  status: "open",
  resolution: null,
  due_at: "2026-10-14T21:59:59.000Z",
  due_from_document: false,
  due_legacy: false,
  driver_id: "e1",
  client_task_key: null,
  source_photo_paths: [OWN, SIBLING_FILE, FOREIGN],
};

beforeEach(() => {
  calls.length = 0;
  removed.length = 0;
  refRows = {};
  audit.length = 0;
  canEdit = true;
  admin = false;
  mutated = {};
  insertError = {};
  updateError = {};
  removeThrows = false;
  rows = {};
  single = {
    complaints: { ...COMPLAINT_ROW },
    complaint_comments: {
      id: "m1",
      complaint_id: "c1",
      author_id: "u1",
      file_paths: [OWN, SIBLING_FILE, FOREIGN],
      removed_at: null,
    },
  };
});

describe("без права «Жалобы» действие не трогает данные", () => {
  it("каждое действие отказывает Forbidden и не зовёт ни базу, ни бакет", async () => {
    canEdit = false;
    for (const call of [
      () => addComplaint(input),
      () => updateComplaint({ id: "c1", description: "x" }),
      () => deleteComplaint("c1"),
      () => markAnswered("c1"),
      () => closeComplaint("c1", "signature"),
      () => reopenComplaint("c1", {}),
      () => addComplaintComment("c1", "text", []),
      () => cancelComplaintComment("m1"),
      () => findComplaintDuplicates({ parcelNumbers: ["1"] }),
      () => previewDriver({ receivedOn: "2026-10-09", tourNumbers: ["6402"] }),
      () => previewDueAt({ occurredOn: "2026-10-09", kind: "damage" }),
      () => previewPeople("2026-10-09"),
    ]) {
      await expect(call()).rejects.toMatchObject({ digest: "Forbidden" });
    }
    expect(calls).toEqual([]);
  });
});

describe("добавление жалобы", () => {
  it("без номера посылки — parcel_required, без вставки", async () => {
    await expect(addComplaint({ ...input, parcelNumber: "  " })).rejects.toMatchObject({ digest: "parcel_required" });
    expect(calls.some((c) => c.op === "insert")).toBe(false);
  });

  it("кривой срок с бумаги — invalid_date, без вставки", async () => {
    await expect(addComplaint({ ...input, documentDueAt: "morgen" })).rejects.toMatchObject({ digest: "invalid_date" });
    await expect(addComplaint({ ...input, occurredOn: "2026-02-31" })).rejects.toMatchObject({ digest: "invalid_date" });
    await expect(addComplaint({ ...input, deliveredAt: "gestern" })).rejects.toMatchObject({ digest: "invalid_date" });
    expect(calls.some((c) => c.op === "insert")).toBe(false);
  });

  it("путь фото вне папки жалоб своей фирмы — invalid_photo_path, без вставки", async () => {
    await expect(addComplaint({ ...input, sourcePhotoPaths: [OWN, FOREIGN] })).rejects.toMatchObject({
      digest: "invalid_photo_path",
    });
    expect(calls.some((c) => c.op === "insert")).toBe(false);
  });

  it("задача GLS уже есть — complaint_task_exists:<id>, без вставки", async () => {
    single.complaints = { id: "c9", status: "resolved" };
    await expect(addComplaint({ ...input, clientTaskNo: "TSK DE2000 0204344" })).rejects.toMatchObject({
      digest: "complaint_task_exists:c9",
    });
    expect(calls.some((c) => c.op === "insert")).toBe(false);
  });

  it("гонка за задачу (23505) — тоже complaint_task_exists:<id>", async () => {
    single.complaints = null;
    insertError.complaints = { message: "duplicate key value violates unique constraint \"complaints_org_task_key\"", code: "23505" };
    // после неудачной вставки повторный поиск находит соседа
    let n = 0;
    Object.defineProperty(single, "complaints", {
      configurable: true,
      get: () => (n++ === 0 ? null : { id: "c7", status: "open" }),
    });
    await expect(addComplaint({ ...input, clientTaskNo: "TSK1" })).rejects.toMatchObject({
      digest: "complaint_task_exists:c7",
    });
  });

  it("срок считает сервер: пятница + 3 р.д. → среда, конец дня в поясе фирмы", async () => {
    single.complaints = null;
    await addComplaint(input);
    const [row] = inserted("complaints");
    expect(row.due_at).toBe(computeDueAt({ receivedOn: "2026-10-09", kind: "not_received" }, new Map(), "Europe/Berlin").dueAt);
    expect(row.due_at).toBe(endOfDayIn("2026-10-14", "Europe/Berlin").toISOString());
    expect(row.due_from_document).toBe(false);
    expect(row.kind).toBe("not_received");
    expect(row.status).toBe("open");
    expect(row).not.toHaveProperty("type");
    expect(row).not.toHaveProperty("client_status");
  });

  it("срок с бумаги берётся как есть, information — без срока", async () => {
    single.complaints = null;
    await addComplaint({ ...input, documentDueAt: "2026-10-20T12:00:00+02:00" });
    await addComplaint({ ...input, kind: "information" });
    const [doc, info] = inserted("complaints");
    expect(doc.due_at).toBe("2026-10-20T10:00:00.000Z");
    expect(doc.due_from_document).toBe(true);
    expect(info.due_at).toBeNull();
  });

  it("время доставки с бумаги — в поясе фирмы", async () => {
    single.complaints = null;
    await addComplaint({ ...input, deliveredAt: "2026-10-08T14:30" });
    expect(inserted("complaints")[0].delivered_at).toBe("2026-10-08T12:30:00.000Z");
  });

  it("тур — только существующий по номеру (активный приоритетнее), без создания; номер — снимком", async () => {
    single.complaints = null;
    await addComplaint({ ...input, clientTourNo: "6402" });
    await addComplaint({ ...input, clientTourNo: "9999" });
    const [known, unknown] = inserted("complaints");
    expect(known).toMatchObject({ tour_id: "t1", client_tour_no: "6402" });
    expect(unknown).toMatchObject({ tour_id: null, client_tour_no: "9999" });
    expect(calls.some((c) => c.table === "tours")).toBe(false);
  });

  it("тур из селекта не этой фирмы — tour_not_found; свой — номер ложится снимком", async () => {
    single.complaints = null;
    await expect(addComplaint({ ...input, tourId: "t-foreign" })).rejects.toMatchObject({ digest: "tour_not_found" });
    await addComplaint({ ...input, tourId: "t2" });
    expect(inserted("complaints")[0]).toMatchObject({ tour_id: "t2", client_tour_no: "7100" });
  });

  it("водитель не этой компании (триггер базы) — driver_not_found", async () => {
    single.complaints = null;
    insertError.complaints = { message: "complaint_driver_foreign", code: "42501" };
    await expect(addComplaint({ ...input, driverId: "e-foreign" })).rejects.toMatchObject({ digest: "driver_not_found" });
  });

  it("доп. посылки не записались, откат строки не прошёл — в лог, человеку исходная ошибка", async () => {
    single.complaints = null;
    insertError.complaint_parcels = { message: "boom" };
    mutated.complaints = [];
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(addComplaint({ ...input, extraParcels: ["555"] })).rejects.toThrow("boom");
    expect(calls.some((c) => c.table === "complaints" && c.op === "delete")).toBe(true);
    expect(log.mock.calls.some((a) => String(a[0]).includes("rollback"))).toBe(true);
    log.mockRestore();
  });

  it("доп. посылки: без пустых, без дублей и без основной", async () => {
    single.complaints = null;
    await addComplaint({ ...input, extraParcels: ["12345678901", " ", "2222 2222 2222", "222222222222", "333"] });
    const parcels = inserted("complaint_parcels")[0] as unknown as Array<Record<string, unknown>>;
    expect(parcels.map((p) => p.parcel_number)).toEqual(["222222222222", "333"]);
    expect(parcels.every((p) => p.complaint_id === "new" && p.organization_id === ORG)).toBe(true);
  });
});

describe("правка жалобы", () => {
  it("чужая или удалённая жалоба — complaint_not_found, запись не идёт", async () => {
    single.complaints = null;
    await expect(updateComplaint({ id: "c1", description: "x" })).rejects.toMatchObject({ digest: "complaint_not_found" });
    expect(calls.some((c) => c.op === "update")).toBe(false);
  });

  it("ноль изменённых строк — complaint_not_found, а не молчаливое «сохранено»", async () => {
    mutated.complaints = [];
    await expect(updateComplaint({ id: "c1", description: "x" })).rejects.toMatchObject({ digest: "complaint_not_found" });
  });

  it("пустой номер посылки — parcel_required", async () => {
    await expect(updateComplaint({ id: "c1", parcelNumber: "" })).rejects.toMatchObject({ digest: "parcel_required" });
  });

  it("смена водителя — журнал complaint_driver_changed {from,to,source}", async () => {
    await updateComplaint({ id: "c1", driverId: "e2", driverSource: "manual" });
    expect(updated("complaints")[0]).toMatchObject({ driver_id: "e2", driver_source: "manual" });
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      organizationId: ORG,
      entityType: "complaint",
      entityId: "c1",
      action: "complaint_driver_changed",
      payload: { from: "e1", to: "e2", source: "manual" },
    });
  });

  it("смена водителя без источника — источник «manual», он же в журнале", async () => {
    await updateComplaint({ id: "c1", driverId: "e2" });
    expect(updated("complaints")[0]).toMatchObject({ driver_id: "e2", driver_source: "manual" });
    expect(audit[0]).toMatchObject({ payload: { from: "e1", to: "e2", source: "manual" } });
  });

  it("гонка за задачу при правке (23505) — complaint_task_exists:<id> соседа", async () => {
    updateError.complaints = { message: "duplicate key value violates unique constraint \"complaints_org_task_key\"", code: "23505" };
    let n = 0;
    Object.defineProperty(single, "complaints", {
      configurable: true,
      // 1 — текущая строка, 2 — предпроверка (пусто), 3 — повторный поиск после 23505
      get: () => [{ ...COMPLAINT_ROW }, null, { id: "c8", status: "open" }][n++] ?? null,
    });
    await expect(updateComplaint({ id: "c1", clientTaskNo: "TSK 2" })).rejects.toMatchObject({
      digest: "complaint_task_exists:c8",
    });
    expect(audit).toEqual([]);
  });

  it("тот же водитель — без записи в журнал", async () => {
    await updateComplaint({ id: "c1", driverId: "e1" });
    expect(audit).toEqual([]);
  });

  it("водитель не этой компании (триггер базы) — driver_not_found", async () => {
    updateError.complaints = { message: "complaint_driver_foreign", code: "42501" };
    await expect(updateComplaint({ id: "c1", driverId: "e-foreign" })).rejects.toMatchObject({ digest: "driver_not_found" });
    expect(audit).toEqual([]);
  });

  it("смена типа пересчитывает срок, если он не с бумаги", async () => {
    await updateComplaint({ id: "c1", kind: "information" });
    expect(updated("complaints")[0]).toMatchObject({ kind: "information", due_at: null, due_from_document: false });
  });

  it("срок из «Вернуть в работу» не откатывается при обычной правке (форма шлёт documentDueAt: null)", async () => {
    single.complaints = { ...COMPLAINT_ROW, due_at: "2026-11-30T22:59:59.000Z", due_from_document: false };
    await updateComplaint({ id: "c1", description: "nachgetragen", documentDueAt: null });
    expect(updated("complaints")[0]).not.toHaveProperty("due_at");
    expect(updated("complaints")[0]).not.toHaveProperty("due_from_document");
  });

  it("старая запись без срока (due_legacy) срок сама не получает — ни при правке, ни при смене типа", async () => {
    single.complaints = { ...COMPLAINT_ROW, due_at: null, due_legacy: true };
    await updateComplaint({ id: "c1", description: "x", documentDueAt: null });
    await updateComplaint({ id: "c1", kind: "damage", occurredOn: "2026-10-12" });
    for (const row of updated("complaints")) expect(row).not.toHaveProperty("due_at");
  });

  it("старой записи вписали Fälligkeit — срок с бумаги, пометка «старая» снята", async () => {
    single.complaints = { ...COMPLAINT_ROW, due_at: null, due_legacy: true };
    await updateComplaint({ id: "c1", documentDueAt: "2026-10-20T12:00:00Z" });
    expect(updated("complaints")[0]).toMatchObject({
      due_at: "2026-10-20T12:00:00.000Z",
      due_from_document: true,
      due_legacy: false,
    });
  });

  it("срок с бумаги убрали — считается заново от даты поступления", async () => {
    single.complaints = { ...COMPLAINT_ROW, due_at: "2026-10-20T10:00:00.000Z", due_from_document: true };
    await updateComplaint({ id: "c1", documentDueAt: null });
    expect(updated("complaints")[0]).toMatchObject({
      due_at: endOfDayIn("2026-10-14", "Europe/Berlin").toISOString(),
      due_from_document: false,
    });
  });

  it("срока нет у новой записи (записана в обход формы) — сохранение формой его считает (Н5)", async () => {
    single.complaints = { ...COMPLAINT_ROW, due_at: null };
    await updateComplaint({ id: "c1", description: "x" });
    expect(updated("complaints")[0]).toMatchObject({ due_at: endOfDayIn("2026-10-14", "Europe/Berlin").toISOString() });
  });

  it("срок с бумаги при смене даты поступления не трогается", async () => {
    single.complaints = { ...COMPLAINT_ROW, due_from_document: true };
    await updateComplaint({ id: "c1", occurredOn: "2026-10-12" });
    expect(updated("complaints")[0]).not.toHaveProperty("due_at");
  });

  it("задача GLS уже у другой жалобы — complaint_task_exists:<id>", async () => {
    let n = 0;
    Object.defineProperty(single, "complaints", {
      configurable: true,
      get: () => (n++ === 0 ? { ...COMPLAINT_ROW } : { id: "c9", status: "open" }),
    });
    await expect(updateComplaint({ id: "c1", clientTaskNo: "TSK 1" })).rejects.toMatchObject({
      digest: "complaint_task_exists:c9",
    });
    expect(calls.some((c) => c.op === "update")).toBe(false);
  });

  it("доп. посылки заменяются: удаление с проверкой числа строк, затем вставка", async () => {
    rows.complaint_parcels = [{ id: "p1" }, { id: "p2" }];
    mutated.complaint_parcels = [{ id: "p1" }, { id: "p2" }];
    await updateComplaint({ id: "c1", extraParcels: ["555"] });
    const order = calls.filter((c) => c.table === "complaint_parcels").map((c) => c.op);
    expect(order).toEqual(["select", "delete", "insert"]);
  });

  it("удаление доп. посылок отказано политикой — delete_denied, новых не пишем", async () => {
    rows.complaint_parcels = [{ id: "p1" }, { id: "p2" }];
    mutated.complaint_parcels = [{ id: "p1" }];
    await expect(updateComplaint({ id: "c1", extraParcels: ["555"] })).rejects.toMatchObject({ digest: "delete_denied" });
    expect(inserted("complaint_parcels")).toEqual([]);
  });
});

describe("статусы", () => {
  it("закрыть уже закрытую — complaint_bad_transition, без записи", async () => {
    single.complaints = { ...COMPLAINT_ROW, status: "resolved" };
    await expect(closeComplaint("c1", "signature")).rejects.toMatchObject({ digest: "complaint_bad_transition" });
    await expect(markAnswered("c1")).rejects.toMatchObject({ digest: "complaint_bad_transition" });
    expect(calls.some((c) => c.op === "update")).toBe(false);
    expect(audit).toEqual([]);
  });

  it("вернуть в работу открытую — complaint_bad_transition", async () => {
    await expect(reopenComplaint("c1", {})).rejects.toMatchObject({ digest: "complaint_bad_transition" });
  });

  it("неизвестный итог — complaint_bad_transition", async () => {
    await expect(closeComplaint("c1", "maybe" as "lost")).rejects.toMatchObject({ digest: "complaint_bad_transition" });
  });

  it("«Ответ дан» — waiting_client, журнал, комментарий с файлом в ленту", async () => {
    await markAnswered("c1", "an GLS geschickt", [OWN]);
    expect(updated("complaints")[0]).toMatchObject({ status: "waiting_client", resolution: "answered" });
    expect(audit[0]).toMatchObject({
      action: "complaint_status_changed",
      payload: { from: "open", to: "waiting_client", resolution: "answered" },
    });
    expect(inserted("complaint_comments")[0]).toMatchObject({
      organization_id: ORG,
      complaint_id: "c1",
      body: "an GLS geschickt",
      file_paths: [OWN],
    });
  });

  it("«Ответ дан» без комментария — в ленту ничего", async () => {
    await markAnswered("c1");
    expect(inserted("complaint_comments")).toEqual([]);
  });

  it("чужой путь файла — invalid_photo_path до смены статуса", async () => {
    await expect(markAnswered("c1", "x", [FOREIGN])).rejects.toMatchObject({ digest: "invalid_photo_path" });
    expect(calls.some((c) => c.op === "update")).toBe(false);
  });

  it("закрыть с потерей — lost, closed_at", async () => {
    await closeComplaint("c1", "lost");
    const [row] = updated("complaints");
    expect(row).toMatchObject({ status: "lost", resolution: "lost" });
    expect(typeof row.closed_at).toBe("string");
    expect(audit[0]).toMatchObject({ payload: { from: "open", to: "lost", resolution: "lost" } });
  });

  it("гонка: статус сменили в соседней вкладке (ноль строк) — complaint_bad_transition", async () => {
    mutated.complaints = [];
    await expect(closeComplaint("c1", "signature")).rejects.toMatchObject({ digest: "complaint_bad_transition" });
    expect(audit).toEqual([]);
  });

  it("вернуть в работу — open, новый срок, итог и дата закрытия сброшены", async () => {
    single.complaints = { ...COMPLAINT_ROW, status: "resolved", due_legacy: true };
    await reopenComplaint("c1", { dueOn: "2026-10-20" });
    expect(updated("complaints")[0]).toMatchObject({
      status: "open",
      resolution: null,
      closed_at: null,
      due_at: endOfDayIn("2026-10-20", "Europe/Berlin").toISOString(),
      due_from_document: false,
      due_legacy: false,
    });
  });

  it("вернуть в работу со сроком с бумаги — due_from_document", async () => {
    single.complaints = { ...COMPLAINT_ROW, status: "waiting_client" };
    await reopenComplaint("c1", { documentDueAt: "2026-10-21T10:00:00Z" });
    expect(updated("complaints")[0]).toMatchObject({ due_at: "2026-10-21T10:00:00.000Z", due_from_document: true });
    await expect(reopenComplaint("c1", { dueOn: "bald" })).rejects.toMatchObject({ digest: "invalid_date" });
  });
});

describe("лента", () => {
  it("пустой комментарий без файлов не пишется", async () => {
    await expect(addComplaintComment("c1", "  ", [])).rejects.toMatchObject({ digest: "comment_empty" });
    expect(calls.some((c) => c.op === "insert")).toBe(false);
  });

  it("комментарий к чужой жалобе — complaint_not_found", async () => {
    single.complaints = null;
    await expect(addComplaintComment("c1", "x", [])).rejects.toMatchObject({ digest: "complaint_not_found" });
    expect(calls.some((c) => c.op === "insert")).toBe(false);
  });

  it("отменить чужой комментарий не-админом — comment_cancel_denied, служебный ключ не трогаем", async () => {
    single.complaint_comments = { ...(single.complaint_comments as object), author_id: "u-other" };
    await expect(cancelComplaintComment("m1")).rejects.toMatchObject({ digest: "comment_cancel_denied" });
    expect(calls.some((c) => c.client === "admin")).toBe(false);
    expect(removed).toEqual([]);
  });

  it("уже отменённый — comment_cancel_denied", async () => {
    single.complaint_comments = { ...(single.complaint_comments as object), removed_at: "2026-10-10T00:00:00Z" };
    await expect(cancelComplaintComment("m1")).rejects.toMatchObject({ digest: "comment_cancel_denied" });
  });

  it("автор отменяет: служебным ключом, файлы компании удаляются, журнал", async () => {
    await cancelComplaintComment("m1");
    const upd = calls.find((c) => c.table === "complaint_comments" && c.op === "update")!;
    expect(upd.client).toBe("admin");
    expect(upd.payload).toMatchObject({ removed_by: "u1", body: "", file_paths: [] });
    expect(upd.filters).toContain(`is:removed_at=null`);
    expect(removed).toEqual([[OWN, SIBLING_FILE]]);
    expect(audit[0]).toMatchObject({
      entityType: "complaint",
      entityId: "c1",
      action: "complaint_comment_removed",
      payload: { comment_id: "m1", files: 2 },
    });
  });

  it("путь в комментарии, на который ссылается другая жалоба, — файл не удаляется (п. 12)", async () => {
    refRows.complaints = [{ source_photo_paths: [OWN] }];
    await cancelComplaintComment("m1");
    expect(removed).toEqual([[SIBLING_FILE]]);
  });

  it("проверка ссылок упала — не удаляем ничего", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    refRows = new Proxy({}, { get: () => { throw new Error("db down"); } });
    await cancelComplaintComment("m1");
    expect(removed).toEqual([]);
    log.mockRestore();
  });

  it("бакет упал исключением — отмена всё равно успешна и в журнале", async () => {
    removeThrows = true;
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(cancelComplaintComment("m1")).resolves.toBeUndefined();
    expect(audit[0]).toMatchObject({ action: "complaint_comment_removed" });
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it("журнал отмены пишется до уборки файлов", async () => {
    await cancelComplaintComment("m1");
    const order = calls.map((c) => `${c.client}:${c.table}:${c.op}`);
    expect(order.indexOf("user:audit_log:insert")).toBeLessThan(order.indexOf("admin:storage:remove"));
  });

  it("админ отменяет чужой комментарий", async () => {
    admin = true;
    single.complaint_comments = { ...(single.complaint_comments as object), author_id: null };
    await cancelComplaintComment("m1");
    expect(audit[0]).toMatchObject({ action: "complaint_comment_removed" });
  });

  it("отмена не прошла (ноль строк) — comment_cancel_denied, файлы целы", async () => {
    mutated.complaint_comments = [];
    await expect(cancelComplaintComment("m1")).rejects.toMatchObject({ digest: "comment_cancel_denied" });
    expect(removed).toEqual([]);
    expect(audit).toEqual([]);
  });
});

describe("удаление жалобы", () => {
  it("отказ политики (ноль строк) — delete_denied; ни журнала, ни уборки файлов", async () => {
    mutated.complaints = [];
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

  it("читает файлы ленты до удаления, журнал после, уборка служебным ключом — только пути компании", async () => {
    rows.complaint_comments = [{ file_paths: [`${ORG}/complaints/c.pdf`, FOREIGN] }, { file_paths: [] }];
    await deleteComplaint("c1");
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({
      organizationId: ORG,
      actorId: "u1",
      entityType: "complaint",
      entityId: "c1",
      action: "complaint_deleted",
    });
    expect(audit[0].payload).toMatchObject({ parcel_number: "P1", photos: 2, files: 1 });
    expect(removed).toEqual([[OWN, SIBLING_FILE, `${ORG}/complaints/c.pdf`]]);
    const order = calls.map((c) => `${c.client}:${c.table}:${c.op}`);
    const readComments = order.indexOf("user:complaint_comments:select");
    const del = order.indexOf("user:complaints:delete");
    const rm = order.indexOf("admin:storage:remove");
    expect(readComments).toBeGreaterThanOrEqual(0);
    expect(del).toBeGreaterThan(readComments);
    expect(order.indexOf("user:audit_log:insert")).toBeGreaterThan(del);
    expect(rm).toBeGreaterThan(order.indexOf("user:audit_log:insert"));
  });
});

describe("дубли, водитель и срок для формы", () => {
  it("та же задача и та же посылка с той же причиной", async () => {
    single.complaints = { id: "c9", status: "waiting_client" };
    // основная посылка совпала у c3; доп. посылка — у c4, причину сверяем вторым запросом
    rows.complaints = (f) => (f.some((x) => x.startsWith("in:id=")) ? [{ id: "c4" }] : [{ id: "c3" }]);
    rows.complaint_parcels = [{ complaint_id: "c4" }];
    const dup = await findComplaintDuplicates({
      clientTaskNo: "tsk de2000 0204344",
      parcelNumbers: ["123456789012"],
      carrierReason: "Paket an falscher Adresse zugestellt",
    });
    expect(dup.byTask).toEqual({ id: "c9", status: "waiting_client" });
    expect(dup.byParcel.map((d) => d.id).sort()).toEqual(["c3", "c4"]);
    const taskQuery = calls.find((c) => c.table === "complaints" && c.filters.some((f) => f.startsWith("eq:client_task_key")))!;
    expect(taskQuery.filters).toContain(`eq:client_task_key="TSKDE20000204344"`);
    expect(calls.find((c) => c.table === "complaint_parcels")!.filters).toContain(`in:parcel_base=["12345678901"]`);
  });

  it("без номеров — без запросов", async () => {
    const dup = await findComplaintDuplicates({ parcelNumbers: [" "] });
    expect(dup).toEqual({ byParcel: [] });
    expect(calls.filter((c) => c.table === "complaints" || c.table === "complaint_parcels")).toEqual([]);
  });

  it("срок до сохранения и признак «земля не задана»", async () => {
    await expect(previewDueAt({ occurredOn: "2026-10-09", kind: "damage" })).resolves.toEqual({
      dueAt: endOfDayIn("2026-10-14", "Europe/Berlin").toISOString(),
      stateMissing: true,
    });
  });

  it("водитель для формы — через функции базы", async () => {
    await previewDriver({ receivedOn: "2026-10-09", tourNumbers: ["6402"] });
    expect(calls.some((c) => c.table === "rpc:complaint_driver_evidence")).toBe(true);
  });
});

describe("новые коды отказов переводятся, а не становятся «Ошибка»", () => {
  it("каждый код ядра GLS есть в словаре всех локалей; id задачи в текст не попадает", async () => {
    const { translateActionError } = await import("@/lib/i18n/action-errors");
    const { messages } = await import("@/lib/i18n/messages");
    for (const dict of Object.values(messages)) {
      for (const code of [
        "parcel_required",
        "complaint_task_exists:9f1c-uuid",
        "complaint_bad_transition",
        "comment_cancel_denied",
        "comment_empty",
        "invalid_date",
      ]) {
        const text = translateActionError(dict, code);
        expect(text, code).toBeTruthy();
        expect(text).not.toContain("9f1c-uuid");
      }
    }
  });
});
