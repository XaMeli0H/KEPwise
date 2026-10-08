"use server";

// Мост «переключиться и открыть запись» (связанные фирмы, решение E плана): кнопка
// «Открыть в фирме “А”» в «Прошлой истории» и экран «Эта запись в фирме “Б” —
// переключиться?» на ссылке на чужую запись.
//
// Отдельный файл, а не company-links.ts: тот — жизнь самой связки (предложить,
// подтвердить, разорвать), а это навигация по записи — двойник
// `openInventoryItemInItsLocation` (inventory-qr.ts) для машин и вещей.
//
// Куда переключать, решает сервер, а не клиент: id организации не принимаем, а ищем
// организацию записи среди СОБСТВЕННЫХ активных членств человека (`findRecordOrg`).
// Само переключение — `switchDepot` / `switchCompany` со своими гардами; они кончаются
// `redirect`, который здесь перехватывается и заменяется на карточку записи
// (`stayPathAfterSwitch` отбрасывает путь с id, сам он туда не вернёт).
//
// Ограничение: `switchCompany` входит в фирму через её «входную» организацию (головная,
// если человек в ней член). Запись в локации, где человек член, но не входная, —
// откроется со второго шага: карточка покажет тот же вопрос уже про локацию.
import { redirect } from "next/navigation";
import { isRedirectError } from "next/dist/client/components/redirect-error";
import { getSessionContext } from "@/lib/auth/session";
import { safeNextPath } from "@/lib/auth/safe-next";
import { switchCompany, switchDepot } from "@/lib/actions/depots";
import { findRecordOrg } from "@/lib/linked/history-server";
import { isUuid } from "@/lib/linked/transfer-paths";
import type { TransferKind } from "@/lib/linked/types";

export async function openRecordInOtherCompany(kind: TransferKind, recordId: string): Promise<void> {
  if ((kind !== "vehicle" && kind !== "inventory_item") || !isUuid(recordId)) redirect("/tools");
  // Путь строится из проверенного uuid, но через тот же санитайзер, что и `next`.
  const path = safeNextPath(kind === "vehicle" ? `/fleet/${recordId}` : `/inventory/${recordId}`, "/tools");
  const session = await getSessionContext();
  if (!session?.organization) redirect(`/login?next=${encodeURIComponent(path)}`);
  const found = await findRecordOrg(kind, recordId);
  // Нечего открывать или уже на месте (переключились в соседней вкладке) — карточка
  // сама покажет исход: запись, вопрос или «не найдено».
  if (!found || found.orgId === session.organization.id) redirect(path);
  try {
    if (session.depots.some((d) => d.id === found.orgId)) {
      await switchDepot(found.orgId);
    } else {
      await switchCompany(found.companyId);
    }
  } catch (e) {
    // Успешное переключение кончается redirect — это не ошибка, а «готово». Отказ
    // гарда (членство сняли между кликом и запросом) — тоже на карточку: она скажет
    // «не найдено» сама, без сообщения об ошибке.
    if (!isRedirectError(e)) console.error("[linked] open record:", e instanceof Error ? e.message : e);
    redirect(path);
  }
  redirect(path);
}
