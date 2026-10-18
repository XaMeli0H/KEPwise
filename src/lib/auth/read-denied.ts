// src/lib/auth/read-denied.ts — отказ базы платформенному наблюдателю не пишем ошибкой.
//
// Приложение пускает платформенного админа в любой раздел чужой фирмы (наблюдатель), а
// определители базы отдают ему данные только при открытом сеансе поддержки. Без сеанса
// чтение получает `forbidden` — так и задумано. Раньше каждый такой отказ уходил в логи
// Vercel как ошибка (`[move-history] forbidden`, `[cards] … forbidden`, 18.10), и
// настоящий отказ обычному сотруднику — уже дефект прав — в этом шуме не различить.
import { getSessionContext } from "@/lib/auth/session";

type DenialSession = { isPlatformAdmin: boolean; observerMode: boolean; supportMode: boolean } | null;
type DbError = { message: string; code?: string };

/** Отказ ожидаем: наблюдатель без сеанса поддержки и ответ базы — «forbidden». */
export function isExpectedObserverDenial(session: DenialSession, error: DbError): boolean {
  if (!session?.isPlatformAdmin || !session.observerMode || session.supportMode) return false;
  return error.code === "42501" || error.message === "forbidden";
}

/** `console.error(tag, message)` — кроме ожидаемого отказа наблюдателю. */
export async function logReadError(tag: string, error: DbError): Promise<void> {
  if (isExpectedObserverDenial(await getSessionContext(), error)) return;
  console.error(tag, error.message);
}
