// src/lib/actions/warenschaden.ts
"use server";

// Действия Warenschaden / UHB (спек 2026-10-18): приход бумаги, итоги, доли, лента, месяц.
// Требование — стадия жалобы: бумага по посылке ищет жалобу по всей компании (п. 3), и
// что бумага значит для жалобы, решает `decideLink` (таблица «Автопроверка»). Побочные
// действия над жалобой — только при приходе бумаги; правка номера посылки заново считает
// связь без них (п. 4).

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { canAdmin, canEditModule, getSessionContext, hasOrgContext, refuseEdit } from "@/lib/auth/session";
import { recordAuditEvent } from "@/lib/audit/log";
import { readAll } from "@/lib/supabase/paged";
import { companyOrgIdsOf } from "@/lib/personnel/sick-notes-server";
import { todayIn } from "@/lib/i18n/datetime";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { parcelBase } from "@/lib/complaints/task-keys";
import type { DriverResolution } from "@/lib/complaints/driver-resolve";
import { allowedWarenschadenActions, type WarenschadenAction } from "@/lib/warenschaden/status";
import { searchDueAt } from "@/lib/warenschaden/deadline";
import { splitAmounts, validateSplit, type SplitInput } from "@/lib/warenschaden/split";
import { decideLink, type ComplaintHit, type LinkDecision } from "@/lib/warenschaden/link-rules";
import { deletableWarenschadenPaths } from "@/lib/warenschaden/paths";
import { removeWarenschadenFiles } from "@/lib/warenschaden/file-refs-server";
import { expectWarenschadenForComplaint } from "@/lib/warenschaden/expect-server";
import { getComplaintPeopleNames, orgHolidays, resolveDriverServer } from "@/lib/warenschaden/people-server";
import {
  MAX_EXTRA_PARCELS,
  claimKeyOf,
  driverIdOf,
  driverSourceOf,
  extraParcelsOf,
  fileKindsOf,
  monthStart,
  optionalAmount,
  optionalDate,
  optionalInstant,
  optionalWeight,
  parcelBasesOf,
  requireDate,
  requireKind,
  requireOwnPaths,
  requireParcel,
  splitOf,
  text,
  unionPaths,
} from "@/lib/warenschaden/input";
import type {
  ComplaintStatus,
  WarenschadenDriverSource,
  WarenschadenFault,
  WarenschadenFileKind,
  WarenschadenKind,
  WarenschadenStatus,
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

export type WarenschadenInput = {
  /** Основная посылка — обязательна (11 цифр с бумаги). */
  parcelNumber: string;
  /** Дополнительные посылки (заменяют набор целиком при правке). */
  extraParcels?: string[];
  /** Дата поступления бумаги, YYYY-MM-DD (по умолчанию в форме — `localToday()`). */
  receivedOn: string;
  kind: WarenschadenKind;
  amountEur?: number | null;
  amountMismatch?: boolean;
  clientClaimNo?: string;
  letterDate?: string | null;
  aplDate?: string | null;
  weightKg?: number | null;
  deliveryAddress?: string;
  invoiceNote?: string;
  addressee?: string;
  creditorNo?: string;
  depotCode?: string;
  clientTourNo?: string;
  driverId?: string | null;
  driverSource?: WarenschadenDriverSource | null;
  /** Ключи бумаг в бакете documents под `<org>/warenschaden/`. */
  sourceFilePaths?: string[];
  sourceFileKinds?: Record<string, WarenschadenFileKind>;
};

const CLAIM_COLS =
  "id, status, complaint_id, parcel_number, received_on, search_due_at, kind, amount_eur, client_claim_no, " +
  "client_tour_no, driver_id, driver_source, no_prior_complaint, prior_signature, source_file_paths, " +
  "source_file_kinds, proof_file_paths, split_file_paths, company_eur, driver_eur, fault_level, split_comment, closing_note";

type ClaimRow = {
  id: string;
  status: WarenschadenStatus;
  complaint_id: string | null;
  parcel_number: string;
  received_on: string | null;
  search_due_at: string | null;
  kind: WarenschadenKind | null;
  amount_eur: number | string | null;
  client_claim_no: string | null;
  client_tour_no: string;
  driver_id: string | null;
  driver_source: WarenschadenDriverSource | null;
  no_prior_complaint: boolean;
  prior_signature: boolean;
  source_file_paths: string[] | null;
  source_file_kinds: Record<string, WarenschadenFileKind> | null;
  proof_file_paths: string[] | null;
  split_file_paths: string[] | null;
  company_eur: number | string | null;
  driver_eur: number | string | null;
  fault_level: WarenschadenFault | null;
  split_comment: string;
  closing_note: string;
};

const HIT_COLS = "id, organization_id, status, occurred_on, driver_id, client_tour_no, delivered_at";

// ─── Общее ───────────────────────────────────────────────────────────────────

function tzOf(session: Session): string {
  return session.organization.timezone || "Europe/Berlin";
}

/** Правила фирмы — от головной организации (п. 7, как vacation_week). */
function rulesOf(session: Session): { faultRequired: boolean } {
  const head = session.company ?? null;
  return {
    faultRequired: head?.warenschaden_fault_required ?? session.organization.warenschaden_fault_required ?? true,
  };
}

/** numeric из PostgREST — число (иногда строкой); пусто — null. */
function num(v: number | string | null | undefined): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Ошибки базы, у которых есть смысл для человека: чужой водитель или жалоба (страж 267),
 * чужой путь файла. Остальное — текстом в лог.
 */
function dbError(error: { message: string }): Error {
  const m = error.message ?? "";
  if (m.includes("warenschaden_driver_foreign")) return new ActionError("driver_not_found");
  if (m.includes("warenschaden_complaint_foreign")) return new ActionError("complaint_not_found");
  if (m.includes("warenschaden_path_foreign")) return new ActionError("invalid_file_path");
  // Инварианты 268: база держит то же правило, что и action, тем же кодом.
  for (const code of DB_RULE_CODES) if (m.includes(code)) return new ActionError(code);
  // Неизменяемые колонки и «кто решил доли» (268) — подделанный запрос, не ошибка формы.
  if (m.includes("warenschaden_immutable") || m.includes("warenschaden_split_actor")) {
    return new ActionError("invalid_payload");
  }
  return new Error(m);
}

/** Тексты исключений триггеров 268/269 — те же коды, что у ActionError. */
const DB_RULE_CODES = [
  "warenschaden_bad_transition",
  "warenschaden_split_mismatch",
  "warenschaden_no_driver_share",
  "warenschaden_proof_required",
  "warenschaden_reason_required",
  "warenschaden_fault_required",
  "warenschaden_split_locked",
] as const;

function isClaimKeyConflict(error: { message: string; code?: string }): boolean {
  return error.code === "23505" && /claim_key/.test(error.message ?? "");
}

function revalidate() {
  revalidatePath("/warenschaden", "layout");
  revalidatePath("/complaints", "layout");
}

async function readClaim(db: Db, orgId: string, id: string): Promise<ClaimRow> {
  if (typeof id !== "string" || !id) throw new ActionError("warenschaden_not_found");
  const { data, error } = await db
    .from("warenschaden_claims")
    .select(CLAIM_COLS)
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new ActionError("warenschaden_not_found");
  return data as unknown as ClaimRow;
}

async function findByClaimKey(db: Db, orgId: string, key: string, excludeId?: string) {
  let q = db
    .from("warenschaden_claims")
    .select("id")
    .eq("organization_id", orgId)
    .eq("client_claim_key", key)
    .limit(1);
  if (excludeId) q = q.neq("id", excludeId);
  const { data, error } = await q.maybeSingle();
  if (error) throw new Error(error.message);
  return (data as { id: string } | null) ?? null;
}

/**
 * Жалобы по посылкам — по всем организациям компании, которые видит человек (п. 3): RLS
 * сама режет недоступные депо. Основная посылка жалобы и её доп. посылки.
 */
async function findComplaintHits(db: Db, session: Session, bases: string[]): Promise<ComplaintHit[]> {
  if (!bases.length) return [];
  const orgIds = await companyOrgIdsOf(session.organization);
  const [mainHits, extraHits] = await Promise.all([
    db.from("complaints").select(HIT_COLS).in("organization_id", orgIds).in("parcel_base", bases).limit(50),
    db
      .from("complaint_parcels")
      .select("complaint_id")
      .in("organization_id", orgIds)
      .in("parcel_base", bases)
      .limit(100),
  ]);
  if (mainHits.error) throw new Error(mainHits.error.message);
  if (extraHits.error) throw new Error(extraHits.error.message);
  const hits = new Map(((mainHits.data ?? []) as ComplaintHit[]).map((h) => [h.id, h]));
  const extraIds = [
    ...new Set(((extraHits.data ?? []) as { complaint_id: string }[]).map((r) => r.complaint_id)),
  ].filter((id) => !hits.has(id));
  if (extraIds.length) {
    const { data, error } = await db
      .from("complaints")
      .select(HIT_COLS)
      .in("organization_id", orgIds)
      .in("id", extraIds)
      .limit(50);
    if (error) throw new Error(error.message);
    for (const h of (data ?? []) as ComplaintHit[]) hits.set(h.id, h);
  }
  return [...hits.values()].map((h) => ({ ...h, client_tour_no: h.client_tour_no ?? "" }));
}

/** Связь по посылкам; жалоба только в другом депо — сохранить нельзя (п. 3). */
async function linkFor(db: Db, session: Session, bases: string[], kind: WarenschadenKind) {
  const hits = await findComplaintHits(db, session, bases);
  const link = decideLink(hits, kind, session.organization.id);
  if (link.tone === "other_depot") throw new ActionError("warenschaden_other_depot");
  return { link, main: hits.find((h) => h.id === link.complaintId) ?? null };
}

async function readExtraParcels(db: Db, orgId: string, claimId: string): Promise<string[]> {
  const { data, error } = await db
    .from("warenschaden_parcels")
    .select("parcel_number")
    .eq("organization_id", orgId)
    .eq("claim_id", claimId)
    .order("created_at")
    .limit(MAX_EXTRA_PARCELS * 4);
  if (error) throw new Error(error.message);
  return ((data ?? []) as { parcel_number: string }[]).map((r) => r.parcel_number);
}

async function insertExtraParcels(db: Db, orgId: string, claimId: string, parcels: string[]) {
  if (!parcels.length) return;
  // Строки однородны (одни и те же ключи) — пакетная вставка безопасна.
  const { error } = await db
    .from("warenschaden_parcels")
    .insert(parcels.map((p) => ({ organization_id: orgId, claim_id: claimId, parcel_number: p })));
  if (error) throw new Error(error.message);
}

/**
 * Набор доп. посылок заменяется целиком. Удаление — с `.select("id")` и сверкой числа:
 * отказ политики — ноль строк без ошибки, и старые посылки молча остались бы рядом с новыми.
 */
async function replaceExtraParcels(db: Db, orgId: string, claimId: string, parcels: string[]) {
  const { data: existing, error: readError } = await db
    .from("warenschaden_parcels")
    .select("id")
    .eq("organization_id", orgId)
    .eq("claim_id", claimId)
    .limit(MAX_EXTRA_PARCELS * 4);
  if (readError) throw new Error(readError.message);
  const ids = ((existing ?? []) as { id: string }[]).map((r) => r.id);
  if (ids.length) {
    const { data: gone, error } = await db
      .from("warenschaden_parcels")
      .delete()
      .eq("organization_id", orgId)
      .in("id", ids)
      .select("id");
    if (error) throw new Error(error.message);
    if ((gone ?? []).length !== ids.length) throw new ActionError("delete_denied");
  }
  await insertExtraParcels(db, orgId, claimId, parcels);
}

async function insertComment(db: Db, orgId: string, claimId: string, authorId: string, body: string, paths: string[]) {
  const { data, error } = await db
    .from("warenschaden_comments")
    .insert({ organization_id: orgId, claim_id: claimId, author_id: authorId, body, file_paths: paths })
    .select("id")
    .single();
  if (error) throw dbError(error);
  return (data as { id: string }).id;
}

async function audit(session: Session, claimId: string, action: string, payload: Record<string, unknown>) {
  await recordAuditEvent({
    organizationId: session.organization.id,
    actorId: session.userId,
    entityType: "warenschaden",
    entityId: claimId,
    action,
    payload,
  });
}

/** Поля бумаги из входа: только переданные (правка не стирает непереданное). */
function paperPatch(input: Partial<WarenschadenInput>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (input.amountEur !== undefined) out.amount_eur = optionalAmount(input.amountEur);
  if (input.amountMismatch !== undefined) out.amount_mismatch = Boolean(input.amountMismatch);
  if (input.clientClaimNo !== undefined) out.client_claim_no = text(input.clientClaimNo) || null;
  if (input.letterDate !== undefined) out.letter_date = optionalDate(input.letterDate);
  if (input.aplDate !== undefined) out.apl_date = optionalDate(input.aplDate);
  if (input.weightKg !== undefined) out.weight_kg = optionalWeight(input.weightKg);
  const textCols: [keyof WarenschadenInput, string][] = [
    ["deliveryAddress", "delivery_address"],
    ["invoiceNote", "invoice_note"],
    ["addressee", "addressee"],
    ["creditorNo", "creditor_no"],
    ["depotCode", "depot_code"],
  ];
  for (const [from, to] of textCols) {
    if (input[from] !== undefined) out[to] = text(input[from]);
  }
  return out;
}

// ─── Приход бумаги ───────────────────────────────────────────────────────────

type ExpectedCandidate = Pick<
  ClaimRow,
  | "id"
  | "status"
  | "complaint_id"
  | "parcel_number"
  | "driver_id"
  | "driver_source"
  | "client_tour_no"
  | "source_file_paths"
  | "source_file_kinds"
>;

const CANDIDATE_COLS = "id, status, complaint_id, parcel_number, driver_id, driver_source, client_tour_no, source_file_paths, source_file_kinds, created_at";
const WAITING: WarenschadenStatus[] = ["expected", "no_consequence"];

/**
 * Ожидаемое, которое бумага дополняет: по жалобе связи или по `parcel_base` (основная и
 * доп. посылки). `expected` приоритетнее `no_consequence`, свежее — раньше.
 */
async function findWaiting(db: Db, orgId: string, bases: string[], complaintId: string | null) {
  const [byParcel, byExtra, byComplaint] = await Promise.all([
    db
      .from("warenschaden_claims")
      .select(CANDIDATE_COLS)
      .eq("organization_id", orgId)
      .in("status", WAITING)
      .in("parcel_base", bases)
      .limit(20),
    db
      .from("warenschaden_parcels")
      .select("claim_id")
      .eq("organization_id", orgId)
      .in("parcel_base", bases)
      .limit(50),
    complaintId
      ? db
          .from("warenschaden_claims")
          .select(CANDIDATE_COLS)
          .eq("organization_id", orgId)
          .in("status", WAITING)
          .eq("complaint_id", complaintId)
          .limit(20)
      : Promise.resolve({ data: [], error: null }),
  ]);
  for (const r of [byParcel, byExtra, byComplaint]) if (r.error) throw new Error(r.error.message);
  type Row = ExpectedCandidate & { created_at: string };
  const found = new Map<string, Row>();
  for (const r of [...((byComplaint.data ?? []) as Row[]), ...((byParcel.data ?? []) as Row[])]) found.set(r.id, r);
  const extraIds = [...new Set(((byExtra.data ?? []) as { claim_id: string }[]).map((r) => r.claim_id))].filter(
    (id) => !found.has(id),
  );
  if (extraIds.length) {
    const { data, error } = await db
      .from("warenschaden_claims")
      .select(CANDIDATE_COLS)
      .eq("organization_id", orgId)
      .in("status", WAITING)
      .in("id", extraIds)
      .limit(20);
    if (error) throw new Error(error.message);
    for (const r of (data ?? []) as Row[]) found.set(r.id, r);
  }
  const rank = (s: WarenschadenStatus) => (s === "expected" ? 0 : 1);
  return (
    [...found.values()].sort((a, b) =>
      rank(a.status) !== rank(b.status) ? rank(a.status) - rank(b.status) : a.created_at < b.created_at ? 1 : -1,
    )[0] ?? null
  );
}

/**
 * Источник водителя: из формы, если сказан; водитель из формы без источника — «из жалобы»,
 * если это водитель жалобы, иначе ручной выбор; не из формы — жалоба или ожидаемое.
 */
function driverSourceFor(
  driverId: string | null,
  sourceInput: WarenschadenDriverSource | null | undefined,
  fromForm: boolean,
  main: ComplaintHit | null,
  candidate: ExpectedCandidate | null,
): WarenschadenDriverSource | null {
  if (!driverId) return null;
  if (sourceInput) return sourceInput;
  if (fromForm) return driverId === main?.driver_id ? "complaint" : "manual";
  if (main?.driver_id) return "complaint";
  return candidate?.driver_source ?? "complaint";
}

/**
 * Бумага Auftraggeber пришла (форма, пачка файлов, ассистент). Создаёт `open` или дополняет
 * ожидаемое (`expected` / `no_consequence` → `open`); `expectedId` — форма «Внести
 * вручную» у конкретного ожидаемого (п. 5). Затем побочные действия над жалобой по
 * таблице «Автопроверка».
 */
export async function addWarenschaden(
  input: WarenschadenInput,
  expectedId?: string,
): Promise<{ id: string; completedExpected: boolean; link: LinkDecision }> {
  const session = await requireClaimsAccess();
  const orgId = session.organization.id;
  const tz = tzOf(session);

  // Сначала разбор всего входа: ошибка формы не должна оставить полсохранения.
  const parcel = requireParcel(input?.parcelNumber);
  const extras = extraParcelsOf(input.extraParcels, parcel);
  const receivedOn = requireDate(input.receivedOn);
  const kind = requireKind(input.kind);
  const paper = paperPatch(input);
  const driverInput = input.driverId !== undefined ? driverIdOf(input.driverId) : undefined;
  const sourceInput = input.driverSource !== undefined ? driverSourceOf(input.driverSource) : undefined;
  const paths = requireOwnPaths(input.sourceFilePaths, orgId);
  const kinds = fileKindsOf(input.sourceFileKinds, paths);
  if (expectedId !== undefined && (typeof expectedId !== "string" || !expectedId)) throw new ActionError("invalid_payload");
  const claimKey = claimKeyOf((paper.client_claim_no as string | null) ?? "");
  const bases = parcelBasesOf([parcel, ...extras]);

  const supabase = await createClient();
  const { link, main } = await linkFor(supabase, session, bases, kind);

  let candidate: ExpectedCandidate | null;
  if (expectedId) {
    const row = await readClaim(supabase, orgId, expectedId);
    if (!WAITING.includes(row.status)) throw new ActionError("warenschaden_bad_transition");
    candidate = row;
  } else {
    candidate = await findWaiting(supabase, orgId, bases, link.complaintId);
  }

  if (claimKey) {
    const dup = await findByClaimKey(supabase, orgId, claimKey, candidate?.id);
    if (dup) throw new ActionError(`warenschaden_exists:${dup.id}`);
  }

  const { holidays } = await orgHolidays(session);
  const now = new Date().toISOString();

  // Водитель и тур: из формы, иначе из жалобы связи, иначе — как было у ожидаемого.
  const driverId =
    driverInput !== undefined ? driverInput : (main?.driver_id ?? candidate?.driver_id ?? null);
  const driverSource = driverSourceFor(driverId, sourceInput, driverInput !== undefined, main, candidate);
  const tourNo = text(input.clientTourNo) || main?.client_tour_no || candidate?.client_tour_no || "";
  const complaintId = link.complaintId ?? candidate?.complaint_id ?? null;

  const row: Record<string, unknown> = {
    ...paper,
    parcel_number: parcel,
    status: "open",
    status_changed_at: now,
    received_on: receivedOn,
    search_due_at: searchDueAt(receivedOn, holidays, tz),
    closed_at: null,
    closing_note: "",
    // Крестик бумаги всегда главнее `lost` ожидаемого (п. 15).
    kind,
    client_tour_no: tourNo,
    driver_id: driverId,
    driver_source: driverSource,
    complaint_id: complaintId,
    no_prior_complaint: link.noPriorComplaint && !complaintId,
    prior_signature: link.priorSignature,
  };

  let id: string;
  if (candidate) {
    id = candidate.id;
    row.source_file_paths = unionPaths(candidate.source_file_paths, paths);
    row.source_file_kinds = { ...(candidate.source_file_kinds ?? {}), ...kinds };
    // Условие на прежний статус: крон «ohne Folgen» или соседняя вкладка могли его сменить.
    const { data, error } = await supabase
      .from("warenschaden_claims")
      .update(row)
      .eq("id", id)
      .eq("organization_id", orgId)
      .eq("status", candidate.status)
      .select("id");
    if (error) {
      if (claimKey && isClaimKeyConflict(error)) {
        const dup = await findByClaimKey(supabase, orgId, claimKey, id);
        if (dup) throw new ActionError(`warenschaden_exists:${dup.id}`);
      }
      throw dbError(error);
    }
    if (!data?.length) throw new ActionError("warenschaden_bad_transition");
    // Посылки бумаги добавляются к посылкам ожидаемого (жалоба могла знать не все); прежняя
    // основная, если бумага назвала основной другую, остаётся доп. посылкой.
    const known = new Set(parcelBasesOf([parcel, ...(await readExtraParcels(supabase, orgId, id))]));
    const missing: string[] = [];
    for (const p of [...extras, candidate.parcel_number]) {
      const b = parcelBase(p);
      if (known.has(b)) continue;
      known.add(b);
      missing.push(p);
    }
    await insertExtraParcels(supabase, orgId, id, missing);
  } else {
    row.organization_id = orgId;
    row.source_file_paths = paths;
    row.source_file_kinds = kinds;
    const { data, error } = await supabase.from("warenschaden_claims").insert(row).select("id").single();
    if (error) {
      if (claimKey && isClaimKeyConflict(error)) {
        const dup = await findByClaimKey(supabase, orgId, claimKey);
        if (dup) throw new ActionError(`warenschaden_exists:${dup.id}`);
      }
      throw dbError(error);
    }
    id = (data as { id: string }).id;
    try {
      await insertExtraParcels(supabase, orgId, id, extras);
    } catch (e) {
      // Требование без доп. посылок хуже, чем ничего: повторное «Сохранить» дало бы дубль.
      // Delete у authenticated отозван (268) — откат служебным ключом, строка только что
      // вставлена этим же действием в своей организации.
      const { data: undone, error: undoError } = await createAdminClient()
        .from("warenschaden_claims")
        .delete()
        .eq("id", id)
        .eq("organization_id", orgId)
        .select("id");
      if (undoError || !undone?.length) {
        console.error(`[warenschaden] rollback of ${id} failed:`, undoError?.message ?? "0 rows");
      }
      throw e;
    }
  }

  await audit(session, id, "warenschaden_status_changed", { from: candidate?.status ?? null, to: "open", note: null });
  if (candidate && complaintId !== candidate.complaint_id) {
    // Бумага нашла другую жалобу, чем та, из которой родилось ожидаемое.
    await audit(session, id, "warenschaden_relinked", { from: candidate.complaint_id, to: complaintId });
  }
  if (candidate && driverId !== candidate.driver_id) {
    await audit(session, id, "warenschaden_driver_changed", { from: candidate.driver_id, to: driverId, source: driverSource });
  }

  if (main) await applyComplaintSideEffects(supabase, session, link, main);

  revalidate();
  return { id, completedExpected: Boolean(candidate), link };
}

/**
 * Что бумага делает с жалобой (таблица «Автопроверка»): открытую при потере закрывает
 * «потеряна» с записью в ленте, при повреждении только пишет в ленту; из «без
 * последствий» возвращает в «потеряна». Требование уже записано — сбой здесь пишется в
 * лог, а не превращает сохранённую бумагу в ошибку (повтор дал бы «уже есть»).
 */
async function applyComplaintSideEffects(db: Db, session: Session, link: LinkDecision, main: ComplaintHit) {
  const orgId = session.organization.id;
  const note = t(resolveLocale(session.profile?.locale), "uhbReceivedNote");
  const comment = async () => {
    const { error } = await db
      .from("complaint_comments")
      .insert({ organization_id: orgId, complaint_id: main.id, author_id: session.userId, body: note, file_paths: [] });
    if (error) throw new Error(error.message);
  };
  const statusEvent = (from: ComplaintStatus, patch: Record<string, unknown>) =>
    recordAuditEvent({
      organizationId: orgId,
      actorId: session.userId,
      entityType: "complaint",
      entityId: main.id,
      action: "complaint_status_changed",
      payload: { from, to: patch.status, resolution: patch.resolution ?? "lost", source: "warenschaden" },
    });
  try {
    if (link.closeComplaintAsLost) {
      const patch = { status: "lost", resolution: "lost", closed_at: new Date().toISOString() };
      const { data, error } = await db
        .from("complaints")
        .update(patch)
        .eq("id", main.id)
        .eq("organization_id", orgId)
        .eq("status", main.status)
        .select("id");
      if (error) throw new Error(error.message);
      if (data?.length) {
        await comment();
        await statusEvent(main.status, patch);
      }
    } else if (link.commentOpenComplaint) {
      await comment();
    } else if (link.reopenFromNoConsequence) {
      const patch = { status: "lost" };
      const { data, error } = await db
        .from("complaints")
        .update(patch)
        .eq("id", main.id)
        .eq("organization_id", orgId)
        .eq("status", "no_consequence")
        .select("id");
      if (error) throw new Error(error.message);
      if (data?.length) await statusEvent("no_consequence", patch);
    }
  } catch (e) {
    console.error("[warenschaden] complaint side effect failed:", e instanceof Error ? e.message : e);
  }
}

// ─── Правка ──────────────────────────────────────────────────────────────────

type WarenschadenPatch = { id: string } & Partial<Omit<WarenschadenInput, "sourceFilePaths" | "sourceFileKinds">> & {
  addSourceFiles?: { path: string; kind: WarenschadenFileKind }[];
};

export async function updateWarenschaden(input: WarenschadenPatch) {
  const session = await requireClaimsAccess();
  const orgId = session.organization.id;
  const tz = tzOf(session);

  const patch: Record<string, unknown> = paperPatch(input ?? {});
  const parcel = input.parcelNumber !== undefined ? requireParcel(input.parcelNumber) : undefined;
  const receivedOn = input.receivedOn !== undefined ? requireDate(input.receivedOn) : undefined;
  const kind = input.kind !== undefined ? requireKind(input.kind) : undefined;
  const driverInput = input.driverId !== undefined ? driverIdOf(input.driverId) : undefined;
  if (input.driverSource !== undefined) patch.driver_source = driverSourceOf(input.driverSource);
  if (input.clientTourNo !== undefined) patch.client_tour_no = text(input.clientTourNo);
  let added: { path: string; kind: WarenschadenFileKind }[] = [];
  if (input.addSourceFiles !== undefined) {
    if (!Array.isArray(input.addSourceFiles)) throw new ActionError("invalid_payload");
    const paths = requireOwnPaths(input.addSourceFiles.map((f) => f?.path), orgId);
    const kinds = fileKindsOf(Object.fromEntries(input.addSourceFiles.map((f) => [f.path, f.kind])), paths);
    added = paths.map((path) => ({ path, kind: kinds[path] ?? "other" }));
  }

  const supabase = await createClient();
  const current = await readClaim(supabase, orgId, input.id);
  if (parcel !== undefined) patch.parcel_number = parcel;
  if (kind !== undefined) patch.kind = kind;
  const nextParcel = parcel ?? current.parcel_number;
  const extras = input.extraParcels !== undefined ? extraParcelsOf(input.extraParcels, nextParcel) : undefined;

  const claimKey = typeof patch.client_claim_no === "string" ? claimKeyOf(patch.client_claim_no) : "";
  if (claimKey) {
    const dup = await findByClaimKey(supabase, orgId, claimKey, current.id);
    if (dup) throw new ActionError(`warenschaden_exists:${dup.id}`);
  }

  // Связь заново, если сменились посылки или крестик бумаги (п. 4): только колонки связи,
  // без побочных действий над жалобой; водитель не трогается.
  // Сравнение по набору ключей: форма шлёт доп. посылки при каждом сохранении, а пересчёт
  // без перемены упёрся бы в «жалоба в другом депо» у требования, чья жалоба переехала (п. 8).
  const kindChanged = kind !== undefined && kind !== current.kind;
  let nextBases: string[] | null = null;
  if (parcel !== undefined || extras !== undefined || kindChanged) {
    const currentExtras = await readExtraParcels(supabase, orgId, current.id);
    const before = parcelBasesOf([current.parcel_number, ...currentExtras]).sort().join(",");
    const after = parcelBasesOf([nextParcel, ...(extras ?? currentExtras)]);
    if (kindChanged || after.slice().sort().join(",") !== before) nextBases = after;
  }
  if (nextBases) {
    const { link } = await linkFor(supabase, session, nextBases, kind ?? current.kind ?? "lost");
    patch.complaint_id = link.complaintId;
    patch.no_prior_complaint = link.noPriorComplaint;
    patch.prior_signature = link.priorSignature;
  }

  // Срок — только если дата поступления действительно сменилась (грабля жалоб 083a3bb8);
  // у ожидаемого бумаги нет — ни даты, ни срока.
  if (receivedOn !== undefined && current.status !== "expected" && receivedOn !== current.received_on) {
    const { holidays } = await orgHolidays(session);
    patch.received_on = receivedOn;
    patch.search_due_at = searchDueAt(receivedOn, holidays, tz);
  }

  const nextDriver = driverInput === undefined ? current.driver_id : driverInput;
  const driverChanged = nextDriver !== current.driver_id;
  // У «Потеряно» доли посчитаны от суммы и зависят от водителя: правка любого из двух
  // разошлась бы с ними (сумма долей ≠ Forderung, доля водителя без водителя). Сначала
  // «Изменить доли» (setWarenschadenSplit) или «Вернуть в поиск».
  if (current.status === "lost") {
    const nextAmount = patch.amount_eur === undefined ? num(current.amount_eur) : (patch.amount_eur as number | null);
    const amountChanged =
      nextAmount === null || num(current.amount_eur) === null
        ? nextAmount !== num(current.amount_eur)
        : Math.round(nextAmount * 100) !== Math.round((num(current.amount_eur) as number) * 100);
    if (amountChanged || driverChanged) throw new ActionError("warenschaden_split_locked");
  }
  if (driverInput !== undefined) patch.driver_id = driverInput;
  // Сменили водителя, не сказав откуда, — это ручной выбор (как у жалоб).
  if (driverChanged && input.driverSource === undefined) patch.driver_source = nextDriver ? "manual" : null;

  if (added.length) {
    patch.source_file_paths = unionPaths(current.source_file_paths, added.map((f) => f.path));
    patch.source_file_kinds = {
      ...(current.source_file_kinds ?? {}),
      ...Object.fromEntries(added.map((f) => [f.path, f.kind])),
    };
  }

  // Посылки — до записи связи: связь посчитана по новому набору, и он должен быть записан
  // раньше, чем строка на него сошлётся (сбой здесь не оставит связь по несуществующему набору).
  if (extras !== undefined) await replaceExtraParcels(supabase, orgId, current.id, extras);

  // `.select("id")` и условие на прежний статус: отказ RLS, удалённое в соседней вкладке
  // или сменившее статус требование — ноль строк, а не молчаливое «сохранено».
  const { data, error } = await supabase
    .from("warenschaden_claims")
    .update(patch)
    .eq("id", current.id)
    .eq("organization_id", orgId)
    .eq("status", current.status)
    .select("id");
  if (error) {
    if (claimKey && isClaimKeyConflict(error)) {
      const dup = await findByClaimKey(supabase, orgId, claimKey, current.id);
      if (dup) throw new ActionError(`warenschaden_exists:${dup.id}`);
    }
    throw dbError(error);
  }
  if (!data?.length) throw new ActionError("warenschaden_not_found");

  if (driverChanged) {
    await audit(session, current.id, "warenschaden_driver_changed", {
      from: current.driver_id,
      to: nextDriver,
      source: (patch.driver_source as string | null | undefined) ?? null,
    });
  }
  revalidate();
}

// ─── Итоги ───────────────────────────────────────────────────────────────────

type SplitSnapshot = {
  company_eur: number | null;
  driver_eur: number | null;
  fault_level: WarenschadenFault | null;
  split_comment: string;
};

const snapshotOf = (c: Pick<ClaimRow, "company_eur" | "driver_eur" | "fault_level" | "split_comment">): SplitSnapshot | null =>
  c.company_eur === null && c.driver_eur === null && !c.split_comment
    ? null
    : { company_eur: num(c.company_eur), driver_eur: num(c.driver_eur), fault_level: c.fault_level, split_comment: c.split_comment ?? "" };

/** Доли «кто погасил» → колонки; проверка по правилам головной организации (п. 7, 10). */
function splitPatch(
  session: Session,
  amount: number | null,
  split: ReturnType<typeof splitOf>,
  current: Pick<ClaimRow, "driver_id" | "split_file_paths">,
): Record<string, unknown> {
  const err = validateSplit(amount, split, { faultRequired: rulesOf(session).faultRequired, hasDriver: Boolean(current.driver_id) });
  if (err) throw new ActionError(err);
  const { companyEur, driverEur } = splitAmounts(amount as number, split.preset, split.companyEur);
  return {
    company_eur: companyEur,
    driver_eur: driverEur,
    fault_level: driverEur > 0 ? (split.faultLevel ?? null) : null,
    split_comment: split.comment,
    split_file_paths: unionPaths(current.split_file_paths, split.filePaths),
    split_decided_by: session.userId,
    split_decided_at: new Date().toISOString(),
  };
}

type CloseOutcome =
  | { action: "found"; proofPaths: string[]; note?: string }
  | { action: "lost"; split: SplitInput; amountEur?: number; note?: string }
  | { action: "rejected"; note: string; filePaths?: string[] };

/**
 * Итог поиска: «Найдено» (файл подписи обязателен), «Потеряно» (кто погасил; сумма
 * обязательна, п. 10), «Отклонено» (причина обязательна). Запись — с условием на прежний
 * статус; комментарий и файлы итога — в ленту.
 */
export async function closeWarenschaden(id: string, outcome: CloseOutcome) {
  const session = await requireClaimsAccess();
  const orgId = session.organization.id;
  const action = outcome?.action;
  if (action !== "found" && action !== "lost" && action !== "rejected") throw new ActionError("invalid_payload");

  const note = text(outcome.note);
  const patch: Record<string, unknown> = {};
  let feedPaths: string[] = [];
  let proofPaths: string[] = [];
  let split: ReturnType<typeof splitOf> | null = null;
  let amountInput: number | null = null;
  if (outcome.action === "found") {
    proofPaths = requireOwnPaths(outcome.proofPaths, orgId);
    if (!proofPaths.length) throw new ActionError("warenschaden_proof_required");
  } else if (outcome.action === "rejected") {
    if (!note) throw new ActionError("warenschaden_reason_required");
    feedPaths = requireOwnPaths(outcome.filePaths, orgId);
  } else {
    split = splitOf(outcome.split, orgId);
    amountInput = optionalAmount(outcome.amountEur);
  }

  const supabase = await createClient();
  const current = await readClaim(supabase, orgId, id);
  if (!allowedWarenschadenActions(current.status, { hasPaper: Boolean(current.received_on) }).includes(action as WarenschadenAction)) {
    throw new ActionError("warenschaden_bad_transition");
  }

  if (split) {
    const stored = num(current.amount_eur);
    // Сумма с бумаги уже есть — форма её не переписывает: другая сумма здесь значила бы
    // доли от одного числа и Forderung от другого.
    if (stored !== null && amountInput !== null && Math.round(stored * 100) !== Math.round(amountInput * 100)) {
      throw new ActionError("invalid_payload");
    }
    const amount = stored ?? amountInput;
    if (amount === null) throw new ActionError("warenschaden_amount_required");
    if (stored === null) patch.amount_eur = amount;
    Object.assign(patch, splitPatch(session, amount, split, current));
  }
  if (proofPaths.length) patch.proof_file_paths = unionPaths(current.proof_file_paths, proofPaths);
  const now = new Date().toISOString();
  Object.assign(patch, { status: action, status_changed_at: now, closed_at: now, closing_note: note });

  const { data, error } = await supabase
    .from("warenschaden_claims")
    .update(patch)
    .eq("id", current.id)
    .eq("organization_id", orgId)
    .eq("status", current.status)
    .select("id");
  if (error) throw dbError(error);
  if (!data?.length) throw new ActionError("warenschaden_bad_transition");

  await audit(session, current.id, "warenschaden_status_changed", {
    from: current.status,
    to: action,
    note: note || null,
    ...(split
      ? { split: { company_eur: patch.company_eur, driver_eur: patch.driver_eur, fault_level: patch.fault_level } }
      : {}),
  });
  if (note || feedPaths.length) await insertComment(supabase, orgId, current.id, session.userId, note, feedPaths);
  revalidate();
}

/**
 * «Вернуть в поиск» из любого закрытого: `open`, срок сегодня + 3 р.д., доли и дата итога —
 * в null (прежние доли — в событии). Из «Найдено» файл подписи снимается и удаляется
 * (п. 14): повторное «Найдено» кладёт новый.
 */
export async function reopenWarenschaden(id: string) {
  const session = await requireClaimsAccess();
  const orgId = session.organization.id;
  const tz = tzOf(session);
  const supabase = await createClient();
  const current = await readClaim(supabase, orgId, id);
  // «Без последствий» без бумаги в поиск не вернуть — правило в allowedWarenschadenActions.
  if (!allowedWarenschadenActions(current.status, { hasPaper: Boolean(current.received_on) }).includes("reopen")) {
    throw new ActionError("warenschaden_bad_transition");
  }

  const { holidays } = await orgHolidays(session);
  const proofs = current.status === "found" ? (current.proof_file_paths ?? []) : [];
  const sheets = current.split_file_paths ?? [];
  const patch: Record<string, unknown> = {
    status: "open",
    status_changed_at: new Date().toISOString(),
    closed_at: null,
    closing_note: "",
    search_due_at: searchDueAt(todayIn(tz), holidays, tz),
    company_eur: null,
    driver_eur: null,
    fault_level: null,
    split_comment: "",
    split_file_paths: [],
    split_decided_by: null,
    split_decided_at: null,
  };
  if (current.status === "found") patch.proof_file_paths = [];

  const { data, error } = await supabase
    .from("warenschaden_claims")
    .update(patch)
    .eq("id", current.id)
    .eq("organization_id", orgId)
    .eq("status", current.status)
    .select("id");
  if (error) throw dbError(error);
  if (!data?.length) throw new ActionError("warenschaden_bad_transition");

  await audit(session, current.id, "warenschaden_status_changed", { from: current.status, to: "open", note: null });
  const before = snapshotOf(current);
  if (before || sheets.length) {
    await audit(session, current.id, "warenschaden_split_changed", {
      from: before ? { ...before, files: sheets.length } : { files: sheets.length },
      to: null,
    });
  }

  revalidate();
  // Лист долей и подпись клиента прежнего итога больше ни к чему не относятся (п. 14):
  // удаляются по тому же правилу ссылок; повторный итог кладёт новые.
  const files = [...proofs, ...sheets];
  if (files.length) {
    const companyOrgIds = await companyOrgIdsOf(session.organization);
    await removeWarenschadenFiles(deletableWarenschadenPaths(files, companyOrgIds), session.organization);
  }
}

/** «Изменить доли» у закрытого «Потеряно» (ТЗ § 5.3: в конце месяца по каждому водителю). */
export async function setWarenschadenSplit(id: string, split: SplitInput) {
  const session = await requireClaimsAccess();
  const orgId = session.organization.id;
  const parsed = splitOf(split, orgId);
  const supabase = await createClient();
  const current = await readClaim(supabase, orgId, id);
  if (current.status !== "lost") throw new ActionError("warenschaden_bad_transition");

  const patch = splitPatch(session, num(current.amount_eur), parsed, current);
  const { data, error } = await supabase
    .from("warenschaden_claims")
    .update(patch)
    .eq("id", current.id)
    .eq("organization_id", orgId)
    .eq("status", "lost")
    .select("id");
  if (error) throw dbError(error);
  if (!data?.length) throw new ActionError("warenschaden_bad_transition");

  await audit(session, current.id, "warenschaden_split_changed", {
    from: snapshotOf(current),
    to: {
      company_eur: patch.company_eur,
      driver_eur: patch.driver_eur,
      fault_level: patch.fault_level,
      split_comment: patch.split_comment,
    },
  });
  revalidate();
}

// ─── Лента ───────────────────────────────────────────────────────────────────

export async function addWarenschadenComment(id: string, body: string, filePaths: string[]): Promise<string> {
  const session = await requireClaimsAccess();
  const orgId = session.organization.id;
  const trimmed = text(body);
  const paths = requireOwnPaths(filePaths, orgId);
  if (!trimmed && !paths.length) throw new ActionError("comment_empty");
  const supabase = await createClient();
  const { data: claim, error } = await supabase
    .from("warenschaden_claims")
    .select("id")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!claim) throw new ActionError("warenschaden_not_found");
  const commentId = await insertComment(supabase, orgId, id, session.userId, trimmed, paths);
  revalidatePath("/warenschaden", "layout");
  return commentId;
}

/**
 * Отмена ошибочного комментария. Update у `authenticated` отозван (267) — поэтому служебный
 * ключ, но только после гарда и проверки: строка своей организации, ещё не отменена,
 * отменяет автор или админ фирмы. Затем журнал и файлы (папки Warenschaden компании).
 */
export async function cancelWarenschadenComment(commentId: string) {
  const session = await requireClaimsAccess();
  const orgId = session.organization.id;
  const supabase = await createClient();
  const { data: row, error } = await supabase
    .from("warenschaden_comments")
    .select("id, claim_id, author_id, file_paths, removed_at")
    .eq("id", commentId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!row) throw new ActionError("warenschaden_not_found");
  const comment = row as { id: string; claim_id: string; author_id: string | null; file_paths: string[] | null; removed_at: string | null };
  const mayCancel = comment.author_id === session.userId || canAdmin(session);
  if (comment.removed_at || !mayCancel) throw new ActionError("comment_cancel_denied");

  const admin = createAdminClient();
  const { data: done, error: updError } = await admin
    .from("warenschaden_comments")
    .update({ removed_at: new Date().toISOString(), removed_by: session.userId, body: "", file_paths: [] })
    .eq("id", comment.id)
    .eq("organization_id", orgId)
    .is("removed_at", null)
    .select("id");
  if (updError) throw new Error(updError.message);
  if (!done?.length) throw new ActionError("comment_cancel_denied");

  const companyOrgIds = await companyOrgIdsOf(session.organization);
  const files = deletableWarenschadenPaths(comment.file_paths ?? [], companyOrgIds);
  // Отмена уже записана: сначала журнал, потом файлы — сбой уборки не должен ни потерять
  // событие, ни показать ошибку на сделанном действии.
  await audit(session, comment.claim_id, "warenschaden_comment_removed", { comment_id: comment.id, files: files.length });
  await removeWarenschadenFiles(files, session.organization);
  revalidatePath("/warenschaden", "layout");
}

// ─── Месяц ───────────────────────────────────────────────────────────────────

/**
 * «Оплачено фирмой за месяц» (ТЗ § 5.2): одна строка на организацию и месяц. `filePaths` —
 * весь список файлов выписки: убранные из него удаляются после записи.
 */
export async function saveWarenschadenMonth(
  month: string,
  input: { companyPaidEur: number; paidOn?: string | null; note?: string; filePaths?: string[] },
) {
  const session = await requireClaimsAccess();
  const orgId = session.organization.id;
  const first = monthStart(month);
  const paid = optionalAmount(input?.companyPaidEur);
  if (paid === null) throw new ActionError("invalid_payload");
  const paidOn = optionalDate(input.paidOn);
  const paths = input.filePaths !== undefined ? requireOwnPaths(input.filePaths, orgId) : undefined;

  const supabase = await createClient();
  const { data: prev, error: readError } = await supabase
    .from("warenschaden_months")
    .select("id, file_paths")
    .eq("organization_id", orgId)
    .eq("month", first)
    .maybeSingle();
  if (readError) throw new Error(readError.message);

  const row: Record<string, unknown> = {
    organization_id: orgId,
    month: first,
    company_paid_eur: paid,
    paid_on: paidOn,
    note: text(input.note),
    entered_by: session.userId,
    entered_at: new Date().toISOString(),
  };
  if (paths !== undefined) row.file_paths = paths;
  const { data, error } = await supabase
    .from("warenschaden_months")
    .upsert(row, { onConflict: "organization_id,month" })
    .select("id");
  if (error) throw dbError(error);
  if (!data?.length) throw new ActionError("errNoRightsHere");
  const monthId = (data[0] as { id: string }).id;

  const dropped =
    paths !== undefined ? ((prev as { file_paths: string[] | null } | null)?.file_paths ?? []).filter((p) => !paths.includes(p)) : [];
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "warenschaden_month",
    entityId: monthId,
    action: "warenschaden_month_saved",
    payload: { month: first, company_paid_eur: paid, paid_on: paidOn, files: paths?.length ?? null },
  });
  revalidatePath("/warenschaden", "layout");
  if (dropped.length) {
    const companyOrgIds = await companyOrgIdsOf(session.organization);
    await removeWarenschadenFiles(deletableWarenschadenPaths(dropped, companyOrgIds), session.organization);
  }
}

// ─── Удаление ────────────────────────────────────────────────────────────────

/**
 * Удаление требования насовсем (бумагу приложили не к той посылке). Порядок как у жалоб:
 * прочитать строку и пути под сессией (своя организация, RLS) → удалить служебным ключом
 * с `.select("id")` → журнал → файлы, только пути в папках Warenschaden компании. Delete у
 * authenticated отозван (268): прямой запрос не оставил бы ни события, ни уборки файлов
 * (как cancelComplaintComment). Ожидаемое при этом не пересоздаётся (кнопка «Ожидать UHB»
 * у жалобы — путь назад).
 */
export async function deleteWarenschaden(id: string) {
  const session = await requireClaimsAccess();
  const orgId = session.organization.id;
  const supabase = await createClient();
  const before = await readClaim(supabase, orgId, id);

  const { data: comments, error: commentsError } = await readAll<{ file_paths: string[] | null }>((from, to) =>
    supabase
      .from("warenschaden_comments")
      .select("file_paths")
      .eq("organization_id", orgId)
      .eq("claim_id", before.id)
      .order("created_at")
      .range(from, to),
  );
  if (commentsError) throw new Error(commentsError.message);

  const { data, error } = await createAdminClient()
    .from("warenschaden_claims")
    .delete()
    .eq("id", before.id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) throw new Error(error.message);
  if (!data?.length) throw new ActionError("delete_denied");

  const companyOrgIds = await companyOrgIdsOf(session.organization);
  const files = deletableWarenschadenPaths(
    [
      ...(before.source_file_paths ?? []),
      ...(before.proof_file_paths ?? []),
      ...(before.split_file_paths ?? []),
      ...comments.flatMap((c) => c.file_paths ?? []),
    ],
    companyOrgIds,
  );
  await audit(session, before.id, "warenschaden_deleted", {
    parcel_number: before.parcel_number,
    status: before.status,
    kind: before.kind,
    amount_eur: num(before.amount_eur),
    client_claim_no: before.client_claim_no,
    received_on: before.received_on,
    complaint_id: before.complaint_id,
    split: snapshotOf(before),
    files: files.length,
  });

  revalidate();
  await removeWarenschadenFiles([...new Set(files)], session.organization);
}

// ─── Ожидаемое вручную ───────────────────────────────────────────────────────

/**
 * «Ожидать UHB» у жалобы «потеряна» без требования (ошибка автоматического рождения или
 * после удаления требования). Возвращает id ожидаемого или null, если у жалобы уже есть
 * требование (п. 1).
 */
export async function expectWarenschaden(complaintId: string): Promise<string | null> {
  const session = await requireClaimsAccess();
  const orgId = session.organization.id;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("complaints")
    .select("id, status")
    .eq("id", complaintId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data || (data as { status: ComplaintStatus }).status !== "lost") throw new ActionError("complaint_not_found");
  const id = await expectWarenschadenForComplaint(session, complaintId);
  revalidate();
  return id;
}

// ─── Подсказки формы ─────────────────────────────────────────────────────────

export type WarenschadenLinkPreview = LinkDecision & {
  /** Имя депо, где нашлась жалоба (`other_depot`). */
  otherDepotName: string | null;
  complaint: {
    id: string;
    status: ComplaintStatus;
    occurred_on: string;
    driver_id: string | null;
    driverName: string;
    client_tour_no: string;
    delivered_at: string | null;
  } | null;
};

/** Автопроверка под полем посылки: что бумага значит для жалоб (тем же `decideLink`, что и запись). */
export async function previewWarenschadenLink(input: {
  parcelNumbers: string[];
  kind: WarenschadenKind;
}): Promise<WarenschadenLinkPreview> {
  const session = await requireClaimsAccess();
  const orgId = session.organization.id;
  const kind = requireKind(input?.kind);
  const bases = parcelBasesOf(Array.isArray(input.parcelNumbers) ? input.parcelNumbers : []);
  const supabase = await createClient();
  const hits = await findComplaintHits(supabase, session, bases);
  const link = decideLink(hits, kind, orgId);

  let otherDepotName: string | null = null;
  if (link.otherDepotOrgId) {
    const depot = session.depots.find((d) => d.id === link.otherDepotOrgId);
    const isHead = depot?.isHead || session.company?.id === link.otherDepotOrgId;
    // У основной локации имя часто пустое — тогда это имя компании (как depotLabel).
    otherDepotName = depot?.name || (isHead ? (session.company?.name ?? null) : null);
  }

  const main = hits.find((h) => h.id === link.complaintId) ?? null;
  let complaint: WarenschadenLinkPreview["complaint"] = null;
  if (main) {
    const names = main.driver_id ? await getComplaintPeopleNames(orgId, [main.driver_id]) : new Map<string, string>();
    complaint = {
      id: main.id,
      status: main.status,
      occurred_on: main.occurred_on,
      driver_id: main.driver_id,
      driverName: (main.driver_id && names.get(main.driver_id)) || "",
      client_tour_no: main.client_tour_no ?? "",
      delivered_at: main.delivered_at,
    };
  }
  return { ...link, otherDepotName, complaint };
}

/** Срок поиска до сохранения — тем же расчётом, что и при записи. */
export async function previewSearchDue(receivedOn: string): Promise<{ dueAt: string; stateMissing: boolean }> {
  const session = await requireClaimsAccess();
  const { holidays, stateMissing } = await orgHolidays(session);
  return { dueAt: searchDueAt(requireDate(receivedOn), holidays, tzOf(session)), stateMissing };
}

/** Водитель по плану на дату доставки — через функции базы (claims не читает employees). */
export async function previewWarenschadenDriver(input: {
  deliveredAt?: string | null;
  receivedOn: string;
  tourNumbers: string[];
}): Promise<DriverResolution> {
  const session = await requireClaimsAccess();
  const tz = tzOf(session);
  return resolveDriverServer(
    session.organization.id,
    {
      deliveredAt: optionalInstant(input?.deliveredAt, tz),
      receivedOn: requireDate(input.receivedOn),
      tourNumbers: Array.isArray(input.tourNumbers) ? input.tourNumbers.filter((n) => typeof n === "string") : [],
    },
    tz,
  );
}
