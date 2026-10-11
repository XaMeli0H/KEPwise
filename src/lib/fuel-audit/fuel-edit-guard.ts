// src/lib/fuel-audit/fuel-edit-guard.ts — общий гард ЗАПИСИ в «Топливо» для server actions.
//
// НЕ "use server": из файла действий наружу можно отдавать только асинхронные действия, а
// экспортированный оттуда гард стал бы публичным action-id. Здесь его зовут только изнутри
// действий «Топлива» (`fuel-audit.ts`, `fuel-month.ts`, `fuel-transactions.ts`,
// `fuel-invoices.ts`, `fuel-statements.ts`, `fuel-prices.ts`) — один гард на все.
//
// Что проверяет, в этом порядке:
//   1. есть субъект действия — членство в организации или режим поддержки (`hasOrgContext`);
//   2. `canEditModule(session, "fuel")` — право «Топливо: запись» И биллинг (`canWrite`)
//      вместе; в режиме «Все локации» право правки снято у всех, включая владельца.
// Отказ называет причину:
//   • «Все локации» — `allLocPickToEdit` («выбери локацию»);
//   • право есть, а писать не даёт подписка — `subscription_read_only`
//     (`SubscriptionReadOnlyError`, как у админских действий): «нет прав… выдаёт
//     администратор» было бы неправдой, права у человека есть;
//   • иначе — `Forbidden` (`refuseEdit`).
import "server-only";
import { ActionError } from "@/lib/actions/action-error";
import {
  SubscriptionReadOnlyError, canEditModule, canWrite, getSessionContext, hasModuleEditRight, hasOrgContext, refuseEdit,
  type OrgSessionContext,
} from "@/lib/auth/session";

export async function requireFuelEdit(): Promise<OrgSessionContext> {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "fuel")) {
    if (hasModuleEditRight(session, "fuel") && !canWrite(session)) throw new SubscriptionReadOnlyError();
    throw refuseEdit(session);
  }
  return session;
}
