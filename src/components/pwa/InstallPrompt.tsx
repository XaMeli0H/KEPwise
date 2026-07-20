"use client";

import { useState, useSyncExternalStore } from "react";
import { useI18n } from "@/lib/i18n/context";
import { isIos, isStandalone, isDismissed, shouldShowPrompt } from "@/lib/pwa/install";
import {
  DISMISS_KEY,
  INSTALLED_KEY,
  consumeDeferredPrompt,
  getDeferredPrompt,
  subscribeInstallPrompt,
} from "@/lib/pwa/install-prompt-store";

const emptySubscribe = () => () => {};

export function InstallPrompt() {
  const { t } = useI18n();

  // Browser-only facts read at mount. useSyncExternalStore returns the server
  // snapshot (false) during SSR and the real value after hydration — no hydration
  // mismatch and no setState-in-effect.
  const eligible = useSyncExternalStore(
    emptySubscribe,
    () =>
      shouldShowPrompt({
        standalone: isStandalone(
          window.matchMedia("(display-mode: standalone)").matches,
          (navigator as Navigator & { standalone?: boolean }).standalone,
        ),
        installed: localStorage.getItem(INSTALLED_KEY) === "1",
        dismissed: isDismissed(localStorage.getItem(DISMISS_KEY), Date.now()),
      }),
    () => false,
  );
  // Любой iOS-браузер: beforeinstallprompt на iOS не бывает — показываем подсказку.
  const ios = useSyncExternalStore(
    emptySubscribe,
    () => isIos(navigator.userAgent, navigator.maxTouchPoints),
    () => false,
  );
  const deferred = useSyncExternalStore(subscribeInstallPrompt, getDeferredPrompt, () => null);
  const [dismissed, setDismissed] = useState(false);

  const visible = eligible && !dismissed && (ios || deferred !== null);
  if (!visible) return null;

  const dismiss = () => {
    // Не навсегда: через 14 дней баннер вернётся (isDismissed).
    localStorage.setItem(DISMISS_KEY, String(Date.now()));
    setDismissed(true);
  };

  const install = async () => {
    if (!deferred) return;
    try {
      await deferred.prompt();
    } catch {
      // prompt() can reject (already consumed / outside user gesture) — non-fatal
    }
    consumeDeferredPrompt();
    setDismissed(true);
  };

  return (
    <div
      role="alert"
      aria-live="polite"
      className="fixed inset-x-3 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-50 flex items-center gap-3 rounded-xl border border-border bg-card p-3 shadow-lg sm:left-auto sm:right-3 sm:max-w-sm"
    >
      <div className="flex-1 text-sm text-foreground">
        {ios ? (
          <p>{t("pwaInstallIosHint")}</p>
        ) : (
          <button
            type="button"
            onClick={install}
            className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white"
          >
            {t("pwaInstall")}
          </button>
        )}
      </div>
      <button
        type="button"
        onClick={dismiss}
        className="shrink-0 text-xs text-muted-foreground hover:text-muted-foreground"
      >
        {t("pwaInstallDismiss")}
      </button>
    </div>
  );
}
