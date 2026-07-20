// Ранний захват beforeinstallprompt: Chrome может выстрелить событием до
// маунта React-компонентов, поэтому слушатель вешается при загрузке модуля
// (импортируется из ServiceWorkerRegistrar в корневом layout). Один стор на
// вкладку — баннер и пункт меню читают одно и то же отложенное событие.

export type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

export const DISMISS_KEY = "kepwise-pwa-dismissed";
export const INSTALLED_KEY = "kepwise-pwa-installed";

let deferred: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    // Свой баннер/кнопка вместо мини-инфобара Chrome.
    e.preventDefault();
    deferred = e as BeforeInstallPromptEvent;
    emit();
  });
  window.addEventListener("appinstalled", () => {
    deferred = null;
    try {
      localStorage.setItem(INSTALLED_KEY, "1");
    } catch {
      // приватный режим — не критично
    }
    emit();
  });
}

export function subscribeInstallPrompt(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function getDeferredPrompt(): BeforeInstallPromptEvent | null {
  return deferred;
}

// prompt() одноразовый: после вызова событие потрачено до следующей загрузки страницы.
export function consumeDeferredPrompt(): void {
  deferred = null;
  emit();
}
