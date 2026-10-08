// «Была ли машина в этот момент в другой (связанной) фирме» — для подсказки водителя
// у штрафа и ДТП (Task 10, спек § «Машина»: штраф приходит позже передачи).
//
// СЛУЖЕБНЫЙ КЛИЕНТ — потому что роль «ДТП и штрафы» журнал передач по RLS не читает
// (его читают члены стороны с правом на АВТОПАРК), а подсказка должна знать о переезде.
// Граница чтения:
//   • первый запрос — только строки журнала ЭТОЙ машины (`source_id`/`target_id`) и
//     только там, где одна из сторон — организация ЭТОЙ фирмы (головная или любая
//     локация): журнал хранит локацию на момент передачи и не обновляется, а машина
//     потом могла переехать в другую локацию той же фирмы — по одной активной
//     организации исход «в другой фирме» пропал бы молча;
//   • второй — только цепочка найденного ключа (`object_key`), вид «машина»;
//   • id записей и организаций чужих фирм остаются внутри функции (нужны, чтобы понять,
//     где стоит НАША запись); наружу идёт название фирмы из снимка журнала и день передачи.
// Не прочиталось — исключение: тихое «машина была здесь» подставило бы водителя из чужой
// фирмы на письмо из органа.
import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { OtherCompanySuggestion } from "@/lib/incidents/suggest";
import { companyOrgIdsServer } from "./company-orgs-server";
import { otherCompanyAt, type LocationRow } from "./logic";
import { isUuid } from "./transfer-paths";

export async function vehicleOtherCompanyAt(
  /** Головная фирма сессии (`session.company.id`): её организации — головная и все локации. */
  companyId: string,
  vehicleId: string,
  atIso: string,
  tz?: string | null,
): Promise<OtherCompanySuggestion | null> {
  // Значения идут в строку фильтра `.or(...)`: не uuid туда не попадает.
  if (!isUuid(companyId) || !isUuid(vehicleId)) return null;
  const orgIds = await companyOrgIdsServer(companyId);
  const list = orgIds.join(",");
  const db = createAdminClient();
  const { data: touch, error } = await db
    .from("company_transfers")
    .select("object_key")
    .eq("kind", "vehicle")
    .or(`source_id.eq.${vehicleId},target_id.eq.${vehicleId}`)
    .or(`source_org.in.(${list}),target_org.in.(${list})`)
    .limit(50);
  if (error) throw new Error(`vehicle_location: ${error.message}`);
  const keys = [...new Set(((touch ?? []) as { object_key: string }[]).map((r) => r.object_key))];
  // Самый частый случай — машина никуда не уезжала: на этом всё.
  if (keys.length === 0) return null;
  const { data: chain, error: chainError } = await db
    .from("company_transfers")
    .select("id, source_id, target_id, source_name, target_name, transferred_at")
    .eq("kind", "vehicle")
    .in("object_key", keys)
    .order("transferred_at", { ascending: true })
    .limit(500);
  if (chainError) throw new Error(`vehicle_location: ${chainError.message}`);
  return otherCompanyAt((chain ?? []) as LocationRow[], vehicleId, atIso, tz);
}
