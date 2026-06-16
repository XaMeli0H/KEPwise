"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { isIosSafari, isStandalone, shouldShowPrompt } from "@/lib/pwa/install";

const DISMISS_KEY = "kepwise-pwa-dismissed";

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

export function InstallPrompt() {
  const { t } = useI18n();
  const [visible, setVisible] = useState(false);
  const [ios, setIos] = useState(false);
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);

  useEffect(() => {
    const dismissed = localStorage.getItem(DISMISS_KEY) === "1";
    const standalone = isStandalone(
      window.matchMedia("(display-mode: standalone)").matches,
      (navigator as Navigator & { standalone?: boolean }).standalone,
    );
    if (!shouldShowPrompt({ standalone, dismissed })) return;

    const isIos = isIosSafari(navigator.userAgent);
    setIos(isIos);
    if (isIos) {
      setVisible(true);
      return;
    }

    const onBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
      setVisible(true);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    return () =>
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
  }, []);

  if (!visible) return null;

  const dismiss = () => {
    localStorage.setItem(DISMISS_KEY, "1");
    setVisible(false);
  };

  const install = async () => {
    if (!deferred) return;
    await deferred.prompt();
    setVisible(false);
  };

  return (
    <div className="fixed inset-x-3 bottom-3 z-50 flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-lg sm:left-auto sm:right-3 sm:max-w-sm">
      <div className="flex-1 text-sm text-slate-700">
        {ios ? (
          <p>{t("pwaInstallIosHint")}</p>
        ) : (
          <button
            type="button"
            onClick={install}
            className="rounded-lg bg-slate-900 px-3 py-1.5 text-sm font-medium text-white"
          >
            {t("pwaInstall")}
          </button>
        )}
      </div>
      <button
        type="button"
        onClick={dismiss}
        className="shrink-0 text-xs text-slate-400 hover:text-slate-600"
      >
        {t("pwaInstallDismiss")}
      </button>
    </div>
  );
}
