// src/lib/import/export-rows.ts — выгрузка того, что уже заведено, в форме шаблона.
//
// Смысл: клиент качает не пустой бланк, а свои данные, дозаполняет пробелы в
// Excel и возвращает тот же файл. Скрытая колонка `record_id` делает возврат
// безопасным — строка обновится, а не задвоится.
//
// Всё читается запросами с явной привязкой к организации: RLS это и так
// закрывает, но выгрузка уходит человеку файлом, и полагаться на один слой тут
// нельзя.
import type { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { formatLicenceCategories } from "@/lib/personnel/licence";
import type { Employee } from "@/types/database";
import type { TemplateRows } from "./template-file";
import type { TemplateSheetKey } from "./template-schema";
import { splitFullName } from "./values";
import { joinTourNumbers } from "./tour-list";
import { quantityHiddenFor } from "@/lib/inventory/register";
import type { InventoryItem } from "@/types/inventory";

type Db = Awaited<ReturnType<typeof createClient>>;

/**
 * Лист «Inventar» — вещи ФИРМЫ (240): все строки на головной организации, видимое
 * человеку решает RLS по местам. Место в файл уходит полной подписью
 * («Potsdam · Склад», у одной локации — «Склад»), той же, что разберёт импорт.
 */
export interface InventoryExportScope {
  /** Головная организация фирмы (`inventoryOrgId`). */
  headId: string;
  /** id места → полная подпись (видимые места, и архивные). */
  placeLabels: ReadonlyMap<string, string>;
}

/** Колонки сотрудника, которые уходят в файл (кроме id). */
const EMPLOYEE_EXPORT_COLUMNS =
  "full_name, first_name, last_name, employee_code, phone, email, " +
  "address_street, address_postal_code, address_city, birth_date, birth_name, birth_place, gender, nationality, " +
  "employed_since, internship_started_on, employment_type, weekly_hours, probation, probation_months, " +
  "other_employment, other_employment_marginal, job_role, is_flex, extra_km, licence_categories, " +
  "licence_country, vacation_days_per_year, vacation_prorated, tax_id, social_security_number, health_insurance, " +
  "personengruppe, iban, children_count, notes";

export type ExportedEmployee = Pick<
  Employee,
  | "id"
  | "full_name"
  | "first_name"
  | "last_name"
  | "employee_code"
  | "phone"
  | "email"
  | "address_street"
  | "address_postal_code"
  | "address_city"
  | "birth_date"
  | "birth_name"
  | "birth_place"
  | "gender"
  | "nationality"
  | "employed_since"
  | "internship_started_on"
  | "employment_type"
  | "weekly_hours"
  | "probation"
  | "probation_months"
  | "other_employment"
  | "other_employment_marginal"
  | "job_role"
  | "is_flex"
  | "extra_km"
  | "licence_categories"
  | "licence_country"
  | "vacation_days_per_year"
  | "vacation_prorated"
  | "tax_id"
  | "social_security_number"
  | "health_insurance"
  | "personengruppe"
  | "iban"
  | "children_count"
  | "notes"
>;

/** «Да / нет / не указано» в файл: «нет» пишем строкой, как у галочек; не указано — пустая ячейка. */
const tri = (v: boolean | null | undefined) => (v === true ? "true" : v === false ? "false" : null);

/**
 * Строка сотрудника в форме шаблона. Чистая функция: по ней проверяется круг
 * «выгрузка → Excel → загрузка» (employee-round-trip.test.ts).
 */
export function employeeExportRow(
  e: ExportedEmployee,
  extra: { withPersonalIds: boolean; tour?: string; plate?: string },
): Record<string, unknown> {
  const personal = extra.withPersonalIds
    ? {
        tax_id: e.tax_id,
        social_security_number: e.social_security_number,
        health_insurance: e.health_insurance,
        personengruppe: e.personengruppe ?? "",
        iban: e.iban,
        children_count: e.children_count,
      }
    : {};
  // В старых карточках заполнено только составное имя. Подставлять его
  // целиком в «Имя» нельзя: возврат файла записал бы фамилию в имя.
  const split = splitFullName(e.full_name ?? "");
  return asRow({
    record_id: e.id,
    first_name: e.first_name || split.first,
    last_name: e.last_name || split.last,
    employee_code: e.employee_code,
    phone: e.phone,
    email: e.email,
    // Анкета (215) — те же графы, что видит карточка (без права кадров тоже:
    // карточка их не прячет). Schwerbehinderung в файл не идёт никогда.
    address_street: e.address_street,
    address_postal_code: e.address_postal_code,
    address_city: e.address_city,
    birth_date: e.birth_date,
    birth_name: e.birth_name,
    birth_place: e.birth_place,
    gender: e.gender,
    nationality: e.nationality,
    employed_since: e.employed_since,
    internship_started_on: e.internship_started_on,
    employment_type: e.employment_type === "unknown" ? null : e.employment_type,
    weekly_hours: e.weekly_hours,
    probation: tri(e.probation),
    probation_months: e.probation_months,
    other_employment: tri(e.other_employment),
    other_employment_marginal: tri(e.other_employment_marginal),
    job_role: e.job_role,
    tour_number: extra.tour,
    is_flex: e.is_flex ? "true" : null,
    // Километры вне тура (159). Ноль asRow не выбрасывает — это значение, а не
    // пустота, и в файл он обязан попасть нулём.
    extra_km: e.extra_km,
    licence_categories: formatLicenceCategories(e.licence_categories ?? []),
    licence_country: e.licence_country,
    vehicle_ref: extra.plate,
    vacation_days_per_year: e.vacation_days_per_year,
    // asRow выбрасывает пустое, поэтому «нет» пишем строкой, а не false.
    vacation_prorated: e.vacation_prorated ? "true" : "false",
    ...personal,
    notes: e.notes,
  });
}

/** Вещь «Инвентаря» в форме шаблона: всё, что лист умеет вернуть обратно. */
export type ExportedInventoryItem = Pick<
  InventoryItem,
  | "id" | "inventory_number" | "name" | "kind" | "category" | "place_detail" | "unit" | "min_quantity"
  | "serial_number" | "manufacturer" | "model" | "purchased_on" | "unit_cost_net" | "supplier"
  | "invoice_number" | "warranty_until" | "note"
> & {
  /** null — остаток скрыт слепым счётом открытого пересчёта. */
  quantity: number | null;
  placeName: string;
};

/**
 * Строка листа «Inventar». Вид, категория и единица — кодами: генератор пишет
 * подпись на языке скачавшего, разбор узнаёт и подпись, и код. Пустое не пишем.
 */
export function inventoryExportRow(i: ExportedInventoryItem): Record<string, unknown> {
  const num = (v: unknown) => (v == null || v === "" ? null : Number(v));
  return asRow({
    record_id: i.id,
    inventory_number: i.inventory_number,
    name: i.name,
    kind: i.kind,
    category: i.category,
    place: i.placeName,
    place_detail: i.place_detail,
    quantity: num(i.quantity),
    unit: i.unit,
    min_quantity: num(i.min_quantity),
    serial_number: i.serial_number,
    manufacturer: i.manufacturer,
    model: i.model,
    purchased_on: i.purchased_on,
    unit_cost_net: num(i.unit_cost_net),
    supplier: i.supplier,
    invoice_number: i.invoice_number,
    warranty_until: i.warranty_until,
    note: i.note,
  });
}

/**
 * Видимые вещи фирмы для листа «Inventar»: рабочие (без списанных — их файл вернуть
 * не может, списанная заморожена). Пока идёт слепой пересчёт, остаток вещей
 * по количеству из его снимка в файл не уходит — как и на экране (спек 6.3).
 */
async function inventoryRows(supabase: Db, scope: InventoryExportScope): Promise<ExportedInventoryItem[]> {
  const orgId = scope.headId;
  const [items, open] = await Promise.all([
    readAll<InventoryItem>((from, to) =>
      supabase
        .from("inventory_items")
        .select(
          "id, inventory_number, name, kind, category, place_id, place_detail, quantity, unit, min_quantity, " +
            "serial_number, manufacturer, model, purchased_on, unit_cost_net, supplier, invoice_number, " +
            "warranty_until, note",
        )
        .eq("organization_id", orgId)
        .in("status", ["active", "missing"])
        .order("name")
        .order("id")
        .range(from, to)
        .overrideTypes<InventoryItem[], { merge: false }>(),
    ),
    // Открытый пересчёт фирмы — новый, на голове (старые открытые 240 аннулировал).
    supabase
      .from("inventory_counts")
      .select("id, blind_stock")
      .eq("organization_id", orgId)
      .in("status", ["counting", "review"])
      .limit(1)
      .maybeSingle(),
  ]);
  // Неполная выгрузка хуже отказа: возврат файла завёл бы «пропавшие» вещи заново.
  if (items.error) throw new Error(`inventory export items: ${items.error.message}`);
  if (open.error) throw new Error(`inventory export open count: ${open.error.message}`);

  let locked = new Set<string>();
  if (open.data?.blind_stock) {
    const lines = await readAll<{ item_id: string | null }>((from, to) =>
      supabase
        .from("inventory_count_lines")
        .select("item_id")
        .eq("organization_id", orgId)
        .eq("count_id", open.data!.id)
        .is("withdrawn_at", null)
        .not("item_id", "is", null)
        .order("id")
        .range(from, to),
    );
    if (lines.error) throw new Error(`inventory export lines: ${lines.error.message}`);
    locked = new Set(lines.data.map((l) => l.item_id).filter((id): id is string => Boolean(id)));
  }
  return items.data.map((i) => ({
    ...i,
    quantity: quantityHiddenFor(i, locked.has(i.id), Boolean(open.data?.blind_stock)) ? null : i.quantity,
    placeName: scope.placeLabels.get(i.place_id) ?? "",
  }));
}

/** Дата в БД хранится как YYYY-MM-DD; в файл отдаём её же — разбор поймёт. */
const asRow = (o: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== ""));

export async function exportRows(
  supabase: Db,
  orgId: string,
  only: TemplateSheetKey[],
  /**
   * Есть ли у скачивающего право кадров. Без него кадровые номера и реквизиты
   * в файл не попадают: посмотреть их по одному в карточке — одно, а унести
   * файлом по всему штату — другое. Пустая колонка при возврате файла ничего
   * не стирает, так что импорт от этого не страдает.
   */
  withPersonalIds = true,
  /** Лист «Inventar»: фирма и подписи мест. Нужен, только если лист запрошен. */
  inventory?: InventoryExportScope,
): Promise<TemplateRows> {
  const out: TemplateRows = {};
  const wants = (key: TemplateSheetKey) => only.includes(key);

  // Имена сотрудников нужны и машинам (водитель), и картам (держатель).
  const needEmployees = wants("employees") || wants("vehicles") || wants("cards");
  const employees = needEmployees
    ? (
        await supabase
          .from("employees")
          .select(
            `id, ${EMPLOYEE_EXPORT_COLUMNS}`,
          )
          .eq("organization_id", orgId)
          .is("archived_at", null)
          .order("full_name")
      ).data ?? []
    : [];
  const nameById = new Map(employees.map((e) => [e.id, e.full_name]));

  const needVehicles = wants("vehicles") || wants("employees");
  const vehicles = needVehicles
    ? (
        await supabase
          .from("vehicles")
          .select(
            "id, plate_number, make, model, trim, year, vin, tank_liters, adblue_tank_liters, battery_kwh, vehicle_class, fuel_type, current_odometer, last_service_odometer, service_interval_km, avg_fuel_consumption, avg_kwh_consumption, avg_adblue_consumption, status, assigned_employee_id, postal_code, in_fleet_since, has_fire_extinguisher, has_cargo_net, has_blaue_mappe, has_warning_triangle, has_first_aid_kit, has_hand_truck, has_safety_shoes, has_safety_vest",
          )
          .eq("organization_id", orgId)
          .eq("is_archived", false)
          .order("plate_number")
      ).data ?? []
    : [];

  const tours = needVehicles
    ? ((await supabase.from("tours").select("tour_number, assigned_employee_id").eq("organization_id", orgId)).data ?? [])
    : [];
  // У водителя туров бывает несколько — в файл уходят ВСЕ, одной ячейкой через
  // запятую: разбор делит её обратно (splitTourNumbers). Раньше Map держал
  // последний тур человека, и возврат файла терял остальные.
  const toursOf = new Map<string, string[]>();
  for (const tr of tours) {
    if (!tr.assigned_employee_id) continue;
    const list = toursOf.get(tr.assigned_employee_id) ?? [];
    list.push(tr.tour_number);
    toursOf.set(tr.assigned_employee_id, list);
  }
  const tourByEmployee = new Map([...toursOf].map(([id, list]) => [id, joinTourNumbers(list)]));

  if (wants("employees")) {
    // Закреплённая машина живёт в соседней таблице — подтягиваем, иначе
    // выгрузка выглядела бы беднее карточки.
    const plateByEmployee = new Map(
      vehicles.filter((v) => v.assigned_employee_id).map((v) => [v.assigned_employee_id!, v.plate_number]),
    );

    out.employees = employees.map((e) =>
      employeeExportRow(e as ExportedEmployee, {
        withPersonalIds,
        tour: tourByEmployee.get(e.id),
        plate: plateByEmployee.get(e.id),
      }),
    );
  }

  if (wants("vehicles")) {
    // TÜV и гарантия дилера — документы машины (123): в файле по колонке.
    const dated =
      (
        await readAll((from, to) =>
          supabase
            .from("vehicle_documents")
            .select("vehicle_id, doc_type, expires_on")
            .eq("organization_id", orgId)
            .in("doc_type", ["tuv_hu", "warranty"])
            .order("id")
            .range(from, to),
        )
      ).data;
    const tuvByVehicle = new Map(
      dated.filter((d) => d.doc_type === "tuv_hu" && d.expires_on).map((d) => [d.vehicle_id, d.expires_on!]),
    );
    const warrantyByVehicle = new Map(
      dated.filter((d) => d.doc_type === "warranty" && d.expires_on).map((d) => [d.vehicle_id, d.expires_on!]),
    );

    // Полис живёт в реестре страховок, но в файле стоит рядом с машиной. Берём
    // самый поздний по сроку: у машины бывает старый и продлённый. Без права на
    // модуль запрос вернёт пусто — колонки просто останутся незаполненными, а
    // пустая ячейка при возврате файла ничего не стирает.
    const policies =
      (
        await supabase
          .from("insurance_policies")
          .select("id, vehicle_id, insurer, policy_number, expires_on, kind, deductible")
          .eq("organization_id", orgId)
          .eq("scope", "vehicle")
          .order("expires_on", { ascending: false, nullsFirst: false })
      ).data ?? [];
    const policyByVehicle = new Map<string, (typeof policies)[number]>();
    for (const p of policies) {
      if (p.vehicle_id && !policyByVehicle.has(p.vehicle_id)) policyByVehicle.set(p.vehicle_id, p);
    }

    // Цена — последняя ступень истории взносов, по одной на полис.
    const premiums =
      policies.length === 0
        ? []
        : (
            // История взносов растёт без потолка — страницами, иначе у части
            // полисов в файле пропала бы цена.
            await readAll((from, to) =>
              supabase
                .from("insurance_premiums")
                .select("policy_id, amount, period, valid_from")
                .in("policy_id", policies.map((p) => p.id))
                .order("valid_from", { ascending: false })
                .order("id")
                .range(from, to),
            )
          ).data;
    const premiumByPolicy = new Map<string, (typeof premiums)[number]>();
    for (const pr of premiums) if (!premiumByPolicy.has(pr.policy_id)) premiumByPolicy.set(pr.policy_id, pr);

    // В файле вид полиса назван коротко, в реестре — с приставкой kfz_.
    const FILE_KIND: Record<string, string> = {
      kfz_haftpflicht: "haftpflicht",
      kfz_teilkasko: "teilkasko",
      kfz_vollkasko: "vollkasko",
    };

    out.vehicles = vehicles.map((v) =>
      asRow({
        record_id: v.id,
        plate_number: v.plate_number,
        make: v.make,
        model: v.model,
        trim: v.trim,
        year: v.year,
        vin: v.vin,
        tank_liters: v.tank_liters,
        adblue_tank_liters: v.adblue_tank_liters,
        battery_kwh: v.battery_kwh,
        vehicle_class: v.vehicle_class,
        fuel_type: v.fuel_type,
        current_odometer: v.current_odometer,
        last_service_odometer: v.last_service_odometer,
        service_interval_km: v.service_interval_km,
        avg_fuel_consumption: v.avg_fuel_consumption,
        avg_kwh_consumption: v.avg_kwh_consumption,
        avg_adblue_consumption: v.avg_adblue_consumption,
        status: v.status,
        driver_ref: v.assigned_employee_id ? nameById.get(v.assigned_employee_id) : null,
        tour_number: v.assigned_employee_id ? tourByEmployee.get(v.assigned_employee_id) : null,
        tuv_until: tuvByVehicle.get(v.id),
        insurer: policyByVehicle.get(v.id)?.insurer,
        policy_number: policyByVehicle.get(v.id)?.policy_number,
        // Виды, не относящиеся к машине, в файл не выгружаем: обратно их
        // всё равно не принять, а пустая ячейка ничего не сотрёт.
        insurance_kind: FILE_KIND[policyByVehicle.get(v.id)?.kind ?? ""],
        insurance_until: policyByVehicle.get(v.id)?.expires_on,
        deductible: policyByVehicle.get(v.id)?.deductible,
        premium: premiumByPolicy.get(policyByVehicle.get(v.id)?.id ?? "")?.amount,
        premium_period: premiumByPolicy.get(policyByVehicle.get(v.id)?.id ?? "")?.period,
        warranty_until: warrantyByVehicle.get(v.id),
        postal_code: v.postal_code,
        in_fleet_since: v.in_fleet_since,
        has_fire_extinguisher: v.has_fire_extinguisher ? "true" : null,
        has_cargo_net: v.has_cargo_net ? "true" : null,
        has_blaue_mappe: v.has_blaue_mappe ? "true" : null,
        has_warning_triangle: v.has_warning_triangle ? "true" : null,
        has_first_aid_kit: v.has_first_aid_kit ? "true" : null,
        has_hand_truck: v.has_hand_truck ? "true" : null,
        has_safety_shoes: v.has_safety_shoes ? "true" : null,
        has_safety_vest: v.has_safety_vest ? "true" : null,
      }),
    );
  }

  if (wants("cards")) {
    const cards =
      (
        await supabase
          .from("fuel_cards")
          .select(
            "id, card_number, provider, fuel_type, valid_until, status, consumption_norm, monthly_limit_liters, current_holder_id, note",
          )
          .eq("organization_id", orgId)
          .order("card_number")
      ).data ?? [];
    out.cards = cards.map((c) =>
      asRow({
        record_id: c.id,
        card_number: c.card_number,
        provider: c.provider,
        fuel_type: c.fuel_type,
        valid_until: c.valid_until,
        status: c.status,
        consumption_norm: c.consumption_norm,
        monthly_limit_liters: c.monthly_limit_liters,
        holder_ref: c.current_holder_id ? nameById.get(c.current_holder_id) : null,
        note: c.note,
      }),
    );
  }

  if (wants("inventory")) {
    // Без фирмы и подписей мест лист собрался бы по локации, а не по фирме, —
    // молча неполным. Громкий отказ лучше.
    if (!inventory) throw new Error("inventory export: scope missing");
    out.inventory = (await inventoryRows(supabase, inventory)).map(inventoryExportRow);
  }

  // «Bußgelder» — лист-вход: история штрафов в шаблон не выгружается.
  if (wants("fines")) out.fines = [];

  return out;
}
