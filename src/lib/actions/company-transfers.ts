"use server";

// Передача машины и вещи инвентаря в связанную фирму (спек 2026-10-07,
// «Передача: общее», «Машина», «Вещь инвентаря»; функции базы 237/238, вещь — 243).
//
// ПОРЯДОК (один для машины и вещи):
//   1. `acknowledged !== true` → `lnkAckRequired` (галочка на экране — не украшение);
//   2. гард: право правки раздела в АКТИВНОЙ организации вместе с подпиской
//      (`canEditModule`); право в организации-получателе и связку проверяет база.
//      Вещь — `requireInventoryEdit`: инвентарь общий на фирму (240), «Все локации»
//      правку не закрывают, а право на МЕСТО вещи и место получателя проверяет база (243);
//   3. источник — только из активной ФИРМЫ (как R24 у переезда в depots.ts): машина — из
//      активной организации, вещь — с головной (`inventoryOrgId`, 240) и только видимая
//      (RLS по месту). id приходит от клиента, и выбор в браузере переживает смену фирмы в
//      соседней вкладке — запись другой фирмы, попавшая в выбор невидимо, уехала бы без ведома;
//   4. фирма-получатель не в «только чтение» (спек: read-only не передаёт и не
//      принимает; база подписку не знает — решение L);
//   5. превью (+ отказы трекера у машины, решение C) → первый отказ кодом;
//   6. копии файлов под папку записи у получателя (служебный ключ, copy-files-server);
//   7. функция передачи; отказ → копии снимаются, код через `transferErrorCode`;
//   8. `audit_log` в ОБЕИХ фирмах (`transferred_company`), сброс кэша. У вещи получатель —
//      головная (243), а человек может состоять лишь в её локации: строка журнала идёт в
//      его организацию этой фирмы (`receiverAuditOrg`), иначе политика audit_log откажет.
//   Cookie активной организации не трогаем: человек остаётся там, откуда передаёт.
//
// ФУНКЦИИ БАЗЫ — ТОЛЬКО КЛИЕНТОМ СЕССИИ (решение F): права внутри них смотрят
// `verified_uid()`, у сервисной роли он пуст. Служебный ключ здесь не появляется
// вовсе — он живёт в copy-files-server (копии и их откат) и tracker-check-server
// (подключение KEPgeo), обе границы описаны там.
//
// Приватные помощники стоят выше первого экспорта: карта приложения (`qa:map`)
// режет файл по `export async function` и приписала бы их предыдущему действию.

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { explainDbError } from "@/lib/actions/explain-error";
import type { BulkMoveOutcome } from "@/lib/actions/depots";
import { recordAuditEvent } from "@/lib/audit/log";
import { assertCanWrite, canEditModule, getSessionContext, hasModuleEditRight, hasOrgContext, type OrgSessionContext, refuseEdit } from "@/lib/auth/session";
import { billingAccessLevel } from "@/lib/billing/access";
import { canEditInventory, inventoryOrgId } from "@/lib/inventory/org";
import { requireInventoryEdit } from "@/lib/inventory/require-server";
import { BULK_TRANSFER_MAX } from "@/lib/linked/bulk";
import { companyOrgIdsServer } from "@/lib/linked/company-orgs-server";
import { copyFilesForTransfer, removeCopies, type TransferCopy } from "@/lib/linked/copy-files-server";
import { membershipCanEdit, parseBlocker, transferErrorCode } from "@/lib/linked/logic";
import { trackerBlockers } from "@/lib/linked/tracker-check-server";
import {
  assertTransferSources,
  inventoryTransferFolder,
  vehicleTransferFolder,
  type TransferCopySource,
  type TransferSourceBinding,
} from "@/lib/linked/transfer-paths";
import {
  TRANSFER_BLOCKERS,
  type InventoryTransferPreview,
  type InventoryTransferResult,
  type TransferKind,
  type VehicleTransferPreview,
  type VehicleTransferResult,
} from "@/lib/linked/types";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { createClient } from "@/lib/supabase/server";
import type { Subscription } from "@/types/database";

type Db = Awaited<ReturnType<typeof createClient>>;
type DbError = { message: string; code?: string };
type Module = "fleet" | "inventory";

const MODULE_OF: Record<TransferKind, Module> = { vehicle: "fleet", inventory_item: "inventory" };

function fail(error: DbError): never {
  throw new ActionError(transferErrorCode(error.message, "transfer", error.code));
}

/**
 * Право правки раздела в активной организации вместе с подпиской. «Инвентарь» — общий
 * на фирму (240): гард раздела без отказа «Все локации» (`requireInventoryEdit`).
 */
async function requireTransferEdit(module: Module): Promise<OrgSessionContext> {
  if (module === "inventory") return requireInventoryEdit();
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, module)) {
    // Право есть, а подписка в «только чтение» — своя причина, а не «нет прав».
    if (hasModuleEditRight(session, module)) assertCanWrite(session);
    throw refuseEdit(session);
  }
  return session;
}

/**
 * Запись — из активной фирмы (R24); чужая или невидимая — `notFound`. Машина — из
 * активной организации, вещь — с головной (`inventoryOrgId`): RLS отдаёт её, только
 * если человек видит её место (240/241).
 */
async function assertSourceInActiveOrg(
  supabase: Db,
  table: "vehicles" | "inventory_items",
  id: string,
  orgId: string,
): Promise<void> {
  if (typeof id !== "string" || !id) throw new ActionError("notFound");
  const { data, error } = await supabase
    .from(table)
    .select("id")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) throw new ActionError(explainDbError(error));
  if (!data) throw new ActionError("notFound");
}

type OrgWithSub = {
  id: string;
  name: string;
  parent_id: string | null;
  location_name: string | null;
  subscriptions: Subscription[] | Subscription | null;
};

const ORG_COLS = "id, name, parent_id, location_name, subscriptions(*)";

function subOf(org: Pick<OrgWithSub, "subscriptions"> | null | undefined): Subscription | null {
  const raw = org?.subscriptions;
  return Array.isArray(raw) ? (raw[0] ?? null) : (raw ?? null);
}

/** Фирма может принимать: подписка её головной организации даёт запись. */
function companyWritable(head: OrgWithSub | null | undefined, now: Date): boolean {
  return billingAccessLevel(subOf(head), now) === "full";
}

/**
 * Фирма-получатель не в «только чтение». Подписка — у головной организации (127);
 * член депо её видит (политика 128). Организацию не видно — решит база (`forbidden`).
 */
async function assertTargetWritable(supabase: Db, targetOrgId: string): Promise<void> {
  const { data: org, error } = await supabase.from("organizations").select(ORG_COLS).eq("id", targetOrgId).maybeSingle();
  if (error) throw new ActionError(explainDbError(error));
  if (!org) return;
  let head = org as OrgWithSub;
  if (head.parent_id) {
    const { data: h, error: headError } = await supabase
      .from("organizations")
      .select(ORG_COLS)
      .eq("id", head.parent_id)
      .maybeSingle();
    if (headError) throw new ActionError(explainDbError(headError));
    if (!h) return;
    head = h as OrgWithSub;
  }
  if (!companyWritable(head, new Date())) throw new ActionError("lnkErr_target_read_only");
}

/** Отказы превью + отказы трекера одним списком в порядке `TRANSFER_BLOCKERS`. */
function mergeBlockers(fromDb: string[], extra: string[]): string[] {
  const rank = (b: string) => {
    const i = (TRANSFER_BLOCKERS as readonly string[]).indexOf(parseBlocker(b).code);
    return i < 0 ? TRANSFER_BLOCKERS.length : i;
  };
  return [...fromDb, ...extra.filter((b) => !fromDb.includes(b))]
    .map((b, i) => ({ b, i }))
    .sort((x, y) => rank(x.b) - rank(y.b) || x.i - y.i)
    .map((x) => x.b);
}

async function readVehiclePreview(
  supabase: Db,
  session: OrgSessionContext,
  vehicleId: string,
  targetOrgId: string,
): Promise<VehicleTransferPreview> {
  const { data, error } = await supabase.rpc("vehicle_transfer_preview", { p_vehicle: vehicleId, p_target: targetOrgId });
  if (error) fail(error);
  if (!data || typeof data !== "object") throw new ActionError("errSaveFailed");
  const preview = data as VehicleTransferPreview;
  // Связки нет или нет права в одной из фирм — передавать нечего, Telematic не
  // тревожим (и не тратим лимит фирмы на запросы ради отказа).
  const moot = (preview.blockers ?? []).some((b) => ["link_inactive", "forbidden"].includes(parseBlocker(b).code));
  const tracker = moot ? [] : await trackerBlockers(session, vehicleId);
  return { ...preview, blockers: mergeBlockers(preview.blockers ?? [], tracker) };
}

async function readInventoryPreview(
  supabase: Db,
  itemId: string,
  targetOrgId: string,
  placeId: string | null,
  qty: number | null,
  targetItemId: string | null,
): Promise<InventoryTransferPreview> {
  const { data, error } = await supabase.rpc("inventory_transfer_preview", {
    p_item: itemId,
    p_target: targetOrgId,
    p_place: placeId,
    p_qty: qty,
    p_target_item: targetItemId,
  });
  if (error) fail(error);
  if (!data || typeof data !== "object") throw new ActionError("errSaveFailed");
  return data as InventoryTransferPreview;
}

/** Первый отказ превью — исключением с тем же кодом, что дала бы функция передачи. */
function throwFirstBlocker(blockers: string[]): void {
  if (blockers.length > 0) throw new ActionError(transferErrorCode(blockers[0]));
}

/**
 * Функция базы отказала после копирования: копии снимаются, наружу — её отказ.
 * Не снялись — не подменяем причину: копии с меткой подберёт ночная уборка.
 */
async function undoCopies(copied: TransferCopy[]): Promise<void> {
  if (copied.length === 0) return;
  try {
    await removeCopies(copied.map((c) => c.to));
  } catch (e) {
    console.error("[company-transfers] copies left for the nightly sweep:", e instanceof Error ? e.message : e);
  }
}

/**
 * След в журнале ОБЕИХ организаций — как у переезда (depots.ts). Пишет человек
 * своей сессией: база уже потребовала у него правку в обеих (`transfer_can_edit`
 * — членство), значит, политика audit_log пропустит обе строки. Передача к этому
 * моменту СОСТОЯЛАСЬ и откатить её нельзя: сбой журнала не превращаем в «Ошибку»
 * на экране (человек нажал бы ещё раз и получил `notFound`), а пишем в лог —
 * сама передача уже лежит в append-only `company_transfers`.
 */
async function auditBoth(
  session: OrgSessionContext,
  orgIds: string[],
  entityType: "vehicle" | "inventory_item",
  entityId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const results = await Promise.allSettled(
    [...new Set(orgIds.filter(Boolean))].map((organizationId) =>
      recordAuditEvent({
        organizationId,
        actorId: session.userId,
        entityType,
        entityId,
        action: "transferred_company",
        payload,
      }),
    ),
  );
  for (const r of results) {
    if (r.status === "rejected") console.error("[company-transfers] audit_log:", r.reason);
  }
}

/**
 * Организации фирмы-источника (головная и все локации) — на сервере по
 * `session.company.id` (`companyOrgIdsServer`), а не по членствам человека: член
 * одной локации соседних не видит, а файлы после переезда лежат под прежней
 * локацией — законный путь выглядел бы чужим. По этому списку сверяются пути
 * файлов, которые служебный ключ будет копировать.
 */
async function sourceCompanyOrgIds(session: OrgSessionContext): Promise<string[]> {
  try {
    return await companyOrgIdsServer(session.company?.id ?? session.organization.id);
  } catch (e) {
    console.error("[company-transfers] company orgs unreadable:", e instanceof Error ? e.message : e);
    throw new ActionError("errSaveFailed");
  }
}

/**
 * Копии файлов записи под папку получателя. Пути источника — из строк базы, а у
 * колонок путей нет проверки префикса в базе, поэтому ДО копий и до функции
 * передачи каждый путь сверяется с передаваемой записью и фирмой-источником
 * (`assertTransferSources`): чужой путь — `lnkErr_source_path_invalid`, ничего не
 * скопировано и не передано. Копировщик проверяет то же ещё раз.
 */
async function copyRecordFiles(
  session: OrgSessionContext,
  kind: TransferSourceBinding["kind"],
  recordId: string,
  sources: TransferCopySource[],
  targetFolder: string,
): Promise<TransferCopy[]> {
  if (sources.length === 0) return [];
  const binding: TransferSourceBinding = { kind, recordId, companyOrgIds: await sourceCompanyOrgIds(session) };
  try {
    assertTransferSources(sources, binding);
  } catch (e) {
    console.error("[company-transfers] source path refused:", kind, recordId, sources.map((s) => s.from));
    throw e;
  }
  const { copied } = await copyFilesForTransfer(sources, targetFolder, crypto.randomUUID(), binding);
  return copied;
}

async function transferOneVehicle(
  vehicleId: string,
  targetOrgId: string,
  acknowledged: unknown,
): Promise<{ targetId: string; isReturn: boolean; fleetNumber: string }> {
  if (acknowledged !== true) throw new ActionError("lnkAckRequired");
  const session = await requireTransferEdit("fleet");
  const supabase = await createClient();
  await assertSourceInActiveOrg(supabase, "vehicles", vehicleId, session.organization.id);
  await assertTargetWritable(supabase, targetOrgId);

  const preview = await readVehiclePreview(supabase, session, vehicleId, targetOrgId);
  throwFirstBlocker(preview.blockers);
  const landing = preview.target_org;
  // Без отказов поля получателя обязаны быть: иначе превью и передача разошлись.
  if (!landing) throw new ActionError("errSaveFailed");
  // id машины у получателя выбираем ДО копий (решение I): папка документов —
  // `<организация>/<машина>/`, и функция базы примет копии только в ней.
  const destId = preview.is_return ? preview.target_vehicle_id : crypto.randomUUID();
  if (!destId) throw new ActionError("errSaveFailed");

  const docs = preview.documents_to_copy ?? [];
  const copied = await copyRecordFiles(
    session,
    "vehicle",
    vehicleId,
    docs.map((d) => ({ bucket: STORAGE_BUCKETS.documents, from: d.storage_path, label: d.doc_type })),
    vehicleTransferFolder(landing, destId),
  );
  const { data, error } = await supabase.rpc("transfer_vehicle_to_company", {
    p_vehicle: vehicleId,
    p_target: targetOrgId,
    p_copied_docs: docs.map((d, i) => ({ id: d.id, storage_path: copied[i].to })),
    p_new_vehicle: destId,
  });
  if (error) {
    await undoCopies(copied);
    fail(error);
  }
  const result = data as VehicleTransferResult | null;
  // Ответа нет без ошибки — не знаем, состоялась ли передача; копии не трогаем
  // (на них может ссылаться строка документа), их судьбу решит уборка.
  if (!result || typeof result !== "object" || !result.target_id) throw new ActionError("errSaveFailed");

  await auditBoth(session, [session.organization.id, result.target_org], "vehicle", vehicleId, { ...result });
  revalidatePath("/", "layout");
  return { targetId: result.target_id, isReturn: Boolean(result.is_return), fleetNumber: result.fleet_number ?? "" };
}

type OwnMember = { organization_id: string; is_owner: boolean; module_access: Record<string, unknown> };

/** Собственные активные членства человека (клиент сессии читает только свои). */
async function ownMembers(supabase: Db, userId: string): Promise<OwnMember[]> {
  const { data, error } = await supabase
    .from("organization_members")
    .select("organization_id, is_owner, module_access")
    .eq("user_id", userId)
    .eq("is_active", true);
  if (error) throw new ActionError(explainDbError(error));
  return (data ?? []) as OwnMember[];
}

/**
 * Где писать след передачи у фирмы-получателя вещи. База кладёт вещь на головную (243),
 * а человек может состоять только в её локации — политика audit_log пускает строку
 * лишь в организацию, где он член. Головная, если он там член; иначе его локация этой
 * фирмы; не нашли — головная (сбой журнала не роняет состоявшуюся передачу, см. auditBoth).
 */
async function receiverAuditOrg(supabase: Db, userId: string, headId: string): Promise<string> {
  try {
    const ids = (await ownMembers(supabase, userId)).map((m) => m.organization_id);
    if (ids.includes(headId) || ids.length === 0) return headId;
    const { data } = await supabase.from("organizations").select("id, parent_id").in("id", ids);
    return ((data ?? []) as { id: string; parent_id: string | null }[]).find((o) => o.parent_id === headId)?.id ?? headId;
  } catch {
    return headId;
  }
}

// ── Машина ───────────────────────────────────────────────────────────────────

/** Экран передачи машины: что уедет, что останется, что изменится и почему нельзя. */
export async function vehicleTransferPreview(vehicleId: string, targetOrgId: string): Promise<VehicleTransferPreview> {
  const session = await requireTransferEdit("fleet");
  const supabase = await createClient();
  await assertSourceInActiveOrg(supabase, "vehicles", vehicleId, session.organization.id);
  return readVehiclePreview(supabase, session, vehicleId, targetOrgId);
}

export async function transferVehicleToCompany(
  vehicleId: string,
  targetOrgId: string,
  acknowledged: true,
): Promise<{ targetId: string; isReturn: boolean; fleetNumber: string }> {
  // `await` — чтобы карта приложения (qa:map) видела делегирование гарда.
  return await transferOneVehicle(vehicleId, targetOrgId, acknowledged);
}

/**
 * Пачкой из списка: по одной и по порядку (счётчик номеров парка у получателя
 * один — параллель дала бы гонку), до `BULK_TRANSFER_MAX`, отчёт поимённо с
 * причиной. Падение одной не останавливает остальные — как `moveManyToLocation`.
 */
export async function transferManyVehiclesToCompany(
  ids: string[],
  targetOrgId: string,
  acknowledged: true,
): Promise<BulkMoveOutcome[]> {
  if (acknowledged !== true) throw new ActionError("lnkAckRequired");
  if (!Array.isArray(ids) || ids.length === 0) return [];
  if (ids.length > BULK_TRANSFER_MAX) throw new ActionError("errTooMany");
  const out: BulkMoveOutcome[] = [];
  for (const id of ids) {
    try {
      const result = await transferOneVehicle(id, targetOrgId, acknowledged);
      out.push({ id, ok: true, result });
    } catch (e) {
      const digest = (e as { digest?: unknown })?.digest;
      out.push({ id, ok: false, error: typeof digest === "string" && digest ? digest : "errSaveFailed" });
    }
  }
  return out;
}

// ── Вещь инвентаря ───────────────────────────────────────────────────────────

/**
 * Экран передачи вещи. `qty` — для количественной (у штучной null или 1),
 * `targetItemId` — приход в существующую позицию у получателя.
 */
export async function inventoryTransferPreview(
  itemId: string,
  targetOrgId: string,
  placeId: string | null,
  qty: number | null,
  targetItemId: string | null = null,
): Promise<InventoryTransferPreview> {
  const session = await requireTransferEdit("inventory");
  const supabase = await createClient();
  await assertSourceInActiveOrg(supabase, "inventory_items", itemId, inventoryOrgId(session));
  return readInventoryPreview(supabase, itemId, targetOrgId, placeId, qty, targetItemId);
}

export async function transferInventoryItemToCompany(
  itemId: string,
  targetOrgId: string,
  placeId: string | null,
  qty: number | null,
  targetItemId: string | null,
  acknowledged: true,
): Promise<{ targetId: string; isReturn: boolean; inventoryNumber: string; qrCode: string }> {
  if (acknowledged !== true) throw new ActionError("lnkAckRequired");
  const session = await requireTransferEdit("inventory");
  const supabase = await createClient();
  await assertSourceInActiveOrg(supabase, "inventory_items", itemId, inventoryOrgId(session));
  await assertTargetWritable(supabase, targetOrgId);

  const preview = await readInventoryPreview(supabase, itemId, targetOrgId, placeId, qty, targetItemId);
  throwFirstBlocker(preview.blockers ?? []);
  // Головная фирмы-получателя (243): туда ляжет вещь, под ней — папка копий файлов.
  const landing = preview.target_org;
  if (!landing) throw new ActionError("errSaveFailed");
  // Возврат и приход в позицию — запись получателя уже есть (её id в превью);
  // иначе новая вещь, id которой выбираем до копий (папка файлов — по id вещи).
  const existing = preview.target_item_id;
  const destId = existing ?? crypto.randomUUID();

  const files = preview.files_to_copy ?? [];
  const copied = await copyRecordFiles(
    session,
    "inventory_item",
    itemId,
    files.map((f) => ({ bucket: STORAGE_BUCKETS.documents, from: f.storage_path, label: f.slot })),
    inventoryTransferFolder(landing, destId),
  );
  const { data, error } = await supabase.rpc("transfer_inventory_item_to_company", {
    p_item: itemId,
    p_target: targetOrgId,
    p_place: placeId,
    p_qty: qty,
    p_target_item: targetItemId,
    p_copied: files.map((f, i) => ({ slot: f.slot, storage_path: copied[i].to })),
    p_new_item: existing ? null : destId,
  });
  if (error) {
    await undoCopies(copied);
    fail(error);
  }
  const result = data as InventoryTransferResult | null;
  if (!result || typeof result !== "object" || !result.target_id) throw new ActionError("errSaveFailed");

  const receiver = await receiverAuditOrg(supabase, session.userId, result.target_org);
  await auditBoth(session, [session.organization.id, receiver], "inventory_item", itemId, { ...result });
  revalidatePath("/", "layout");
  return {
    targetId: result.target_id,
    isReturn: Boolean(result.is_return),
    inventoryNumber: result.inventory_number ?? "",
    qrCode: result.qr_code ?? "",
  };
}

// ── Куда передавать ──────────────────────────────────────────────────────────

/**
 * Куда этот человек может передать запись раздела: у него активное членство с правом
 * правки раздела в организации связанной фирмы, а фирма не в «только чтение».
 * Машина — по ЛОКАЦИЯМ (она едет в организацию). Вещь (243) — по ФИРМАМ: одна строка на
 * фирму, `orgId` — её головная (там лежит инвентарь, 240), место выбирают в дереве мест
 * получателя (`inventoryTransferOptions`); членства в головной не нужно — хватает
 * локации. Пусто — связок нет или права нет ни в одной (пункт «Передать» тогда не
 * показывается). Всё — клиентом сессии: `linked_company_ids` отвечает только члену
 * фирмы, членства человек читает свои, организации — те, где он член (и их головные).
 */
export async function transferTargets(
  kind: TransferKind,
): Promise<{ orgId: string; companyId: string; companyName: string; locationName: string; isHead: boolean }[]> {
  const section = MODULE_OF[kind];
  if (!section) throw new ActionError("errValueUnsupported");
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  // «Инвентарь» общий на фирму (240): «Все локации» правку не закрывают.
  if (!(kind === "inventory_item" ? canEditInventory(session) : canEditModule(session, section))) return [];
  // Передавать некуда без членства во второй фирме: у человека одна фирма — ни связок,
  // ни членств не читаем (функцию зовёт каждая карточка машины и вещи).
  if ((session.companies?.length ?? 0) < 2) return [];
  const supabase = await createClient();
  const companyId = session.company?.id ?? session.organization.id;

  const { data: linked, error: linkedError } = await supabase.rpc("linked_company_ids", { p_company: companyId });
  if (linkedError) fail(linkedError);
  const linkedIds = new Set(((linked ?? []) as string[]).filter(Boolean));
  if (linkedIds.size === 0) return [];

  const editable = (await ownMembers(supabase, session.userId))
    .filter((m) => membershipCanEdit(m, section))
    .map((m) => m.organization_id);
  if (editable.length === 0) return [];

  const { data: orgs, error: orgsError } = await supabase
    .from("organizations")
    .select(ORG_COLS)
    .in("id", [...new Set([...editable, ...linkedIds])]);
  if (orgsError) throw new ActionError(explainDbError(orgsError));
  const byId = new Map(((orgs ?? []) as OrgWithSub[]).map((o) => [o.id, o]));
  const now = new Date();

  const out: { orgId: string; companyId: string; companyName: string; locationName: string; isHead: boolean }[] = [];
  if (kind === "inventory_item") {
    const heads = new Set<string>();
    for (const orgId of editable) {
      const org = byId.get(orgId);
      if (org && linkedIds.has(org.parent_id ?? org.id)) heads.add(org.parent_id ?? org.id);
    }
    for (const headId of heads) {
      const head = byId.get(headId);
      if (!head || !companyWritable(head, now)) continue;
      // Строка — фирма: уровень локации здесь не нужен, подпись — название фирмы.
      out.push({ orgId: headId, companyId: headId, companyName: head.name, locationName: "", isHead: true });
    }
    return out.sort((a, b) => a.companyName.localeCompare(b.companyName));
  }
  for (const orgId of new Set(editable)) {
    const org = byId.get(orgId);
    if (!org) continue;
    const headId = org.parent_id ?? org.id;
    if (!linkedIds.has(headId)) continue;
    const head = byId.get(headId);
    if (!head || !companyWritable(head, now)) continue;
    const isHead = !org.parent_id;
    out.push({
      orgId,
      // Головная организация фирмы: по ней «Напечатать наклейку» входит в фирму-получатель.
      companyId: headId,
      companyName: head.name,
      // У основной локации своё имя — location_name (133); пусто → экран подпишет «Основная» (depotLabel).
      locationName: isHead ? (org.location_name ?? "") : org.name,
      isHead,
    });
  }
  return out.sort(
    (a, b) =>
      a.companyName.localeCompare(b.companyName) ||
      Number(b.isHead) - Number(a.isHead) ||
      a.locationName.localeCompare(b.locationName),
  );
}
