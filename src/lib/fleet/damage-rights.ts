import { canEditModule, hasModuleAccess } from "@/lib/auth/session";
import type { SessionContext } from "@/types/database";

/**
 * Кто вносит повреждения машины (экран /fleet/[id]/damage): запись в автопарк
 * или в осмотры. Совпадает с гардом самого экрана (там — литералами для
 * qa:map; сверяет damage-rights.test.ts) — иначе кнопка обещает то, чего экран
 * не даст (до 27.09 карточка показывала её мастерской, а экран уводил прочь).
 *
 * Вход из карточки ДТП (`?accident=`, право `incidents: edit`) — отдельная
 * ветка гарда экрана, сюда не входит.
 */
export function canRecordVehicleDamage(session: SessionContext): boolean {
  return canEditModule(session, "fleet") || canEditModule(session, "inspection");
}

/**
 * Кто видит повреждения машины и скачивает акт (решение владельца 28.09):
 * просмотр автопарка или осмотров. Экран открывается им только для чтения —
 * внести и подписать нельзя (`canRecordVehicleDamage`). Подписка «только
 * чтение» не закрывает: акт отдают страховой и при паузе оплаты.
 */
export function canViewVehicleDamage(session: SessionContext): boolean {
  return hasModuleAccess(session, "fleet") || hasModuleAccess(session, "inspection");
}
