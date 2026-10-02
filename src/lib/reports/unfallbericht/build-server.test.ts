// Водитель в Unfallbericht после переезда машины (стыки 26.09).
//
// Машина с ДТП переезжает в другое депо вместе с карточкой (185,
// move_vehicle_to_location), а водитель остаётся в своей организации. Пока
// бланк читал водителя по одной текущей организации, поле «Fahrer» после
// переезда выходило пустым — без ошибки, бланк уходил страховой так. Здесь
// сборка идёт на заглушках базы и рендера и проверяет, что водитель ищется по
// локациям компании.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Filter = { op: string; col: string; val: unknown };
type Query = { table: string; filters: Filter[] };

/** Водитель лежит в старом депо — не в организации сессии. */
const DRIVER = { id: "emp-1", full_name: "Ion Popescu", organization_id: "org-depot-a" };
const COMPANY_ORG_IDS = ["org-depot-b", "org-company", "org-depot-a"];

const queries: Query[] = [];
let rendered: { a: { driverName: string }; noPhotosReason: string | null; photos: unknown[] } | null = null;
/** Снимки ДТП и отметка «Фото нет» (185) — меняются по тестам. */
let photoRows: unknown[] = [];
let noPhotos: { at: string | null; reason: string | null } = { at: null, reason: null };

function matches(row: Record<string, unknown>, filters: Filter[]): boolean {
  return filters.every((f) => {
    if (!(f.col in row)) return true;
    if (f.op === "eq") return row[f.col] === f.val;
    if (f.op === "in") return (f.val as unknown[]).includes(row[f.col]);
    return true;
  });
}

function answer(q: Query, single: boolean) {
  switch (q.table) {
    case "accidents":
      return {
        data: {
          id: "acc-1", vehicle_id: "veh-1", driver_id: DRIVER.id, occurred_at: "2026-09-20T08:00:00Z",
          location_text: "Berlin", lat: null, lng: null, description: "", fault: null, witnesses: [],
          police_called: false, police_case_number: null, note: null, deductible: null, policy_id: null,
          other_name: "", other_address: "", other_make: "", other_plate: "", other_insurer: "",
          other_policy_number: "", voided_at: null, no_own_damage_at: "2026-09-20T09:00:00Z",
          no_photos_at: noPhotos.at, no_photos_reason: noPhotos.reason,
        },
        error: null,
      };
    case "accident_signatures":
      return { data: [{ role: "driver", signature_path: "org-depot-a/sig.png", signer_name: "Ion", signed_at: "2026-09-20T09:00:00Z" }], error: null };
    case "accident_photos":
      return { data: photoRows, error: null };
    case "accident_damage_inspections":
      return { data: [], error: null, count: 0 };
    case "vehicles":
      return { data: { id: "veh-1", plate_number: "B-KEP 1", make: "VW", model: "Crafter" }, error: null };
    case "employees": {
      const hit = matches(DRIVER, q.filters) ? { id: DRIVER.id, full_name: DRIVER.full_name } : null;
      return { data: single ? hit : hit ? [hit] : [], error: null };
    }
    default:
      return { data: single ? null : [], error: null };
  }
}

/** Цепочка PostgREST: копит фильтры, отвечает на await или maybeSingle(). */
function client() {
  const from = (table: string) => {
    const q: Query = { table, filters: [] };
    queries.push(q);
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "order", "range", "or"]) chain[m] = () => chain;
    chain.eq = (col: string, val: unknown) => (q.filters.push({ op: "eq", col, val }), chain);
    chain.in = (col: string, val: unknown) => (q.filters.push({ op: "in", col, val }), chain);
    chain.maybeSingle = async () => answer(q, true);
    chain.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) =>
      Promise.resolve(answer(q, false)).then(res, rej);
    return chain;
  };
  const storage = {
    from: () => ({
      download: async () => ({ data: new Blob([new Uint8Array([1])]), error: null }),
      upload: async () => ({ error: null }),
    }),
  };
  return { from, storage };
}

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => client() }));
vi.mock("@/lib/incidents/lookup-server", () => ({
  incidentsCompanyOrgIds: async () => COMPANY_ORG_IDS,
  incidentsOpenMarkIds: async () => [],
  incidentsPolicies: async () => [],
}));
vi.mock("@/lib/reports/render/fonts", () => ({ prepareReportFonts: async () => {} }));
vi.mock("@/lib/reports/image-prep", () => ({
  downscalePhoto: async () => ({ data: Buffer.from([1]) }),
  isCompanyStoragePath: () => true,
  signaturePng: async () => Buffer.from([1]),
  svgToPng: async () => Buffer.from([1]),
  takePhotosWithinBudget: async <T,>(items: T[], _c: number, _b: number, fn: (x: T) => Promise<unknown>) => ({
    taken: await Promise.all(items.map(async (item) => ({ item, image: await fn(item) }))),
  }),
}));
vi.mock("./document", () => ({ UnfallberichtPdf: () => null }));
vi.mock("@react-pdf/renderer", () => ({
  renderToBuffer: async (el: { props: { data: typeof rendered } }) => {
    rendered = el.props.data;
    return Buffer.from("pdf");
  },
}));

const { buildUnfallberichtFile } = await import("./build-server");

const SESSION = {
  organization: { id: "org-depot-b", name: "KEP Nord", timezone: "Europe/Berlin" },
} as unknown as Parameters<typeof buildUnfallberichtFile>[0];

const ONE_PHOTO = { id: "ph-1", file_path: "x", kind: null, taken_at: null, created_at: "2026-09-20T08:10:00Z" };

beforeEach(() => {
  queries.length = 0;
  rendered = null;
  photoRows = [ONE_PHOTO];
  noPhotos = { at: null, reason: null };
});

describe("Unfallbericht: водитель после переезда машины", () => {
  it("находит водителя в старом депо — поле «Fahrer» не пустое", async () => {
    await buildUnfallberichtFile(SESSION, "acc-1", new Date("2026-09-26T10:00:00Z"));
    expect(rendered?.a.driverName).toBe("Ion Popescu");
  });

  it("ищет водителя по локациям компании, а не по одной организации сессии", async () => {
    await buildUnfallberichtFile(SESSION, "acc-1", new Date("2026-09-26T10:00:00Z"));
    const q = queries.find((x) => x.table === "employees")!;
    expect(q.filters).toContainEqual({ op: "in", col: "organization_id", val: COMPANY_ORG_IDS });
    expect(q.filters.some((f) => f.op === "eq" && f.col === "organization_id")).toBe(false);
  });
});

// Отметка «Фото нет» (решение владельца 26.09): бланк собирается без снимков,
// а приложение говорит страховой словами, почему их нет.
describe("Unfallbericht: отметка «Фото нет»", () => {
  it("снимков нет, отметка есть — бланк собирается, причина уходит в приложение", async () => {
    photoRows = [];
    noPhotos = { at: "2026-09-26T09:00:00Z", reason: "Unfallgegner geflüchtet" };
    await buildUnfallberichtFile(SESSION, "acc-1", new Date("2026-09-26T10:00:00Z"));
    expect(rendered?.photos).toEqual([]);
    expect(rendered?.noPhotosReason).toBe("Unfallgegner geflüchtet");
  });

  it("снимков нет и отметки нет — отказ accNeedPhotoStep, рендера нет", async () => {
    photoRows = [];
    await expect(
      buildUnfallberichtFile(SESSION, "acc-1", new Date("2026-09-26T10:00:00Z")),
    ).rejects.toMatchObject({ digest: "accNeedPhotoStep" });
    expect(rendered).toBeNull();
  });

  it("снимок прислали после отметки — причина в приложение не идёт", async () => {
    noPhotos = { at: "2026-09-26T09:00:00Z", reason: "Handy kaputt" };
    await buildUnfallberichtFile(SESSION, "acc-1", new Date("2026-09-26T10:00:00Z"));
    expect(rendered?.noPhotosReason).toBeNull();
  });
});
