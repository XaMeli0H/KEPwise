// Чтение для выгрузок «Инвентаря» (Verzeichnis для Steuerberater и лист наклеек)
// и выдача готового файла. Всё читается ПОЛЬЗОВАТЕЛЬСКИМ клиентом: инвентарь общий на
// фирму (240), строки на головной организации, а что человек видит, решает RLS 240–242
// по местам — какие места видны, те и попадают в файл, а шапка честно называет
// места-локации без доступа. Служебный ключ — только для списка локаций фирмы с
// подписями (`loadPlaceLabels`), журнала выгрузки и Storage.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { OrgSessionContext } from "@/lib/auth/session";
import { REPORT_EXPORTS_BUCKET, removeStaleExports } from "@/lib/reports/export-storage-server";
import { readAll } from "@/lib/supabase/paged";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { storageDownloadName } from "@/lib/export/file-name";
import type { DisposalReason, ItemCategory, ItemKind, ItemStatus, ItemUnit } from "@/types/inventory";
import { countOrgIds } from "./count-query";
import {
  exportGroups,
  lastCountByItem,
  type ExportCount,
  type ExportCountLine,
  type ExportItem,
  type ExportLocation,
} from "./export-rows";
import { inventoryOrgId } from "./org";
import { loadPlaceLabels } from "./query";

/** Срок подписанной ссылки — как у остальных выгрузок: скачать хватает. */
export const EXPORT_URL_SECONDS = 600;

/** Идентификаторов пересчётов в одном `in(...)`: длинный список не влезает в строку запроса. */
const COUNT_CHUNK = 100;

type Db = Awaited<ReturnType<typeof createClient>>;

function must<T extends { error: { message: string } | null }>(what: string, r: T): T {
  if (r.error) throw new Error(`inventory export ${what}: ${r.error.message}`);
  return r;
}

const num = (v: number | string | null | undefined): number | null => (v == null ? null : Number(v));

type ItemRow = {
  id: string;
  inventory_number: string;
  name: string;
  kind: ItemKind;
  category: ItemCategory;
  manufacturer: string | null;
  model: string | null;
  serial_number: string | null;
  place_id: string;
  purchased_on: string | null;
  unit_cost_net: number | string | null;
  supplier: string | null;
  invoice_number: string | null;
  quantity: number | string;
  unit: ItemUnit;
  status: ItemStatus;
  disposed_on: string | null;
  disposal_reason: DisposalReason | null;
  disposal_proceeds_net: number | string | null;
};

const ITEM_COLS =
  "id, inventory_number, name, kind, category, manufacturer, model, serial_number, place_id, " +
  "purchased_on, unit_cost_net, supplier, invoice_number, quantity, unit, status, disposed_on, disposal_reason, " +
  "disposal_proceeds_net";

type CountRow = ExportCount & { blind_stock: boolean };

export interface InventoryExportData {
  items: ExportItem[];
  disposals: ExportItem[];
  /** Группы шапки: места-локации фирмы (с «ohne Zugriff») и общие места. */
  locations: ExportLocation[];
  /** Фирма (головная организация) — её id идёт в журнал выгрузки. */
  companyId: string;
}

/** Живые строки пересчётов по списку id — частями, каждая часть постранично. */
async function readCountLines(supabase: Db, countIds: string[]): Promise<ExportCountLine[]> {
  const out: ExportCountLine[] = [];
  for (let i = 0; i < countIds.length; i += COUNT_CHUNK) {
    const chunk = countIds.slice(i, i + COUNT_CHUNK);
    const res = await readAll<ExportCountLine>((from, to) =>
      supabase
        .from("inventory_count_lines")
        .select("count_id, item_id, place_id")
        .in("count_id", chunk)
        .is("withdrawn_at", null)
        .order("id")
        .range(from, to),
    );
    out.push(...must("count lines", res).data);
  }
  return out;
}

/**
 * Данные Verzeichnis: видимые человеку вещи ФИРМЫ (RLS по местам). Действующие и
 * пропавшие — все; списанные — только внутри Geschäftsjahr (фильтр в базе, чтобы десять
 * лет истории не ехали зря). Пересчёты — новые фирмы (голова) и старые (локации
 * человека): последний пересчёт вещи берётся по их строкам.
 */
export async function loadInventoryExport(session: OrgSessionContext, fiscalYear: number): Promise<InventoryExportData> {
  const supabase = await createClient();
  const companyId = inventoryOrgId(session);

  const [places, active, disposed, counts] = await Promise.all([
    // Видимые места фирмы (и архивные) с полными подписями и ВСЕ локации фирмы. Сбой
    // списка локаций — исключение (шапка не вправе молча сузиться до одной локации).
    loadPlaceLabels(session),
    readAll<ItemRow>((from, to) =>
      supabase
        .from("inventory_items")
        .select(ITEM_COLS)
        .eq("organization_id", companyId)
        .in("status", ["active", "missing"])
        .order("id")
        .range(from, to)
        .overrideTypes<ItemRow[], { merge: false }>(),
    ),
    readAll<ItemRow>((from, to) =>
      supabase
        .from("inventory_items")
        .select(ITEM_COLS)
        .eq("organization_id", companyId)
        .eq("status", "disposed")
        .gte("disposed_on", `${fiscalYear}-01-01`)
        .lte("disposed_on", `${fiscalYear}-12-31`)
        .order("id")
        .range(from, to)
        .overrideTypes<ItemRow[], { merge: false }>(),
    ),
    readAll<CountRow>((from, to) =>
      supabase
        .from("inventory_counts")
        .select("id, organization_id, status, reference_date, closed_at, place_ids, blind_stock")
        .in("organization_id", countOrgIds(session))
        .order("id")
        .range(from, to),
    ),
  ]);
  must("items", active);
  must("disposals", disposed);
  must("counts", counts);

  // Строки закрытых пересчётов — для «последнего пересчёта» вещи и шапки, открытых — для
  // шапки и слепого счёта. Аннулированные не нужны.
  const relevant = counts.data.filter((c) => c.status === "closed" || c.status === "counting" || c.status === "review");
  const lines = await readCountLines(
    supabase,
    relevant.map((c) => c.id),
  );

  // Слепой счёт (спек 6.3, п. 2): вещи в снимке открытого пересчёта с blind_stock —
  // остаток скрыт, как в реестре (query.ts, quantityHiddenFor).
  const blind = new Set(
    counts.data.filter((c) => c.blind_stock && (c.status === "counting" || c.status === "review")).map((c) => c.id),
  );
  const lockedItemIds = new Set(
    lines.filter((l) => l.item_id && blind.has(l.count_id)).map((l) => l.item_id as string),
  );
  const lastCounted = lastCountByItem(counts.data, lines);

  const toItem = (r: ItemRow): ExportItem => ({
    id: r.id,
    inventory_number: r.inventory_number,
    name: r.name,
    kind: r.kind,
    category: r.category,
    manufacturer: r.manufacturer,
    model: r.model,
    serial_number: r.serial_number,
    place_id: r.place_id,
    place_label: places.labels.get(r.place_id) ?? "",
    last_counted_on: lastCounted.get(r.id) ?? null,
    purchased_on: r.purchased_on,
    unit_cost_net: num(r.unit_cost_net),
    supplier: r.supplier,
    invoice_number: r.invoice_number,
    quantity: num(r.quantity) ?? 0,
    quantityHidden: lockedItemIds.has(r.id),
    unit: r.unit,
    status: r.status,
    disposed_on: r.disposed_on,
    disposal_reason: r.disposal_reason,
    disposal_proceeds_net: num(r.disposal_proceeds_net),
  });

  return {
    items: active.data.map(toItem),
    disposals: disposed.data.map(toItem),
    locations: exportGroups(places.rows, places.locations, counts.data, lines),
    companyId,
  };
}

/** Вещь для наклейки: только то, что печатается. */
export type LabelItem = { id: string; inventory_number: string; name: string; qr_code: string };

/**
 * Вещи наклеек по списку id — только этой фирмы (головная организация, 240), видимые
 * человеку и не списанные (списанному наклейка не нужна, а страж 223 его всё равно
 * заморозил). Порядок — по номеру. Чужой или лишний id молча отпадает: RLS и фильтр
 * фирмы не отдают строку.
 */
export async function loadLabelItems(session: OrgSessionContext, ids: string[]): Promise<LabelItem[]> {
  const supabase: Db = await createClient();
  const out: LabelItem[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabase
      .from("inventory_items")
      .select("id, inventory_number, name, qr_code")
      .in("id", ids.slice(i, i + 100))
      .eq("organization_id", inventoryOrgId(session))
      .neq("status", "disposed")
      .limit(100);
    if (error) throw new Error(`inventory labels: ${error.message}`);
    out.push(...((data ?? []) as LabelItem[]));
  }
  const byId = new Map(out.map((x) => [x.id, x]));
  // Порядок по номеру: на листе вещи идут как в реестре, а не как кликал человек.
  return [...byId.values()].sort(
    (a, b) => a.inventory_number.localeCompare(b.inventory_number, "de", { numeric: true, sensitivity: "base" }) || a.id.localeCompare(b.id),
  );
}

/**
 * Файл в приватный бакет `report-exports` под `<орг>/inventory/` и подписанная ссылка.
 * Чужие файлы той же организации старше суток убираются заодно (наилучшее усилие).
 */
export async function storeInventoryFile(
  orgId: string,
  bytes: Uint8Array,
  contentType: "application/pdf" | "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ext: "pdf" | "xlsx",
  downloadName: string,
): Promise<string> {
  const admin: SupabaseClient = createAdminClient();
  const bucket = admin.storage.from(REPORT_EXPORTS_BUCKET);
  const prefix = `${orgId}/inventory`;
  const path = `${prefix}/${crypto.randomUUID()}.${ext}`;
  const up = await bucket.upload(path, bytes, { contentType, upsert: false });
  if (up.error) throw new Error(`upload: ${up.error.message}`);
  const signed = await bucket.createSignedUrl(path, EXPORT_URL_SECONDS, { download: storageDownloadName(downloadName) });
  if (signed.error || !signed.data?.signedUrl) throw new Error(`sign: ${signed.error?.message ?? "no url"}`);
  await removeStaleExports(bucket, prefix, new Date());
  return signed.data.signedUrl;
}
