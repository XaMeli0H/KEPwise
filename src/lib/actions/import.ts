"use server";

import { importedStatusWarning } from "@/lib/import/status-check";
import { todayIn } from "@/lib/i18n/datetime";
import { ActionError } from "@/lib/actions/action-error";
import { readAll } from "@/lib/supabase/paged";
import { trackAction } from "@/lib/activity/track-server";

// Импорт данных из файла: один вызов пишет все подтверждённые разделы в
// правильном порядке (сотрудники → туры → машины → топливо → отпуска →
// повреждения), чтобы перекрёстные ссылки (водитель↔машина↔тур) сошлись.
// Каждый раздел проверяет право редактирования своего модуля; insert-only,
// существующие записи не трогаем.

import { revalidatePath } from "next/cache";
import { syncTankLitersLater } from "@/lib/telematics/kepgeo-tank-sync";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, editRefusalCode, getSessionContext, hasOrgContext, type OrgSessionContext } from "@/lib/auth/session";
import type { SessionContext } from "@/types/database";
import { isPickScope } from "@/lib/auth/scope";
import { t, resolveLocale } from "@/lib/i18n/messages";
import { zoneLabelKey } from "@/lib/fleet/damage-marks";
import { recordVehicleCatalog } from "@/lib/import/catalog";
import { normalizeMakeModel } from "@/lib/fleet/make-normalize";
import { syncVehicleAssignment } from "@/lib/fleet/assignment-server";
import { createAdminClient } from "@/lib/supabase/admin";
import { insertOdometerPoint, needsOdometerPoint } from "@/lib/fleet/odometer-point";
import {
  cardAmountClears,
  cardAmountFromFile,
  cardValues,
  employeeRowClears,
  employeeUpdatePatch,
  entitlementFromRow,
  employeeValues,
  policyValues,
  premiumFromRow,
  vehicleUpdatePatch,
  vehicleValues,
} from "@/lib/import/insert-values";
import { splitTourNumbers } from "@/lib/import/tour-list";
import { clearPatch } from "@/lib/import/clearing";
import { snapshotEntitlementBeforeChange } from "@/lib/personnel/entitlement-snapshot";
import { cardUniqueError } from "@/lib/cards/unique-error";
import { systemHandoverDate } from "@/lib/cards/journal-date";
import { CARD_CREATED_NOTE_KEY, IMPORT_HOLDER_NOTE_KEY, changedCardNumbers, holderChangeHandovers, statusReturnNoteKey, type HolderHandoverRow } from "@/lib/cards/holder-change";
import { recomputeQuietly } from "@/lib/fuel-audit/recompute-server";
import { currentAndPreviousHalves, recomputeFindingsQuietly } from "@/lib/fuel-audit/findings-server";
import { loadCompanyCards, type CompanyCard } from "@/lib/fuel-audit/query";
import { cardNumberElsewhere } from "@/lib/fuel-audit/company-check";
import { explainDbError } from "./explain-error";
import { seqCounter, snapshotBefore, snapshotCreated } from "@/lib/import/archive-writer";
import { buildAuditEvent } from "@/lib/audit/event";
import {
  inventoryErrorKey,
  insertValues,
  placeKey,
  planInventoryRows,
  type InventoryRowResult,
  type RoomToCreate,
} from "@/lib/import/inventory-rows";
import { loadInventoryContext } from "@/lib/import/inventory-server";
import { planFineRows } from "@/lib/import/fines-rows";
import { loadFinesContext } from "@/lib/import/fines-server";
import { inventoryOrgId } from "@/lib/inventory/org";
import { RUN_SECTION_MODULE, runMatchesPayload, type RunSection } from "@/lib/import/run-sheet";
import type {
  ImportPayload,
  ImportSummary,
  SectionSummary,
  VehicleCandidate,
  EmployeeCandidate,
  LeaveCandidate,
  DamageCandidate,
  FuelCardCandidate,
  InventoryCandidate,
  FineCandidate,
} from "@/lib/import/schema";

const norm = (s: string) => s.toUpperCase().replace(/\s+/g, "");
import { findByName, nameRefKeys } from "@/lib/import/name-keys";
import {
  EMPLOYEE_CARD_SELECT,
  employeeFillPatch,
  indexEmployeeCards,
  matchEmployeeCard,
  rowKeys,
  type EmployeeCard,
} from "@/lib/import/employee-fill";

/**
 * Причина отказа базы — словами и на языке человека.
 *
 * Список ошибок импорта показывается прямо на экране, поэтому текст Postgres в
 * него попадать не должен: «violates check constraint
 * "employees_licence_country_iso2"» не объясняет ничего и только пугает.
 */
function why(
  session: SessionContext,
  error: { code?: string | null; message?: string | null } | null | undefined,
): string {
  return t(resolveLocale(session.profile?.locale), explainDbError(error ?? {}));
}

type Db = Awaited<ReturnType<typeof createClient>>;

/**
 * Обновление строки, вернувшейся из нашей выгрузки. Пишем ТОЛЬКО заполненные
 * поля: пустая ячейка ничего не стирает — иначе одно случайное удаление в Excel
 * вычистило бы данные в базе. Чтобы очистить поле, есть карточка.
 * `organization_id` в условии обязателен: идентификатор пришёл из файла.
 */
async function updateRow(
  supabase: Db,
  table: "employees" | "vehicles" | "fuel_cards" | "vehicle_documents" | "inventory_items",
  orgId: string,
  id: string,
  patch: Record<string, unknown>,
  /** Опустевшие колонки строки: их надо именно стереть, а не пропустить. */
  // `[]` — очистка массива (категории прав): в колонку not null default '{}'
  // нельзя писать null, поэтому пустота у неё своя.
  clear?: Record<string, "" | null | readonly string[]>,
  /**
   * Загрузка, к которой относится правка. Есть — снимаем прежнее значение
   * ДО записи: после неё снимать уже нечего, и откат по строке станет
   * невозможен. Нет — импорт идёт как раньше (например, из старого клиента).
   */
  archive?: {
    runId: string | null | undefined;
    seq: () => number;
    /** Организация загрузки, если строка лежит в другой (вещи «Инвентаря» — на голове). */
    orgId?: string;
  },
): Promise<string | null> {
  const clean: Record<string, unknown> = {
    ...Object.fromEntries(
      Object.entries(patch).filter(([, v]) => v !== undefined && v !== null && v !== ""),
    ),
    ...(clear ?? {}),
  };
  if (!Object.keys(clean).length) return null;
  if (archive?.runId) {
    const snapErr = await snapshotBefore(supabase, archive.runId, archive.orgId ?? orgId, table, id, archive.seq(), orgId);
    // Снимок не удался — говорим об этом, но запись не отменяем: человек
    // пришёл импортировать, а не архивировать. Зато он узнает, что откат по
    // этой строке работать не будет.
    if (snapErr) return snapErr;
  }
  // `.select("id")` не для данных, а ради счётчика строк: без него UPDATE,
  // не нашедший ни одной записи, возвращает успех. Подделанный или чужой
  // record_id давал «обновлено: 1» и ссылку на несуществующую карточку.
  const { data, error } = await supabase
    .from(table)
    .update(clean)
    .eq("id", id)
    .eq("organization_id", orgId)
    .select("id");
  if (error) return error.message;
  return data?.length ? null : "record_not_found";
}

function section(): SectionSummary {
  return { inserted: 0, skipped: 0, duplicates: [], errors: [], created: [] };
}

async function employeeMap(
  supabase: Db,
  orgId: string,
  /**
   * Только работающие. Карту нельзя выдать уволенному: форма это запрещает
   * (`recordHandover` → `errCardNotAvailable`), а файл раньше мог — и записывал такую выдачу
   * в журнал передач (решение контролёра 23).
   */
  opts: { activeOnly?: boolean } = {},
): Promise<Map<string, string>> {
  const query = supabase
    .from("employees")
    .select("id, full_name, employee_code")
    .eq("organization_id", orgId);
  const { data } = await (opts.activeOnly ? query.is("archived_at", null) : query);
  const map = new Map<string, string>();
  for (const e of data ?? []) {
    for (const k of nameRefKeys(e.full_name)) map.set(k, e.id);
    if (e.employee_code) map.set(norm(e.employee_code), e.id);
  }
  return map;
}

async function vehicleMap(supabase: Db, orgId: string): Promise<Map<string, string>> {
  const { data } = await supabase
    .from("vehicles")
    .select("id, plate_number, fleet_number")
    .eq("organization_id", orgId);
  const map = new Map<string, string>();
  for (const v of data ?? []) {
    if (v.plate_number) map.set(norm(v.plate_number), v.id);
    if (v.fleet_number) map.set(norm(v.fleet_number), v.id);
  }
  return map;
}

async function importEmployees(
  supabase: Db,
  session: SessionContext,
  rows: EmployeeCandidate[],
  archive: { runId: string | null | undefined; seq: () => number },
  /** Сюда складываются строки, дополнившие существующую карточку: машину им не закрепляем. */
  filledRows?: Set<EmployeeCandidate>,
): Promise<SectionSummary> {
  const out = section();
  const orgId = session.organization!.id;
  // Карточки целиком — по полям, которые строка файла может дописать в пустые
  // (employee-fill.ts). Совпадение решается здесь заново: пометке предпросмотра
  // (`fill_fields`) сервер не верит.
  const cards = await readAll<EmployeeCard>((from, to) =>
    supabase
      .from("employees")
      .select(EMPLOYEE_CARD_SELECT)
      .eq("organization_id", orgId)
      .order("id")
      .range(from, to) as unknown as PromiseLike<{ data: EmployeeCard[] | null; error: { message: string } | null }>,
  );
  if (cards.error) {
    // Не прочитали существующих — не можем отличить нового человека от
    // заведённого: лучше не писать ничего, чем завести второго такого же.
    out.errors.push(why(session, cards.error));
    out.skipped = rows.length;
    return out;
  }
  const cardIndex = indexEmployeeCards(cards.data);
  const seen = new Set<string>();
  // Тур — свойство водителя: номера из строки сотрудника ведут к tours. Туров у
  // человека может быть несколько («6402, 6403»), поэтому список пар, а не Map.
  const tourOf: TourClaim[] = [];

  for (const r of rows) {
    const name = r.full_name?.trim();
    if (!name) {
      out.skipped++;
      continue;
    }
    if (r.update && r.record_id) {
      // Те же колонки, что у вставки (employeeUpdatePatch): свой список полей
      // здесь однажды уже разъехался — правка почты в файле пропадала молча.
      // updateRow выбрасывает из патча пустое; опустевшую ячейку закроет clearPatch.
      // Новое право отпуска — как в карточке: прошлым годам сначала пишется
      // СТАРОЕ право (снимок), иначе перенос задним числом сдвинулся бы молча.
      // Снимок не удался — строку не трогаем: сдвинутый перенос хуже отказа.
      const patch = employeeUpdatePatch(r, name);
      const clears = employeeRowClears(r, patch);
      // Опустевшая ячейка права — тоже смена (на «не указано»): она приходит
      // очисткой, а не патчем, и без снимка прошлые годы потеряли бы право.
      const nextEntitlement = entitlementFromRow(patch, clears);
      if (nextEntitlement !== undefined) {
        try {
          await snapshotEntitlementBeforeChange(
            supabase,
            { orgId, userId: session.userId, timezone: session.organization!.timezone },
            r.record_id,
            nextEntitlement,
          );
        } catch (e) {
          out.errors.push(`${name}: ${t(resolveLocale(session.profile?.locale), e instanceof ActionError ? e.digest : "errSaveFailed")}`);
          out.skipped++;
          continue;
        }
      }
      // Очистка — опустевшие ячейки выгрузки и то, что строка стирает сама
      // (неразобранная «Anschrift», «нет» у Probezeit): см. employeeRowClears.
      const err = await updateRow(supabase, "employees", orgId, r.record_id, patch, clears, archive);
      if (err) {
        out.errors.push(`${name}: ${err}`);
        out.skipped++;
      } else {
        out.updated = (out.updated ?? 0) + 1;
        out.created?.push({ id: r.record_id, label: name });
        // Туры водителя — и при обновлении: раньше колонка «Тур» работала только
        // для новых людей, и тур, вписанный в выгрузку, не доезжал никуда.
        for (const number of splitTourNumbers(r.tour_number)) {
          tourOf.push({ number, employeeId: r.record_id, label: name });
        }
      }
      continue;
    }
    // Повтор внутри файла — дубль: карточку дописывает только первая строка.
    const keys = rowKeys({ ...r, full_name: name });
    const repeat = keys.some((k) => seen.has(k));
    for (const k of keys) seen.add(k);
    const match = matchEmployeeCard(cardIndex, { ...r, full_name: name });
    // Несколько подходящих карточек, номер и имя ведут к разным людям или
    // карточка в архиве — не угадываем, чужому не пишем, архив не дописываем:
    // строка остаётся дублем, как до 17.10.
    if (repeat || match.kind === "ambiguous" || match.kind === "conflict" || match.kind === "archived") {
      out.duplicates.push(name);
      out.skipped++;
      continue;
    }
    if (match.kind === "one") {
      // Уже заведённая карточка (часто короткая: имя и почта, под доступ) —
      // дописываем ТОЛЬКО её пустые поля; заполненное не трогаем никогда.
      // Патч считаем по карточке, прочитанной прямо перед записью, а не по
      // выборке начала загрузки: поле, которое за это время заполнили руками,
      // файл не перепишет.
      const { data: fresh, error: freshErr } = await supabase
        .from("employees")
        .select(EMPLOYEE_CARD_SELECT)
        .eq("id", match.card.id)
        .eq("organization_id", orgId)
        .maybeSingle();
      if (freshErr) {
        out.errors.push(`${name}: ${why(session, freshErr)}`);
        out.skipped++;
        continue;
      }
      const card = fresh as unknown as EmployeeCard | null;
      const patch = card && !card.archived_at ? employeeFillPatch(card, r, name) : {};
      if (!Object.keys(patch).length) {
        out.duplicates.push(name);
        out.skipped++;
        continue;
      }
      // Право отпуска появилось впервые — прошлым годам сначала пишется
      // прежнее «не указано», как в карточке и в ветке обновления.
      if (typeof patch.vacation_days_per_year === "number") {
        try {
          await snapshotEntitlementBeforeChange(
            supabase,
            { orgId, userId: session.userId, timezone: session.organization!.timezone },
            match.card.id,
            patch.vacation_days_per_year,
          );
        } catch (e) {
          out.errors.push(`${name}: ${t(resolveLocale(session.profile?.locale), e instanceof ActionError ? e.digest : "errSaveFailed")}`);
          out.skipped++;
          continue;
        }
      }
      // updateRow снимает строку ДО записи — откат загрузки вернёт поля пустыми.
      const err = await updateRow(supabase, "employees", orgId, match.card.id, patch, undefined, archive);
      if (err) {
        out.errors.push(`${name}: ${err}`);
        out.skipped++;
      } else {
        out.filled = (out.filled ?? 0) + 1;
        out.created?.push({ id: match.card.id, label: name });
        // Туры и машина — не поля карточки: дополнение их не трогает.
        filledRows?.add(r);
      }
      continue;
    }
    const { data: inserted, error } = await supabase
      .from("employees")
      .insert(employeeValues(orgId, r, name))
      .select("id")
      .single();
    if (error || !inserted) {
      out.errors.push(`${name}: ${why(session, error)}`);
      out.skipped++;
      continue;
    }
    out.inserted++;
    out.created?.push({ id: inserted.id, label: name });
    // Созданную строку тоже отмечаем: при откате она уходит в архив.
    const snapErr = await snapshotCreated(supabase, archive.runId, orgId, "employees", inserted.id, archive.seq());
    if (snapErr) out.errors.push(`${name}: ${snapErr}`);
    for (const number of splitTourNumbers(r.tour_number)) {
      tourOf.push({ number, employeeId: inserted.id, label: name });
    }
  }

  // Туры — не кадровый модуль: RLS требует fleet или scheduling, а секция
  // сотрудников гейтится по hr. Без этой проверки hr-редактор получал бы в
  // отчёт сырое сообщение RLS вместо честного «нет прав на туры».
  const canTours =
    canEditModule(session, "fleet") || canEditModule(session, "scheduling");
  if (tourOf.length && !canTours) {
    out.errors.push(t(resolveLocale(session.profile?.locale), "forbidden"));
  } else if (tourOf.length) {
    await attachTours(supabase, session, orgId, tourOf, out.errors, archive);
  }
  return out;
}


/**
 * Полис машины из строки файла — в реестр страховок. Ошибка не валит импорт:
 * машина уже заведена, а полис человек допишет в разделе «Страховки».
 */
/**
 * Гарантия дилера — документ типа warranty (123), не поле машины. Файл может
 * и обновить существующую машину: тогда правим её документ гарантии (последний
 * по сроку), а не заводим второй; нет документа — создаём. Обе ветки под
 * снимком архива, чтобы откат загрузки работал и по гарантии.
 */
async function saveWarranty(
  supabase: Db,
  session: SessionContext,
  orgId: string,
  vehicleId: string,
  r: { warranty_until?: string | null; warranty_dealer_name?: string | null },
  errors: string[],
  label: string,
  archive: { runId: string | null | undefined; seq: () => number },
) {
  if (!r.warranty_until && !r.warranty_dealer_name) return;
  const { data: current } = await supabase
    .from("vehicle_documents")
    .select("id")
    .eq("organization_id", orgId)
    .eq("vehicle_id", vehicleId)
    .eq("doc_type", "warranty")
    .order("expires_on", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  if (current) {
    const err = await updateRow(supabase, "vehicle_documents", orgId, current.id, {
      provider: r.warranty_dealer_name,
      expires_on: r.warranty_until,
    }, undefined, archive);
    if (err) errors.push(`${label} (Garantie): ${err}`);
    return;
  }
  const { data: wDoc, error: wErr } = await supabase
    .from("vehicle_documents")
    .insert({
      organization_id: orgId,
      vehicle_id: vehicleId,
      doc_type: "warranty",
      provider: r.warranty_dealer_name ?? null,
      expires_on: r.warranty_until ?? null,
    })
    .select("id")
    .single();
  if (wErr) errors.push(`${label} (Garantie): ${why(session, wErr)}`);
  if (wDoc) {
    const snapErr = await snapshotCreated(supabase, archive.runId, orgId, "vehicle_documents", wDoc.id, archive.seq());
    if (snapErr) errors.push(`${label}: ${snapErr}`);
  }
}

/**
 * TÜV/HU — документ `tuv_hu`, не поле машины. Та же схема, что у гарантии:
 * у существующей машины правим её последний по сроку документ TÜV (как правка
 * в карточке), нет документа — заводим. Обе ветки под снимком архива, чтобы
 * откат загрузки вернул и срок TÜV. Раньше ветка обновления колонку не читала
 * вовсе: новая дата HU в вернувшейся выгрузке пропадала молча, и напоминание
 * о просроченном TÜV продолжало гореть.
 */
async function saveTuv(
  supabase: Db,
  session: SessionContext,
  orgId: string,
  vehicleId: string,
  tuvUntil: string | null | undefined,
  errors: string[],
  label: string,
  archive: { runId: string | null | undefined; seq: () => number },
) {
  if (!tuvUntil) return;
  const { data: current, error: readErr } = await supabase
    .from("vehicle_documents")
    .select("id, expires_on")
    .eq("organization_id", orgId)
    .eq("vehicle_id", vehicleId)
    .eq("doc_type", "tuv_hu")
    .order("expires_on", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  if (readErr) return void errors.push(`${label} (TÜV): ${why(session, readErr)}`);
  if (current) {
    // Та же дата — писать нечего: иначе каждая повторная загрузка файла давала бы
    // снимок и «правку после импорта» на пустом месте.
    if (current.expires_on === tuvUntil) return;
    const err = await updateRow(supabase, "vehicle_documents", orgId, current.id, {
      expires_on: tuvUntil,
    }, undefined, archive);
    if (err) errors.push(`${label} (TÜV): ${err}`);
    return;
  }
  const { data: created, error } = await supabase
    .from("vehicle_documents")
    .insert({
      organization_id: orgId,
      vehicle_id: vehicleId,
      doc_type: "tuv_hu",
      expires_on: tuvUntil,
    })
    .select("id")
    .single();
  if (error) errors.push(`${label} (TÜV): ${why(session, error)}`);
  if (created) {
    const snapErr = await snapshotCreated(supabase, archive.runId, orgId, "vehicle_documents", created.id, archive.seq());
    if (snapErr) errors.push(`${label}: ${snapErr}`);
  }
}

/**
 * Водитель существующей машины из колонки «Водитель». Машина следует за
 * водителем: смена водителя в файле — это смена закрепления, с историей
 * (syncVehicleAssignment), как в форме. Один водитель — одна машина: если у
 * человека уже есть другая, не перехватываем, а объясняем. Пустая ячейка
 * водителя не снимает — как и всё в импорте.
 */
async function setVehicleDriver(
  supabase: Db,
  session: SessionContext,
  orgId: string,
  vehicleId: string,
  driverId: string,
  driverRef: string,
  errors: string[],
  label: string,
  archive: { runId: string | null | undefined; seq: () => number },
  fuelTouch: FuelTouch,
): Promise<void> {
  const locale = resolveLocale(session.profile?.locale);
  const { data: current, error: readErr } = await supabase
    .from("vehicles")
    .select("assigned_employee_id")
    .eq("id", vehicleId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (readErr || !current) return void errors.push(`${label}: ${why(session, readErr)}`);
  const before = (current.assigned_employee_id as string | null) ?? null;
  if (before === driverId) return;
  // Уволенному машину не закрепляют — как и в форме.
  const { data: person } = await supabase
    .from("employees")
    .select("archived_at")
    .eq("id", driverId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!person || person.archived_at) {
    return void errors.push(`${label}: ${t(locale, person ? "importEmployeeDismissed" : "errEmployeeNotFound")} — ${driverRef}`);
  }
  const { data: other } = await supabase
    .from("vehicles")
    .select("id")
    .eq("organization_id", orgId)
    .eq("assigned_employee_id", driverId)
    .eq("is_archived", false)
    .neq("id", vehicleId)
    .limit(1);
  if (other?.length) {
    return void errors.push(`${label}: ${t(locale, "importDriverHasVehicle").replace("{n}", driverRef)}`);
  }
  const snapErr = await snapshotBefore(supabase, archive.runId, orgId, "vehicles", vehicleId, archive.seq());
  if (snapErr) errors.push(`${label}: ${snapErr}`);
  // Водитель из файла — сервисным ключом (265): сессия пользователя меняет водителя
  // машины только актом, а импорт ставит его из файла по решению владельца (17.10).
  // Право «Автопарк: изменять» проверил importAll; машина и водитель — из выборок
  // этой организации, и правка привязана к ней же.
  const admin = createAdminClient();
  const { data: moved, error } = await admin
    .from("vehicles")
    .update({ assigned_employee_id: driverId })
    .eq("id", vehicleId)
    .eq("organization_id", orgId)
    .select("id");
  if (error) {
    const busy = error.message.includes("vehicles_unique_active_driver");
    return void errors.push(`${label}: ${busy ? t(locale, "importDriverHasVehicle").replace("{n}", driverRef) : why(session, error)}`);
  }
  if (!moved?.length) return void errors.push(`${label}: ${t(locale, "errNoRightsHere")}`);
  try {
    if (await syncVehicleAssignment(admin, orgId, vehicleId, driverId, session.userId)) {
      fuelTouch.vehicleIds.add(vehicleId);
      fuelTouch.employeeIds.add(driverId);
      if (before) fuelTouch.employeeIds.add(before);
    }
  } catch (e) {
    errors.push(`${label}: ${e instanceof Error ? e.message : "error"}`);
  }
}

async function saveInsurance(
  supabase: Db,
  session: SessionContext,
  orgId: string,
  vehicleId: string,
  r: VehicleCandidate,
  errors: string[],
  label: string,
  archive: { runId: string | null | undefined; seq: () => number },
): Promise<void> {
  const values = policyValues(r);
  const premium = premiumFromRow(r);
  if (!Object.keys(values).length && !premium) return;

  // Полис у машины может быть не один (старый и продлённый) — правим свежайший.
  const { data: existing } = await supabase
    .from("insurance_policies")
    .select("id")
    .eq("organization_id", orgId)
    .eq("scope", "vehicle")
    .eq("vehicle_id", vehicleId)
    .order("expires_on", { ascending: false, nullsFirst: false })
    .limit(1);

  let policyId = existing?.[0]?.id as string | undefined;
  if (policyId) {
    if (Object.keys(values).length) {
      const snapErr = await snapshotBefore(supabase, archive.runId, orgId, "insurance_policies", policyId, archive.seq());
      if (snapErr) errors.push(`${label}: ${snapErr}`);
      const { error } = await supabase
        .from("insurance_policies")
        .update(values)
        .eq("id", policyId)
        .eq("organization_id", orgId);
      if (error) return void errors.push(`${label} (Versicherung): ${why(session, error)}`);
    }
  } else {
    // Вид обязателен в реестре, а в файле его могли не указать. Haftpflicht —
    // единственное честное умолчание: она обязательна по закону у любой машины.
    const { data: created, error } = await supabase
      .from("insurance_policies")
      .insert({
        organization_id: orgId,
        scope: "vehicle",
        vehicle_id: vehicleId,
        kind: "kfz_haftpflicht",
        ...values,
      })
      .select("id")
      .single();
    if (error || !created) {
      return void errors.push(`${label} (Versicherung): ${why(session, error)}`);
    }
    policyId = created.id;
    const snapErr = await snapshotCreated(supabase, archive.runId, orgId, "insurance_policies", created.id, archive.seq());
    if (snapErr) errors.push(`${label}: ${snapErr}`);
  }

  if (!premium || !policyId) return;

  // Взносы append-only: цену не правят, а добавляют новой ступенью. Поэтому
  // пишем только когда она действительно изменилась, иначе каждая загрузка
  // файла плодила бы одинаковые строки и рисовала выдуманный рост цены.
  const { data: last } = await supabase
    .from("insurance_premiums")
    .select("valid_from, amount, period")
    .eq("policy_id", policyId)
    .order("valid_from", { ascending: false })
    .limit(1);
  const latest = last?.[0];
  const same = latest && Number(latest.amount) === premium.amount && latest.period === premium.period;
  const today = todayIn(session.organization!.timezone);
  // Ступень за сегодня уже есть — переписать её нельзя (UPDATE отозван), да и
  // не нужно: история за день одна.
  if (same || latest?.valid_from === today) return;

  const { data: createdPrem, error: premErr } = await supabase
    .from("insurance_premiums")
    .insert({
      organization_id: orgId,
      policy_id: policyId,
      valid_from: today,
      amount: premium.amount,
      period: premium.period,
    })
    .select("id")
    .single();
  if (premErr) errors.push(`${label} (Beitrag): ${why(session, premErr)}`);
  if (createdPrem) {
    const snapErr = await snapshotCreated(supabase, archive.runId, orgId, "insurance_premiums", createdPrem.id, archive.seq());
    if (snapErr) errors.push(`${label}: ${snapErr}`);
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Строка файла говорит: тур `number` — у этого человека. */
type TourClaim = { number: string; employeeId: string; label: string };

/**
 * Туры водителя из листа сотрудников — и для новых, и для обновлённых строк.
 *
 * Водитель — якорь: тур закрепляется за человеком (`tours.assigned_employee_id`),
 * машина следует за ним сама. Правила:
 * - тур уже у этого человека — ничего не пишем (повторная загрузка не плодит снимков);
 * - тур свободен (или в архиве) — закрепляем и возвращаем в работу, как кнопка
 *   в карточке (createTourForEmployee);
 * - тур у ДРУГОГО человека — не перехватываем, а говорим об этом: перевесить тур
 *   файлом по ошибке в одной ячейке слишком легко, для этого есть карточка;
 * - тура нет вовсе — заводим сразу закреплённым. Отдельного «сначала завести,
 *   потом закрепить» нет: тур, который не удалось закрепить, остался бы сиротой.
 * Пустая ячейка ничего не снимает — как и везде в импорте.
 */
async function attachTours(
  supabase: Db,
  session: SessionContext,
  orgId: string,
  claims: TourClaim[],
  errors: string[],
  archive: { runId: string | null | undefined; seq: () => number },
): Promise<void> {
  const locale = resolveLocale(session.profile?.locale);
  const { data: existing, error: readErr } = await supabase
    .from("tours")
    .select("id, tour_number, assigned_employee_id, is_active")
    .eq("organization_id", orgId);
  if (readErr) {
    errors.push(why(session, readErr));
    return;
  }
  type TourRow = { id: string; tour_number: string; assigned_employee_id: string | null; is_active: boolean };
  const byNumber = new Map<string, TourRow>();
  for (const tr of (existing ?? []) as TourRow[]) byNumber.set(norm(tr.tour_number), tr);

  for (const { number, employeeId, label } of claims) {
    // id идёт в строку фильтра `.or(...)` ниже — только настоящий uuid.
    if (!UUID_RE.test(employeeId)) continue;
    const tour = byNumber.get(norm(number));
    if (tour?.assigned_employee_id === employeeId && tour.is_active) continue;
    if (tour?.assigned_employee_id && tour.assigned_employee_id !== employeeId) {
      errors.push(`${label}: ${t(locale, "importTourTakenByOther").replace("{n}", number)}`);
      continue;
    }
    if (tour) {
      const snapErr = await snapshotBefore(supabase, archive.runId, orgId, "tours", tour.id, archive.seq());
      if (snapErr) errors.push(`Tour ${number}: ${snapErr}`);
      // Условие на «свободен или уже наш»: между чтением и записью тур мог уйти
      // другому — чужое закрепление не перетираем.
      const { data: taken, error } = await supabase
        .from("tours")
        .update({ assigned_employee_id: employeeId, is_active: true })
        .eq("id", tour.id)
        .eq("organization_id", orgId)
        .or(`assigned_employee_id.is.null,assigned_employee_id.eq.${employeeId}`)
        .select("id");
      if (error) errors.push(`Tour ${number}: ${why(session, error)}`);
      else if (!taken?.length) errors.push(`${label}: ${t(locale, "importTourTakenByOther").replace("{n}", number)}`);
      else {
        byNumber.set(norm(number), { ...tour, assigned_employee_id: employeeId, is_active: true });
        if (tour.assigned_employee_id !== employeeId) {
          await logTourAssigned(supabase, session, orgId, tour.id, employeeId, number, errors);
        }
      }
      continue;
    }
    const { data: created, error } = await supabase
      .from("tours")
      .insert({ organization_id: orgId, tour_number: number, is_active: true, assigned_employee_id: employeeId })
      .select("id")
      .single();
    if (error || !created) {
      errors.push(`Tour ${number}: ${why(session, error)}`);
      continue;
    }
    byNumber.set(norm(number), { id: created.id, tour_number: number, assigned_employee_id: employeeId, is_active: true });
    await logTourAssigned(supabase, session, orgId, created.id, employeeId, number, errors);
    // Созданный импортом тур — под откат: иначе после отката сотрудник уходил
    // в архив, а его тур оставался активным и закреплённым за архивным.
    const snapErr = await snapshotCreated(supabase, archive.runId, orgId, "tours", created.id, archive.seq());
    if (snapErr) errors.push(`Tour ${number}: ${snapErr}`);
  }
}

/**
 * Закрепление тура импортом — в журнал тура, как закрепление на экране (scheduling.ts:
 * `assigned`, `{ employee_id }`). По последнему событию assigned/unassigned жалобы
 * определяют, кто вёз тур (258, driver-resolve): без события импорт молча менял бы
 * водителя тура, а жалоба называла бы прежнего уверенно, без «проверить».
 */
async function logTourAssigned(
  supabase: Db,
  session: SessionContext,
  orgId: string,
  tourId: string,
  employeeId: string,
  number: string,
  errors: string[],
): Promise<void> {
  const { error } = await supabase.from("audit_log").insert(
    buildAuditEvent({
      organizationId: orgId,
      actorId: session.userId,
      entityType: "tour",
      entityId: tourId,
      action: "assigned",
      payload: { employee_id: employeeId, source: "import" },
    }),
  );
  if (error) errors.push(`Tour ${number}: ${why(session, error)}`);
}

async function ensureTours(
  supabase: Db,
  session: SessionContext,
  orgId: string,
  tourNumbers: string[],
  errors: string[],
  archive: { runId: string | null | undefined; seq: () => number },
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const { data } = await supabase
    .from("tours")
    .select("id, tour_number")
    .eq("organization_id", orgId);
  for (const tr of data ?? []) map.set(norm(tr.tour_number), tr.id);

  for (const number of new Set(tourNumbers.map((n) => n.trim()).filter(Boolean))) {
    if (map.has(norm(number))) continue;
    const { data: ins, error } = await supabase
      .from("tours")
      .insert({ organization_id: orgId, tour_number: number, is_active: true })
      .select("id")
      .single();
    if (error || !ins) {
      errors.push(`Tour ${number}: ${why(session, error)}`);
      continue;
    }
    map.set(norm(number), ins.id);
    // Созданный импортом тур — под откат: иначе после отката сотрудник уходил
    // в архив, а его тур оставался активным и закреплённым за архивным.
    const snapErr = await snapshotCreated(supabase, archive.runId, orgId, "tours", ins.id, archive.seq());
    if (snapErr) errors.push(`Tour ${number}: ${snapErr}`);
  }
  return map;
}

/**
 * Кого в этой загрузке задело так, что привязка заправок могла измениться (спек § 5.1):
 * водители и машины сменившихся закреплений, карты с новыми строками журнала. Копим id,
 * а не пересчитываем на месте: файл меняет десятки строк, и пересчёт на каждую перебрал
 * бы таблицу заправок столько же раз. Пересчёт зовёт `importAll` — один раз в конце и
 * только по этому (полный проход — за кнопкой «Пересчитать», см. RecomputeScope).
 *
 * `cardNumbers` — отдельное измерение, без него была дыра: заправки, загруженные когда
 * карты в реестре ещё не было, лежат как «карта неизвестна» с `card_id = null`, и по
 * `card_id` их не найти. Файл, заводящий карту, обязан отдать её НОМЕР — резолвер ищет
 * карту именно по `card_number_raw`.
 */
type FuelTouch = {
  employeeIds: Set<string>;
  vehicleIds: Set<string>;
  cardIds: Set<string>;
  cardNumbers: Set<string>;
};

/**
 * Пробег машины из файла — точка журнала пробега, а не только колонка.
 *
 * Без неё в первый же день у пилота выходило вот что: карточка каждой машины
 * показывает километраж, а аудит топлива по всему парку пишет «нужна вторая
 * точка» — расход считается по точкам журнала, и импортированное число для него
 * не существует. Первое же аннулирование любой точки такой машины стирало и
 * саму колонку: триггер 157 пересчитывает её по живым точкам.
 *
 * Источник — `manual`: число написал человек в таблице, а не прибор. Своего
 * значения `import` в check-констрейнте таблицы нет, и выдумать его здесь
 * нельзя — это была бы правка применённой миграции.
 *
 * `comparePrevious` — для строк, которые импорт ОБНОВЛЯЕТ: повторная загрузка
 * того же файла иначе плодила бы точки с одним числом, а две точки с одним
 * показанием в разные дни дают интервал «ноль километров за неделю» — готовую
 * находку аудита на пустом месте.
 */
async function writeVehicleOdometer(
  supabase: Db,
  orgId: string,
  actorId: string,
  vehicleId: string,
  odometer: number | null | undefined,
  label: string,
  errors: string[],
  comparePrevious = false,
): Promise<void> {
  if (!needsOdometerPoint(odometer)) return;
  if (comparePrevious) {
    const { data: before } = await supabase
      .from("vehicles")
      .select("current_odometer")
      .eq("id", vehicleId)
      .eq("organization_id", orgId)
      .maybeSingle();
    if (!needsOdometerPoint(odometer, (before?.current_odometer as number | undefined) ?? null)) return;
  }
  const err = await insertOdometerPoint(supabase, {
    orgId,
    vehicleId,
    odometer,
    recordedBy: actorId,
    source: "manual",
  });
  // Как и у остальных записей раздела: строка файла не роняет импорт целиком,
  // но человек видит в списке ошибок, что пробег этой машины не записан.
  if (err) errors.push(`${label}: ${err}`);
}

async function importVehiclesSection(
  supabase: Db,
  session: SessionContext,
  rows: VehicleCandidate[],
  employees: Map<string, string>,
  archive: { runId: string | null | undefined; seq: () => number },
  fuelTouch: FuelTouch,
): Promise<SectionSummary> {
  const out = section();
  const orgId = session.organization!.id;
  // Названия заведённой техники уходят в общий справочник: следующей компании
  // они подскажутся сами (миграция 084).
  const added: { make?: string; model?: string }[] = [];

  // Дубликаты ловим по госномеру: номер в парке теперь выдаёт БД автоматически
  // (миграция 063), в файле его может не быть вовсе.
  const { data: existing } = await supabase
    .from("vehicles")
    .select("plate_number")
    .eq("organization_id", orgId);
  const taken = new Set((existing ?? []).map((v) => norm(v.plate_number ?? "")));
  const seen = new Set<string>();
  // Туры заводим только под НОВЫЕ машины и только первый из ячейки — ровно тот,
  // что ляжет в `vehicles.tour_id`. У обновляемой машины колонка «Тур» — производная
  // от водителя (выгрузка берёт её с его туров), закрепляют тур в листе сотрудников.
  // Раньше сюда шли номера всех строк, и тур из обновлённой строки заводился, ни к
  // кому не прикреплённый.
  const firstTour = (r: VehicleCandidate) => splitTourNumbers(r.tour_number)[0];
  const tours = await ensureTours(
    supabase,
    session,
    orgId,
    rows.filter((r) => !(r.update && r.record_id)).map((r) => firstTour(r) ?? ""),
    out.errors,
    archive,
  );
  const locale = resolveLocale(session.profile?.locale);

  for (const r of rows) {
    // fleet — ярлык строки для ошибок/дублей (госномер или номер из файла).
    const fleet = (r.plate_number || r.fleet_number || "").trim();
    if (!fleet) {
      out.skipped++;
      continue;
    }
    // «MB Sprinter» → Mercedes-Benz + Sprinter один раз на строку: и в
    // обновление, и в справочник уходит то же, что кладёт vehicleValues при
    // вставке; сырые make/model в базу не попадают ни одной веткой.
    const mm = normalizeMakeModel(r.make, r.model);
    const make = r.make ? mm.make : r.make;
    const model = mm.model || r.model;
    if (r.update && r.record_id) {
      // Колонки — те же, что у вставки (vehicleUpdatePatch), кроме осознанных
      // отличий: пробег уходит точкой журнала ниже, статус — только из файла.
      const patch = vehicleUpdatePatch(r);
      patch.make = make;
      patch.model = model;
      const err = await updateRow(
        supabase, "vehicles", orgId, r.record_id, patch,
        clearPatch("vehicles", r.cleared ?? []), archive,
      );
      if (err) {
        out.errors.push(`${fleet}: ${err}`);
        out.skipped++;
      } else {
        out.updated = (out.updated ?? 0) + 1;
        out.created?.push({ id: r.record_id, label: fleet });
        added.push({ make, model });
        // Статус из файла при открытом ремонте база не принимает (триггер 248, спек § 3.7):
        // остальные колонки сохранены, а про статус говорим строкой предупреждения.
        const statusWarning = await importedStatusWarning(supabase, {
          orgId,
          vehicleId: r.record_id,
          requested: r.status,
          label: fleet,
          locale,
        });
        if (statusWarning) out.errors.push(statusWarning);
        await writeVehicleOdometer(
          supabase, orgId, session.userId, r.record_id, r.current_odometer, fleet, out.errors, true,
        );
        await saveInsurance(supabase, session, orgId, r.record_id, r, out.errors, fleet, archive);
        await saveWarranty(supabase, session, orgId, r.record_id, r, out.errors, fleet, archive);
        await saveTuv(supabase, session, orgId, r.record_id, r.tuv_until, out.errors, fleet, archive);
        if (r.driver_ref) {
          const driverId = employees.get(norm(r.driver_ref));
          if (!driverId) {
            out.errors.push(`${fleet}: ${t(locale, "errEmployeeNotFound")} — ${r.driver_ref}`);
          } else {
            await setVehicleDriver(
              supabase, session, orgId, r.record_id, driverId, r.driver_ref, out.errors, fleet, archive, fuelTouch,
            );
          }
        }
      }
      continue;
    }
    const key = norm(fleet);
    if (taken.has(key) || seen.has(key)) {
      out.duplicates.push(fleet);
      out.skipped++;
      continue;
    }
    seen.add(key);
    const driverId = r.driver_ref ? employees.get(norm(r.driver_ref)) : undefined;
    // Одна запись на две попытки вставки (вторая — без водителя, см. ниже).
    const values = vehicleValues(orgId, r, fleet);
    const { data: inserted, error } = await supabase
      .from("vehicles")
      .insert({
        ...values,
        assigned_employee_id: driverId ?? null,
        tour_id: firstTour(r) ? (tours.get(norm(firstTour(r)!)) ?? null) : null,
      })
      .select("id")
      .single();
    if (error || !inserted) {
      // Один водитель — одна машина: конфликт уникального индекса не должен
      // валить всю строку — пробуем без закрепления.
      if (driverId && error?.message.includes("vehicles_unique_active_driver")) {
        out.errors.push(`${fleet}: ${t(locale, "importDriverHasVehicle").replace("{n}", r.driver_ref ?? "")}`);
        // `.select("id")` не ради данных, а ради точки одометра: без id машины
        // пробег из файла остался бы только в колонке — невидимым расчёту расхода.
        const { data: retried, error: retryErr } = await supabase
          .from("vehicles")
          .insert(values)
          .select("id")
          .single();
        if (retryErr || !retried) {
          out.errors.push(`${fleet}: ${why(session, retryErr)}`);
          out.skipped++;
          continue;
        }
        out.inserted++;
        await writeVehicleOdometer(
          supabase, orgId, session.userId, retried.id as string, r.current_odometer, fleet, out.errors,
        );
        continue;
      }
      out.errors.push(`${fleet}: ${why(session, error)}`);
      out.skipped++;
      continue;
    }
    out.inserted++;
    out.created?.push({ id: inserted.id, label: fleet });
    if (driverId) {
      // Импорт закрепляет водителя тем же способом, что и форма/переезд —
      // иначе досье машины показывало бы его «ездящим по сей день» без
      // единой строки истории (спек § 6.5). Это тоже батч по строкам файла —
      // отказ синка не должен обрывать разбор остальных машин.
      try {
        // История — сервисным ключом (265): сессия пользователя её не пишет.
        if (await syncVehicleAssignment(createAdminClient(), orgId, inserted.id as string, driverId, session.userId)) {
          fuelTouch.employeeIds.add(driverId);
          fuelTouch.vehicleIds.add(inserted.id as string);
        }
      } catch (e) {
        out.errors.push(`${fleet}: ${e instanceof Error ? e.message : "error"}`);
      }
    }
    {
      // Созданную строку отмечаем: при откате она уходит в архив, а не удаляется.
      const snapErr = await snapshotCreated(supabase, archive.runId, orgId, "vehicles", inserted.id, archive.seq());
      if (snapErr) out.errors.push(`${fleet}: ${snapErr}`);
    }
    added.push({ make, model });
    await writeVehicleOdometer(
      supabase, orgId, session.userId, inserted.id as string, r.current_odometer, fleet, out.errors,
    );
    await saveWarranty(supabase, session, orgId, inserted.id, r, out.errors, fleet, archive);
    await saveTuv(supabase, session, orgId, inserted.id, r.tuv_until, out.errors, fleet, archive);
    await saveInsurance(supabase, session, orgId, inserted.id, r, out.errors, fleet, archive);
  }

  await recordVehicleCatalog(supabase, orgId, added);
  return out;
}

async function importCardsSection(
  supabase: Db,
  session: SessionContext,
  rows: FuelCardCandidate[],
  archive: { runId: string | null | undefined; seq: () => number },
  fuelTouch: FuelTouch,
): Promise<SectionSummary> {
  const out = section();
  const orgId = session.organization!.id;
  const today = todayIn(session.organization!.timezone);
  const locale = resolveLocale(session.profile?.locale);
  // Пометки журнала — на языке того, кто загрузил файл (как у увольнения).
  const noteImport = t(locale, IMPORT_HOLDER_NOTE_KEY);
  const noteCreated = t(locale, CARD_CREATED_NOTE_KEY);
  // Держателя ищем только среди работающих: уволенному карту не выдают.
  const employees = await employeeMap(supabase, orgId, { activeOnly: true });
  // Второй справочник — с уволенными: «такого человека нет» и «человек уже уволен» —
  // разные ошибки в файле, и чинят их по-разному.
  const anyEmployee = await employeeMap(supabase, orgId);

  /** Почему держатель из файла не подошёл. Текст — на языке того, кто загрузил файл. */
  const holderRefError = (ref: string) =>
    t(locale, anyEmployee.has(norm(ref)) ? "importEmployeeDismissed" : "errEmployeeNotFound");

  const { data: existing, error: existingErr } = await readAll<{ id: string; card_number: string | null; status: string; current_holder_id: string | null }>(
    (from, to) => supabase.from("fuel_cards").select("id, card_number, status, current_holder_id")
      .eq("organization_id", orgId).order("id").range(from, to),
  );
  if (existingErr) {
    // Без списка карт не узнать ни дублей, ни прежнего держателя — журнал передач разошёлся бы.
    out.errors.push(why(session, existingErr));
    out.skipped += rows.length;
    return out;
  }
  // Карты ВСЕЙ компании (201, ревью S6): номер уникален по компании, а не по локации —
  // резолвер узнаёт карту по номеру во всей компании, и дубль из файла забрал бы заправки
  // карты соседнего депо. Не прочитали — карты не пишем: дубль номера молча переписал бы
  // привязку заправок.
  let companyCards: CompanyCard[];
  try {
    companyCards = await loadCompanyCards(orgId);
  } catch (e) {
    console.error("[import] company cards:", e);
    out.errors.push(t(locale, "error"));
    out.skipped += rows.length;
    return out;
  }
  const elsewhereError = (number: string) => `${number}: ${t(locale, "errCardNumberInOtherLocation")}`;
  const taken = new Set(existing.map((c) => norm(c.card_number ?? "")));
  const holderOf = new Map(existing.map((c) => [c.id, c.current_holder_id]));
  const statusOf = new Map(existing.map((c) => [c.id, c.status]));
  // Номер до правки: по нему область пересчёта находит прежние строки выписки.
  const numberOf = new Map(existing.map((c) => [c.id, (c.card_number ?? "").trim()]));
  const seen = new Set<string>();

  /**
   * Строки журнала — по одной и по порядку: в один день резолвер заправок берёт созданную
   * последней, а пакетная вставка дала бы returned и issued равный created_at.
   * false — журнал не записался; вызывающий обязан вернуть держателя как было.
   */
  const writeHandovers = async (cardId: string, number: string, list: HolderHandoverRow[]) => {
    // Дата — не раньше последней записи журнала карты (195): выдачу в мастере могли
    // датировать завтрашним днём, и возврат файлом «сегодня» встал бы в ленту перед ней.
    const occurredOn = list.length ? await systemHandoverDate(supabase, orgId, cardId, today) : today;
    for (const h of list) {
      const { error: hoErr } = await supabase.from("fuel_card_handovers").insert({
        organization_id: orgId,
        card_id: cardId,
        ...h,
        occurred_on: occurredOn,
        recorded_by: session.userId,
      });
      if (hoErr) {
        out.errors.push(`${number}: ${why(session, hoErr)}`);
        return false;
      }
      // Журнал этой карты изменился — её заправки надо перепривязать (спек § 5.1).
      fuelTouch.cardIds.add(cardId);
    }
    return true;
  };

  /** Держателя принимает только активная карта — то же правило, что в форме передачи. */
  const holderAllowed = (status: string | undefined) => (status ?? "active") === "active";

  for (const r of rows) {
    const number = r.card_number?.trim();
    if (!number) {
      out.skipped++;
      continue;
    }
    if (r.update && r.record_id) {
      // Новый номер, живущий в другой локации компании, — отказ строки, как у новой карты.
      // Прежний номер и архивная карта — не дубль.
      if (
        number !== (numberOf.get(r.record_id) ?? "") && (r.status ?? statusOf.get(r.record_id)) !== "archived" &&
        cardNumberElsewhere(companyCards, orgId, r.provider?.trim() || "Hoyer", number)
      ) {
        out.errors.push(elsewhereError(number));
        out.skipped++;
        continue;
      }
      // Держатель — и при обновлении: раньше колонка «Водитель» работала только
      // для новых карт, и повторная загрузка оставляла все карты без держателя.
      let holderId = r.holder_ref ? employees.get(norm(r.holder_ref)) : undefined;
      // Уволенного в активной карте нет — сообщаем и держателя не ставим.
      if (r.holder_ref && !holderId) out.errors.push(`${number}: ${holderRefError(r.holder_ref)}`);
      // Статус после этой же строки файла: утерянная, заблокированная или архивная карта
      // держателя не принимает — то же правило, что в мастере передачи.
      if (holderId && !holderAllowed(r.status ?? statusOf.get(r.record_id))) {
        out.errors.push(`${number}: ${t(locale, "errCardNotAvailable")}`);
        holderId = undefined;
      }
      // Утерянная, заблокированная или архивная карта ни у кого не «на руках» — и файл
      // меняет статус так же, как кнопка (решение контролёра 22, образец — setCardStatus).
      // Без снятия держателя заправки по утерянной карте тихо приписались бы прежнему
      // водителю: ровно тот случай, ради которого аудит и делается.
      const returnNoteKey = r.status ? statusReturnNoteKey(r.status) : null;
      const heldBefore = holderOf.get(r.record_id) ?? null;
      const clearsHolder = !!returnNoteKey && !!heldBefore;
      const err = await updateRow(supabase, "fuel_cards", orgId, r.record_id, {
        card_number: number,
        provider: r.provider,
        valid_until: r.valid_until,
        status: r.status,
        // 0 — «нормы/лимита нет» (как в форме): уходит в очистку ниже, а не в схему `> 0`.
        consumption_norm: cardAmountFromFile(r.consumption_norm),
        monthly_limit_liters: cardAmountFromFile(r.monthly_limit_liters),
        fuel_type: r.fuel_type,
        current_holder_id: holderId,
        note: r.note,
      }, {
        ...clearPatch("cards", r.cleared ?? []),
        ...cardAmountClears(r),
        // Держателя стираем через `clear`: в patch `undefined`/`null` отбрасываются.
        ...(clearsHolder ? { current_holder_id: null } : {}),
      }, archive);
      if (err) {
        out.errors.push(`${number}: ${err}`);
        out.skipped++;
      } else {
        out.updated = (out.updated ?? 0) + 1;
        out.created?.push({ id: r.record_id, label: number });
        if (r.status) statusOf.set(r.record_id, r.status);
        // Номер — ключ, по которому строка выписки находит карту. Сменился файлом —
        // перепривязать надо и строки старого номера, и строки нового (у последних карты
        // сейчас может не быть вовсе). Правило одно на импорт и его откат —
        // changedCardNumbers, чтобы две ветки записи не разъехались молча.
        const numberBefore = numberOf.get(r.record_id) ?? "";
        for (const n of changedCardNumbers(numberBefore, number)) fuelTouch.cardNumbers.add(n);
        numberOf.set(r.record_id, number);
        // Снятие держателя статусом — тоже запись в журнале: пометка та же, что у кнопки.
        if (returnNoteKey && heldBefore) {
          const ok = await writeHandovers(r.record_id, number,
            holderChangeHandovers(heldBefore, null, today, t(locale, returnNoteKey)));
          if (ok) {
            holderOf.set(r.record_id, null);
          } else {
            // Журнал append-only: карта без держателя и без возврата — дыра в истории.
            // Возвращаем держателя (статус остаётся), человек увидит ошибку и повторит.
            const { data: back, error: backErr } = await supabase.from("fuel_cards")
              .update({ current_holder_id: heldBefore })
              .eq("id", r.record_id).eq("organization_id", orgId)
              .is("current_holder_id", null).select("id");
            if (backErr || !back?.length) {
              out.errors.push(`${number}: ${why(session, backErr)}`);
              console.error("[import] card status holder restore failed:", r.record_id, backErr?.message ?? "0 rows");
            }
          }
        }
        // Смена держателя файлом — тоже передача (решение контролёра 21): резолвер заправок
        // знает держателя только по журналу. Пустая ячейка держателя не меняет (updateRow).
        if (holderId && holderOf.has(r.record_id)) {
          const prev = holderOf.get(r.record_id) ?? null;
          const ok = await writeHandovers(r.record_id, number,
            holderChangeHandovers(prev, holderId, today, noteImport));
          if (ok) {
            holderOf.set(r.record_id, holderId);
          } else {
            // Журнал не записался — карта не должна остаться за новым держателем без записи.
            // Условие на нового держателя: чужую свежую выдачу не перетираем.
            const { data: back, error: backErr } = await supabase.from("fuel_cards")
              .update({ current_holder_id: prev })
              .eq("id", r.record_id).eq("organization_id", orgId)
              .eq("current_holder_id", holderId).select("id");
            if (backErr || !back?.length) {
              out.errors.push(`${number}: ${why(session, backErr)}`);
              console.error("[import] card holder restore failed:", r.record_id, backErr?.message ?? "0 rows");
            }
          }
        }
      }
      continue;
    }
    const key = norm(number);
    if (taken.has(key) || seen.has(key)) {
      out.duplicates.push(number);
      out.skipped++;
      continue;
    }
    seen.add(key);
    if (r.status !== "archived" && cardNumberElsewhere(companyCards, orgId, r.provider?.trim() || "Hoyer", number)) {
      out.errors.push(elsewhereError(number));
      out.skipped++;
      continue;
    }
    let holderId = r.holder_ref ? employees.get(norm(r.holder_ref)) : undefined;
    if (r.holder_ref && !holderId) {
      out.errors.push(`${number}: ${holderRefError(r.holder_ref)}`);
    }
    if (holderId && !holderAllowed(r.status)) {
      out.errors.push(`${number}: ${t(locale, "errCardNotAvailable")}`);
      holderId = undefined;
    }
    // Карта заводится БЕЗ держателя: его ставит запись issued ниже — как в форме (addCard).
    // Иначе провал журнала оставил бы карту за человеком без строки о выдаче.
    const { data: inserted, error } = await supabase
      .from("fuel_cards")
      .insert(cardValues(orgId, r, number, undefined))
      .select("id")
      .single();
    if (error || !inserted) {
      const unique = cardUniqueError(error);
      out.errors.push(`${number}: ${unique ? t(resolveLocale(session.profile?.locale), unique) : why(session, error)}`);
      out.skipped++;
      continue;
    }
    out.inserted++;
    out.created?.push({ id: inserted.id, label: number });
    // Карта появилась только сейчас: её прежние заправки лежат как «карта неизвестна»
    // (`card_id = null`) и по id не находятся — область берёт их по номеру.
    fuelTouch.cardNumbers.add(number);
    if (holderId) {
      // Решение 14 (151): карта с держателем получает строку issued датой заведения — как в форме.
      // Без неё резолвер заправок не знает, с какого дня карта у водителя. Подписи нет: это
      // запись о держателе при заведении, а не передача под подпись.
      const ok = await writeHandovers(inserted.id as string, number,
        holderChangeHandovers(null, holderId, today, noteCreated));
      // Держателя ставим только после записи в журнал: порядок как в addCard.
      if (ok) {
        const { data: held, error: holdErr } = await supabase.from("fuel_cards")
          .update({ current_holder_id: holderId })
          .eq("id", inserted.id).eq("organization_id", orgId).select("id");
        if (holdErr || !held?.length) {
          out.errors.push(`${number}: ${why(session, holdErr)}`);
          console.error("[import] card holder set failed:", inserted.id, holdErr?.message ?? "0 rows");
        }
      }
    }
    {
      // Созданную строку отмечаем: при откате она уходит в архив, а не удаляется.
      const snapErr = await snapshotCreated(supabase, archive.runId, orgId, "fuel_cards", inserted.id, archive.seq());
      if (snapErr) out.errors.push(`${number}: ${snapErr}`);
    }
  }

  // Сам пересчёт — один на всю загрузку и только по собранным id, в importAll.
  return out;
}

/**
 * «Закреплённая машина» из листа сотрудников. Отдельным проходом — машина
 * могла приехать тем же импортом, уже после сотрудников. Занятую машину не
 * перехватываем: один водитель — одна машина.
 */
async function assignVehicles(
  supabase: Db,
  orgId: string,
  rows: EmployeeCandidate[],
  errors: string[],
  archive: { runId: string | null | undefined; seq: () => number },
  actorId: string,
  fuelTouch: FuelTouch,
  locale: ReturnType<typeof resolveLocale>,
): Promise<void> {
  // Человек строки — тем же сопоставлением, что и запись сотрудников: тёзки или
  // номер с именем, ведущие к разным людям, машину не получают (раньше брался
  // первый попавшийся по имени — и машина уезжала к однофамильцу).
  const people = await readAll<EmployeeCard>((from, to) =>
    supabase
      .from("employees")
      .select("id, full_name, employee_code, archived_at, user_id")
      .eq("organization_id", orgId)
      .order("id")
      .range(from, to) as unknown as PromiseLike<{ data: EmployeeCard[] | null; error: { message: string } | null }>,
  );
  if (people.error) {
    errors.push(people.error.message);
    return;
  }
  const peopleIndex = indexEmployeeCards(people.data);
  const peopleIds = new Set(people.data.map((p) => p.id));
  const vehicles = await vehicleMap(supabase, orgId);
  // Водитель из файла — сервисным ключом (265), как в setVehicleDriver: право
  // «Автопарк: изменять» проверил importAll, люди и машины — выборки этой организации.
  const admin = createAdminClient();
  for (const r of rows) {
    if (!r.vehicle_ref || !r.full_name) continue;
    // Строка нашей выгрузки знает своего человека по id — имя тут не нужно.
    let employeeId: string | undefined =
      r.update && r.record_id && peopleIds.has(r.record_id) ? r.record_id : undefined;
    if (!employeeId) {
      const match = matchEmployeeCard(peopleIndex, r);
      if (match.kind === "ambiguous" || match.kind === "conflict") {
        errors.push(t(locale, "importVehicleDriverAmbiguous").replace("{name}", r.full_name));
        continue;
      }
      employeeId = match.kind === "none" ? undefined : match.card.id;
    }
    const vehicleId = vehicles.get(norm(r.vehicle_ref));
    if (!employeeId) continue;
    if (!vehicleId) {
      errors.push(`${r.full_name}: vehicle not found — ${r.vehicle_ref}`);
      continue;
    }
    // Снимок ДО правки — как у туров: без него откат не знает, что закрепление
    // вообще было, и прежнего водителя машине не вернёт (находка 14.09).
    const snapErr = await snapshotBefore(supabase, archive.runId, orgId, "vehicles", vehicleId, archive.seq());
    if (snapErr) errors.push(`${r.vehicle_ref}: ${snapErr}`);
    const { data: assigned, error } = await admin
      .from("vehicles")
      .update({ assigned_employee_id: employeeId })
      .eq("id", vehicleId)
      .eq("organization_id", orgId)
      .is("assigned_employee_id", null)
      .select("id");
    if (error) {
      errors.push(`${r.vehicle_ref}: ${error.message}`);
      continue;
    }
    // Ноль строк без ошибки — машину заняли раньше в этом же импорте (условие
    // `is(assigned_employee_id, null)` не совпало) — закреплять нечего.
    if (assigned?.length) {
      // syncVehicleAssignment бросает ActionError при отказе (гонка, страж) —
      // это батч по строкам файла: одна неудачная строка не должна обрывать
      // весь импорт и терять уже собранные errors/summary для остальных.
      try {
        if (await syncVehicleAssignment(admin, orgId, vehicleId, employeeId, actorId)) {
          fuelTouch.employeeIds.add(employeeId);
          fuelTouch.vehicleIds.add(vehicleId);
        }
      } catch (e) {
        errors.push(`${r.vehicle_ref}: ${e instanceof Error ? e.message : "error"}`);
      }
    }
  }
}

async function importLeavesSection(
  supabase: Db,
  session: SessionContext,
  rows: LeaveCandidate[],
  employees: Map<string, string>,
): Promise<SectionSummary> {
  const out = section();
  const orgId = session.organization!.id;

  const { data: existing } = await readAll((from, to) =>
      supabase.from("leaves")
    .select("employee_id, starts_on")
    .eq("organization_id", orgId).order("id").range(from, to),
    );
  const dup = new Set((existing ?? []).map((l) => `${l.employee_id}:${l.starts_on}`));

  for (const r of rows) {
    const eid = findByName(employees, r.employee_ref);
    if (!eid) {
      out.errors.push(`Employee not found: ${r.employee_ref ?? "?"}`);
      out.skipped++;
      continue;
    }
    if (!r.starts_on || !r.ends_on) {
      out.skipped++;
      continue;
    }
    const key = `${eid}:${r.starts_on}`;
    if (dup.has(key)) {
      out.duplicates.push(`${r.employee_ref} ${r.starts_on}`);
      out.skipped++;
      continue;
    }
    dup.add(key);
    const { error } = await supabase.from("leaves").insert({
      organization_id: orgId,
      employee_id: eid,
      leave_type: r.leave_type ?? "vacation",
      starts_on: r.starts_on,
      ends_on: r.ends_on,
      status: "approved",
      // Заметку не выдумываем: раньше здесь оставалось слово «import», и в
      // карточке отпуска это выглядело как комментарий кадровика.
      ...(r.note?.trim() ? { note: r.note.trim() } : {}),
      created_by: session.userId,
    });
    if (error) {
      out.errors.push(`${r.employee_ref}: ${error.message}`);
      out.skipped++;
      continue;
    }
    out.inserted++;
  }
  return out;
}

async function importDamagesSection(
  supabase: Db,
  session: SessionContext,
  rows: DamageCandidate[],
  vehicles: Map<string, string>,
): Promise<SectionSummary> {
  const out = section();
  const orgId = session.organization!.id;
  const locale = resolveLocale(session.profile?.locale);

  // Только открытые повреждения: закрытые без записи о ремонте вводили бы в
  // заблуждение (история ремонтов ведётся отдельным модулем).
  const open = rows.filter((r) => r.resolved !== true);
  out.skipped += rows.length - open.length;

  const byVehicle = new Map<string, DamageCandidate[]>();
  for (const r of open) {
    const vid = r.vehicle_ref ? vehicles.get(norm(r.vehicle_ref)) : undefined;
    if (!vid) {
      out.errors.push(`Vehicle not found: ${r.vehicle_ref ?? "?"}`);
      out.skipped++;
      continue;
    }
    if (!r.view || !r.zone_id) {
      out.errors.push(`${r.vehicle_ref}: zone not recognized — add manually`);
      out.skipped++;
      continue;
    }
    const list = byVehicle.get(vid) ?? [];
    list.push(r);
    byVehicle.set(vid, list);
  }

  for (const [vehicleId, marks] of byVehicle) {
    // Черновик → метки → submitted; при ошибке черновик удаляем (как в мастере).
    const { data: inspection, error: insErr } = await supabase
      .from("vehicle_damage_inspections")
      .insert({
        organization_id: orgId,
        vehicle_id: vehicleId,
        created_by: session.userId,
        status: "draft",
      })
      .select("id")
      .single();
    if (insErr || !inspection) {
      out.errors.push(insErr?.message ?? "inspection insert failed");
      out.skipped += marks.length;
      continue;
    }
    const rollback = async () => {
      // Политика удаления пускает только черновики, а откат зовётся и после
      // перевода в submitted: сначала возвращаем в draft, потом проверяем,
      // что строка действительно ушла (иначе отправленный осмотр без меток
      // остался бы жить и попадал в отчёты).
      await supabase
        .from("vehicle_damage_inspections")
        .update({ status: "draft" })
        .eq("id", inspection.id)
        .eq("organization_id", orgId);
      const { data: removed } = await supabase
        .from("vehicle_damage_inspections")
        .delete()
        .eq("id", inspection.id)
        .eq("organization_id", orgId)
        .select("id");
      if (!removed?.length) console.error("[import] откат осмотра: строка осталась", inspection.id);
    };

    const markRows = marks.map((m) => {
      const labelKey = zoneLabelKey(m.view!, m.zone_id!);
      return {
        organization_id: orgId,
        inspection_id: inspection.id,
        view: m.view,
        zone_id: m.zone_id,
        label: labelKey ? t(locale, labelKey) : m.zone_id,
        damage_type: m.damage_type ?? "other",
        mark_kind: "zone",
        points: null,
        severity: m.severity ?? null,
        comment: m.description ?? null,
        photo_url: null,
        source: "ai",
      };
    });
    const { error: marksErr } = await supabase
      .from("vehicle_damage_marks")
      .insert(markRows);
    if (marksErr) {
      await rollback();
      out.errors.push(marksErr.message);
      out.skipped += marks.length;
      continue;
    }
    const { error: submitErr } = await supabase
      .from("vehicle_damage_inspections")
      .update({ status: "submitted", submitted_at: new Date().toISOString() })
      .eq("id", inspection.id);
    if (submitErr) {
      await rollback();
      out.errors.push(submitErr.message);
      out.skipped += marks.length;
      continue;
    }
    out.inserted += marks.length;
  }
  return out;
}

/** Строк в одной пачке INSERT вещей: однородные строки, ответ укладывается в лимит. */
const INVENTORY_BATCH = 100;

/** Ключ новой комнаты: родитель и имя без регистра — одна комната на пару. */
const roomKey = (room: RoomToCreate) => `${room.parentPlaceId}|${placeKey(room.name)}`;

/**
 * Лист «Inventar» (спек 6.1 п. 2; инвентарь фирмы — спек 08.10, § 7). План строк —
 * тот же, что видел человек в предпросмотре (inventory-rows.ts), но пересчитанный
 * здесь по текущей базе: между разбором и записью вещь могли завести руками.
 *
 *   • вещи и места пишутся на головную организацию фирмы (`inventoryOrgId`), а
 *     снимки архива — на организацию загрузки (активную локацию): там лежит
 *     `import_runs`, и политика снимков требует ту же организацию;
 *   • вещи создаются обычным INSERT под RLS, как из формы: номер (INV-…) и
 *     событие `created` ставят триггеры 223. Пачками, и у каждой строки один и
 *     тот же набор колонок (insertValues) — грабли NULL в PostgREST. Пачка
 *     упала — повторяем её по строке, чтобы назвать виноватую;
 *   • у видимой вещи фирмы пишутся только изменившиеся описательные поля,
 *     снимок — до записи; место, количество и вид не трогаем;
 *   • незнакомая комната заводится в своей локации (`kind = room`, родитель —
 *     место-локация; локацию комнаты база берёт у родителя) и отмечается в
 *     архиве: откат удалит её, если она опустеет.
 */
async function importInventorySection(
  supabase: Db,
  session: OrgSessionContext,
  rows: InventoryCandidate[],
  archive: { runId: string | null | undefined; seq: () => number },
): Promise<SectionSummary> {
  const out = section();
  // Загрузка — на активной локации, вещи и места — на голове фирмы.
  const runOrgId = session.organization.id;
  const orgId = inventoryOrgId(session);
  const locale = resolveLocale(session.profile?.locale);
  let plan: InventoryRowResult[];
  try {
    plan = planInventoryRows(
      rows,
      await loadInventoryContext(supabase, session, rows),
    );
  } catch (e) {
    // Без полного списка номеров план завёл бы дубль там, где надо обновить.
    console.error("[import] inventory context:", e);
    out.errors.push(t(locale, "importPreviewFailed"));
    out.skipped += rows.length;
    return out;
  }
  const label = (i: number) => plan[i].number ?? rows[i].name?.trim() ?? `#${rows[i].row ?? i + 1}`;

  // ── Комнаты, которых ещё нет: по одной на (место-локация, имя) ──
  const roomIdByKey = new Map<string, string>();
  const newRooms = new Map<string, RoomToCreate>();
  for (const r of plan) {
    if (r.action === "create" && !r.placeId && r.createRoom) newRooms.set(roomKey(r.createRoom), r.createRoom);
  }
  for (const [key, room] of newRooms) {
    // `location_org_id` не шлём: столбец клиенту не выдан, база берёт его у родителя.
    const { data, error } = await supabase
      .from("inventory_places")
      .insert({ organization_id: orgId, kind: "room", parent_place_id: room.parentPlaceId, name: room.name })
      .select("id")
      .single();
    if (error || !data) {
      // Комнату с этим именем успели завести рядом (гонка) — берём её.
      const { data: found } = await supabase
        .from("inventory_places")
        .select("id, name")
        .eq("organization_id", orgId)
        .eq("parent_place_id", room.parentPlaceId)
        .is("archived_at", null)
        .ilike("name", room.name.replace(/[%_*\\]/g, "_"))
        .limit(20);
      const same = (found ?? []).find((p) => placeKey(String(p.name)) === placeKey(room.name));
      if (same) roomIdByKey.set(key, same.id as string);
      else out.errors.push(`${room.name}: ${why(session, error)}`);
      continue;
    }
    roomIdByKey.set(key, data.id as string);
    const snapErr = await snapshotCreated(supabase, archive.runId, runOrgId, "inventory_places", data.id, archive.seq());
    if (snapErr) out.errors.push(`${room.name}: ${snapErr}`);
  }

  // ── Новые вещи ──
  const creates: { i: number; row: Record<string, unknown> }[] = [];
  for (const [i, r] of plan.entries()) {
    if (r.action === "error") {
      out.errors.push(`${label(i)}: ${t(locale, inventoryErrorKey(r.code ?? ""))}`);
      out.skipped++;
      continue;
    }
    if (r.action !== "create") continue;
    const placeId = r.placeId ?? (r.createRoom ? roomIdByKey.get(roomKey(r.createRoom)) : undefined);
    if (!placeId) {
      // Комната не завелась — ошибка уже названа выше, у её имени.
      out.skipped++;
      continue;
    }
    creates.push({ i, row: insertValues(orgId, placeId, r.values) });
  }

  const recordCreated = async (id: string, number: string) => {
    out.inserted++;
    out.created?.push({ id, label: number });
    const snapErr = await snapshotCreated(supabase, archive.runId, runOrgId, "inventory_items", id, archive.seq());
    if (snapErr) out.errors.push(`${number}: ${snapErr}`);
  };

  for (let at = 0; at < creates.length; at += INVENTORY_BATCH) {
    const batch = creates.slice(at, at + INVENTORY_BATCH);
    const { data, error } = await supabase
      .from("inventory_items")
      .insert(batch.map((b) => b.row))
      .select("id, inventory_number");
    if (!error && data?.length === batch.length) {
      for (const row of data) await recordCreated(row.id as string, row.inventory_number as string);
      continue;
    }
    // Пачка отказала целиком (номер успели занять, место ушло в архив или в
    // открытый пересчёт…) — по строке, чтобы остальные легли, а причина назвала
    // свою строку.
    for (const b of batch) {
      const { data: one, error: oneErr } = await supabase
        .from("inventory_items")
        .insert(b.row)
        .select("id, inventory_number")
        .single();
      if (oneErr || !one) {
        out.errors.push(`${label(b.i)}: ${why(session, oneErr)}`);
        out.skipped++;
        continue;
      }
      await recordCreated(one.id as string, one.inventory_number as string);
    }
  }

  // ── Видимые вещи фирмы: только изменившиеся описательные поля ──
  for (const [i, r] of plan.entries()) {
    if (r.action !== "update" || !r.itemId) continue;
    // Совпало с базой — писать нечего, и «обновлено» тоже не врём (разбор 06.10, M3).
    if (!Object.keys(r.values).length) continue;
    const err = await updateRow(supabase, "inventory_items", orgId, r.itemId, r.values, undefined, {
      ...archive,
      orgId: runOrgId,
    });
    if (err) {
      out.errors.push(`${label(i)}: ${t(locale, explainDbError({ message: err }))}`);
      out.skipped++;
      continue;
    }
    out.updated = (out.updated ?? 0) + 1;
    out.created?.push({ id: r.itemId, label: label(i) });
  }
  return out;
}

/**
 * Лист «Bußgelder» (спек 2026-10-26, § 6.5). План строк пересчитывается здесь по
 * текущей базе (клиентскому `plan` не верим): между разбором и записью дело могли
 * завести руками.
 *
 *   • штраф вставляется ПО ОДНОМУ: разнородные строки в пачке PostgREST дополнил
 *     бы NULL там, где ключа нет (AGENTS.md). `created_by` ставит триггер 275;
 *     `import_run_id` база принимает, пока загрузка не закончена и она этого же
 *     человека;
 *   • после каждой вставки — отметка «создано» в архиве: откат (import_rollback_fines)
 *     найдёт строки по ней;
 *   • текст ошибки базы наружу не идёт — только объяснённый ключ (explainDbError).
 */
async function importFinesSection(
  supabase: Db,
  session: OrgSessionContext,
  rows: FineCandidate[],
  archive: { runId: string | null | undefined; seq: () => number },
  /** История, не работа (276): вне рабочего списка и напоминаний. */
  history: boolean,
): Promise<SectionSummary> {
  const out = section();
  const runOrgId = session.organization.id;
  const locale = resolveLocale(session.profile?.locale);
  let plan: ReturnType<typeof planFineRows>;
  try {
    plan = planFineRows(rows, await loadFinesContext(supabase, session));
  } catch (e) {
    // Без полного списка дел план завёл бы дубли.
    console.error("[import] fines context:", e);
    out.errors.push(t(locale, "importPreviewFailed"));
    out.skipped += rows.length;
    return out;
  }
  const vehicleIds = new Set<string>();
  const driverIds = new Set<string>();
  for (const [i, r] of plan.entries()) {
    // Дубль по плану — «skip», но мастер исключает его по умолчанию: вернула его
    // галочка (спек § 6.4) — создаём. Выбор человека виден только тогда, когда клиент
    // САМ видел строку дублем (`rows[i].plan.code`): дубль, которого он не видел (второй
    // клик «Импорт» после таймаута — первая запись уже легла), остаётся пропуском, иначе
    // повтор клика удвоил бы дела. Остальные причины пропуска (нет даты, нет номера,
    // слита) — всегда пропуск.
    const reEnabledDuplicate =
      r.note.action === "skip" && r.note.code === "duplicate" && rows[i].plan?.code === "duplicate" && !!r.insert;
    // Слитый повтор клиент видел слитым (`merged_away`) и отправил ради заметки получателя.
    // Если получателя в запросе нет (галочку сняли), сервер пересобрал бы из оставшихся
    // слитых новую группу и записал бы одну из них сама по себе — этого человек не выбирал.
    const mergedOnClient = rows[i].plan?.code === "merged_away";
    if ((r.note.action !== "create" && !reEnabledDuplicate) || !r.insert || mergedOnClient) {
      out.skipped++;
      continue;
    }
    const ins = r.insert;
    const label =
      [ins.case_number, ins.plate_text, todayIn(session.organization.timezone, new Date(ins.occurred_at))]
        .filter(Boolean)
        .join(" · ");
    const { data, error } = await supabase
      .from("fines")
      .insert({ ...ins, import_run_id: archive.runId ?? null, is_history: history })
      .select("id");
    if (error || !data?.length) {
      if (error) console.error("[import] fines insert:", error.message);
      out.errors.push(`${label}: ${t(locale, explainDbError(error ?? { message: "no permission" }))}`);
      out.skipped++;
      continue;
    }
    const id = data[0].id as string;
    out.inserted++;
    out.created?.push({ id, label });
    if (ins.vehicle_id) vehicleIds.add(ins.vehicle_id);
    if (ins.driver_id) driverIds.add(ins.driver_id);
    const snapErr = await snapshotCreated(supabase, archive.runId, runOrgId, "fines", id, archive.seq());
    if (snapErr) out.errors.push(`${label}: ${snapErr}`);
  }
  if (out.inserted) {
    revalidatePath("/incidents/fines");
    revalidatePath("/incidents/fines/by-driver");
    for (const v of vehicleIds) revalidatePath(`/fleet/${v}`);
    for (const d of driverIds) revalidatePath(`/employees/${d}`);
  }
  return out;
}

/** Единый коммит всех подтверждённых разделов в порядке зависимостей. */
/**
 * Загрузка, к которой можно писать снимки этого payload.
 *
 * `runId` приходит от клиента, а снимок — это целая строка таблицы. Кадровая
 * строка, положенная в загрузку с листом «машины», станет читаемой всякому, у
 * кого есть автопарк: политика снимков проверяет право по листу ЗАГРУЗКИ.
 * Поэтому не совпало — архива для этого вызова просто нет; импорт при этом
 * проходит, откатить его будет нельзя.
 */
async function matchingRun(
  supabase: Db,
  session: SessionContext,
  orgId: string,
  runId: string | null | undefined,
  payload: ImportPayload,
): Promise<string | null> {
  if (!runId) return null;
  const { data: run } = await supabase
    .from("import_runs")
    .select("sheet")
    .eq("id", runId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!run) return null;
  // Считаем только листы, которые человек вправе писать: остальные importAll
  // отклонит «нет прав», и их снимков в загрузке не будет (run-sheet.ts).
  const writable = (Object.keys(RUN_SECTION_MODULE) as RunSection[]).filter(
    (key) => (payload[key] ?? []).length > 0 && canEditModule(session, RUN_SECTION_MODULE[key]),
  );
  return runMatchesPayload(run.sheet as string, writable) ? runId : null;
}

export async function importAll(
  payload: ImportPayload,
  /**
   * Загрузка из архива (создаётся при разборе файла). Есть — импорт снимает
   * прежние значения строк и его можно будет откатить. Нет — работает как
   * раньше: старый клиент, повторный вызов, ручной payload.
   */
  runId?: string | null,
): Promise<ImportSummary> {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  // «Все локации» — только смотреть: отказ целиком и сразу, кодом ActionError, до
  // архива и до базы. Строкой в `errors` секции мастер показал бы буквальное
  // «allLocPickToEdit» (ревью Batch A, 08.10); брошенный код клиент переводит.
  if (isPickScope(session)) throw new ActionError("allLocPickToEdit");
  const supabase = await createClient();
  const orgId = session.organization.id;
  const summary: ImportSummary = {};
  // Старый клиент присылает payload без листа «Inventar».
  const inventoryRows = Array.isArray(payload.inventory) ? payload.inventory : [];
  payload = { ...payload, inventory: inventoryRows };
  // То же для «Bußgelder» (275).
  const finesRows = Array.isArray(payload.fines) ? payload.fines : [];
  payload = { ...payload, fines: finesRows };
  // Лист загрузки сверяем с содержимым payload. Иначе кадровые снимки —
  // целые строки employees с IBAN, налоговым номером и адресом — можно было
  // положить в загрузку с листом 'vehicles', а её читает любой, у кого есть
  // автопарк: политика снимков смотрит на лист ЗАГРУЗКИ, а не на таблицу.
  const archive = { runId: await matchingRun(supabase, session, orgId, runId, payload), seq: seqCounter() };
  // Инвентарь без отката не импортируем (спек 6.1 п. 2): архив загрузки не
  // завёлся или не подходит к файлу — останавливаемся ДО первой записи, с
  // причиной, а не идём молча без возможности вернуть.
  if (inventoryRows.length && canEditModule(session, "inventory") && !archive.runId) {
    throw new ActionError("import_archive_failed");
  }
  if (finesRows.length && canEditModule(session, "incidents") && !archive.runId) {
    throw new ActionError("import_archive_failed");
  }
  // Привязка заправок производна от закреплений и журнала передач (спек § 5.1).
  // Секции только копят, кого задели; пересчёт — один на файл, в конце.
  const fuelTouch: FuelTouch = {
    employeeIds: new Set(),
    vehicleIds: new Set(),
    cardIds: new Set(),
    cardNumbers: new Set(),
  };

  const denied = (rows: unknown[]): SectionSummary => ({
    inserted: 0,
    skipped: rows.length,
    duplicates: [],
    errors: [editRefusalCode(session, "no permission")],
  });

  // Строки, дополнившие уже заведённую карточку (17.10): у них только пустые
  // поля карточки, машину по ним не закрепляем.
  const filledRows = new Set<EmployeeCandidate>();
  if (payload.employees.length) {
    summary.employees = canEditModule(session, "hr")
      ? await importEmployees(supabase, session, payload.employees, archive, filledRows)
      : denied(payload.employees);
  }

  // Карта сотрудников — после их импорта (для закрепления водителей и отпусков).
  // Карты топлива свою карту сотрудников строят сами: им нужны только работающие.
  const employees =
    payload.vehicles.length || payload.leaves.length
      ? await employeeMap(supabase, orgId)
      : new Map<string, string>();

  if (payload.vehicles.length) {
    summary.vehicles = canEditModule(session, "fleet")
      ? await importVehiclesSection(supabase, session, payload.vehicles, employees, archive, fuelTouch)
      : denied(payload.vehicles);
  }

  // Закрепление машины из листа сотрудников — только когда обе стороны на месте.
  // Считаем и обновлённые строки: у вернувшейся выгрузки inserted = 0, и по
  // одному только inserted проход молча пропускался — «Машина» из файла тогда
  // никуда не приезжала.
  const withVehicle = payload.employees.filter((e) => e.vehicle_ref && !filledRows.has(e));
  const employeesTouched =
    (summary.employees?.inserted ?? 0) + (summary.employees?.updated ?? 0) + (summary.employees?.filled ?? 0);
  if (withVehicle.length && employeesTouched && summary.employees && canEditModule(session, "fleet")) {
    await assignVehicles(
      supabase,
      orgId,
      withVehicle,
      summary.employees.errors,
      archive,
      session.userId,
      fuelTouch,
      resolveLocale(session.profile?.locale),
    );
  }

  if (payload.cards.length) {
    summary.cards = canEditModule(session, "fuel")
      ? await importCardsSection(supabase, session, payload.cards, archive, fuelTouch)
      : denied(payload.cards);
  }

  // Месячное топливо (`fuel_entries`) импортом больше не заводится (спек 2026-10-11, § 5).
  const vehicles = payload.damages.length ? await vehicleMap(supabase, orgId) : new Map<string, string>();

  if (payload.leaves.length) {
    summary.leaves = canEditModule(session, "scheduling")
      ? await importLeavesSection(supabase, session, payload.leaves, employees)
      : denied(payload.leaves);
  }

  if (payload.damages.length) {
    summary.damages =
      canEditModule(session, "inspection") || canEditModule(session, "fleet")
        ? await importDamagesSection(supabase, session, payload.damages, vehicles)
        : denied(payload.damages);
  }

  if (inventoryRows.length) {
    // canEditModule, а не canEditInventory — нарочно: импорт привязан к активной
    // локации и в «Все локации» отказывает целиком; реестр там ведёт к выбору
    // локации (inventoryImportEntry).
    summary.inventory = canEditModule(session, "inventory")
      ? await importInventorySection(supabase, session, inventoryRows, archive)
      : denied(inventoryRows);
  }

  if (finesRows.length) {
    summary.fines = canEditModule(session, "incidents")
      ? await importFinesSection(supabase, session, finesRows, archive, payload.finesHistory !== false)
      : denied(finesRows);
  }

  // Файл поменял, кто за какой машиной, или кому выдана карта — заправки обязаны
  // догнать (спек § 5.1). Один раз на загрузку и обе причины сразу: колонка «Водитель»
  // без единой передачи карты раньше пересчёт не запускала, и прежние заправки
  // оставались за прежней машиной. Провал пересчёта загрузку не отменяет.
  if (
    fuelTouch.employeeIds.size ||
    fuelTouch.vehicleIds.size ||
    fuelTouch.cardIds.size ||
    fuelTouch.cardNumbers.size
  ) {
    await recomputeQuietly(orgId, session.organization.timezone, "import", {
      scope: {
        employeeIds: [...fuelTouch.employeeIds],
        vehicleIds: [...fuelTouch.vehicleIds],
        cardIds: [...fuelTouch.cardIds],
        cardNumbers: [...fuelTouch.cardNumbers],
      },
    });
    // Файл может нести исправленный номер карты (cardNumbers) — резолвер ищет «безкартные»
    // строки по card_number_raw за ЛЮБУЮ дату (тот же довод, что у правки номера в
    // cards.ts), поэтому границами половин здесь не обойтись — находки без ограничения.
    // Полный проход накрывает и текущую половину, поэтому ожидаемый пробег догоняет тут же.
    await recomputeFindingsQuietly(orgId, session.organization.timezone, "import");
  } else if (employeesTouched) {
    // Лист сотрудников несёт маршрут и километры вне тура, а заодно заводит туры и
    // ставит на них ответственных (решение 44) — ожидаемый пробег после загрузки другой.
    // Полного прохода здесь не нужно: норму и маршрут правило K читает как текущие, и
    // считается оно только за текущую и предыдущую половины (решение 45).
    await recomputeFindingsQuietly(orgId, session.organization.timezone, "import: employees", {
      halves: currentAndPreviousHalves(todayIn(session.organization.timezone)),
    });
  }

  // Итог загрузки — в архив. Пишем даже когда всё упало: строка о загрузке
  // остаётся навсегда, и по ней потом разбирают, что именно произошло.
  if (archive.runId) {
    const totals = Object.values(summary).reduce(
      (acc, sec) => ({
        inserted: acc.inserted + (sec?.inserted ?? 0),
        // Дополненная карточка — тоже правка существующей строки (17.10).
        updated: acc.updated + (sec?.updated ?? 0) + (sec?.filled ?? 0),
        skipped: acc.skipped + (sec?.skipped ?? 0),
        errors: acc.errors + (sec?.errors?.length ?? 0),
      }),
      { inserted: 0, updated: 0, skipped: 0, errors: 0 },
    );
    // Через служебную функцию, а не UPDATE: прямая запись по загрузкам
    // отозвана в миграции 110 — ею переписывали отметку об откате и срок.
    const { data: finished, error: finishError } = await supabase.rpc("finish_import_run", {
      p_run: archive.runId,
      p_created: totals.inserted,
      p_updated: totals.updated,
      p_skipped: totals.skipped,
      p_errors: totals.errors,
    });
    // Отказ здесь тихий по устройству: функция возвращает false, а не ошибку.
    // Не заметить его нельзя — без `finished_at` предупреждение об откате
    // начнёт считать «правки после импорта» от времени ЗАГРУЗКИ файла, и
    // человек примет решение по неверному числу.
    if (finishError || finished === false) {
      console.error("[import] finish_import_run failed:", finishError?.message ?? "returned false");
    }
  }

  // Журнал активности: «частично» — хоть одна секция с ошибками или без права.
  const partial = Object.values(summary).some((sec) => sec?.errors?.length);
  await trackAction(session, "importAll", partial ? "error:partial" : "ok");

  // Объёмы баков из файла — в KEPgeo (спек 2026-10-12): после ответа, импорт
  // их не ждёт. Не дошло — долечит ночной обход.
  if (payload.vehicles.length && canEditModule(session, "fleet")) {
    syncTankLitersLater(orgId, { userId: session.userId, email: session.email ?? "" });
  }

  revalidatePath("/", "layout");
  return summary;
}
