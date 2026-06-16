// Pure helpers for PWA install-prompt logic. No DOM/IO — testable in isolation.

export function isIosSafari(ua: string): boolean {
  const isIos = /iPad|iPhone|iPod/.test(ua);
  const isOtherIosBrowser = /CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
  const isSafari = /Safari/.test(ua) && !isOtherIosBrowser;
  return isIos && isSafari;
}

export function isStandalone(
  displayModeStandalone: boolean,
  navigatorStandalone?: boolean,
): boolean {
  return displayModeStandalone || navigatorStandalone === true;
}

export function shouldShowPrompt(opts: {
  standalone: boolean;
  dismissed: boolean;
}): boolean {
  return !opts.standalone && !opts.dismissed;
}
