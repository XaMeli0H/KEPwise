// Общий мост сайта к оболочке iPhone (Capacitor, `mobile/`). Оболочка сама
// подставляет `window.Capacitor` в страницу; сайт библиотеку не грузит и не
// бандлит. Вне приложения всё здесь — «нет», а не ошибка.

type CapacitorPlugin = {
  addListener?: (event: string, cb: (data: unknown) => void) => Promise<{ remove: () => unknown }> | { remove: () => unknown };
};

type CapacitorBridge = {
  isNativePlatform?: () => boolean;
  isPluginAvailable?: (name: string) => boolean;
  nativePromise?: (plugin: string, method: string, options?: object) => Promise<unknown>;
  Plugins?: Record<string, CapacitorPlugin | undefined>;
  /** Есть, только если страница несёт @capacitor/core; оболочка его не обещает. */
  registerPlugin?: (name: string) => CapacitorPlugin | undefined;
};

function capacitor(): CapacitorBridge | null {
  if (typeof window === "undefined") return null;
  return (window as Window & { Capacitor?: CapacitorBridge }).Capacitor ?? null;
}

/** Страница открыта внутри приложения KEPwise (оболочка Capacitor). */
export function isNativeApp(): boolean {
  return Boolean(capacitor()?.isNativePlatform?.());
}

/** Плагин есть в оболочке этой сборки (старые сборки приложения могут его не знать). */
export function hasNativePlugin(name: string): boolean {
  const cap = capacitor();
  if (!cap) return false;
  if (typeof cap.isPluginAvailable === "function") return Boolean(cap.isPluginAvailable(name));
  return Boolean(cap.Plugins && name in cap.Plugins);
}

/** Вызов метода плагина оболочки. Вне приложения — отказ. */
export async function callNative<T>(plugin: string, method: string, options?: object): Promise<T> {
  const cap = capacitor();
  if (!cap || typeof cap.nativePromise !== "function") throw new Error("native bridge unavailable");
  return (await cap.nativePromise(plugin, method, options)) as T;
}

/** Подписка на событие плагина; возвращает функцию отписки. */
export async function onNative(plugin: string, event: string, cb: (data: unknown) => void): Promise<() => void> {
  const cap = capacitor();
  // Оболочка iOS кладёт прокси плагина в `Capacitor.Plugins`; если его там нет —
  // пробуем `registerPlugin` (он же отдаёт прокси, когда core в странице есть).
  const target = cap?.Plugins?.[plugin] ?? cap?.registerPlugin?.(plugin);
  if (!target || typeof target.addListener !== "function") return () => {};
  const handle = await target.addListener(event, cb);
  return () => {
    void handle?.remove?.();
  };
}
