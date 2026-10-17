// Серверная (I/O), но НЕ "use server" — переиспользуется несколькими server
// actions (fleet.ts, vehicle-handover-actions.ts). Экспорт из файла "use server"
// становится публичным action-id без гарда; здесь функция вызывается только
// изнутри уже проверенных экшенов, гард не нужен и не должен дублироваться.
import type { createClient } from "@/lib/supabase/server";
import type { createAdminClient } from "@/lib/supabase/admin";
import { ActionError } from "@/lib/actions/action-error";
import { recomputeQuietly } from "@/lib/fuel-audit/recompute-server";
import { halvesForDates, recomputeFindingsQuietly } from "@/lib/fuel-audit/findings-server";
import { todayIn } from "@/lib/i18n/datetime";

// Строка открывается моментом БД (`now()` триггера 150), а закрываем её часами
// сервера — они могут разойтись на секунды. «Более раннее» released_at упёрлось
// бы в тот же страж update, что запрещает released_at < assigned_at (150), и
// закрытие тихо провалилось бы. Момент закрытия — не раньше, чем строка началась.
export function releasedAtFor(assignedAt: string, now: Date = new Date()): string {
  const assignedMs = new Date(assignedAt).getTime();
  return new Date(Math.max(assignedMs, now.getTime())).toISOString();
}

type UserDb = Awaited<ReturnType<typeof createClient>>;
type AdminDb = ReturnType<typeof createAdminClient>;

// С 265 история закреплений и водитель машины под стражем базы: сессия пользователя
// не пишет vehicle_assignments вовсе и не меняет vehicles.assigned_employee_id мимо
// акта. Пути приложения:
//   • акт (handover / замена) — rpc vehicle_assign_by_handover / vehicle_revert_handover
//     (машина и история одной транзакцией);
//   • новая машина, архив, возврат из архива, замена архивной — сама правка машины
//     (страж её пускает), затем `followVehicleAssignment`: история догоняет машину;
//   • импорт и его откат — сервисным ключом после гарда экшена, `syncVehicleAssignment`
//     ниже (водитель из файла — решение владельца 17.10).

/**
 * История догоняет машину (rpc vehicle_assignment_follow, 265): открытая строка =
 * водитель неархивной машины, у архивной открытой строки нет. Подменить водителя этим
 * нельзя — функция записывает только то, что уже стоит в машине. Отказ — ActionError
 * («errVehicleHistory»), как и у прежнего синка. `tz` — пересчитать заправки здесь же.
 */
export async function followVehicleAssignment(
  supabase: UserDb,
  orgId: string,
  vehicleId: string,
  opts: { tz?: string } = {},
): Promise<boolean> {
  const { data, error } = await supabase.rpc("vehicle_assignment_follow", { p_vehicle: vehicleId });
  if (error || !data) {
    console.error("followVehicleAssignment:", error?.message);
    throw new ActionError("errVehicleHistory");
  }
  const r = data as { changed: boolean; previous: string | null; current: string | null };
  if (r.changed && opts.tz) await recomputeAfterChange(orgId, opts.tz, vehicleId, [r.previous, r.current]);
  return r.changed;
}

async function recomputeAfterChange(
  orgId: string,
  tz: string,
  vehicleId: string,
  employeeIds: (string | null)[],
): Promise<void> {
  await recomputeQuietly(orgId, tz, "fleet", { scope: { employeeIds, vehicleIds: [vehicleId] } });
  // Запись закрепления открыта/закрыта СЕЙЧАС: `vehicleAt` в resolve.ts матчит по
  // интервалу [assigned_at, released_at), поэтому резолюция машины меняется только для
  // заправок с сегодняшней даты — прошлые заправки видят прежний интервал без изменений.
  await recomputeFindingsQuietly(orgId, tz, "fleet", { halves: halvesForDates([todayIn(tz)]) });
}

// Ведёт историю назначений водителя (vehicle_assignments) СЕРВИСНЫМ КЛЮЧОМ — только
// импорт и его откат (с 265 сессия пользователя историю не пишет). При смене водителя
// закрывает текущую открытую запись (released_at) и открывает новую. Это и есть
// основа «кто был за рулём в дату X» — поэтому вызывается на каждом пути смены
// (fleet.ts, replaceDriverVehicle в vehicle-handover-actions.ts).
//
// Закрытие и открытие — раздельные запросы (не транзакция), поэтому если
// закрытие не прошло (гонка с другим действием, страж отклонил), новую строку
// НЕ вставляем: иначе у машины на миг оказались бы две открытые строки, и
// досье не сможет однозначно сказать, кто «сейчас» за рулём (спек § 6.5).
// Обе ветки (закрытие и вставка) при отказе бросают ActionError("errVehicleHistory")
// — свой код, а не общий «error»: человек видит, что не записалась именно история
// водителей, и что стоит повторить. Вызывающий
// решает сам: интерактивное действие (archiveVehicle, replaceDriverVehicle)
// пусть бросает дальше как есть, а батч по строкам файла (импорт, откат) обязан
// ловить здесь же и продолжать со следующей строкой, не теряя уже собранное.
//
// ЗАПРАВКИ. Машина заправки — производная от того, кто был за рулём в тот момент
// (спек § 5.1), поэтому смена закрепления обязана догнать уже загруженные строки:
// иначе после обычной передачи машины каждая прошлая заправка водителя остаётся за
// прежней машиной — правдоподобной и неверной, и на экране, и в карточке, и в Excel.
// Передан `tz` — пересчёт идёт здесь же, сразу после успешной смены. Батчам (импорт,
// откат, замена из двух ног) `tz` НЕ передают: они собирают возвращённое `true` и зовут
// `recomputeQuietly` ОДИН раз в конце — пересчёт на каждую строку файла перебрал бы всю
// таблицу заправок столько раз, сколько строк в файле.
//
// Возвращает: изменилось ли закрепление (false — водитель тот же, писать было нечего).
export async function syncVehicleAssignment(
  supabase: AdminDb,
  orgId: string,
  vehicleId: string,
  newDriverId: string | null,
  actorId: string,
  /** `tz` — пояс организации; передан, значит пересчёт заправок делается тут же. */
  opts: { tz?: string } = {},
): Promise<boolean> {
  const { data: open } = await supabase
    .from("vehicle_assignments")
    .select("id, employee_id, assigned_at")
    .eq("vehicle_id", vehicleId)
    .eq("organization_id", orgId)
    .is("released_at", null)
    .order("assigned_at", { ascending: false })
    .limit(1);
  const current = open?.[0]?.employee_id ?? null;
  if (current === (newDriverId ?? null)) return false; // без изменений

  if (open?.[0]) {
    const { data: closed, error } = await supabase
      .from("vehicle_assignments")
      .update({ released_at: releasedAtFor(open[0].assigned_at) })
      .eq("id", open[0].id)
      .select("id");
    if (error || !closed?.length) {
      throw new ActionError("errVehicleHistory");
    }
  }
  if (newDriverId) {
    const { data: inserted, error: insertError } = await supabase
      .from("vehicle_assignments")
      .insert({
        organization_id: orgId,
        vehicle_id: vehicleId,
        employee_id: newDriverId,
        assigned_by: actorId,
        comment: "",
      })
      .select("id");
    if (insertError || !inserted?.length) {
      throw new ActionError("errVehicleHistory");
    }
  }
  // История записана — догоняем привязку заправок. Провал пересчёта саму смену
  // водителя не отменяет (см. recomputeQuietly): он только в логе.
  // Область — ровно то, что могло измениться: заправки прежнего и нового водителя
  // (у них меняется машина) и заправки самой машины. Полный проход по организации
  // здесь не нужен и не разрешён: права `fuel` у сменившего закрепление может не быть.
  if (opts.tz) await recomputeAfterChange(orgId, opts.tz, vehicleId, [current, newDriverId]);
  return true;
}
