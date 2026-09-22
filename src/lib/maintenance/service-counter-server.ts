// Серверная (I/O), но НЕ "use server": вызывается изнутри уже проверенных экшенов
// ремонта. Экспорт из файла "use server" стал бы публичным action-id без гарда —
// тот же довод, что в `workshop/service-point-server.ts`.
//
// Что здесь: счётчик «до ТО» у машины (`vehicles.last_service_odometer`, от него
// база считает `km_until_service` — функция `calc_km_until_service`, миграция 005).
//
// ПОЧЕМУ ПЕРЕСЧЁТ, А НЕ «ПОСТАВИТЬ ТЕКУЩИЙ ПРОБЕГ». До 22.09 закрытие планового ТО
// писало в счётчик текущий пробег машины, и ТО задним числом ломало расчёт: замену
// сделали на 25 000, запись завели, когда на одометре 40 000, — следующее ТО
// считалось от 40 000, то есть машине «дарили» 15 000 км. Историю занести было
// нельзя вовсе. Теперь счётчик всегда равен пробегу ПОСЛЕДНЕГО закрытого ТО, и
// любое изменение записей (закрыли, поправили пробег или дату, сняли галочку
// «плановое ТО», удалили) пересчитывает его от данных, а не двигает вслепую.
//
// Выбор «какое ТО последнее» — в чистой `lastServiceOdometer` с тестами; здесь
// только чтение и запись.
//
// ПОЧЕМУ ЗАПИСЬ СЛУЖЕБНЫМ КЛЮЧОМ. `vehicles update` (RLS 116) открыт только
// `fleet: edit`, а ТО закрывает мастерская (`maintenance: edit`). Обычным клиентом
// этот UPDATE возвращает ноль строк без ошибки — счётчик молча не двигался у
// механика и до 22.09 (то же место, что «платформенный UPDATE чужой организации» в
// AGENTS.md). Кидать отказ нельзя: сам ремонт к этому моменту уже записан, и
// механик увидел бы «нет прав» после успешного сохранения. Поэтому производную
// колонку пишем служебным ключом ПОСЛЕ гарда экшена, пришпилив организацию и
// машину: это следствие разрешённого действия, а не правка карточки машины.
import { createAdminClient } from "@/lib/supabase/admin";
import type { createClient } from "@/lib/supabase/server";
import { lastServiceOdometer, type DoneServiceRepair } from "@/lib/maintenance/calc";

type Supabase = Awaited<ReturnType<typeof createClient>>;

/**
 * Сколько последних закрытых ТО читаем. Граница обязательна (PostgREST молча
 * отдаёт первую тысячу строк), а двадцати хватает с запасом: решает самая поздняя
 * дата, и одна машина не проходит двадцать плановых ТО в один день.
 */
const LOOKBACK = 20;

/**
 * Пересчитать счётчик «до ТО» у машины по её закрытым плановым ТО.
 *
 * Закрытых ТО нет — счётчик НЕ трогаем: там значение из карточки машины или из
 * импорта, и перебивать его нечем (обнулить значило бы стереть то, что человек
 * вписал руками).
 *
 * Читаем обычным клиентом (под правами человека, RLS на месте) — пишем служебным,
 * см. шапку файла. Провал записи уходит в лог и ремонт не отменяет: счётчик
 * производный, следующее же изменение записей ТО пересчитает его заново.
 */
export async function syncLastServiceOdometer(
  supabase: Supabase,
  orgId: string,
  vehicleId: string,
  /**
   * Пробег ТО, которое только что удалили. Нужен для случая «удалили ЕДИНСТВЕННОЕ
   * закрытое ТО»: закрытых не осталось, пересчитывать не из чего, и счётчик иначе
   * застывал на пробеге удалённой записи — «до ТО» оставалось отрицательным навсегда,
   * а механик со своим правом «Мастерская» карточку машины не правит. Сбрасываем в ноль
   * (= «первого ТО нет», счётчик тогда не показывается) ТОЛЬКО если в счётчике стоит
   * ровно это число: значение из карточки или из импорта не трогаем.
   */
  removedOdometer?: number | null,
): Promise<void> {
  const { data: rows, error } = await supabase
    .from("repairs")
    .select("occurred_on, odometer")
    .eq("organization_id", orgId)
    .eq("vehicle_id", vehicleId)
    .eq("is_service", true)
    .eq("status", "done")
    .order("occurred_on", { ascending: false })
    .limit(LOOKBACK);
  if (error) {
    console.error("[service-counter] repairs read:", error.message);
    return;
  }
  if (!rows?.length) {
    if (removedOdometer != null) await clearIfSetByRemoved(supabase, orgId, vehicleId, removedOdometer);
    return;
  }

  const { data: v, error: vErr } = await supabase
    .from("vehicles")
    .select("current_odometer, last_service_odometer")
    .eq("id", vehicleId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (vErr) {
    console.error("[service-counter] vehicle read:", vErr.message);
    return;
  }
  if (!v) return;

  const next = lastServiceOdometer(rows as DoneServiceRepair[], v.current_odometer as number);
  if (next == null || next === (v.last_service_odometer as number)) return;

  let admin;
  try {
    admin = createAdminClient();
  } catch {
    // Служебного ключа нет (локальная сборка без него) — пробуем правом человека:
    // у роли с «Автопарком» пройдёт, у механика вернёт ноль строк, и это попадёт
    // в лог, а не притворится успехом.
    admin = supabase;
  }
  const { data, error: upErr } = await admin
    .from("vehicles")
    .update({ last_service_odometer: next })
    .eq("id", vehicleId)
    .eq("organization_id", orgId)
    .select("id");
  if (upErr) {
    console.error("[service-counter] vehicle update:", upErr.message);
    return;
  }
  if (!data?.length) console.error("[service-counter] счётчик не обновлён (0 строк):", vehicleId);
}

/**
 * Сбросить счётчик, если в нём стоит пробег только что удалённого ТО.
 *
 * Молча оставить чужое число нельзя, но и затирать значение из карточки машины (или из
 * импорта) нечем: сравниваем ровно с тем, что ушло.
 */
async function clearIfSetByRemoved(
  supabase: Supabase,
  orgId: string,
  vehicleId: string,
  removedOdometer: number,
): Promise<void> {
  const { data: v, error } = await supabase
    .from("vehicles")
    .select("last_service_odometer")
    .eq("id", vehicleId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) {
    console.error("[service-counter] vehicle read (clear):", error.message);
    return;
  }
  if (!v || (v.last_service_odometer as number) !== removedOdometer) return;

  let admin;
  try {
    admin = createAdminClient();
  } catch {
    admin = supabase;
  }
  const { error: upErr } = await admin
    .from("vehicles")
    .update({ last_service_odometer: 0 })
    .eq("id", vehicleId)
    .eq("organization_id", orgId);
  if (upErr) console.error("[service-counter] vehicle clear:", upErr.message);
}
