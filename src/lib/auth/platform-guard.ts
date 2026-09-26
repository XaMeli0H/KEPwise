// src/lib/auth/platform-guard.ts — гард платформенных server actions.
//
// Два уровня, как у страниц кабинета (`platform-page.ts`):
//   • `requirePlatformRole()` — роль платформенного админа, без проверки хоста.
//     Нужен ровно тому, что нажимают с клиентского хоста: «В кабинет» и кнопки
//     поддержки в баннере (кука активной компании живёт 30 дней).
//   • `requirePlatform()` — роль + запрос с админского хоста. Всё остальное.
//
// Живёт отдельно от `actions/platform.ts`: файл с «use server» экспортирует
// только server actions, и гард оттуда не импортировать во второй файл действий
// (`platform-kepgeo.ts`), не сделав его самого вызываемым из браузера.
import { headers } from "next/headers";
import { ActionError } from "@/lib/actions/action-error";
import { adminHost, isAdminHost, requestHost } from "@/lib/auth/admin-host";
import { getSessionContext } from "@/lib/auth/session";
import type { SessionContext } from "@/types/database";

export async function requirePlatformRole(): Promise<SessionContext> {
  const session = await getSessionContext();
  if (!session?.isPlatformAdmin) throw new ActionError("Forbidden");
  // Второй фактор платформенные действия больше не требуют (решение владельца
  // 20.09): он стал рекомендацией, а не условием входа. Здесь это стоит дороже
  // всего в продукте — кабинет открывает данные ВСЕХ фирм, — поэтому решение
  // записано и в реестр, чтобы следующий проверяющий не счёл это упущением.
  return session;
}

export async function requirePlatform(): Promise<SessionContext> {
  const session = await requirePlatformRole();
  // Второе условие — запрос с админского хоста. Хост читаем прямо из заголовков,
  // а не из метки middleware: `/api/*` и пути с точкой middleware не трогает, там
  // такую метку подделали бы снаружи. Хост без роли и роль без хоста — отказ.
  const admin = adminHost();
  if (admin && !isAdminHost(requestHost(await headers()), admin)) throw new ActionError("Forbidden");
  return session;
}
