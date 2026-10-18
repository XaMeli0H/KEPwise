// src/lib/actions/complaints.ts
"use server";

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { canAdmin, canEditModule, getSessionContext, hasOrgContext, refuseEdit } from "@/lib/auth/session";
import { recordAuditEvent } from "@/lib/audit/log";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { readAll } from "@/lib/supabase/paged";
import { deletableComplaintPaths, ownComplaintPhotoPaths } from "@/lib/complaints/photo-paths";
import { strictCompanyOrgIds, unreferencedComplaintPaths } from "@/lib/complaints/file-refs-server";
import { computeDueAt, endOfDayIn, COMPLAINT_WORKING_DAYS } from "@/lib/complaints/deadline";
import { allowedActions, type ComplaintAction } from "@/lib/complaints/status";
import { normalizeTaskNo, parcelBase, taskKey } from "@/lib/complaints/task-keys";
import {
  getComplaintPeople,
  getComplaintTours,
  orgHolidays,
  resolveDriverServer,
  type ComplaintPerson,
} from "@/lib/complaints/people-server";
import type { DriverResolution } from "@/lib/complaints/driver-resolve";
import { companyOrgIdsOf } from "@/lib/personnel/sick-notes-server";
import { addWorkingDays } from "@/lib/scheduling/working-days";
import { localToUtcIso } from "@/lib/fuel-audit/normalize";
import { todayIn } from "@/lib/i18n/datetime";
import {
  dropExpectedForComplaint,
  expectedClaimIdsOf,
  expectWarenschadenForComplaint,
} from "@/lib/warenschaden/expect-server";
import type {
  ComplaintDriverSource,
  ComplaintKind,
  ComplaintParcelEvent,
  ComplaintStatus,
  ComplaintTaskEvent,
  ClientFlags,
} from "@/types/database";

async function requireClaimsAccess() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "claims")) {
    throw refuseEdit(session);
  }
  return session;
}

type Session = Awaited<ReturnType<typeof requireClaimsAccess>>;
type Db = Awaited<ReturnType<typeof createClient>>;

export type ComplaintInput = {
  /** Основная посылка — обязательна. */
  parcelNumber: string;
  /** Дополнительные посылки той же жалобы (заменяют набор целиком). */
  extraParcels?: string[];
  driverId?: string | null;
  /** «Дата поступления», YYYY-MM-DD. */
  occurredOn: string;
  kind: ComplaintKind;
  description: string;
  value: number;
  comment?: string;
  /** Zugestellt — местное `YYYY-MM-DDTHH:mm`, разбирается в поясе фирмы. */
  deliveredAt?: string | null;
  deliveredInfo?: string;
  deliveryAddress?: string;
  carrierCategory?: string;
  carrierReason?: string;
  clientTaskNo?: string;
  clientTaskStatus?: string;
  /** Fälligkeits-Datum: ISO с поясом, местное `YYYY-MM-DDTHH:mm` или дата. */
  documentDueAt?: string | null;
  /** Снимок Tour-Nr. с бумаги; `tour_id` ставится, только если такой тур уже есть. */
  clientTourNo?: string;
  clientVehicleNo?: string;
  clientDriverName?: string;
  clientFlags?: ClientFlags;
  infoRaw?: string;
  handwrittenNote?: string;
  taskEvents?: ComplaintTaskEvent[];
  parcelEvents?: ComplaintParcelEvent[];
  driverSource?: ComplaintDriverSource | null;
  driverByReceivedDate?: boolean;
  /** Тур из подсказок формы (`complaint_tours`). */
  tourId?: string | null;
  /** Ключи фото бумаг в бакете documents (жалоба из фото; бумаг может быть 2). */
  sourcePhotoPaths?: string[];
};

const KINDS: readonly ComplaintKind[] = [
  "information",
  "not_received",
  "wrong_delivery",
  "ase_place",
  "parcelshop",
  "not_delivered",
  "redirect_ignored",
  "pickup",
  "damage",
  "other",
];
const DRIVER_SOURCES: readonly ComplaintDriverSource[] = [
  "client_name",
  "plan",
  "flex_help",
  "regular_logged",
  "regular_current",
  "manual",
];
/** Как бэкфилл 257: старый тип → kind (для срока, пока старый вызыватель шлёт `type`). */
const MAX_EVENTS = 200;
const MAX_EXTRA_PARCELS = 50;

// ─── Разбор входа ───────────────────────────────────────────────────────────

function isCalendarDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const c = new Date(Date.UTC(y, m - 1, d));
  return c.getUTCFullYear() === y && c.getUTCMonth() === m - 1 && c.getUTCDate() === d;
}

function requireDate(s: unknown): string {
  if (typeof s !== "string" || !isCalendarDate(s)) throw new ActionError("invalid_date");
  return s;
}

/** Местная минута `YYYY-MM-DDTHH:mm` в поясе → ISO UTC. */
function localMinuteToIso(s: string, tz: string): string {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/.exec(s);
  if (!m || !isCalendarDate(m[1]) || Number(m[2]) > 23 || Number(m[3]) > 59) throw new ActionError("invalid_date");
  return localToUtcIso(s, tz);
}

/**
 * Fälligkeits-Datum. Vision отдаёт ISO с поясом, форма — местную минуту, бумага иногда —
 * только дату (тогда конец дня в поясе фирмы). Всё прочее — invalid_date (Task 3, minor).
 */
function parseDocumentDue(s: unknown, tz: string): string | null {
  if (s === null || s === undefined || s === "") return null;
  if (typeof s !== "string") throw new ActionError("invalid_date");
  const v = s.trim();
  if (isCalendarDate(v)) return endOfDayIn(v, tz).toISOString();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return localMinuteToIso(v, tz);
  const zoned = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:?\d{2})$/i.exec(v);
  if (!zoned || !isCalendarDate(zoned[1])) throw new ActionError("invalid_date");
  const t = Date.parse(v);
  if (Number.isNaN(t)) throw new ActionError("invalid_date");
  return new Date(t).toISOString();
}

function parseDeliveredAt(s: unknown, tz: string): string | null {
  if (s === null || s === undefined || s === "") return null;
  if (typeof s !== "string") throw new ActionError("invalid_date");
  return localMinuteToIso(s.trim(), tz);
}

function requireParcel(s: unknown): string {
  const v = typeof s === "string" ? s.replace(/\s/g, "") : "";
  if (!v) throw new ActionError("parcel_required");
  return v;
}

function requireKind(k: unknown): ComplaintKind {
  if (typeof k !== "string" || !KINDS.includes(k as ComplaintKind)) throw new ActionError("invalid_payload");
  return k as ComplaintKind;
}

function driverSourceOf(s: unknown): ComplaintDriverSource | null {
  if (s === null || s === undefined) return null;
  if (typeof s !== "string" || !DRIVER_SOURCES.includes(s as ComplaintDriverSource)) {
    throw new ActionError("invalid_payload");
  }
  return s as ComplaintDriverSource;
}

function flagsOf(f: ClientFlags | undefined): ClientFlags {
  const out: ClientFlags = {};
  if (!f || typeof f !== "object") return out;
  for (const k of ["warning", "interview", "geo_match"] as const) if (typeof f[k] === "boolean") out[k] = f[k];
  return out;
}

function eventsOf<T>(e: T[] | undefined): T[] {
  return Array.isArray(e) ? e.filter((x) => x && typeof x === "object").slice(0, MAX_EVENTS) : [];
}

/** Доп. посылки: без пробелов и пустых, без повторов по `parcel_base` и без основной. */
function extraParcelsOf(list: unknown, mainParcel: string | null): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set(mainParcel ? [parcelBase(mainParcel)] : []);
  const out: string[] = [];
  for (const raw of list) {
    if (typeof raw !== "string") continue;
    const n = raw.replace(/\s/g, "");
    if (!n) continue;
    const base = parcelBase(n);
    if (seen.has(base)) continue;
    seen.add(base);
    out.push(n);
  }
  if (out.length > MAX_EXTRA_PARCELS) throw new ActionError("invalid_payload");
  return out;
}

function assertOwnPaths(paths: readonly string[] | undefined, orgId: string): string[] {
  // Ключи файлов из браузера: чужой путь значил бы, что удаление служебным ключом
  // сотрёт файл другой фирмы. Принимаем только свою папку (базу держит триггер 257).
  const list = paths ?? [];
  if (!Array.isArray(list) || ownComplaintPhotoPaths(list, orgId).length !== list.length) {
    throw new ActionError("invalid_photo_path");
  }
  return list;
}

function text(s: unknown): string {
  return typeof s === "string" ? s.trim() : "";
}

// ─── Ссылки и ошибки базы ────────────────────────────────────────────────────

/**
 * Тур — только существующий, через `complaint_tours` (claims не читает `tours` и не
 * пишет туда): по id из подсказок формы или по номеру с бумаги. Активный приоритетнее
 * архивного. Не нашёлся номер — `tour_id` пуст, номер остаётся снимком `client_tour_no`.
 */
async function resolveTour(
  orgId: string,
  input: { tourId?: string | null; tourNumber?: string },
): Promise<{ tourId: string | null; tourNumber: string | undefined } | undefined> {
  if (input.tourId) {
    const tours = await getComplaintTours(orgId);
    const tour = tours.find((t) => t.id === input.tourId);
    if (!tour) throw new ActionError("tour_not_found");
    return { tourId: tour.id, tourNumber: input.tourNumber || tour.tour_number };
  }
  if (input.tourNumber !== undefined) {
    const number = input.tourNumber.trim();
    if (!number) return { tourId: null, tourNumber: "" };
    const tours = await getComplaintTours(orgId);
    const same = tours.filter((t) => t.tour_number.trim() === number);
    const tour = same.find((t) => !t.is_archived) ?? same[0];
    return { tourId: tour?.id ?? null, tourNumber: number };
  }
  if (input.tourId === null) return { tourId: null, tourNumber: undefined };
  return undefined;
}

async function findByTaskKey(db: Db, orgId: string, key: string, excludeId?: string) {
  let q = db
    .from("complaints")
    .select("id, status")
    .eq("organization_id", orgId)
    .eq("client_task_key", key)
    .limit(1);
  if (excludeId) q = q.neq("id", excludeId);
  const { data, error } = await q.maybeSingle();
  if (error) throw new Error(error.message);
  return (data as { id: string; status: ComplaintStatus } | null) ?? null;
}

/**
 * Ошибки базы, у которых есть смысл для человека: чужой водитель или тур (триггер 258),
 * чужой путь файла (257). Остальное — как было, текстом в лог.
 */
function dbError(error: { message: string }): Error {
  const m = error.message ?? "";
  if (m.includes("complaint_driver_foreign")) return new ActionError("driver_not_found");
  if (m.includes("complaint_tour_foreign")) return new ActionError("tour_not_found");
  if (m.includes("complaint_path_foreign")) return new ActionError("invalid_photo_path");
  return new Error(m);
}

function isTaskKeyConflict(error: { message: string; code?: string }): boolean {
  return error.code === "23505" && /task_key/.test(error.message ?? "");
}

function tzOf(session: Session): string {
  return session.organization.timezone || "Europe/Berlin";
}

async function insertExtraParcels(db: Db, orgId: string, complaintId: string, parcels: string[]) {
  if (!parcels.length) return;
  // Строки однородны (одни и те же ключи) — пакетная вставка безопасна.
  const { error } = await db
    .from("complaint_parcels")
    .insert(parcels.map((p) => ({ organization_id: orgId, complaint_id: complaintId, parcel_number: p })));
  if (error) throw new Error(error.message);
}

// ─── Создание и правка ───────────────────────────────────────────────────────

export async function addComplaint(input: ComplaintInput): Promise<string> {
  const session = await requireClaimsAccess();
  const orgId = session.organization.id;
  const tz = tzOf(session);

  const parcel = requireParcel(input.parcelNumber);
  const occurredOn = requireDate(input.occurredOn);
  const kind = requireKind(input.kind);
  const paths = assertOwnPaths(input.sourcePhotoPaths, orgId);
  const documentDue = parseDocumentDue(input.documentDueAt, tz);
  const deliveredAt = parseDeliveredAt(input.deliveredAt, tz);
  const driverSource = driverSourceOf(input.driverSource);
  const extras = extraParcelsOf(input.extraParcels, parcel);
  const taskNo = input.clientTaskNo ? normalizeTaskNo(input.clientTaskNo) : "";
  const key = taskNo ? taskKey(taskNo) : "";

  const supabase = await createClient();
  if (key) {
    const dup = await findByTaskKey(supabase, orgId, key);
    if (dup) throw new ActionError(`complaint_task_exists:${dup.id}`);
  }
  const tour = await resolveTour(orgId, {
    tourId: input.tourId,
    tourNumber: input.clientTourNo,
  });
  const { holidays } = await orgHolidays(session);
  const due = computeDueAt({ receivedOn: occurredOn, kind, documentDueAt: documentDue }, holidays, tz);

  const row: Record<string, unknown> = {
    organization_id: orgId,
    parcel_number: parcel,
    driver_id: input.driverId || null,
    occurred_on: occurredOn,
    description: text(input.description),
    tour_id: tour?.tourId ?? null,
    value: Number(input.value) || 0,
    comment: input.comment ?? "",
    source_photo_paths: paths,
    recorded_by: session.userId,
    due_at: due.dueAt,
    due_from_document: due.fromDocument,
    delivered_at: deliveredAt,
    driver_source: driverSource,
    driver_by_received_date: Boolean(input.driverByReceivedDate),
    client_flags: flagsOf(input.clientFlags),
    task_events: eventsOf(input.taskEvents),
    parcel_events: eventsOf(input.parcelEvents),
  };
  row.kind = kind;
  row.status = "open";
  if (tour?.tourNumber !== undefined) row.client_tour_no = tour.tourNumber;
  if (taskNo) row.client_task_no = taskNo;
  const textCols: [keyof ComplaintInput, string][] = [
    ["deliveredInfo", "delivered_info"],
    ["deliveryAddress", "delivery_address"],
    ["carrierCategory", "carrier_category"],
    ["carrierReason", "carrier_reason"],
    ["clientTaskStatus", "client_task_status"],
    ["clientVehicleNo", "client_vehicle_no"],
    ["clientDriverName", "client_driver_name"],
    ["infoRaw", "info_raw"],
    ["handwrittenNote", "handwritten_note"],
  ];
  for (const [from, to] of textCols) {
    if (typeof input[from] === "string") row[to] = text(input[from]);
  }

  const { data, error } = await supabase.from("complaints").insert(row).select("id").single();
  if (error) {
    if (key && isTaskKeyConflict(error)) {
      const dup = await findByTaskKey(supabase, orgId, key);
      if (dup) throw new ActionError(`complaint_task_exists:${dup.id}`);
    }
    throw dbError(error);
  }
  const id = (data as { id: string }).id;

  try {
    await insertExtraParcels(supabase, orgId, id, extras);
  } catch (e) {
    // Полжалобы без посылок хуже, чем ничего: человек нажмёт «Сохранить» ещё раз и
    // получит дубль задачи. Откатываем строку (каскад) и отдаём ошибку.
    const { data: undone, error: undoError } = await supabase
      .from("complaints")
      .delete()
      .eq("id", id)
      .eq("organization_id", orgId)
      .select("id");
    if (undoError || !undone?.length) {
      console.error(`[complaints] rollback of ${id} failed:`, undoError?.message ?? "0 rows");
    }
    throw e;
  }

  revalidatePath("/complaints", "layout");
  return id;
}

type ComplaintPatch = { id: string } & Partial<Omit<ComplaintInput, "sourcePhotoPaths">>;

type CurrentRow = {
  id: string;
  kind: ComplaintKind;
  occurred_on: string;
  status: ComplaintStatus;
  resolution: string | null;
  due_at: string | null;
  due_from_document: boolean;
  due_legacy: boolean;
  driver_id: string | null;
  parcel_number: string;
};

async function readCurrent(db: Db, orgId: string, id: string): Promise<CurrentRow> {
  const { data, error } = await db
    .from("complaints")
    .select("id, kind, occurred_on, status, resolution, due_at, due_from_document, due_legacy, driver_id, parcel_number")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new ActionError("complaint_not_found");
  return data as CurrentRow;
}

export async function updateComplaint(input: ComplaintPatch) {
  const session = await requireClaimsAccess();
  const orgId = session.organization.id;
  const tz = tzOf(session);
  const patch: Record<string, unknown> = {};

  // Сначала разбор всего входа: ошибка формы не должна оставить полсохранения.
  if (input.parcelNumber !== undefined) patch.parcel_number = requireParcel(input.parcelNumber);
  const occurredOn = input.occurredOn !== undefined ? requireDate(input.occurredOn) : undefined;
  const kind = input.kind !== undefined ? requireKind(input.kind) : undefined;
  const documentDue = input.documentDueAt !== undefined ? parseDocumentDue(input.documentDueAt, tz) : undefined;
  if (input.deliveredAt !== undefined) patch.delivered_at = parseDeliveredAt(input.deliveredAt, tz);
  if (input.driverSource !== undefined) patch.driver_source = driverSourceOf(input.driverSource);
  const taskNo = input.clientTaskNo !== undefined ? normalizeTaskNo(input.clientTaskNo ?? "") : undefined;

  const supabase = await createClient();
  const current = await readCurrent(supabase, orgId, input.id);
  const extras =
    input.extraParcels !== undefined
      ? extraParcelsOf(input.extraParcels, (patch.parcel_number as string | undefined) ?? current.parcel_number)
      : undefined;

  if (taskNo) {
    const dup = await findByTaskKey(supabase, orgId, taskKey(taskNo), input.id);
    if (dup) throw new ActionError(`complaint_task_exists:${dup.id}`);
  }
  if (taskNo !== undefined) patch.client_task_no = taskNo || null;

  const tour = await resolveTour(orgId, {
    tourId: input.tourId,
    tourNumber: input.clientTourNo,
  });
  if (tour) {
    patch.tour_id = tour.tourId;
    if (tour.tourNumber !== undefined) patch.client_tour_no = tour.tourNumber;
  }

  if (input.driverId !== undefined) patch.driver_id = input.driverId || null;
  const nextDriver = input.driverId === undefined ? current.driver_id : input.driverId || null;
  const driverChanged = nextDriver !== current.driver_id;
  // Сменили водителя, не сказав откуда, — это ручной выбор (спек «Определение водителя»):
  // иначе остался бы прежний источник («по плану») у другого человека.
  if (driverChanged && input.driverSource === undefined) patch.driver_source = "manual";
  if (occurredOn !== undefined) patch.occurred_on = occurredOn;
  if (kind !== undefined) patch.kind = kind;
  if (input.description !== undefined) patch.description = text(input.description);
  if (input.value !== undefined) patch.value = Number(input.value) || 0;
  if (input.comment !== undefined) patch.comment = input.comment;
  if (input.driverByReceivedDate !== undefined) patch.driver_by_received_date = Boolean(input.driverByReceivedDate);
  if (input.clientFlags !== undefined) patch.client_flags = flagsOf(input.clientFlags);
  if (input.taskEvents !== undefined) patch.task_events = eventsOf(input.taskEvents);
  if (input.parcelEvents !== undefined) patch.parcel_events = eventsOf(input.parcelEvents);
  const textCols: [keyof ComplaintPatch, string][] = [
    ["deliveredInfo", "delivered_info"],
    ["deliveryAddress", "delivery_address"],
    ["carrierCategory", "carrier_category"],
    ["carrierReason", "carrier_reason"],
    ["clientTaskStatus", "client_task_status"],
    ["clientVehicleNo", "client_vehicle_no"],
    ["clientDriverName", "client_driver_name"],
    ["infoRaw", "info_raw"],
    ["handwrittenNote", "handwritten_note"],
  ];
  for (const [from, to] of textCols) {
    if (typeof input[from] === "string") patch[to] = text(input[from]);
  }

  // Срок.
  // - Fälligkeit с бумаги — как есть; у старой записи она снимает «старая, без срока».
  // - `documentDueAt: null` значит «срок с бумаги убран» ТОЛЬКО если он был с бумаги:
  //   форма шлёт null и при обычной правке, и срок, заданный при «Вернуть в работу»,
  //   не должен откатываться к дате поступления + 3 р.д. (уже прошедшей).
  // - Иначе пересчёт, если срок не с бумаги и поменялись тип или дата поступления, либо
  //   срока нет вовсе («срок не посчитан», Н5).
  // - Старую запись (`due_legacy`) сами не считаем никогда (М4): она остаётся «старая,
  //   без срока», пока её не вернут в работу или не впишут Fälligkeit.
  const nextKind = kind ?? current.kind;
  const nextOn = occurredOn ?? current.occurred_on;
  const changed = (kind !== undefined && kind !== current.kind) || (occurredOn !== undefined && occurredOn !== current.occurred_on);
  const documentRemoved = documentDue === null && current.due_from_document;
  if (documentDue) {
    patch.due_at = documentDue;
    patch.due_from_document = true;
    if (current.due_legacy) patch.due_legacy = false;
  } else if (
    !current.due_legacy &&
    (documentRemoved || (!current.due_from_document && (changed || current.due_at === null)))
  ) {
    const { holidays } = await orgHolidays(session);
    const due = computeDueAt({ receivedOn: nextOn, kind: nextKind }, holidays, tzOf(session));
    patch.due_at = due.dueAt;
    patch.due_from_document = false;
  }

  // `.select("id")`: отказ RLS или удалённая в соседней вкладке жалоба — ноль
  // строк без ошибки. Без проверки форма сообщала бы «сохранено» впустую.
  const { data, error } = await supabase
    .from("complaints")
    .update(patch)
    .eq("id", input.id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) {
    if (taskNo && isTaskKeyConflict(error)) {
      const dup = await findByTaskKey(supabase, orgId, taskKey(taskNo), input.id);
      if (dup) throw new ActionError(`complaint_task_exists:${dup.id}`);
    }
    throw dbError(error);
  }
  if (!data?.length) throw new ActionError("complaint_not_found");

  if (driverChanged) {
    await recordAuditEvent({
      organizationId: orgId,
      actorId: session.userId,
      entityType: "complaint",
      entityId: input.id,
      action: "complaint_driver_changed",
      payload: { from: current.driver_id, to: nextDriver, source: (patch.driver_source as string | null | undefined) ?? null },
    });
  }

  if (extras !== undefined) await replaceExtraParcels(supabase, orgId, input.id, extras);

  revalidatePath("/complaints", "layout");
}

/**
 * Набор доп. посылок заменяется целиком. Удаление — с `.select("id")` и сверкой числа:
 * отказ политики — ноль строк без ошибки, и старые посылки молча остались бы рядом с новыми.
 */
async function replaceExtraParcels(db: Db, orgId: string, complaintId: string, parcels: string[]) {
  const { data: existing, error: readError } = await db
    .from("complaint_parcels")
    .select("id")
    .eq("organization_id", orgId)
    .eq("complaint_id", complaintId)
    .limit(MAX_EXTRA_PARCELS * 4);
  if (readError) throw new Error(readError.message);
  const ids = ((existing ?? []) as { id: string }[]).map((r) => r.id);
  if (ids.length) {
    const { data: gone, error } = await db
      .from("complaint_parcels")
      .delete()
      .eq("organization_id", orgId)
      .in("id", ids)
      .select("id");
    if (error) throw new Error(error.message);
    if ((gone ?? []).length !== ids.length) throw new ActionError("delete_denied");
  }
  await insertExtraParcels(db, orgId, complaintId, parcels);
}

// ─── Статусы ─────────────────────────────────────────────────────────────────

async function insertComment(db: Db, orgId: string, complaintId: string, authorId: string, body: string, paths: string[]) {
  const { data, error } = await db
    .from("complaint_comments")
    .insert({ organization_id: orgId, complaint_id: complaintId, author_id: authorId, body, file_paths: paths })
    .select("id")
    .single();
  if (error) throw dbError(error);
  return (data as { id: string }).id;
}

/**
 * Общий переход статуса: проверка по `allowedActions`, запись с условием на прежний
 * статус (соседняя вкладка могла его сменить — ноль строк, а не перезапись), журнал,
 * комментарий с файлом — в ленту.
 */
async function transition(
  id: string,
  action: ComplaintAction,
  build: (session: Session, current: CurrentRow) => Promise<Record<string, unknown>> | Record<string, unknown>,
  note?: string,
  filePaths?: string[],
): Promise<Session> {
  const session = await requireClaimsAccess();
  const orgId = session.organization.id;
  const body = text(note);
  const paths = assertOwnPaths(filePaths, orgId);
  const supabase = await createClient();
  const current = await readCurrent(supabase, orgId, id);
  if (!allowedActions(current.status).includes(action)) throw new ActionError("complaint_bad_transition");
  const patch = await build(session, current);

  const { data, error } = await supabase
    .from("complaints")
    .update(patch)
    .eq("id", id)
    .eq("organization_id", orgId)
    .eq("status", current.status)
    .select("id");
  if (error) throw dbError(error);
  if (!data?.length) throw new ActionError("complaint_bad_transition");

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "complaint",
    entityId: id,
    action: "complaint_status_changed",
    payload: {
      from: current.status,
      to: patch.status,
      resolution: patch.resolution ?? null,
      due_at: patch.due_at === undefined ? current.due_at : patch.due_at,
    },
  });

  if (body || paths.length) await insertComment(supabase, orgId, id, session.userId, body, paths);
  revalidatePath("/complaints", "layout");
  return session;
}

/** «Ответ дан Auftraggeber»: ждём Auftraggeber, жалоба не закрыта (closed_at не ставим). */
export async function markAnswered(id: string, note?: string, filePaths?: string[]) {
  await transition(id, "answered", () => ({ status: "waiting_client", resolution: "answered" }), note, filePaths);
}

/** «Закрыть» с итогом: подпись клиента получена → resolved, посылка потеряна → lost. */
export async function closeComplaint(id: string, resolution: "signature" | "lost", note?: string, filePaths?: string[]) {
  if (resolution !== "signature" && resolution !== "lost") {
    // Гард раньше разбора входа: без права — Forbidden, а не код формы.
    await requireClaimsAccess();
    throw new ActionError("complaint_bad_transition");
  }
  const session = await transition(
    id,
    "close",
    () => ({
      status: resolution === "signature" ? "resolved" : "lost",
      resolution,
      closed_at: new Date().toISOString(),
    }),
    note,
    filePaths,
  );
  if (resolution !== "lost") return;
  // «Потеряна» — Auftraggeber позже пришлёт UHB: требование ждёт бумагу заранее (спек «Рождение из
  // жалобы»). Сбой не откатывает закрытие: карточка покажет «UHB не заведён» с кнопкой.
  try {
    await expectWarenschadenForComplaint(session, id);
  } catch (e) {
    console.error("[warenschaden] expected claim not created:", e instanceof Error ? e.message : e);
  }
  revalidatePath("/warenschaden", "layout");
}

/**
 * «Вернуть в работу»: сбрасывает итог и дату закрытия, ставит новый срок — Fälligkeit с
 * бумаги, дату из формы (конец дня в поясе фирмы) или по умолчанию сегодня + 3 р.д.
 * `due_legacy` снимается: у вернувшейся жалобы срок теперь есть.
 */
export async function reopenComplaint(id: string, due: { dueOn?: string; documentDueAt?: string }) {
  const session = await transition(id, "reopen", async (session) => {
    const tz = tzOf(session);
    const fromDoc = parseDocumentDue(due?.documentDueAt, tz);
    let dueAt: string;
    if (fromDoc) {
      dueAt = fromDoc;
    } else if (due?.dueOn) {
      dueAt = endOfDayIn(requireDate(due.dueOn), tz).toISOString();
    } else {
      const { holidays } = await orgHolidays(session);
      dueAt = endOfDayIn(addWorkingDays(todayIn(tz), COMPLAINT_WORKING_DAYS, holidays), tz).toISOString();
    }
    return {
      status: "open",
      resolution: null,
      closed_at: null,
      due_at: dueAt,
      due_from_document: Boolean(fromDoc),
      due_legacy: false,
    };
  });
  // Жалоба снова в работе — ждать бумагу нечего; пришедшее требование остаётся.
  try {
    await dropExpectedForComplaint(session, id);
  } catch (e) {
    console.error("[warenschaden] expected claim not removed:", e instanceof Error ? e.message : e);
  }
  revalidatePath("/warenschaden", "layout");
}

// ─── Лента ───────────────────────────────────────────────────────────────────

export async function addComplaintComment(id: string, body: string, filePaths: string[]): Promise<string> {
  const session = await requireClaimsAccess();
  const orgId = session.organization.id;
  const trimmed = text(body);
  const paths = assertOwnPaths(filePaths, orgId);
  if (!trimmed && !paths.length) throw new ActionError("comment_empty");
  const supabase = await createClient();
  const { data: complaint, error } = await supabase
    .from("complaints")
    .select("id")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!complaint) throw new ActionError("complaint_not_found");
  const commentId = await insertComment(supabase, orgId, id, session.userId, trimmed, paths);
  revalidatePath("/complaints", "layout");
  return commentId;
}

/**
 * Отмена ошибочного комментария (М8). Update у `authenticated` отозван, RPC нет (Н4) —
 * поэтому служебный ключ, но только после гарда и проверки: строка своей организации,
 * ещё не отменена, отменяет автор или админ фирмы (Н7). Триггер 257 пропускает ровно
 * этот переход. Затем файлы (пути — в папках жалоб локаций компании) и журнал.
 */
export async function cancelComplaintComment(commentId: string) {
  const session = await requireClaimsAccess();
  const orgId = session.organization.id;
  const supabase = await createClient();
  const { data: row, error } = await supabase
    .from("complaint_comments")
    .select("id, complaint_id, author_id, file_paths, removed_at")
    .eq("id", commentId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) throw new ActionError("complaint_not_found");
  const comment = row as { id: string; complaint_id: string; author_id: string | null; file_paths: string[] | null; removed_at: string | null };
  const mayCancel = comment.author_id === session.userId || canAdmin(session);
  if (comment.removed_at || !mayCancel) throw new ActionError("comment_cancel_denied");

  const admin = createAdminClient();
  const { data: done, error: updError } = await admin
    .from("complaint_comments")
    .update({ removed_at: new Date().toISOString(), removed_by: session.userId, body: "", file_paths: [] })
    .eq("id", comment.id)
    .eq("organization_id", orgId)
    .is("removed_at", null)
    .select("id");
  if (updError) throw new Error(updError.message);
  if (!done?.length) throw new ActionError("comment_cancel_denied");

  const companyOrgIds = await companyOrgIdsOf(session.organization);
  const files = deletableComplaintPaths(comment.file_paths ?? [], companyOrgIds);
  // Отмена уже записана: сначала журнал, потом файлы — сбой уборки не должен ни
  // потерять событие, ни показать ошибку на сделанном действии.
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "complaint",
    entityId: comment.complaint_id,
    action: "complaint_comment_removed",
    payload: { comment_id: comment.id, files: files.length },
  });
  await removeFiles(files, session.organization);
  revalidatePath("/complaints", "layout");
}

/**
 * Файлы — служебным ключом, но только те, на которые больше никто не ссылается: путь в
 * комментарии человек пишет сам, и отмена комментария с путём фото ДРУГОЙ жалобы стёрла бы
 * чужое фото. Проверка не удалась — не удаляем ничего (file-refs-server.ts).
 */
async function removeFiles(paths: string[], org: Session["organization"]) {
  if (!paths.length) return;
  // Строка уже записана и в журнале — повторить нечего. Файлы-сироты не видны никому,
  // кроме админа бакета; пишем в лог, а не пугаем человека (и не роняем действие,
  // если служебного ключа нет).
  try {
    const admin = createAdminClient();
    // Список локаций — строго: при сбое не смотреть в соседние депо значило бы стереть их файл.
    const scope = await strictCompanyOrgIds(admin, org);
    if (!scope) {
      console.error("[complaints] company scope unknown, nothing removed");
      return;
    }
    const free = await unreferencedComplaintPaths(admin, scope, paths);
    if (!free.length) return;
    const { error } = await admin.storage.from(STORAGE_BUCKETS.documents).remove(free);
    if (error) console.error("[complaints] file cleanup failed:", error.message);
  } catch (e) {
    console.error("[complaints] file cleanup failed:", e instanceof Error ? e.message : e);
  }
}

// ─── Дубли и подсказки формы ─────────────────────────────────────────────────

/**
 * Дубли (спек «Дубли»): та же задача Auftraggeber — не создавать; та же посылка (основная или
 * доп.) с той же причиной перевозчика — предупреждение. `excludeId` — сама жалоба при правке.
 */
export async function findComplaintDuplicates(input: {
  clientTaskNo?: string;
  parcelNumbers: string[];
  carrierReason?: string;
  excludeId?: string;
}): Promise<{ byTask?: { id: string; status: ComplaintStatus }; byParcel: { id: string }[] }> {
  const session = await requireClaimsAccess();
  const orgId = session.organization.id;
  const key = input.clientTaskNo ? taskKey(input.clientTaskNo) : "";
  const bases = [
    ...new Set((input.parcelNumbers ?? []).map((p) => (typeof p === "string" ? parcelBase(p) : "")).filter(Boolean)),
  ].slice(0, MAX_EXTRA_PARCELS + 1);
  const out: { byTask?: { id: string; status: ComplaintStatus }; byParcel: { id: string }[] } = { byParcel: [] };
  if (!key && !bases.length) return out;

  const supabase = await createClient();
  const reason = text(input.carrierReason);
  const [byTask, mainHits, extraHits] = await Promise.all([
    key ? findByTaskKey(supabase, orgId, key, input.excludeId) : Promise.resolve(null),
    bases.length
      ? supabase
          .from("complaints")
          .select("id")
          .eq("organization_id", orgId)
          .in("parcel_base", bases)
          .eq("carrier_reason", reason)
          .limit(20)
      : Promise.resolve({ data: [], error: null }),
    bases.length
      ? supabase
          .from("complaint_parcels")
          .select("complaint_id")
          .eq("organization_id", orgId)
          .in("parcel_base", bases)
          .limit(50)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (mainHits.error) throw new Error(mainHits.error.message);
  if (extraHits.error) throw new Error(extraHits.error.message);
  if (byTask) out.byTask = byTask;

  const ids = new Set(((mainHits.data ?? []) as { id: string }[]).map((r) => r.id));
  const extraIds = [...new Set(((extraHits.data ?? []) as { complaint_id: string }[]).map((r) => r.complaint_id))].filter(
    (cid) => !ids.has(cid),
  );
  if (extraIds.length) {
    // Доп. посылка совпала — причину сверяем по самой жалобе.
    const { data, error } = await supabase
      .from("complaints")
      .select("id")
      .eq("organization_id", orgId)
      .in("id", extraIds)
      .eq("carrier_reason", reason)
      .limit(20);
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as { id: string }[]) ids.add(r.id);
  }
  if (input.excludeId) ids.delete(input.excludeId);
  out.byParcel = [...ids].map((id) => ({ id }));
  return out;
}

/** Определение водителя для формы — через функции базы (claims не читает employees). */
export async function previewDriver(input: {
  deliveredAt?: string | null;
  receivedOn: string;
  tourNumbers: string[];
  clientName?: string;
}): Promise<DriverResolution> {
  const session = await requireClaimsAccess();
  const tz = tzOf(session);
  return resolveDriverServer(
    session.organization.id,
    {
      deliveredAt: parseDeliveredAt(input.deliveredAt, tz),
      receivedOn: requireDate(input.receivedOn),
      tourNumbers: Array.isArray(input.tourNumbers) ? input.tourNumbers.filter((n) => typeof n === "string") : [],
      clientName: typeof input.clientName === "string" ? input.clientName : undefined,
    },
    tz,
  );
}

/**
 * Люди для ручного выбора водителя на дату доставки (U3): весь список с уволенными и
 * признаком «работал в этот день». Форма спрашивает заново, когда дата меняется.
 */
export async function previewPeople(on: string): Promise<ComplaintPerson[]> {
  const session = await requireClaimsAccess();
  return getComplaintPeople(session.organization.id, requireDate(on));
}

/** Срок до сохранения — тем же расчётом, что и при записи. */
export async function previewDueAt(input: {
  occurredOn: string;
  kind: ComplaintKind;
  documentDueAt?: string | null;
}): Promise<{ dueAt: string | null; stateMissing: boolean }> {
  const session = await requireClaimsAccess();
  const tz = tzOf(session);
  const { holidays, stateMissing } = await orgHolidays(session);
  const due = computeDueAt(
    {
      receivedOn: requireDate(input.occurredOn),
      kind: requireKind(input.kind),
      documentDueAt: parseDocumentDue(input.documentDueAt, tz),
    },
    holidays,
    tz,
  );
  return { dueAt: due.dueAt, stateMissing };
}

// ─── Удаление ────────────────────────────────────────────────────────────────

/**
 * Удаление жалобы — насовсем (архива у жалоб нет). Порядок (спек U6):
 * 1. прочитать фото бумаг и `file_paths` всех комментариев (после удаления их не узнать);
 * 2. удалить строку с `.select("id")` — отказ политики не выглядит успехом; каскад
 *    уносит ленту и доп. посылки;
 * 3. журнал `audit_log` (без имён людей: журнал читает любой член фирмы);
 * 4. файлы — служебным ключом (удалять в бакете может только админ фирмы, 008), только
 *    после гарда и удалённой строки и только пути в папках жалоб локаций компании:
 *    жалоба могла переехать с водителем, а файл остался под старым депо (М7).
 */
export async function deleteComplaint(id: string) {
  const session = await requireClaimsAccess();
  const orgId = session.organization.id;
  const supabase = await createClient();
  const { data: before, error: readError } = await supabase
    .from("complaints")
    .select("id, parcel_number, occurred_on, kind, status, value, source_photo_paths")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (readError) throw new Error(readError.message);
  if (!before) throw new ActionError("complaint_not_found");

  const { data: comments, error: commentsError } = await readAll<{ file_paths: string[] | null }>((from, to) =>
    supabase
      .from("complaint_comments")
      .select("file_paths")
      .eq("organization_id", orgId)
      .eq("complaint_id", id)
      .order("created_at")
      .range(from, to),
  );
  if (commentsError) throw new Error(commentsError.message);

  // Ожидаемое требование жалобы уходит вместе с ней (п. 2). Id читаем ДО удаления: потом
  // ссылка обнулится (on delete set null), и его не найти; удаляем — ПОСЛЕ, чтобы отказ
  // удаления жалобы не стёр ожидаемое. Пришедшее остаётся с пустой ссылкой.
  let expectedIds: string[] = [];
  try {
    expectedIds = await expectedClaimIdsOf(session, id);
  } catch (e) {
    console.error("[warenschaden] expected claim lookup failed:", e instanceof Error ? e.message : e);
  }

  const { data, error } = await supabase
    .from("complaints")
    .delete()
    .eq("id", id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new Error(error.message);
  if (!data?.length) throw new ActionError("delete_denied");

  const companyOrgIds = await companyOrgIdsOf(session.organization);
  const photoPaths = deletableComplaintPaths(before.source_photo_paths ?? [], companyOrgIds);
  const commentPaths = deletableComplaintPaths(
    comments.flatMap((c) => c.file_paths ?? []),
    companyOrgIds,
  );
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "complaint",
    entityId: id,
    action: "complaint_deleted",
    payload: {
      parcel_number: before.parcel_number,
      occurred_on: before.occurred_on,
      kind: before.kind,
      status: before.status,
      value: before.value,
      photos: photoPaths.length,
      files: commentPaths.length,
    },
  });

  if (expectedIds.length) {
    try {
      await dropExpectedForComplaint(session, id, expectedIds);
    } catch (e) {
      console.error("[warenschaden] expected claim not removed:", e instanceof Error ? e.message : e);
    }
  }

  revalidatePath("/complaints", "layout");
  revalidatePath("/warenschaden", "layout");
  await removeFiles([...new Set([...photoPaths, ...commentPaths])], session.organization);
}
