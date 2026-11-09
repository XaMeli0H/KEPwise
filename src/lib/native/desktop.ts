// Приложение KEPwise для Windows (оболочка Tauri в `desktop/`) дописывает к
// user agent метку « KEPwiseDesktop/<версия>». По ней сайт узнаёт приложение:
// не предлагает «Установить» и push (уведомлений на компьютере нет).
// Без React/Next — модуль зовут и сервер (заголовок user-agent), и браузер.

const MARK = / KEPwiseDesktop\/([^\s]+)/;

/** Страница открыта в приложении KEPwise для Windows. */
export function isDesktopApp(ua: string | null | undefined): boolean {
  return Boolean(ua && MARK.test(ua));
}

/** Версия приложения из метки (`1.2.3`); браузер или нет метки — null. */
export function desktopAppVersion(ua: string | null | undefined): string | null {
  if (!ua) return null;
  return MARK.exec(ua)?.[1] ?? null;
}

/** То же в браузере по `navigator.userAgent`; на сервере — false. */
export function isDesktopAppClient(): boolean {
  if (typeof navigator === "undefined") return false;
  return isDesktopApp(navigator.userAgent);
}
