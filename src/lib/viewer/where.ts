// Где показывать документ внутри страницы, а не вкладкой/скачиванием:
// в приложении KEPwise и на телефоне/планшете. ПК остаётся как был.

import { isMobileDevice, isPadDevice } from "@/lib/layout/desktop";
import { isNativeApp } from "@/lib/native/bridge";

type NavWithHints = Navigator & { userAgentData?: { mobile?: boolean } };

export function isPhoneOrTablet(): boolean {
  // Нет navigator — считаем ПК (ошибка в сторону прежнего поведения)
  if (typeof navigator === "undefined" || !navigator) return false;
  const mobile = (navigator as NavWithHints).userAgentData?.mobile;
  const chUaMobile = mobile === true ? "?1" : mobile === false ? "?0" : null;
  return (
    isMobileDevice({ chUaMobile, userAgent: navigator.userAgent ?? null }) ||
    isPadDevice(navigator.userAgent ?? "", navigator.maxTouchPoints ?? 0)
  );
}

export function wantsInPageViewer(): boolean {
  return isNativeApp() || isPhoneOrTablet();
}
