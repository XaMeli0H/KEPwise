"use client";

import { useEffect } from "react";
// Side-effect: ранний захват beforeinstallprompt до маунта остальных компонентов.
import "@/lib/pwa/install-prompt-store";

export function ServiceWorkerRegistrar() {
  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
      return;
    }
    navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .catch(() => {
        // registration failures are non-fatal for the app
      });
  }, []);

  return null;
}
