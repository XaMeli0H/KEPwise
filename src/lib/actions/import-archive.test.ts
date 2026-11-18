// Откат загрузки «Инвентаря» после перехода на инвентарь фирмы (спек 2026-10-08, § 7):
// загрузка лежит на активной локации загружающего (там `import_runs` и снимки), а вещи
// и места — на головной организации. В том числе загрузки, сделанные ДО 240 в депо:
// миграция перенесла их вещи и места на голову с теми же id.
import { beforeEach, describe, expect, it, vi } from "vitest";

const HEAD = "11111111-1111-4111-8111-111111111111";
const DEPOT = "22222222-2222-4222-8222-222222222222";
const RUN = "33333333-3333-4333-8333-333333333333";
const ITEM_NEW = "44444444-4444-4444-8444-444444444444";
const ITEM_OLD = "55555555-5555-4555-8555-555555555555";
const ROOM = "66666666-6666-4666-8666-666666666666";

type Row = Record<string, unknown>;
let tables: Record<string, Row[]> = {};
/** Строки, которые человек НЕ видит (RLS): в выборках и правках пользователя их нет. */
let hiddenIds = new Set<string>();
/** Удаление, отказанное политикой молча (ноль строк, без ошибки). */
let deleteRefused = new Set<string>();
const rpcs: { fn: string; args: Row }[] = [];
/** Ответ import_run_hidden_snapshots: снимки живых вещей и мест, скрытые от человека (243, R16). */
let hiddenSnapshots: number | null = 0;
/** import_run_hidden_snapshots отвечает ошибкой (сбой запроса). */
let rpcError = false;
/** Подписка позволяет писать (canWrite). */
let writable = true;
/** import_rollback_fines отвечает ошибкой. */
let finesRpcError = false;
const writes: { table: string; op: string; filters: [string, unknown][] }[] = [];

function builder(table: string, opts: { admin: boolean }) {
  const filters: [string, string, unknown][] = [];
  let op: "select" | "update" | "delete" = "select";
  let patch: Row = {};
  let single = false;
  const match = (r: Row) =>
    (opts.admin || !hiddenIds.has(String(r.id))) &&
    filters.every(([kind, c, v]) =>
      kind === "eq" ? r[c] === v : kind === "in" ? (v as unknown[]).includes(r[c]) : (r[c] ?? null) === v,
    );
  const run = () => {
    const rows = (tables[table] ?? []).filter(match);
    if (op === "update") {
      writes.push({ table, op, filters: filters.map(([, c, v]) => [c, v]) });
      for (const r of rows) Object.assign(r, patch);
      return { data: rows.map((r) => ({ id: r.id })), error: null };
    }
    if (op === "delete") {
      writes.push({ table, op, filters: filters.map(([, c, v]) => [c, v]) });
      const gone = rows.filter((r) => !deleteRefused.has(String(r.id)));
      tables[table] = (tables[table] ?? []).filter((r) => !gone.includes(r));
      return { data: gone.map((r) => ({ id: r.id })), error: null };
    }
    return { data: single ? (rows[0] ?? null) : rows, error: null };
  };
  const b: Record<string, unknown> = {};
  const chain = (name: string, fn?: (...a: unknown[]) => void) => {
    b[name] = (...a: unknown[]) => {
      fn?.(...a);
      return b;
    };
  };
  chain("select");
  chain("order");
  chain("range");
  chain("limit");
  chain("eq", (c, v) => filters.push(["eq", c as string, v]));
  chain("in", (c, v) => filters.push(["in", c as string, v]));
  chain("is", (c, v) => filters.push(["is", c as string, v]));
  chain("update", (p) => {
    op = "update";
    patch = p as Row;
  });
  chain("delete", () => {
    op = "delete";
  });
  b.maybeSingle = async () => {
    single = true;
    return run();
  };
  b.then = (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
    Promise.resolve(run()).then(resolve, reject);
  return b;
}

function fakeDb(admin = false) {
  return {
    from: (table: string) => builder(table, { admin }),
    rpc: async (fn: string, args: Row) => {
      rpcs.push({ fn, args });
      if (fn === "claim_import_rollback") return { data: true, error: null };
      if (fn === "import_run_hidden_snapshots") {
        return rpcError ? { data: null, error: { message: "boom" } } : { data: hiddenSnapshots, error: null };
      }
      if (fn === "import_rollback_fines") {
        return finesRpcError
          ? { data: null, error: { message: "boom" } }
          : { data: [{ deleted: 2, voided: 1 }], error: null };
      }
      if (fn === "inventory_delete_item") {
        tables.inventory_items = tables.inventory_items.filter((r) => r.id !== args.p_item);
        return { data: null, error: null };
      }
      return { data: null, error: null };
    },
  };
}

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => fakeDb(true) }));
vi.mock("@/lib/storage/client", () => ({ getSignedUrl: async () => "" }));
const audits = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock("@/lib/audit/log", () => ({
  recordAuditEvent: async (e: Record<string, unknown>) => {
    audits.push(e);
  },
}));
vi.mock("@/lib/personnel/release-server", () => ({ releaseEmployeeHoldings: async () => ({ failed: [] }) }));
vi.mock("@/lib/fleet/assignment-server", () => ({ syncVehicleAssignment: async () => false }));
vi.mock("@/lib/cards/journal-date", () => ({ systemHandoverDate: async () => "2026-10-08" }));
vi.mock("@/lib/fuel-audit/recompute-server", () => ({ recomputeQuietly: async () => {} }));
vi.mock("@/lib/fuel-audit/findings-server", () => ({
  recomputeFindingsQuietly: async () => {},
  currentAndPreviousHalves: () => [],
}));
vi.mock("@/lib/fuel-audit/company-check", () => ({ companyCardNumberTaken: async () => false }));
const removed: { itemId: string; sweep: string[] }[] = [];
vi.mock("@/lib/inventory/files-server", () => ({
  removeItemFiles: async (_org: unknown, itemId: string, _paths: unknown, sweep: string[]) => {
    removed.push({ itemId, sweep });
    return { removed: [], error: null };
  },
}));
vi.mock("@/lib/auth/session", () => ({
  // Загружал и откатывает человек в депо: активная организация — депо, фирма — головная.
  getSessionContext: async () => ({
    userId: "u1",
    organization: { id: DEPOT, parent_id: HEAD, timezone: "Europe/Berlin" },
    company: { id: HEAD },
    membership: { module_access: { inventory: "edit" } },
    profile: { locale: "ru" },
  }),
  hasOrgContext: () => true,
  canWrite: () => writable,
  hasModuleEditRight: () => true,
  SubscriptionReadOnlyError: class extends Error {},
  refuseEdit: () => new Error("forbidden"),
}));

const { rollbackImport, previewRollback } = await import("./import-archive");

beforeEach(() => {
  hiddenSnapshots = 0;
  writable = true;
  rpcError = false;
  finesRpcError = false;
  hiddenIds = new Set();
  deleteRefused = new Set();
  rpcs.length = 0;
  writes.length = 0;
  removed.length = 0;
  audits.length = 0;
  const now = new Date().toISOString();
  tables = {
    // Загрузка до 240 — в депо; снимки там же.
    import_runs: [
      { id: RUN, organization_id: DEPOT, sheet: "inventory", created_at: now, finished_at: now, rolled_back_at: null, expires_at: null },
    ],
    import_row_snapshots: [
      { run_id: RUN, table_name: "inventory_places", record_id: ROOM, before: null, seq: 0 },
      { run_id: RUN, table_name: "inventory_items", record_id: ITEM_NEW, before: null, seq: 1 },
      {
        run_id: RUN,
        table_name: "inventory_items",
        record_id: ITEM_OLD,
        // Снимок до 240: организация — депо; её откат не возвращает (ключ, не данные).
        before: { id: ITEM_OLD, organization_id: DEPOT, name: "Monitor", manufacturer: null, place_id: ROOM },
        seq: 2,
      },
    ],
    // 240 перенёс вещи и места на голову с теми же id.
    inventory_items: [
      { id: ITEM_NEW, organization_id: HEAD, name: "Papier", photo_path: null, receipt_path: null, updated_at: now },
      { id: ITEM_OLD, organization_id: HEAD, name: "Monitor 27", manufacturer: "Dell", updated_at: now },
    ],
    inventory_places: [{ id: ROOM, organization_id: HEAD, kind: "room", name: "Keller", updated_at: now }],
  };
});

describe("rollbackImport — «Инвентарь» фирмы", () => {
  it("rollback finds items by company", async () => {
    const res = await rollbackImport(RUN);
    expect(res.errors).toEqual([]);
    expect(res.restored).toBe(1);
    // Описание вещи вернулось, место (не описательная колонка) — нет.
    const old = tables.inventory_items.find((r) => r.id === ITEM_OLD)!;
    expect(old).toMatchObject({ name: "Monitor", manufacturer: null, organization_id: HEAD });
    // Вещь, заведённая загрузкой, удалена функцией; опустевшая комната — тоже.
    expect(rpcs.filter((r) => r.fn === "inventory_delete_item").map((r) => r.args.p_item)).toEqual([ITEM_NEW]);
    expect(tables.inventory_places).toEqual([]);
    expect(res.archived).toBe(2);
    // Все записи по вещам и местам — по организации фирмы, а не загрузки.
    for (const w of writes.filter((x) => x.table.startsWith("inventory_"))) {
      expect(w.filters).toContainEqual(["organization_id", HEAD]);
    }
  });

  it("предпросмотр видит правки вещей фирмы после загрузки", async () => {
    const later = new Date(Date.now() + 60_000).toISOString();
    tables.inventory_items[1].updated_at = later;
    const preview = await previewRollback(RUN);
    expect(preview).toMatchObject({ restore: 1, archive: 2, editedAfter: 1, block: null, editedUnknown: false });
  });

  it("место, которого человек не видит, — отказ «нет прав», а не «уже удалено»", async () => {
    hiddenIds = new Set([ITEM_NEW]);
    const res = await rollbackImport(RUN);
    expect(res.errors).toContain("errNoRightsHere");
    expect(rpcs.some((r) => r.fn === "inventory_delete_item")).toBe(false);
  });

  it("вещь для возврата лежит в месте, которого человек не видит, — «нет прав», а не «удалена»", async () => {
    hiddenIds = new Set([ITEM_OLD]);
    const res = await rollbackImport(RUN);
    expect(res.errors).toContain("errNoRightsHere");
    expect(res.restored).toBe(0);
    expect(tables.inventory_items.find((r) => r.id === ITEM_OLD)).toMatchObject({ name: "Monitor 27" });
  });

  it("вещь для возврата удалили после импорта — «строки нет», а не «нет прав»", async () => {
    tables.inventory_items = tables.inventory_items.filter((r) => r.id !== ITEM_OLD);
    const res = await rollbackImport(RUN);
    expect(res.errors).not.toContain("errNoRightsHere");
    expect(res.errors).toHaveLength(1);
    expect(res.restored).toBe(0);
  });

  it("удаление комнаты молча отказано политикой — откат говорит об этом", async () => {
    deleteRefused = new Set([ROOM]);
    const res = await rollbackImport(RUN);
    expect(res.errors).toContain("errNoRightsHere");
    expect(tables.inventory_places).toHaveLength(1);
  });

  // R16 (243): снимки вещей и мест, которых человек не видит, ему не отдаются вовсе —
  // откат без них молча оставил бы эти строки, а заявка на откат одноразовая.
  it("есть снимки живых записей, скрытые от человека, — предпросмотр со своей причиной", async () => {
    hiddenSnapshots = 2;
    const preview = await previewRollback(RUN);
    expect(preview.block).toBe("hidden_rows");
    expect(rpcs.find((r) => r.fn === "import_run_hidden_snapshots")?.args).toEqual({ p_run: RUN });
  });

  it("подписка «только просмотр» при правах — причина «подписка», а не «нет прав»; откат отказывает до заявки", async () => {
    writable = false;
    expect((await previewRollback(RUN)).block).toBe("subscription_read_only");
    await expect(rollbackImport(RUN)).rejects.toThrow();
    expect(rpcs.some((r) => r.fn === "claim_import_rollback")).toBe(false);
    expect(writes).toEqual([]);
  });

  it("есть скрытые снимки — откат отказывает ДО заявки, ничего не тронуто", async () => {
    hiddenSnapshots = 1;
    await expect(rollbackImport(RUN)).rejects.toThrow("rollback_hidden_rows");
    expect(rpcs.some((r) => r.fn === "claim_import_rollback")).toBe(false);
    expect(writes).toEqual([]);
  });

  it("проверку скрытых снимков не удалось сделать — откат закрыт своей причиной, не «не видишь»", async () => {
    hiddenSnapshots = null;
    rpcError = true;
    const preview = await previewRollback(RUN);
    expect(preview.block).toBe("check_failed");
    await expect(rollbackImport(RUN)).rejects.toThrow("rollback_check_failed");
    expect(rpcs.some((r) => r.fn === "claim_import_rollback")).toBe(false);
    expect(writes).toEqual([]);
  });

  it("комнату уже убрали руками — не ошибка", async () => {
    tables.inventory_places = [];
    const res = await rollbackImport(RUN);
    expect(res.errors).toEqual([]);
  });
});

describe("rollbackImport — статус машины не возвращается (ремонт держит его)", () => {
  const VEH = "77777777-7777-4777-8777-777777777777";
  const snapshotWith = (status: string) => {
    tables.import_row_snapshots = [
      {
        run_id: RUN,
        table_name: "vehicles",
        record_id: VEH,
        before: { id: VEH, organization_id: DEPOT, status, make: "VW", assigned_employee_id: null },
        seq: 0,
      },
    ];
    tables.import_runs[0].sheet = "vehicles";
  };

  it("снимок «На базе», сейчас ремонт держит «Сломана»: статус не пишем, остальное вернулось, отчёт говорит об этом", async () => {
    tables.vehicles = [{ id: VEH, organization_id: DEPOT, status: "out_of_service", make: "Skoda", assigned_employee_id: null }];
    snapshotWith("at_base");
    const res = await rollbackImport(RUN);
    expect(res.errors).toEqual([]);
    expect(res.restored).toBe(1);
    expect(res.statusKept).toBe(1);
    expect(tables.vehicles[0]).toMatchObject({ make: "VW", status: "out_of_service" });
  });

  it("снимок «Сломана» (взят при открытом ремонте), ремонт закрыт — машина НЕ становится «Сломана» без ремонта", async () => {
    tables.vehicles = [{ id: VEH, organization_id: DEPOT, status: "at_base", make: "Skoda", assigned_employee_id: null }];
    snapshotWith("out_of_service");
    const res = await rollbackImport(RUN);
    expect(res.statusKept).toBe(1);
    expect(tables.vehicles[0].status).toBe("at_base");
  });

  it("статус не менялся — в отчёте нуль", async () => {
    tables.vehicles = [{ id: VEH, organization_id: DEPOT, status: "at_base", make: "Skoda", assigned_employee_id: null }];
    snapshotWith("at_base");
    const res = await rollbackImport(RUN);
    expect(res.statusKept).toBe(0);
  });
});

// Финальное ревью 14.10, п. 6: смена водителя тура откатом — в журнал тура. Жалобы верят
// последнему событию assigned/unassigned (258, driver-resolve).
describe("rollbackImport — водитель тура в журнале тура", () => {
  const TOUR = "88888888-8888-4888-8888-888888888888";
  const EMP = "99999999-9999-4999-8999-999999999999";
  const tourEvents = () => audits.filter((a) => a.entityType === "tour");

  it("тур, заведённый загрузкой, гасится — «снято» с прежним водителем", async () => {
    tables.import_runs[0].sheet = "employees";
    tables.import_row_snapshots = [{ run_id: RUN, table_name: "tours", record_id: TOUR, before: null, seq: 0 }];
    tables.tours = [{ id: TOUR, organization_id: DEPOT, tour_number: "6500", is_active: true, assigned_employee_id: EMP }];
    const res = await rollbackImport(RUN);
    expect(res.errors).toEqual([]);
    expect(tables.tours[0]).toMatchObject({ is_active: false, assigned_employee_id: null });
    expect(tourEvents()).toEqual([
      expect.objectContaining({
        entityId: TOUR,
        action: "unassigned",
        payload: { employee_id: null, removed_employee_id: EMP, source: "import_rollback" },
      }),
    ]);
  });

  it("снимок возвращает тур свободным — «снято»; тур уже был свободен — события нет", async () => {
    tables.import_runs[0].sheet = "employees";
    tables.import_row_snapshots = [
      {
        run_id: RUN,
        table_name: "tours",
        record_id: TOUR,
        before: { id: TOUR, organization_id: DEPOT, tour_number: "6500", is_active: true, assigned_employee_id: null },
        seq: 0,
      },
    ];
    tables.tours = [{ id: TOUR, organization_id: DEPOT, tour_number: "6500", is_active: true, assigned_employee_id: EMP }];
    await rollbackImport(RUN);
    expect(tables.tours[0].assigned_employee_id).toBeNull();
    expect(tourEvents()).toEqual([expect.objectContaining({ action: "unassigned", entityId: TOUR })]);
  });
});

// Решение владельца 17.10: машина уходит от водителя только актом возврата — откат
// не уводит в архив человека, за которым закреплена машина, и говорит, сколько таких.
describe("rollbackImport — сотрудник с закреплённой машиной", () => {
  const EMP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const CAR = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const now = () => new Date().toISOString();
  const setup = (carFromImport: boolean) => {
    tables.import_runs[0].sheet = "employees";
    tables.import_row_snapshots = [
      { run_id: RUN, table_name: "employees", record_id: EMP, before: null, seq: 0 },
      ...(carFromImport ? [{ run_id: RUN, table_name: "vehicles", record_id: CAR, before: null, seq: 1 }] : []),
    ];
    tables.employees = [{ id: EMP, organization_id: DEPOT, full_name: "Anna", archived_at: null, updated_at: now() }];
    tables.vehicles = [
      { id: CAR, organization_id: DEPOT, plate_number: "B-KW 1", fleet_number: 1, assigned_employee_id: EMP, is_archived: false, updated_at: now() },
    ];
  };

  it("машина закреплена — человек остаётся в штате, отчёт называет число", async () => {
    setup(false);
    const res = await rollbackImport(RUN);
    expect(res.errors).toEqual([]);
    expect(res.keptWithVehicle).toBe(1);
    expect(res.archived).toBe(0);
    expect(tables.employees[0].archived_at).toBeNull();
    expect(writes.some((w) => w.table === "employees")).toBe(false);
    expect(audits.find((a) => a.entityType === "import_run")?.payload).toMatchObject({ keptWithVehicle: 1 });
  });

  it("машину завела эта же загрузка — она уходит в архив первой, человек тоже", async () => {
    setup(true);
    const res = await rollbackImport(RUN);
    expect(res.errors).toEqual([]);
    expect(res.keptWithVehicle).toBe(0);
    expect(tables.vehicles[0].is_archived).toBe(true);
    expect(tables.employees[0].archived_at).toBeTruthy();
  });
});

// Шов «доступ только через карточку» ↔ «импорт дополняет карточку»: аккаунт выдан после
// импорта — откат карточку не архивирует и вход не трогает.
describe("rollbackImport — сотрудник с аккаунтом", () => {
  const EMP = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const setup = (userId: string | null) => {
    tables.import_runs[0].sheet = "employees";
    tables.import_row_snapshots = [{ run_id: RUN, table_name: "employees", record_id: EMP, before: null, seq: 0 }];
    tables.employees = [
      { id: EMP, organization_id: DEPOT, full_name: "Anna", archived_at: null, user_id: userId, updated_at: new Date().toISOString() },
    ];
    tables.vehicles = [];
  };

  it("есть user_id — не в архив, посчитан в отчёте", async () => {
    setup("u-1");
    const res = await rollbackImport(RUN);
    expect(res.errors).toEqual([]);
    expect(res.keptWithAccount).toBe(1);
    expect(res.archived).toBe(0);
    expect(tables.employees[0].archived_at).toBeNull();
    expect(audits.find((a) => a.entityType === "import_run")?.payload).toMatchObject({ keptWithAccount: 1 });
  });

  it("user_id нет — в архив, как раньше", async () => {
    setup(null);
    const res = await rollbackImport(RUN);
    expect(res.keptWithAccount).toBe(0);
    expect(tables.employees[0].archived_at).toBeTruthy();
  });
});

describe("rollbackImport — «Bußgelder»", () => {
  const FINE_A = "88888888-8888-4888-8888-888888888888";
  const FINE_B = "99999999-9999-4999-8999-999999999999";
  beforeEach(() => {
    tables.import_runs[0].sheet = "fines";
    tables.import_row_snapshots = [
      { run_id: RUN, table_name: "fines", record_id: FINE_A, before: null, seq: 0 },
      { run_id: RUN, table_name: "fines", record_id: FINE_B, before: null, seq: 1 },
    ];
    tables.fines = [
      { id: FINE_A, organization_id: DEPOT, updated_at: new Date().toISOString() },
      { id: FINE_B, organization_id: DEPOT, updated_at: new Date().toISOString() },
    ];
  });

  it("предпросмотр считает строки штрафов в архив", async () => {
    const preview = await previewRollback(RUN);
    expect(preview).toMatchObject({ restore: 0, archive: 2, block: null });
  });

  it("откат зовёт import_rollback_fines один раз, после заявки; числа уходят в результат", async () => {
    const res = await rollbackImport(RUN);
    const calls = rpcs.filter((r) => r.fn === "import_rollback_fines");
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toEqual({ p_run_id: RUN });
    expect(rpcs.findIndex((r) => r.fn === "claim_import_rollback")).toBeLessThan(
      rpcs.findIndex((r) => r.fn === "import_rollback_fines"),
    );
    expect(res).toMatchObject({ finesDeleted: 2, finesVoided: 1, archived: 3, errors: [] });
    // Строки штрафов поимённо откат не трогает.
    expect(writes.filter((w) => w.table === "fines")).toEqual([]);
  });

  it("ошибка базы — в список ошибок объяснённым ключом, не сырым текстом", async () => {
    finesRpcError = true;
    const res = await rollbackImport(RUN);
    expect(res.errors).toHaveLength(1);
    expect(res.errors[0]).not.toContain("boom");
    expect(res.finesDeleted).toBe(0);
  });
});
