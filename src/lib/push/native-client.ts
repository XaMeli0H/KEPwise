// Нативный push в приложении KEPwise на iPhone (203, APNs): включить, тихо
// обновить токен при запуске, выключить, тап по уведомлению, значок на иконке.
// Зовут карточка первого экрана, карточка в чате, «Настройки» и `NativePushBoot`.
//
// Плагины оболочки (`mobile/`): `PushNotifications` (@capacitor/push-notifications)
// и `Badge` (@capawesome/capacitor-badge). Сайт их не бандлит — всё через мост.
//
// Отметка «включено здесь» — `localStorage` `kw-native-push:<userId>` = id строки
// в `push_subscriptions`. Её ставит только «Включить»; тихое обновление токена
// строку не создаёт (спек § 6.2: убранный с другого устройства телефон снова
// получает уведомления, только когда человек сам нажмёт «Включить»).
import { refreshNativePushToken, removePushDevice, saveNativePushToken } from "@/lib/actions/push";
import { callNative, hasNativePlugin, onNative } from "@/lib/native/bridge";
import { isDismissed } from "@/lib/pwa/install";
import { sameOriginPath } from "./paths";

export const PUSH_PLUGIN = "PushNotifications";
export const BADGE_PLUGIN = "Badge";
/** Запасная подпись строки приложения в «Мои устройства с уведомлениями» (имя продукта — без перевода). */
export const NATIVE_DEVICE_LABEL = "KEPwise App · iPhone";

/**
 * Событие окна: отметка «включено здесь» поставлена или стёрта (в том числе
 * тихим обновлением при запуске) — карточки и «Настройки» перечитывают состояние.
 */
export const NATIVE_PUSH_EVENT = "kw:native-push";

const MARK_PREFIX = "kw-native-push:";
/** «Не сейчас» в приложении — у каждого человека своё (общий планшет, спек § 3.7). */
const CARD_DISMISS_PREFIX = "kw-push-card-dismissed:";
const REGISTER_TIMEOUT_MS = 15_000;

const markKey = (userId: string) => `${MARK_PREFIX}${userId}`;

function announce() {
  try {
    window.dispatchEvent(new Event(NATIVE_PUSH_EVENT));
  } catch {
    /* вне браузера слушать некому */
  }
}

/** Подписка на смену отметки «включено здесь»; возвращает отписку. */
export function onNativePushChange(cb: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(NATIVE_PUSH_EVENT, cb);
  return () => window.removeEventListener(NATIVE_PUSH_EVENT, cb);
}

/** Этот человек нажал «Не сейчас» на карточке приложения меньше 14 дней назад. */
export function nativeCardDismissed(userId: string): boolean {
  try {
    return isDismissed(localStorage.getItem(`${CARD_DISMISS_PREFIX}${userId}`), Date.now());
  } catch {
    return false;
  }
}

/** «Не сейчас» на карточке приложения — для этого человека. */
export function dismissNativeCard(userId: string): void {
  try {
    localStorage.setItem(`${CARD_DISMISS_PREFIX}${userId}`, String(Date.now()));
  } catch {
    /* память устройства недоступна — прячем до перезапуска */
  }
}

/** Подпись строки приложения в списке устройств: сохранённый user agent, иначе общее имя. */
export function nativeDeviceLabel(userAgent: string | null | undefined): string {
  return userAgent?.trim() || NATIVE_DEVICE_LABEL;
}

function readMark(userId: string): string | null {
  try {
    return localStorage.getItem(markKey(userId));
  } catch {
    return null;
  }
}

function writeMark(userId: string, id: string) {
  try {
    localStorage.setItem(markKey(userId), id);
  } catch {
    /* память устройства недоступна — включено до перезапуска */
  }
  announce();
}

function clearMark(userId: string) {
  try {
    localStorage.removeItem(markKey(userId));
  } catch {
    /* нечего стирать */
  }
  announce();
}

/** Id строки устройства, если push включён здесь этим человеком. */
export function nativePushDeviceId(userId: string): string | null {
  return readMark(userId);
}

/** Push включён в этом приложении этим человеком (по отметке устройства). */
export function nativePushEnabledHere(userId: string): boolean {
  return Boolean(readMark(userId));
}

export type NativePermission = "granted" | "denied" | "prompt";

function toPermission(v: unknown): NativePermission {
  const receive = (v as { receive?: unknown } | null)?.receive;
  return receive === "granted" ? "granted" : receive === "denied" ? "denied" : "prompt";
}

/** Разрешение iOS на уведомления — без системного окна. Сбой — «ещё не спрашивали». */
export async function nativePushPermission(): Promise<NativePermission> {
  try {
    return toPermission(await callNative(PUSH_PLUGIN, "checkPermissions"));
  } catch {
    return "prompt";
  }
}

/** `register` и ожидание токена APNs из события `registration` (до 15 с). */
async function registerToken(): Promise<string> {
  const offs: (() => void)[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await new Promise<string>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error("registration timeout")), REGISTER_TIMEOUT_MS);
      void (async () => {
        offs.push(
          await onNative(PUSH_PLUGIN, "registration", (d) => {
            const token = (d as { value?: unknown } | null)?.value;
            // Оболочка отдаёт hex заглавными ("%02X"); база хранит нижний регистр.
            if (typeof token === "string" && token.trim()) resolve(token.trim().toLowerCase());
            else reject(new Error("registration without token"));
          }),
        );
        offs.push(await onNative(PUSH_PLUGIN, "registrationError", () => reject(new Error("registration error"))));
        // Слушатели — до register: iOS может ответить сразу.
        await callNative(PUSH_PLUGIN, "register");
      })().catch(reject);
    });
  } finally {
    if (timer) clearTimeout(timer);
    for (const off of offs) off();
  }
}

/**
 * «Включить» — только из обработчика нажатия: системное окно iOS (если
 * разрешение уже дано — без окна), токен APNs, строка за вошедшим.
 */
export async function enableNativePush(userId: string): Promise<"ok" | "denied" | "error"> {
  try {
    const permission = toPermission(await callNative(PUSH_PLUGIN, "requestPermissions"));
    if (permission !== "granted") return "denied";
    const token = await registerToken();
    const { id } = await saveNativePushToken(token);
    writeMark(userId, id);
    return "ok";
  } catch (e) {
    console.error("[push] native enable failed:", e instanceof Error ? e.message : e);
    return "error";
  }
}

/**
 * Запуск приложения: iOS мог выдать новый токен — обновить строку по id.
 * Ничего не создаёт и молчит при любом сбое (APNs выключен, сеть, сессия).
 */
export async function refreshNativePush(userId: string): Promise<void> {
  try {
    const id = readMark(userId);
    if (!id) return;
    if ((await nativePushPermission()) !== "granted") return;
    const token = await registerToken();
    const res = await refreshNativePushToken(id, token);
    if (!res.id) clearMark(userId);
    else if (res.id !== id) writeMark(userId, res.id);
  } catch {
    /* тихое обновление: следующий запуск попробует снова */
  }
}

/** «Выключить на этом устройстве»: строку на сервере, отметку, регистрацию APNs, значок. */
export async function disableNativePush(userId: string): Promise<void> {
  const id = readMark(userId);
  if (id) await removePushDevice(id);
  clearMark(userId);
  try {
    await callNative(PUSH_PLUGIN, "unregister");
  } catch {
    /* строки уже нет — Apple больше ничего не доставит */
  }
  await setAppBadge(0);
}

/** Число на иконке приложения; 0 — убрать. Старая сборка без плагина — тихо ничего. */
export async function setAppBadge(n: number): Promise<void> {
  if (!hasNativePlugin(BADGE_PLUGIN)) return;
  try {
    if (n > 0) await callNative(BADGE_PLUGIN, "set", { count: Math.floor(n) });
    else await callNative(BADGE_PLUGIN, "clear");
  } catch {
    /* значок не критичен */
  }
}

/** Тап по уведомлению → свой путь из `data.url` (чужой адрес — чат). Возвращает отписку. */
export async function startNativePushListeners(navigate: (path: string) => void): Promise<() => void> {
  if (!hasNativePlugin(PUSH_PLUGIN)) return () => {};
  return onNative(PUSH_PLUGIN, "pushNotificationActionPerformed", (d) => {
    const data = (d as { notification?: { data?: { url?: unknown } } } | null)?.notification?.data;
    navigate(sameOriginPath(data?.url));
  });
}
