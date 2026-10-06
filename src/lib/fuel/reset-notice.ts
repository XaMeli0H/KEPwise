// src/lib/fuel/reset-notice.ts — «данные обнулены», чтобы пустой раздел не выглядел поломкой.
//
// Обнуление топлива делает провайдер из кабинета, а наутро в раздел заходит
// бухгалтер фирмы. Без этой строки он видит обычное пустое состояние «заправок
// нет» — неотличимое от «ещё не грузили» — и идёт искать, что сломалось.
// С 230 топливо одно на фирму, и обнуление тоже: `resetFuelData` чистит общее топливо и
// пишет событие в журнал ГОЛОВЫ компании. Читаем по всей компании (функция ниже видит журнал
// головы и депо), так что плашку видит каждая локация.
//
// Показываем 30 дней: дальше это уже не новость, а к тому времени тестировщик
// успел залить файлы заново.
import { getCompanyFuelOverview, type CompanyFuelOverview } from "@/lib/fuel-audit/company-overview";

export const FUEL_RESET_NOTICE_DAYS = 30;

/**
 * Недавнее обнуление: когда и где. `location` с 230 всегда null: обнуляется общее топливо
 * фирмы, и «обнулили в локации …, грузите там» стало бы неправдой — выписки грузят из любой
 * локации, и ложатся они в общее. Поле оставлено, чтобы экраны не ломались до обновления.
 */
export type FuelResetNotice = { at: string; location: string | null };

/**
 * Последнее обнуление топлива В КОМПАНИИ, если оно было недавно; иначе null.
 *
 * Компании, а не локации (ревью RC 0.46, S10): выписку получает фирма, обнуляет поддержка
 * ту локацию, где лежат заправки, — а в депо после этого пустые «Заправки» стояли без
 * объяснения. Читаем функцией 201 `fuel_company_overview` (право «Топливо» здесь): сам
 * `audit_log` с 28.09 читают только админы, и чужой локации он не отдаёт вовсе.
 */
export async function getFuelResetNotice(orgId: string, now = new Date()): Promise<FuelResetNotice | null> {
  return resetNoticeOf(await getCompanyFuelOverview(orgId), now);
}

/** То же по уже прочитанному обзору — экран «Заправки» читает его один раз на оба вопроса. */
export function resetNoticeOf(overview: CompanyFuelOverview, now = new Date()): FuelResetNotice | null {
  const r = overview.reset;
  if (!r || !isRecentReset(r.at, now)) return null;
  // Событие головы, депо (старое, до 230) или своей локации — для человека одно и то же:
  // обнулено топливо фирмы. Имя локации не называем (см. тип выше).
  return { at: r.at, location: null };
}

/** Отдельно от запроса — чтобы граница 30 дней проверялась тестом без базы. */
export function isRecentReset(iso: string, now = new Date()): boolean {
  const at = new Date(iso).getTime();
  if (Number.isNaN(at)) return false;
  return now.getTime() - at <= FUEL_RESET_NOTICE_DAYS * 24 * 60 * 60 * 1000;
}
