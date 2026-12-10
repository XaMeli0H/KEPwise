// src/lib/inspection/query.ts
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { authorNames } from "@/lib/auth/authors";
import { comparePlates } from "@/lib/fleet/sort";
import { driverOfVehicleOnDay, type AssignmentSpan } from "@/lib/fleet/driver-at";
import { todayIn } from "@/lib/i18n/datetime";
import { localToUtcIso } from "@/lib/fuel-audit/normalize";
import { addDays } from "@/lib/fuel-audit/period";
import type { VehicleInspection } from "@/types/database";
import { isInspectionDue, nextInspectionDue, INSPECTION_INTERVAL_MONTHS, latestRoundByVehicle } from "./calc";
import { vehiclesWithReadingThisMonth } from "./odometer";
import { currentFxDueByVehicle, type FxRound } from "./extinguisher";
import { missingByVehicle, type MissingState, type RoundRow } from "@/lib/fleet/attention";

/**
 * Запись истории обходов. Два человека, и это разные роли: `authorName` внёс
 * запись, `driverName` отвечал за машину в тот день (`null` — журнал закреплений
 * на эту дату молчит, и выдумывать имя не станем).
 */
export type VehicleInspectionRow = VehicleInspection & { authorName: string; driverName: string | null };

export type InspectionRow = {
  vehicleId: string;
  plateNumber: string;
  make: string;
  model: string;
  driverName: string | null;
  lastInspectedOn: string | null;
  condition: number | null;
  odometer: number | null;
  due: boolean;
  nextDue: string | null;
  // Дней до обхода: null = осмотров не было (нужен сейчас); ≤0 = просрочен.
  daysUntil: number | null;
  /**
   * Есть ли за ТЕКУЩИЙ месяц живое показание одометра. С 21.09 показание снимают на
   * обходе (решение владельца: отдельного экрана «Обход одометра» больше нет), и
   * «за этот месяц пробега ещё нет» — такое же «требует внимания», как просроченный
   * обход: без второго показания расход по машине не считается вовсе.
   */
  mileageThisMonth: boolean;
  /** Огнетушитель: «Nächste Prüfung» (конец месяца) по последнему живому обходу; null — нет срока (211). */
  fxDue: string | null;
  /** Нехватка огнетушителя, сетки, папки водителя по последнему обходу (10.12); null — всё на месте или обходов не было. */
  missing: MissingState | null;
};

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
}

/** По одному ряду на активное авто: последний осмотр + признак «нужен обход». */
export async function getInspectionOverview(orgId: string, tz?: string | null): Promise<InspectionRow[]> {
  const supabase = await createClient();
  // Пояс фирмы, а не UTC: до двух ночи по Берлину UTC показывает вчера, и чип
  // «Нужен обход» со счётчиком на плитке считались бы по вчерашнему дню. Раньше
  // это была строка в списке, теперь — отдельный фильтр и число наверху.
  const today = todayIn(tz);

  const [{ data: vehicles }, { data: inspections }, { data: employees }, { data: org }, withMileage] =
    await Promise.all([
      supabase
        .from("vehicles")
        .select("id, plate_number, make, model, assigned_employee_id")
        .eq("organization_id", orgId)
        .eq("is_archived", false)
        .order("plate_number"),
      // Журнал обходов растёт годами: страницами (L8, 27.09), иначе за тысячей
      // строк «последний обход» части машин молча пропадал. Аннулированные по
      // ошибке (191) срок не двигают.
      readAll((from, to) =>
        supabase
          .from("vehicle_inspections")
          // `origin` — перенос срока огнетушителя из связанной фирмы (237): срок из него
          // читается, «последним обходом» он не считается (latestRoundByVehicle).
          .select("id, vehicle_id, inspected_on, condition, odometer, equipment, fire_extinguisher_due, origin")
          .eq("organization_id", orgId)
          .is("voided_at", null)
          .order("inspected_on", { ascending: false })
          // Два обхода за день — позже внесённый правит срок огнетушителя (опечатку
          // исправляют повторным обходом, а не правкой записи).
          .order("created_at", { ascending: false })
          .order("id")
          .range(from, to),
      ),
      supabase.from("employees").select("id, full_name").eq("organization_id", orgId),
      supabase
        .from("organizations")
        .select("inspection_interval_months")
        .eq("id", orgId)
        .maybeSingle(),
      // Одной волной со всем остальным, а не ступенькой после: пробег — такой же
      // признак «требует внимания», как просроченный обход, и ждать его отдельно
      // значит платить лишним обращением к базе за каждое открытие списка.
      vehiclesWithReadingThisMonth(orgId, tz),
    ]);
  const interval = org?.inspection_interval_months ?? INSPECTION_INTERVAL_MONTHS;
  // Порядок — по цифрам госномера, как в «Автопарке» (23.10: номер парка людям не показываем).
  (vehicles ?? []).sort((a, b) => comparePlates(a.plate_number as string, b.plate_number as string));

  // Последний осмотр на авто (список уже отсортирован по дате убыв.); перенос срока
  // огнетушителя при передаче из связанной фирмы обходом не считается.
  const latest = latestRoundByVehicle(inspections ?? []);
  const nameById = new Map((employees ?? []).map((e) => [e.id, e.full_name]));
  const fxDueByVehicle = currentFxDueByVehicle((inspections ?? []) as FxRound[]);
  const missingOf = missingByVehicle((inspections ?? []) as RoundRow[]);

  return (vehicles ?? []).map((v) => {
    const l = latest.get(v.id) ?? null;
    const last = l?.inspected_on ?? null;
    const nextDue = nextInspectionDue(last, interval);
    return {
      vehicleId: v.id,
      plateNumber: v.plate_number,
      make: v.make,
      model: v.model,
      driverName: v.assigned_employee_id ? nameById.get(v.assigned_employee_id) ?? null : null,
      lastInspectedOn: last,
      condition: l?.condition ?? null,
      odometer: l?.odometer ?? null,
      due: isInspectionDue(last, today, interval),
      nextDue,
      daysUntil: nextDue ? daysBetween(today, nextDue) : null,
      // Не смогли прочитать показания — не красим парк в «нет пробега» (L9).
      mileageThisMonth: withMileage ? withMileage.has(v.id) : true,
      fxDue: fxDueByVehicle.get(v.id) ?? null,
      missing: missingOf.get(v.id) ?? null,
    };
  });
}

/**
 * История осмотров одного авто (новые сверху).
 *
 * У записи ДВА человека, и путать их нельзя. `authorName` — кто внёс обход в
 * программу (бывает механик или координатор за водителя). `driverName` — кто
 * отвечал за машину В ДЕНЬ ОБХОДА: именно его спрашивают, почему в машине не было
 * аптечки. Текущее закрепление тут не годится — у обхода полугодовой давности оно
 * назвало бы человека, который тогда на этой машине не ездил.
 *
 * Правило совпадения — общее с аудитом топлива (`driverOfVehicleOnDay`), чтобы два
 * экрана не назвали за одну дату разных людей. Сутки режутся в поясе ФИРМЫ: обход,
 * записанный вечером, в UTC уехал бы в соседние сутки и попал на чужую смену.
 */
export async function getVehicleInspections(
  orgId: string,
  vehicleId: string,
  /** Пояс организации — им режутся сутки обхода. */
  tz: string,
): Promise<VehicleInspectionRow[]> {
  const supabase = await createClient();
  // Одной волной, не ступенями: текущее закрепление нужно лишь как запасной ответ
  // для машины, заведённой раньше журнала, и ради него нельзя задерживать экран.
  const [{ data }, { data: assignments }, { data: vehicle }] = await Promise.all([
    readAll((from, to) =>
      supabase.from("vehicle_inspections")
        .select("*")
        .eq("organization_id", orgId)
        .eq("vehicle_id", vehicleId)
        .order("inspected_on", { ascending: false })
        .order("created_at", { ascending: false })
        .range(from, to),
    ),
    readAll((from, to) =>
      supabase
        .from("vehicle_assignments")
        .select("employee_id, assigned_at, released_at, start_known")
        .eq("organization_id", orgId)
        .eq("vehicle_id", vehicleId)
        .order("id")
        .range(from, to),
    ),
    supabase
      .from("vehicles")
      .select("assigned_employee_id")
      .eq("id", vehicleId)
      .eq("organization_id", orgId)
      .maybeSingle(),
  ]);
  const currentDriverId = (vehicle as { assigned_employee_id: string | null } | null)?.assigned_employee_id ?? null;
  const rows = (data as VehicleInspection[]) ?? [];
  const spans: AssignmentSpan[] = (
    (assignments as
      | { employee_id: string; assigned_at: string; released_at: string | null; start_known: boolean }[]
      | null) ?? []
  ).map((a) => ({
    employeeId: a.employee_id,
    assignedAt: a.assigned_at,
    releasedAt: a.released_at,
    startKnown: a.start_known,
  }));

  /**
   * Последнее закрепление, начавшееся ДО конца этого дня.
   *
   * Запасной ответ для обходов (решение владельца 19.09): журнал за ту дату
   * молчит — называем того, кто числился за машиной до неё, а не пустоту.
   * История обходов печатается в досье машины, и «никто» там читается хуже, чем
   * последний известный человек.
   *
   * Только для обходов. В аудите топлива то же самое было бы враньём: там от
   * имени водителя зависит, кому предъявляют перерасход, и подставлять соседа
   * по журналу нельзя — поэтому общее правило `driverOfVehicleOnDay` остаётся
   * строгим, а мягкость живёт здесь.
   */
  const lastKnownBefore = (inspectedOn: string): string | null => {
    const dayEnd = Date.parse(localToUtcIso(`${addDays(inspectedOn, 1)}T00:00`, tz));
    let best: { at: number; employeeId: string } | null = null;
    for (const s of spans) {
      const at = Date.parse(s.assignedAt);
      if (!(at < dayEnd)) continue;
      // При равных датах — меньший идентификатор: два прогона на одних данных
      // обязаны назвать одного человека.
      if (!best || at > best.at || (at === best.at && s.employeeId < best.employeeId)) {
        best = { at, employeeId: s.employeeId };
      }
    }
    return best?.employeeId ?? null;
  };

  const driverIdOf = (inspectedOn: string): string | null =>
    driverOfVehicleOnDay(
      spans,
      localToUtcIso(`${inspectedOn}T00:00`, tz),
      localToUtcIso(`${addDays(inspectedOn, 1)}T00:00`, tz),
      currentDriverId,
    ) ?? lastKnownBefore(inspectedOn);

  // Имена берём одним запросом на всю историю: у машины за годы сменится
  // несколько водителей, и запрос на запись превратил бы экран в лестницу.
  const driverIds = [...new Set(rows.map((r) => driverIdOf(r.inspected_on)).filter((id): id is string => !!id))];
  const { data: employees } = driverIds.length
    ? await supabase.from("employees").select("id, full_name").eq("organization_id", orgId).in("id", driverIds)
    : { data: [] as { id: string; full_name: string }[] };
  const nameById = new Map((employees ?? []).map((e) => [e.id, e.full_name]));

  const authors = await authorNames(supabase, rows.map((r) => r.inspected_by));
  return rows.map((r) => {
    const driverId = driverIdOf(r.inspected_on);
    return {
      ...r,
      authorName: authors.get(r.inspected_by ?? "") ?? "",
      driverName: driverId ? nameById.get(driverId) ?? null : null,
    };
  });
}
