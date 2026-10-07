// Чтение для выгрузок «Инвентаря» (Verzeichnis для Steuerberater и лист наклеек)
// и выдача готового файла. Всё читается ПОЛЬЗОВАТЕЛЬСКИМ клиентом: права решает
// RLS 223 (member_org_ids ∩ module_org_ids('inventory')) — какие локации человек
// видит, те и попадают в файл, а шапка честно называет остальные.
// Служебный ключ — только для списка локаций компании, журнала выгрузки и Storage.
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { companyIdOf } from "@/lib/auth/active-org";
import type { OrgSessionContext } from "@/lib/auth/session";
import { REPORT_EXPORTS_BUCKET, removeStaleExports } from "@/lib/reports/export-storage-server";
import { readAll } from "@/lib/supabase/paged";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { storageDownloadName } from "@/lib/export/file-name";
import type { DisposalReason, ItemCategory, ItemKind, ItemStatus, ItemUnit } from "@/types/inventory";
import {
  companyLocationIds,
  latestCountState,
  membershipHasInventory,
  type ExportItem,
  type ExportLocation,
} from "./export-rows";

/** Срок подписанной ссылки — как у остальных выгрузок: скачать хватает. */
export const EXPORT_URL_SECONDS = 600;

/** Название локации, чьё имя человеку не видно (нет членства): честная пометка, не пропуск. */
const HIDDEN_LOCATION = "Weiterer Standort";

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
  organization_id: string;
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
  "id, inventory_number, name, kind, category, manufacturer, model, serial_number, organization_id, place_id, " +
  "purchased_on, unit_cost_net, supplier, invoice_number, quantity, unit, status, disposed_on, disposal_reason, " +
  "disposal_proceeds_net";

type CountRow = {
  id: string;
  organization_id: string;
  status: string;
  reference_date: string | null;
  closed_at: string | null;
  blind_stock: boolean;
};

export interface InventoryExportData {
  items: ExportItem[];
  disposals: ExportItem[];
  locations: ExportLocation[];
  /** Фирма (головная организация) — её id идёт в журнал выгрузки. */
  companyId: string;
}

/**
 * Данные Verzeichnis: вещи и локации ВСЕЙ компании, к которым у человека есть
 * «Инвентарь». Действующие и пропавшие — все; списанные — только внутри
 * Geschäftsjahr (фильтр в базе, чтобы десять лет истории не ехали зря).
 */
export async function loadInventoryExport(session: OrgSessionContext, fiscalYear: number): Promise<InventoryExportData> {
  const supabase = await createClient();
  const org = session.organization;
  const companyId = session.company?.id ?? companyIdOf(org);
  // Список локаций читаем сами и не глотаем сбой (companyOrgIdsOf отдал бы одну свою
  // локацию, а шапка написала бы «alle Standorte enthalten»): ошибка → маршрут 500.
  const { data: companyIds, error: companyErr } = await createAdminClient().rpc("company_org_ids", { p_company: companyId });
  const orgIds = companyLocationIds(companyIds, companyErr, org.id);

  const [orgsRes, memberRes] = await Promise.all([
    supabase.from("organizations").select("id, name, parent_id, location_name").in("id", orgIds).limit(500),
    supabase
      .from("organization_members")
      .select("organization_id, is_owner, module_access")
      .eq("user_id", session.userId)
      .eq("is_active", true)
      .in("organization_id", orgIds)
      .limit(500),
  ]);
  must("organizations", orgsRes);
  must("memberships", memberRes);

  const visible = new Map(
    ((orgsRes.data ?? []) as { id: string; name: string; parent_id: string | null; location_name: string | null }[]).map(
      (o) => [o.id, o],
    ),
  );
  const members = new Map(
    ((memberRes.data ?? []) as { organization_id: string; is_owner: boolean; module_access: Record<string, unknown> | null }[]).map(
      (m) => [m.organization_id, m],
    ),
  );
  // Платформенный наблюдатель/поддержка: RLS открывает ему все локации — значит, и выгрузка полная.
  const includedIds = orgIds.filter((id) => session.isPlatformAdmin || membershipHasInventory(members.get(id)));

  const labelOf = (id: string): string => {
    const o = visible.get(id);
    if (!o) return HIDDEN_LOCATION;
    // Как inventory_org_label в 224: у основной локации — её имя, иначе имя фирмы; у депо — имя депо.
    return (o.parent_id === null ? o.location_name?.trim() || o.name : o.name) || HIDDEN_LOCATION;
  };

  const [places, active, disposed, counts] = await Promise.all(
    includedIds.length
      ? [
          readAll<{ id: string; name: string }>((from, to) =>
            supabase.from("inventory_places").select("id, name").in("organization_id", includedIds).order("id").range(from, to),
          ),
          readAll<ItemRow>((from, to) =>
            supabase
              .from("inventory_items")
              .select(ITEM_COLS)
              .in("organization_id", includedIds)
              .in("status", ["active", "missing"])
              .order("id")
              .range(from, to)
              .overrideTypes<ItemRow[], { merge: false }>(),
          ),
          readAll<ItemRow>((from, to) =>
            supabase
              .from("inventory_items")
              .select(ITEM_COLS)
              .in("organization_id", includedIds)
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
              .select("id, organization_id, status, reference_date, closed_at, blind_stock")
              .in("organization_id", includedIds)
              .order("id")
              .range(from, to),
          ),
        ]
      : [
          Promise.resolve({ data: [], error: null }),
          Promise.resolve({ data: [], error: null }),
          Promise.resolve({ data: [], error: null }),
          Promise.resolve({ data: [], error: null }),
        ],
  );
  must("places", places);
  must("items", active);
  must("disposals", disposed);
  must("counts", counts);

  // Слепой счёт (спек 6.3, п. 2): вещи в снимке открытого пересчёта с blind_stock —
  // остаток скрыт, как в реестре (query.ts, quantityHiddenFor).
  const blindCountIds = counts.data
    .filter((c) => c.blind_stock && (c.status === "counting" || c.status === "review"))
    .map((c) => c.id);
  const lockedItemIds = new Set<string>();
  if (blindCountIds.length) {
    const lines = await readAll<{ item_id: string | null }>((from, to) =>
      supabase
        .from("inventory_count_lines")
        .select("item_id")
        .in("count_id", blindCountIds)
        .is("withdrawn_at", null)
        .not("item_id", "is", null)
        .order("id")
        .range(from, to),
    );
    must("blind count lines", lines);
    for (const l of lines.data) if (l.item_id) lockedItemIds.add(l.item_id);
  }

  const placeName = new Map(places.data.map((p) => [p.id, p.name]));
  const toItem = (r: ItemRow): ExportItem => ({
    id: r.id,
    inventory_number: r.inventory_number,
    name: r.name,
    kind: r.kind,
    category: r.category,
    manufacturer: r.manufacturer,
    model: r.model,
    serial_number: r.serial_number,
    organization_id: r.organization_id,
    place_name: placeName.get(r.place_id) ?? "",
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

  const locations: ExportLocation[] = orgIds
    .map((id): ExportLocation => {
      const included = includedIds.includes(id);
      const state = included
        ? latestCountState(counts.data.filter((c) => c.organization_id === id))
        : { status: null, countedOn: null };
      return { id, label: labelOf(id), included, countStatus: state.status, countedOn: state.countedOn };
    })
    // Основная локация первой, дальше по названию — порядок не меняется от выгрузки к выгрузке.
    .sort((a, b) => Number(visible.get(b.id)?.parent_id === null) - Number(visible.get(a.id)?.parent_id === null) || a.label.localeCompare(b.label, "de"));

  return { items: active.data.map(toItem), disposals: disposed.data.map(toItem), locations, companyId };
}

/** Вещь для наклейки: только то, что печатается. */
export type LabelItem = { id: string; inventory_number: string; name: string; qr_code: string };

/**
 * Вещи наклеек по списку id — только этой локации и не списанные (списанному
 * наклейка не нужна, а страж 223 его всё равно заморозил). Порядок — по номеру.
 * Чужой или лишний id молча отпадает: RLS и фильтр локации не отдают строку.
 */
export async function loadLabelItems(session: OrgSessionContext, ids: string[]): Promise<LabelItem[]> {
  const supabase: Db = await createClient();
  const out: LabelItem[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await supabase
      .from("inventory_items")
      .select("id, inventory_number, name, qr_code")
      .in("id", ids.slice(i, i + 100))
      .eq("organization_id", session.organization.id)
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
