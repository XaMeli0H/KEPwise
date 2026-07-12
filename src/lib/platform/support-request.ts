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
