// Запись печати пересчёта (фикс-раунд Task 8): сбой скачивания файла подписи
// не вмораживается в печать как `missing`, а вторая печать не встаёт.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Result = { data: unknown; error: { message: string; code?: string } | null };

const state: {
  download: Result;
  list: Result;
  insert: Result;
  sealedRows: { sha256: string }[];
  inserts: unknown[];
} = { download: { data: null, error: null }, list: { data: [], error: null }, insert: { data: null, error: null }, sealedRows: [], inserts: [] };

// Депо: старый пересчёт (company_wide = false) лежит на своей локации.
const ORG = "o1-depot";
const COUNT = "c1";
const PATH = `${ORG}/inventur/${COUNT}/leader-1-abc.png`;

function rows(table: string): Result {
  switch (table) {
    case "inventory_counts":
      return {
        data: {
          id: COUNT, organization_id: ORG, count_no: 1, title: "I", method: "stichtag", reference_date: "2026-12-31",
          place_ids: null, blind_stock: true, instruction: "", snapshot_on: "2026-12-31", started_at: "2026-12-31T08:00:00Z",
          started_by_name: "A", leader_name: "A", closed_at: "2026-12-31T10:00:00Z",
        },
        error: null,
      };
    case "inventory_count_signatures":
      return {
        data: [{ id: "s1", role: "leader", signer_name: "A", signature_path: PATH, signed_at: "2026-12-31T09:00:00Z",
          status: "signed", unable_reason: null, voided_at: null, void_reason: null, created_at: "2026-12-31T09:00:00Z" }],
        error: null,
      };
    case "inventory_count_report_hashes":
      return { data: state.sealedRows, error: null };
    default:
      return { data: [], error: null };
  }
}

function builder(table: string) {
  let result = rows(table);
  const b: Record<string, unknown> = {};
  for (const m of ["select", "order", "range", "limit"]) b[m] = () => b;
  // Строки фикстуры лежат на организации ORG: чтение с другой организацией их не видит
  // (как база) — так тест ловит печать, посчитанную не по организации пересчёта.
  b.eq = (col: string, v: unknown) => {
    if (col === "organization_id" && v !== ORG && !b.inserted) result = { data: Array.isArray(result.data) ? [] : null, error: null };
    return b;
  };
  b.maybeSingle = () => b;
  b.insert = (row: unknown) => {
    b.inserted = true;
    state.inserts.push(row);
    result = state.insert;
    return b;
  };
  b.then = (ok: (r: Result) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve(result).then(ok, bad);
  return b;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (t: string) => builder(t),
    storage: {
      from: () => ({
        download: async () => state.download,
        list: async () => state.list,
      }),
    },
  }),
}));

const { computeInventorySeal, recordInventorySeal } = await import("./seal-server");

beforeEach(() => {
  state.download = { data: new Blob([new Uint8Array([1, 2, 3])]), error: null };
  state.list = { data: [], error: null };
  state.insert = { data: null, error: null };
  state.sealedRows = [];
  state.inserts = [];
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("recordInventorySeal", () => {
  it("файл прочитан — печать записана", async () => {
    const hash = await recordInventorySeal(ORG, COUNT, "u1");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(state.inserts).toHaveLength(1);
  });

  it("сбой скачивания, а файл в хранилище есть — печать отложена, ничего не записано", async () => {
    state.download = { data: null, error: { message: "timeout" } };
    state.list = { data: [{ name: "leader-1-abc.png" }], error: null };
    expect(await recordInventorySeal(ORG, COUNT, "u1")).toBeNull();
    expect(state.inserts).toHaveLength(0);
  });

  it("сбой скачивания и сбой списка — тоже отложена", async () => {
    state.download = { data: null, error: { message: "timeout" } };
    state.list = { data: null, error: { message: "timeout" } };
    expect(await recordInventorySeal(ORG, COUNT, "u1")).toBeNull();
    expect(state.inserts).toHaveLength(0);
  });

  it("файла подтверждённо нет — печать с меткой `missing` записывается", async () => {
    state.download = { data: null, error: { message: "Object not found" } };
    state.list = { data: [{ name: "other.png" }], error: null };
    expect(await recordInventorySeal(ORG, COUNT, "u1")).toMatch(/^[0-9a-f]{64}$/);
    expect(state.inserts).toHaveLength(1);
  });

  it("вторая печать упирается в индекс (23505) — ответ «уже стоит» с прежней печатью", async () => {
    state.insert = { data: null, error: { message: "duplicate key", code: "23505" } };
    state.sealedRows = [{ sha256: "f".repeat(64) }];
    expect(await recordInventorySeal(ORG, COUNT, "u1")).toBe("f".repeat(64));
  });
});

describe("computeInventorySeal — старый пересчёт локации", () => {
  // Пересчёт до 240 лежит на депо (ORG здесь — id депо): печать по-прежнему считается по
  // его организации и даёт тот же хэш, что записан при закрытии. Число ниже посчитано
  // нынешним кодом (`seal-server.ts` в Task 7 не менялся) по этой фикстуре с id депо как
  // организацией пересчёта; тест держит его неизменным — печать часть протокола для
  // налоговой (HGB 10 лет), и смена алгоритма сломала бы сверку уже выданных протоколов.
  const STORED = "0378a8653573d4c4e779c730214e4b00932e213b720fab9dbbe8b85b3290ad77";

  it("old count seal unchanged", async () => {
    expect(await computeInventorySeal(ORG, COUNT)).toBe(STORED);
  });

  it("печать по чужой организации (голова вместо депо) — пересчёт не найден", async () => {
    expect(await computeInventorySeal("head-org", COUNT)).toBeNull();
  });
});
