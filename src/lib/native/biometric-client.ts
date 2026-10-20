// Клиент плагина BiometricLogin оболочки iPhone (Face ID / Touch ID). Вне приложения — «нет».
import { callNative, hasNativePlugin, isNativeApp, onNative } from "./bridge";
import { BIOMETRIC_PLUGIN, PENDING_KEY, type BiometricErrorCode, type BiometricKind, type PendingOrigin } from "./biometric";

const CODES: readonly string[] = ["cancelled", "notFound", "lockout", "unavailable", "failed", "invalid"] satisfies BiometricErrorCode[];

function normaliseError(e: unknown): { code: BiometricErrorCode } {
  const code = (e as { code?: unknown } | null)?.code;
  return { code: typeof code === "string" && CODES.includes(code) ? (code as BiometricErrorCode) : "failed" };
}

function present(): boolean {
  return isNativeApp() && hasNativePlugin(BIOMETRIC_PLUGIN);
}

export async function biometricAvailable(): Promise<{ available: boolean; kind: BiometricKind | null }> {
  if (!present()) return { available: false, kind: null };
  try {
    const r = await callNative<{ available?: boolean; kind?: string }>(BIOMETRIC_PLUGIN, "available");
    const kind = r?.kind === "faceId" || r?.kind === "touchId" ? r.kind : null;
    return r?.available && kind ? { available: true, kind } : { available: false, kind: null };
  } catch {
    return { available: false, kind: null };
  }
}

export async function biometricStored(): Promise<boolean> {
  if (!present()) return false;
  try {
    return Boolean((await callNative<{ stored?: boolean }>(BIOMETRIC_PLUGIN, "has"))?.stored);
  } catch {
    return false;
  }
}

export async function saveBiometric(account: string, secret: string): Promise<void> {
  try {
    await callNative(BIOMETRIC_PLUGIN, "save", { account, secret });
  } catch (e) {
    throw normaliseError(e);
  }
}

export async function readBiometric(reason: string): Promise<{ account: string; secret: string }> {
  try {
    const r = await callNative<{ account?: unknown; secret?: unknown }>(BIOMETRIC_PLUGIN, "read", { reason });
    if (typeof r?.account !== "string" || typeof r?.secret !== "string") throw { code: "failed" };
    return { account: r.account, secret: r.secret };
  } catch (e) {
    throw normaliseError(e);
  }
}

export async function clearBiometric(): Promise<void> {
  if (!present()) return;
  try {
    await callNative(BIOMETRIC_PLUGIN, "clear");
  } catch {
    /* записи нет или плагин недоступен */
  }
}

export async function setLock(enabled: boolean): Promise<void> {
  if (!present()) return;
  try {
    await callNative(BIOMETRIC_PLUGIN, "setLock", { enabled });
  } catch {
    /* замок не критичен для работы */
  }
}

export async function getLock(): Promise<boolean> {
  if (!present()) return false;
  try {
    return Boolean((await callNative<{ enabled?: boolean }>(BIOMETRIC_PLUGIN, "getLock"))?.enabled);
  } catch {
    return false;
  }
}

/** Страница загрузилась и готова — снять заставку замка. */
export async function unlockCover(): Promise<void> {
  if (!present()) return;
  try {
    await callNative(BIOMETRIC_PLUGIN, "unlock");
  } catch {
    /* заставки нет */
  }
}

/** Человек нажал «Выйти» на экране замка. Возвращает отписку. */
export async function onLockSignOut(cb: () => void): Promise<() => void> {
  if (!present()) return () => {};
  return onNative(BIOMETRIC_PLUGIN, "lockSignOut", () => cb());
}

/** Откуда ушёл ожидающий вход; старое значение «1» (до 20.10) считаем сохранением. */
export function readPending(): PendingOrigin | null {
  try {
    const v = localStorage.getItem(PENDING_KEY);
    if (!v) return null;
    return v === "faceid" ? "faceid" : "save";
  } catch {
    return null;
  }
}

export function setPending(origin: PendingOrigin): void {
  try {
    localStorage.setItem(PENDING_KEY, origin);
  } catch {
    /* память устройства недоступна */
  }
}

export function clearPending(): void {
  try {
    localStorage.removeItem(PENDING_KEY);
  } catch {
    /* нечего стирать */
  }
}
