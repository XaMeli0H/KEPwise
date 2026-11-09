// Режим push на этом устройстве (203) — чистая функция без DOM: её зовут
// карточка в чате и раздел «Уведомления на этом устройстве» в «Настройках».
//
// Спек § 12.4: на iPhone push работает только из KEPwise, открытого с экрана
// «Домой» (iOS 16.4+). В Safari `PushManager` нет — вместо кнопки, которая
// «ничего не делает», показываем инструкцию. Отказ в системе повторно не
// спросить — объясняем, где включить.
import { isIos } from "@/lib/pwa/install";

export type PushDeviceMode =
  /** Приложение KEPwise для Windows: уведомлений на компьютере нет — ничего не показываем. */
  | "desktop-off"
  /** Приложение KEPwise на iPhone с нативным push (APNs), не Web Push. */
  | "native"
  /** Можно спросить разрешение (или уже разрешено). */
  | "supported"
  /** iPhone/iPad в браузере, не с экрана «Домой»: сначала добавить на экран. */
  | "ios-home-screen"
  /** iOS старше 16.4: Web Push нет вовсе. */
  | "ios-too-old"
  /** Разрешение отклонено в системе — только через настройки. */
  | "denied"
  /** Браузер не умеет push. */
  | "unsupported";

export interface PushDeviceFacts {
  /** Страница открыта в приложении KEPwise для Windows (метка KEPwiseDesktop в user agent). */
  desktopApp: boolean;
  /** Страница открыта внутри приложения KEPwise (оболочка Capacitor). */
  nativeApp: boolean;
  /** В оболочке есть плагин PushNotifications (старые сборки приложения — нет). */
  nativePush: boolean;
  userAgent: string;
  maxTouchPoints?: number;
  standalone: boolean;
  hasServiceWorker: boolean;
  hasPushManager: boolean;
  hasNotification: boolean;
  permission: "default" | "granted" | "denied" | null;
}

/** Версия iOS из user agent (`OS 16_4` → 16.4); не iOS или не найдено — null. */
export function iosVersion(ua: string): number | null {
  const m = /OS (\d+)[_.](\d+)/.exec(ua) ?? /Version\/(\d+)\.(\d+)/.exec(ua);
  if (!m) return null;
  return Number(m[1]) + Number(m[2]) / 100;
}

export function pushDeviceMode(f: PushDeviceFacts): PushDeviceMode {
  if (f.desktopApp) return "desktop-off";
  if (f.nativeApp) return f.nativePush ? "native" : "unsupported";
  const ios = isIos(f.userAgent, f.maxTouchPoints ?? 0);
  if (ios) {
    const v = iosVersion(f.userAgent);
    // 16.4 → 16.04 в нашей записи (минор делён на 100).
    if (v !== null && v < 16.04) return "ios-too-old";
    if (!f.standalone) return "ios-home-screen";
  }
  if (!f.hasServiceWorker || !f.hasPushManager || !f.hasNotification) {
    return ios ? "ios-home-screen" : "unsupported";
  }
  if (f.permission === "denied") return "denied";
  return "supported";
}

/** Публичный ключ VAPID (base64url) → байты для `pushManager.subscribe`. */
export function vapidKeyToBytes(key: string): Uint8Array<ArrayBuffer> {
  const padded = key.trim().replace(/-/g, "+").replace(/_/g, "/");
  const b64 = padded + "=".repeat((4 - (padded.length % 4)) % 4);
  const raw = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** Та же ли подписка по ключу сервера (ключ сменили — подписку надо переоформить). */
export function sameServerKey(existing: ArrayBuffer | null | undefined, key: Uint8Array): boolean {
  if (!existing) return true; // браузер не сказал — считаем своей
  const a = new Uint8Array(existing);
  if (a.length !== key.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== key[i]) return false;
  return true;
}
