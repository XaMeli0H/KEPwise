// Push в браузере (203): режим устройства, включить, выключить. Зовут карточка
// в чате и раздел «Уведомления на этом устройстве» в «Настройках».
//
// Разрешение спрашивается ТОЛЬКО из обработчика нажатия «Включить
// уведомления» (iOS без жеста не спросит вовсе) — `enablePush` должен
// вызываться прямо из onClick, до любого другого await.
import { isStandalone } from "@/lib/pwa/install";
import { removeThisDevicePush, savePushSubscription } from "@/lib/actions/push";
import { hasNativePlugin, isNativeApp } from "@/lib/native/bridge";
import { isDesktopAppClient } from "@/lib/native/desktop";
import { pushDeviceMode, sameServerKey, vapidKeyToBytes, type PushDeviceMode } from "./device";

export function readPushMode(): PushDeviceMode {
  if (typeof window === "undefined") return "unsupported";
  return pushDeviceMode({
    desktopApp: isDesktopAppClient(),
    nativeApp: isNativeApp(),
    nativePush: hasNativePlugin("PushNotifications"),
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints,
    standalone: isStandalone(
      window.matchMedia?.("(display-mode: standalone)").matches ?? false,
      (navigator as Navigator & { standalone?: boolean }).standalone,
    ),
    hasServiceWorker: "serviceWorker" in navigator,
    hasPushManager: "PushManager" in window,
    hasNotification: "Notification" in window,
    permission: "Notification" in window ? Notification.permission : null,
  });
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!("serviceWorker" in navigator)) return null;
  const existing = await navigator.serviceWorker.getRegistration("/");
  if (existing) return existing;
  return navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
}

/** Подписка браузера на этом устройстве (если есть). */
export async function currentBrowserSubscription(): Promise<PushSubscription | null> {
  try {
    const reg = await registration();
    return (await reg?.pushManager.getSubscription()) ?? null;
  } catch {
    return null;
  }
}

export type EnableResult = "ok" | "denied" | "error";

/** Спросить разрешение (жест!), подписаться и сохранить подписку за вошедшим. */
export async function enablePush(publicKey: string): Promise<EnableResult> {
  try {
    // Первым делом — системный запрос, пока жест ещё «свежий».
    const permission = await Notification.requestPermission();
    if (permission !== "granted") return permission === "denied" ? "denied" : "error";
    const reg = await registration();
    if (!reg) return "error";
    await navigator.serviceWorker.ready;
    const key = vapidKeyToBytes(publicKey);
    let sub = await reg.pushManager.getSubscription();
    if (sub && !sameServerKey(sub.options?.applicationServerKey ?? null, key)) {
      await sub.unsubscribe();
      sub = null;
    }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const json = sub.toJSON();
    if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return "error";
    await savePushSubscription({ endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth });
    return "ok";
  } catch (e) {
    console.error("[push] enable failed:", e instanceof Error ? e.message : e);
    return "error";
  }
}

/** Выключить на этом устройстве: строку на сервере и подписку браузера. */
export async function disablePushHere(): Promise<void> {
  const sub = await currentBrowserSubscription();
  if (!sub) return;
  await removeThisDevicePush(sub.endpoint);
  await sub.unsubscribe().catch(() => false);
}
