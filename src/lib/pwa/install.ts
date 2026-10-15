// Pure helpers for PWA install-prompt logic. No DOM/IO — testable in isolation.

const DISMISS_TTL_MS = 14 * 24 * 60 * 60 * 1000;

// Любой браузер на iOS: beforeinstallprompt там не бывает нигде, установка —
// только через «Поделиться → На экран „Домой“». iPadOS 13+ маскируется под
// Macintosh — отличаем по мультитачу.
export function isIos(ua: string, maxTouchPoints = 0): boolean {
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1);
}

// Какую инструкцию показывать, когда нативного диалога установки нет:
// iOS — «Поделиться → На экран Домой», Android — меню браузера ⋮,
// десктоп — значок установки в адресной строке.
export type InstallHintKind = "ios" | "android" | "desktop";

export function installHintKind(ua: string, maxTouchPoints = 0): InstallHintKind {
  if (isIos(ua, maxTouchPoints)) return "ios";
  if (/Android/.test(ua)) return "android";
  return "desktop";
}

export function isStandalone(
  displayModeStandalone: boolean,
  navigatorStandalone?: boolean,
): boolean {
  return displayModeStandalone || navigatorStandalone === true;
}

// Значение localStorage-ключа скрытия: timestamp нажатия «Скрыть».
// Легаси-значение "1" (бессрочное скрытие старой версии) считаем истёкшим —
// после редизайна баннер снова показывается.
export function isDismissed(raw: string | null, nowMs: number): boolean {
  if (!raw) return false;
  const ts = Number(raw);
  if (!Number.isFinite(ts) || ts <= 1) return false;
  return nowMs - ts < DISMISS_TTL_MS;
}

export function shouldShowPrompt(opts: {
  standalone: boolean;
  installed: boolean;
  dismissed: boolean;
  /** Открыто внутри приложения KEPwise (оболочка Capacitor): «на экран Домой» не нужен. */
  nativeApp?: boolean;
}): boolean {
  return !opts.nativeApp && !opts.standalone && !opts.installed && !opts.dismissed;
}
