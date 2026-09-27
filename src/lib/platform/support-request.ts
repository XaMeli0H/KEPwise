// Состояние входа в организацию из платформенного кабинета. Чистая логика без I/O.

export type SupportEntryState =
  /** Своя организация — вход без причины/согласия. */
  | "own"
  /** Клиент дал согласие (support_access_enabled) — вход с причиной. */
  | "enter"
  /** Запрос на наблюдение отправлен, ждём решения админа клиента. */
  | "pending"
  /** Согласия нет — можно только отправить запрос. */
  | "request";

export function supportEntryState(opts: {
  isOwnOrg: boolean;
  supportEnabled: boolean;
  requestPending: boolean;
}): SupportEntryState {
  if (opts.isOwnOrg) return "own";
  if (opts.supportEnabled) return "enter";
  if (opts.requestPending) return "pending";
  return "request";
}

/**
 * Нужен ли диалог причины перед входом.
 *
 * Причина существует ради клиента: он видит её в журнале и понимает, зачем
 * провайдер заходил. Пока клиент держит доступ открытым, он это уже разрешил —
 * спрашивать причину на каждый заход значит превращать её в формальность, а
 * клиента заваливать письмами. Причина остаётся там, где она содержательна:
 * когда доступа нет и его надо запросить.
 */
export function entryNeedsReason(state: SupportEntryState): state is "request" {
  return state === "request";
}

/** За сколько минут до конца часа сессия поддержки продлевается сама. */
export const SUPPORT_RENEW_THRESHOLD_MIN = 5;

/**
 * Пора ли продлить режим поддержки.
 *
 * TTL сессии — 60 минут (ограничение в БД, миграция 060). Занесение данных у
 * клиента длится дольше, а истёкшая сессия не даёт ошибки: RLS просто перестаёт
 * пропускать запись, и это выглядит как «кнопка не срабатывает». Поэтому пока
 * клиент держит доступ открытым, сессия продлевается сама.
 */
export function shouldRenewSupport(opts: {
  observerMode: boolean;
  supportEnabled: boolean;
  minutesLeft: number;
}): boolean {
  if (!opts.observerMode || !opts.supportEnabled) return false;
  return opts.minutesLeft <= SUPPORT_RENEW_THRESHOLD_MIN;
}

/**
 * Согласие и запрос для строки кабинета — по КОМПАНИИ, а не по самой строке (стык 27.09).
 * Согласие на доступ провайдера — свойство компании (127/128), флаг лежит на головной
 * организации, и вход в локацию его и проверяет (`platform.ts`). Строка локации брала
 * свой собственный флаг — «Запросить доступ» у локации открытой компании и «Войти» у
 * локации закрытой. Запрос мог лечь и на компанию, и на локацию (`supportRequestOrgIds`),
 * поэтому «ждём ответа» — если pending висит на любой организации компании.
 */
export function companySupportState(opts: {
  headSupportEnabled: boolean | null | undefined;
  companyOrgIds: readonly string[];
  pendingOrgIds: ReadonlySet<string>;
}): { supportEnabled: boolean; requestPending: boolean } {
  return {
    supportEnabled: Boolean(opts.headSupportEnabled),
    requestPending: opts.companyOrgIds.some((id) => opts.pendingOrgIds.has(id)),
  };
}
