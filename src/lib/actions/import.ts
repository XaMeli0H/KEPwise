"use server";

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
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasOrgContext } from "@/lib/auth/session";
import type { SessionContext } from "@/types/database";
import { t, resolveLocale } from "@/lib/i18n/messages";
import { zoneLabelKey } from "@/lib/fleet/damage-marks";
import { aggregateFuelMonths } from "@/lib/import/aggregate";
import { recordVehicleCatalog } from "@/lib/import/catalog";
import { normalizeMakeModel } from "@/lib/fleet/make-normalize";
import { syncVehicleAssignment } from "@/lib/fleet/assignment-server";
import { insertOdometerPoint, needsOdometerPoint } from "@/lib/fleet/odometer-point";
import {
  cardValues,
  employeeValues,
  policyValues,
  premiumFromRow,
  vehicleValues,
} from "@/lib/import/insert-values";
import { clearPatch } from "@/lib/import/clearing";
import { cardUniqueError } from "@/lib/cards/unique-error";
import { CARD_CREATED_NOTE_KEY, IMPORT_HOLDER_NOTE_KEY, changedCardNumbers, holderChangeHandovers, statusReturnNoteKey, type HolderHandoverRow } from "@/lib/cards/holder-change";
import { recomputeQuietly } from "@/lib/fuel-audit/recompute-server";
import { currentAndPreviousHalves, recomputeFindingsQuietly } from "@/lib/fuel-audit/findings-server";
import { explainDbError } from "./explain-error";
import { isJobRole } from "@/lib/personnel/job-roles";
import {
  normalizeIban,
  normalizeSvNumber,
  normalizeTaxId,
} from "@/lib/personnel/ids";
import { licenceCountryCode, parseLicenceCategories } from "@/lib/personnel/licence";
import { seqCounter, snapshotBefore, snapshotCreated } from "@/lib/import/archive-writer";
import type {
  ImportPayload,
  ImportSummary,
  SectionSummary,
  VehicleCandidate,
  EmployeeCandidate,
  FuelCandidate,
  LeaveCandidate,
  DamageCandidate,
  FuelCardCandidate,
} from "@/lib/import/schema";

const norm = (s: string) => s.toUpperCase().replace(/\s+/g, "");
import { findByName, nameRefKeys } from "@/lib/import/name-keys";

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
  table: "employees" | "vehicles" | "fuel_cards" | "vehicle_documents",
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
  archive?: { runId: string | null | undefined; seq: () => number },
): Promise<string | null> {
  const clean: Record<string, unknown> = {
    ...Object.fromEntries(
      Object.entries(patch).filter(([, v]) => v !== undefined && v !== null && v !== ""),
    ),
    ...(clear ?? {}),
  };
  if (!Object.keys(clean).length) return null;
  if (archive?.runId) {
    const snapErr = await snapshotBefore(supabase, archive.runId, orgId, table, id, archive.seq());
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
): Promise<SectionSummary> {
  const out = section();
  const orgId = session.organization!.id;
  const existing = await employeeMap(supabase, orgId);
  const seen = new Set<string>();
  // Тур — свойство водителя: номер из строки сотрудника ведёт к tours.
  const tourOf = new Map<string, string>();

  for (const r of rows) {
    const name = r.full_name?.trim();
    if (!name) {
      out.skipped++;
      continue;
    }
    if (r.update && r.record_id) {
      const err = await updateRow(supabase, "employees", orgId, r.record_id, {
        full_name: name,
        first_name: r.first_name,
        last_name: r.last_name,
        employee_code: r.employee_code,
        phone: r.phone,
        address: r.address,
        birth_date: r.birth_date,
        employed_since: r.employed_since,
        internship_started_on: r.internship_started_on,
        employment_type: r.employment_type,
        job_role: isJobRole(r.job_role) ? r.job_role : undefined,
        is_flex: r.is_flex,
        // Маршрут и километры вне тура (159). updateRow выбрасывает из патча
        // undefined/null/"" — ноль километров проходит и записывается нулём, а
        // опустевшую ячейку закроет clearPatch ниже.
        route_type: r.route_type,
        extra_km: r.extra_km,
        vacation_days_per_year: r.vacation_days_per_year,
        vacation_prorated: r.vacation_prorated,
        notes: r.notes,
        tax_id: r.tax_id ? normalizeTaxId(r.tax_id) : undefined,
        social_security_number: r.social_security_number
          ? normalizeSvNumber(r.social_security_number)
          : undefined,
        health_insurance: r.health_insurance,
        iban: r.iban ? normalizeIban(r.iban) : undefined,
        children_count: r.children_count,
        licence_categories: r.licence_categories
          ? parseLicenceCategories(r.licence_categories)
          : undefined,
        licence_country: r.licence_country
          // Непонятая страна не пишется, но строку не роняет — см. insert-values.
          ? licenceCountryCode(r.licence_country)
          : undefined,
      }, clearPatch("employees", r.cleared ?? []), archive);
      if (err) {
        out.errors.push(`${name}: ${err}`);
        out.skipped++;
      } else {
        out.updated = (out.updated ?? 0) + 1;
        out.created?.push({ id: r.record_id, label: name });
      }
      continue;
    }
    const key = norm(name);
    if (existing.has(key) || seen.has(key)) {
      out.duplicates.push(name);
      out.skipped++;
      continue;
    }
    seen.add(key);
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
    if (r.tour_number?.trim()) tourOf.set(r.tour_number.trim(), inserted.id);
  }

  // Туры — не кадровый модуль: RLS требует fleet или scheduling, а секция
  // сотрудников гейтится по hr. Без этой проверки hr-редактор получал бы в
  // отчёт сырое сообщение RLS вместо честного «нет прав на туры».
  const canTours =
    canEditModule(session, "fleet") || canEditModule(session, "scheduling");
  if (tourOf.size && !canTours) {
    out.errors.push(t(resolveLocale(session.profile?.locale), "forbidden"));
  } else if (tourOf.size) {
    const tours = await ensureTours(supabase, session, orgId, [...tourOf.keys()], out.errors, archive);
    for (const [number, employeeId] of tourOf) {
      const tourId = tours.get(norm(number));
      if (!tourId) continue;
      // Ответственный за тур — один; занятый тур не перехватываем.
      const snapErr = await snapshotBefore(supabase, archive.runId, orgId, "tours", tourId, archive.seq());
      if (snapErr) out.errors.push(`Tour ${number}: ${snapErr}`);
      const { error } = await supabase
        .from("tours")
        .update({ assigned_employee_id: employeeId })
        .eq("id", tourId)
        .is("assigned_employee_id", null);
      if (error) out.errors.push(`Tour ${number}: ${why(session, error)}`);
    }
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
  const tours = await ensureTours(
    supabase,
    session,
    orgId,
    rows.map((r) => r.tour_number ?? ""),
    out.errors,
    archive,
  );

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
      const err = await updateRow(supabase, "vehicles", orgId, r.record_id, {
        plate_number: r.plate_number,
        make,
        model,
        year: r.year,
        vin: r.vin,
        tank_liters: r.tank_liters,
        adblue_tank_liters: r.adblue_tank_liters,
        battery_kwh: r.battery_kwh,
        vehicle_class: r.vehicle_class,
        fuel_type: r.fuel_type,
        // Пробег колонкой отсюда не пишем: `current_odometer` — производная от
        // журнала (триггер 157). Он уходит точкой ниже, иначе число из файла
        // невидимо расчёту расхода и стирается первым же аннулированием.
        last_service_odometer: r.last_service_odometer,
        service_interval_km: r.service_interval_km,
        avg_fuel_consumption: r.avg_fuel_consumption,
        avg_kwh_consumption: r.avg_kwh_consumption,
        avg_adblue_consumption: r.avg_adblue_consumption,
        status: r.status,
        postal_code: r.postal_code,
        trim: r.trim,
        has_fire_extinguisher: r.has_fire_extinguisher,
        has_cargo_net: r.has_cargo_net,
        has_blaue_mappe: r.has_blaue_mappe,
        has_warning_triangle: r.has_warning_triangle,
        has_first_aid_kit: r.has_first_aid_kit,
        has_hand_truck: r.has_hand_truck,
        has_safety_shoes: r.has_safety_shoes,
        has_safety_vest: r.has_safety_vest,
      }, clearPatch("vehicles", r.cleared ?? []), archive);
      if (err) {
        out.errors.push(`${fleet}: ${err}`);
        out.skipped++;
      } else {
        out.updated = (out.updated ?? 0) + 1;
        out.created?.push({ id: r.record_id, label: fleet });
        added.push({ make, model });
        await writeVehicleOdometer(
          supabase, orgId, session.userId, r.record_id, r.current_odometer, fleet, out.errors, true,
        );
        await saveInsurance(supabase, session, orgId, r.record_id, r, out.errors, fleet, archive);
        await saveWarranty(supabase, session, orgId, r.record_id, r, out.errors, fleet, archive);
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
        tour_id: r.tour_number ? (tours.get(norm(r.tour_number)) ?? null) : null,
      })
      .select("id")
      .single();
    if (error || !inserted) {
      // Один водитель — одна машина: конфликт уникального индекса не должен
      // валить всю строку — пробуем без закрепления.
      if (driverId && error?.message.includes("vehicles_unique_active_driver")) {
        out.errors.push(`${fleet}: driver already assigned elsewhere`);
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
        if (await syncVehicleAssignment(supabase, orgId, inserted.id as string, driverId, session.userId)) {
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
    if (r.tuv_until) {
      // TÜV/HU — срок в документах ТС; ошибка не валит импорт.
      const { data: createdDoc, error: docErr } = await supabase
        .from("vehicle_documents")
        .insert({
          organization_id: orgId,
          vehicle_id: inserted.id,
          doc_type: "tuv_hu",
          expires_on: r.tuv_until,
        })
        .select("id")
        .single();
      if (docErr) out.errors.push(`${fleet} (TÜV): ${why(session, docErr)}`);
      if (createdDoc) {
        const snapErr = await snapshotCreated(supabase, archive.runId, orgId, "vehicle_documents", createdDoc.id, archive.seq());
        if (snapErr) out.errors.push(`${fleet}: ${snapErr}`);
      }
    }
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
    for (const h of list) {
      const { error: hoErr } = await supabase.from("fuel_card_handovers").insert({
        organization_id: orgId,
        card_id: cardId,
        ...h,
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
        label: r.label,
        provider: r.provider,
        valid_until: r.valid_until,
        status: r.status,
        consumption_norm: r.consumption_norm,
        monthly_limit_liters: r.monthly_limit_liters,
        fuel_type: r.fuel_type,
        current_holder_id: holderId,
        note: r.note,
      }, {
        ...clearPatch("cards", r.cleared ?? []),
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
): Promise<void> {
  const employees = await employeeMap(supabase, orgId);
  const vehicles = await vehicleMap(supabase, orgId);
  for (const r of rows) {
    if (!r.vehicle_ref || !r.full_name) continue;
    const employeeId = findByName(employees, r.full_name);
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
    const { data: assigned, error } = await supabase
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
        if (await syncVehicleAssignment(supabase, orgId, vehicleId, employeeId, actorId)) {
          fuelTouch.employeeIds.add(employeeId);
          fuelTouch.vehicleIds.add(vehicleId);
        }
      } catch (e) {
        errors.push(`${r.vehicle_ref}: ${e instanceof Error ? e.message : "error"}`);
      }
    }
  }
}

async function importFuelSection(
  supabase: Db,
  session: SessionContext,
  rows: FuelCandidate[],
  vehicles: Map<string, string>,
): Promise<SectionSummary> {
  const out = section();
  const orgId = session.organization!.id;

  const { months, unmatched } = aggregateFuelMonths(rows, (ref) =>
    vehicles.get(norm(ref)),
  );
  for (const ref of unmatched) out.errors.push(`Vehicle not found: ${ref}`);
  out.skipped += unmatched.length;

  // Существующие месяцы — в отчёт как дубли (по-человечески, не молча).
  const { data: existingMonths } = await readAll((from, to) =>
      supabase.from("fuel_entries")
    .select("vehicle_id, period_month")
    .eq("organization_id", orgId).order("id").range(from, to),
    );
  const existingKeys = new Set(
    (existingMonths ?? []).map((e) => `${e.vehicle_id}:${e.period_month}`),
  );
  const refById = new Map([...vehicles.entries()].map(([ref, id]) => [id, ref]));
  const fresh = months.filter((m) => {
    if (existingKeys.has(`${m.vehicleId}:${m.periodMonth}`)) {
      out.duplicates.push(
        `${refById.get(m.vehicleId) ?? m.vehicleId} ${m.periodMonth.slice(0, 7)}`,
      );
      out.skipped++;
      return false;
    }
    return true;
  });

  const toInsert = fresh.map((m) => ({
    organization_id: orgId,
    vehicle_id: m.vehicleId,
    period_month: m.periodMonth,
    odometer: m.odometer,
    liters: m.liters,
    recorded_by: session.userId,
    comment: "import",
  }));

  if (toInsert.length) {
    // unique (vehicle_id, period_month): существующие месяцы не трогаем.
    const { error } = await supabase
      .from("fuel_entries")
      .upsert(toInsert, { onConflict: "vehicle_id,period_month", ignoreDuplicates: true });
    if (error) {
      out.errors.push(error.message);
      out.skipped += toInsert.length;
      return out;
    }
    out.inserted = toInsert.length;
  }
  return out;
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
  const sheet = run.sheet as string;
  if (sheet === "mixed") return runId;
  const sections: [keyof ImportPayload, string][] = [
    ["employees", "employees"],
    ["vehicles", "vehicles"],
    ["cards", "cards"],
  ];
  for (const [key, allowed] of sections) {
    if (payload[key].length && sheet !== allowed) return null;
  }
  return runId;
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
  const supabase = await createClient();
  const orgId = session.organization.id;
  const summary: ImportSummary = {};
  // Лист загрузки сверяем с содержимым payload. Иначе кадровые снимки —
  // целые строки employees с IBAN, налоговым номером и адресом — можно было
  // положить в загрузку с листом 'vehicles', а её читает любой, у кого есть
  // автопарк: политика снимков смотрит на лист ЗАГРУЗКИ, а не на таблицу.
  const archive = { runId: await matchingRun(supabase, orgId, runId, payload), seq: seqCounter() };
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
    errors: ["no permission"],
  });

  if (payload.employees.length) {
    summary.employees = canEditModule(session, "hr")
      ? await importEmployees(supabase, session, payload.employees, archive)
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
  const withVehicle = payload.employees.filter((e) => e.vehicle_ref);
  const employeesTouched =
    (summary.employees?.inserted ?? 0) + (summary.employees?.updated ?? 0);
  if (withVehicle.length && employeesTouched && summary.employees && canEditModule(session, "fleet")) {
    await assignVehicles(supabase, orgId, withVehicle, summary.employees.errors, archive, session.userId, fuelTouch);
  }

  if (payload.cards.length) {
    summary.cards = canEditModule(session, "fuel")
      ? await importCardsSection(supabase, session, payload.cards, archive, fuelTouch)
      : denied(payload.cards);
  }

  const vehicles =
    payload.fuel.length || payload.damages.length
      ? await vehicleMap(supabase, orgId)
      : new Map<string, string>();

  if (payload.fuel.length) {
    summary.fuel = canEditModule(session, "fuel")
      ? await importFuelSection(supabase, session, payload.fuel, vehicles)
      : denied(payload.fuel);
  }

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
        updated: acc.updated + (sec?.updated ?? 0),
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

  revalidatePath("/", "layout");
  return summary;
}
