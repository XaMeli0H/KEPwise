"use client";

// Постоянный пункт «Установить приложение» в шите «Ещё». Виден только когда
// KEPwise открыт в браузере (не в установленном приложении и установка на этом
// устройстве не зафиксирована). Где есть нативный диалог (Android/Chrome,
// десктопный Chrome) — вызывает его; иначе показывает инструкцию под платформу.

import { useBackdropDismiss } from "@/lib/hooks/use-backdrop-dismiss";
import { useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "@/lib/i18n/context";
import { AppIcon } from "@/components/ui/app-icon";
import { installHintKind, isStandalone } from "@/lib/pwa/install";
import {
  INSTALLED_KEY,
  consumeDeferredPrompt,
  getDeferredPrompt,
  subscribeInstallPrompt,
} from "@/lib/pwa/install-prompt-store";
import { useDelayedClose } from "@/lib/hooks/use-delayed-close";
import { isDesktopApp } from "@/lib/native/desktop";
import { isNativeApp } from "@/lib/native/bridge";

const emptySubscribe = () => () => {};

export function InstallMenuItem({ closeSheet }: { closeSheet: () => void }) {
  const { t } = useI18n();

  const inBrowser = useSyncExternalStore(
    emptySubscribe,
    () =>
      !isStandalone(
        window.matchMedia("(display-mode: standalone)").matches,
        (navigator as Navigator & { standalone?: boolean }).standalone,
      ) &&
      localStorage.getItem(INSTALLED_KEY) !== "1" &&
      // В приложении Windows KEPwise уже установлен — «Установить» там лишнее (10.11, VM).
      !isDesktopApp(navigator.userAgent) &&
      // И в приложении из App Store тоже: WKWebView не «standalone», и пункт там показывался (11.11).
      !isNativeApp(),
    () => false,
  );
  const hint = useSyncExternalStore(
    emptySubscribe,
    () => installHintKind(navigator.userAgent, navigator.maxTouchPoints),
    () => "desktop" as const,
  );
  const deferred = useSyncExternalStore(subscribeInstallPrompt, getDeferredPrompt, () => null);
  // Модалка закрывается двухфазно (useDelayedClose) — под кнопкой «Понятно»
  // в шите лежит «Выйти», ghost click iOS не должен до него добраться.
  const { phase: modalPhase, open: openModal, close: closeModal } = useDelayedClose("closed");

  const backdrop = useBackdropDismiss(closeModal);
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
    openModal();
  };

  const hintText =
    hint === "ios"
      ? t("pwaInstallIosHint")
      : hint === "android"
        ? t("pwaInstallMenuHint")
        : t("pwaInstallDesktopHint");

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
      {modalPhase !== "closed" &&
        // Портал в body: пункт живёт в карточке «Инструментов», а её
        // content-visibility (тема «стекло») делает карточку containing block
        // для fixed — модалка иначе сжималась в неё же.
        createPortal(
          <div
            className={`fixed inset-0 h-[100dvh] z-[70] flex items-end justify-center bg-black/40 p-3 transition-opacity duration-300 sm:items-center ${
              modalPhase === "closing" ? "opacity-0" : ""
            }`}
            role="dialog"
            aria-modal="true"
            {...backdrop}
          >
            <div
              className="w-full max-w-sm rounded-2xl border border-border bg-card p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-lg"
            >
              <p className="text-base font-semibold text-foreground">{t("pwaInstall")}</p>
              <p className="mt-2 text-sm text-muted-foreground">{hintText}</p>
              <div className="mt-4 flex justify-end">
                <button
                  type="button"
                  autoFocus
                  onClick={closeModal}
                  className="min-h-9 rounded-lg bg-accent px-3 text-sm font-medium text-white hover:opacity-90"
                >
                  {t("gotIt")}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
