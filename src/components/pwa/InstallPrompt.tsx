"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { useI18n } from "@/lib/i18n/context";
import { isIosSafari, isStandalone, shouldShowPrompt } from "@/lib/pwa/install";

const DISMISS_KEY = "kepwise-pwa-dismissed";

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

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
        dismissed: localStorage.getItem(DISMISS_KEY) === "1",
      }),
    () => false,
  );
  const ios = useSyncExternalStore(
    emptySubscribe,
    () => isIosSafari(navigator.userAgent),
    () => false,
  );

  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [dismissed, setDismissed] = useState(false);

  // Android/Chrome: capture the install prompt event (fires asynchronously).
  // iOS Safari never fires it, so skip the listener there.
  useEffect(() => {
    if (!eligible || ios) return;
    const onBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    return () =>
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
  }, [eligible, ios]);

  const visible = eligible && !dismissed && (ios || deferred !== null);
  if (!visible) return null;

  const dismiss = () => {
    localStorage.setItem(DISMISS_KEY, "1");
    setDismissed(true);
  };

  const install = async () => {
    if (!deferred) return;
    try {
      await deferred.prompt();
    } catch {
      // prompt() can reject (already consumed / outside user gesture) — non-fatal
    }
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
