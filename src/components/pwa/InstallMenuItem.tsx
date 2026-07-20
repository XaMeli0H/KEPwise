"use client";

// Постоянный пункт «Установить приложение» в шите «Ещё». Виден только когда
// KEPwise открыт в браузере (не в установленном приложении и установка на этом
// устройстве не зафиксирована). Где есть нативный диалог (Android/Chrome,
// десктопный Chrome) — вызывает его; иначе показывает инструкцию под платформу.

import { useState, useSyncExternalStore } from "react";
import { useI18n } from "@/lib/i18n/context";
import { AppIcon } from "@/components/ui/app-icon";
import { isIos, isStandalone } from "@/lib/pwa/install";
import {
  INSTALLED_KEY,
  consumeDeferredPrompt,
  getDeferredPrompt,
  subscribeInstallPrompt,
} from "@/lib/pwa/install-prompt-store";

const emptySubscribe = () => () => {};

export function InstallMenuItem({ closeSheet }: { closeSheet: () => void }) {
  const { t } = useI18n();

  const inBrowser = useSyncExternalStore(
    emptySubscribe,
    () =>
      !isStandalone(
        window.matchMedia("(display-mode: standalone)").matches,
        (navigator as Navigator & { standalone?: boolean }).standalone,
      ) && localStorage.getItem(INSTALLED_KEY) !== "1",
    () => false,
  );
  const ios = useSyncExternalStore(
    emptySubscribe,
    () => isIos(navigator.userAgent, navigator.maxTouchPoints),
    () => false,
  );
  const deferred = useSyncExternalStore(subscribeInstallPrompt, getDeferredPrompt, () => null);
  const [howOpen, setHowOpen] = useState(false);

  if (!inBrowser) return null;

  const click = async () => {
    if (deferred) {
      // Шит закрываем до нативного диалога, чтобы не наслаивались.
      closeSheet();
      try {
        await deferred.prompt();
      } catch {
        // prompt() одноразовый / вне жеста — не критично
      }
      consumeDeferredPrompt();
      return;
    }
    setHowOpen(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={click}
        className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-medium text-foreground hover:bg-muted"
      >
        <AppIcon name="install" className="size-5" />
        {t("pwaInstall")}
      </button>
      {howOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-end justify-center bg-black/40 p-3 sm:items-center"
          role="dialog"
          aria-modal="true"
          onClick={() => setHowOpen(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-border bg-card p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <p className="text-base font-semibold text-foreground">{t("pwaInstall")}</p>
            <p className="mt-2 text-sm text-muted-foreground">
              {ios ? t("pwaInstallIosHint") : t("pwaInstallMenuHint")}
            </p>
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                autoFocus
                onClick={() => setHowOpen(false)}
                className="min-h-9 rounded-lg bg-accent px-3 text-sm font-medium text-white hover:opacity-90"
              >
                {t("gotIt")}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
