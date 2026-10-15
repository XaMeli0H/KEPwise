"use client";

// «Включить уведомления о сообщениях?» на первом экране после входа в
// приложении KEPwise (203, спек § 3.1): до чата водитель может не дойти.
// Видна только в приложении с плагином push, не в демо, пока push здесь не
// включён и пока не нажато «Не сейчас» (тот же ключ и 14 дней, что у карточки
// в чате). В чате не показывается — там своя карточка. Отказ в системном окне
// iOS второй раз не спросит — тогда текст, где включить в настройках iPhone.
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { AppIcon } from "@/components/ui/app-icon";
import { isDismissed } from "@/lib/pwa/install";
import { readPushMode } from "@/lib/push/client";
import { enableNativePush, nativePushEnabledHere, nativePushPermission } from "@/lib/push/native-client";

const CARD_DISMISS_KEY = "kw-push-card-dismissed";

type State = "hidden" | "offer" | "denied" | "enabled" | "failed";

function cardDismissed(): boolean {
  try {
    return isDismissed(localStorage.getItem(CARD_DISMISS_KEY), Date.now());
  } catch {
    return false;
  }
}

export function NativePushCard({ userId, available }: { userId: string; available: boolean }) {
  const { t } = useI18n();
  const pathname = usePathname();
  const inChat = pathname?.startsWith("/chat") ?? false;
  const [state, setState] = useState<State>("hidden");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!available || inChat) return;
    let alive = true;
    void (async () => {
      if (readPushMode() !== "native" || nativePushEnabledHere(userId) || cardDismissed()) return;
      const permission = await nativePushPermission();
      if (alive) setState(permission === "denied" ? "denied" : "offer");
    })();
    return () => {
      alive = false;
    };
  }, [available, inChat, userId]);

  if (state === "hidden" || inChat) return null;

  const later = () => {
    try {
      localStorage.setItem(CARD_DISMISS_KEY, String(Date.now()));
    } catch {
      /* память устройства недоступна — прячем до перезапуска */
    }
    setState("hidden");
  };

  const enable = () => {
    if (busy) return;
    setBusy(true);
    // Системное окно iOS — из этого нажатия (enableNativePush спрашивает первым делом).
    void enableNativePush(userId).then((r) => {
      setBusy(false);
      setState(r === "ok" ? "enabled" : r === "denied" ? "denied" : "failed");
      if (r === "ok") setTimeout(() => setState("hidden"), 4000);
    });
  };

  return (
    <div className="mb-3 flex items-start gap-3 rounded-2xl border border-accent/30 bg-accent/10 px-4 py-3" data-testid="native-push-card">
      <AppIcon name="bell" className="mt-0.5 size-4 shrink-0 text-accent" />
      <div className="min-w-0 flex-1">
        {state === "offer" || state === "failed" ? (
          <>
            <p className="text-sm font-medium leading-snug">{t("pushNativeCardTitle")}</p>
            <p className="mt-0.5 text-xs leading-snug text-muted-foreground">
              {state === "failed" ? t("pushEnableFailed") : t("pushNativeCardBody")}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={enable}
                disabled={busy}
                className="min-h-9 rounded-full bg-accent px-4 text-xs font-medium text-accent-foreground disabled:opacity-60"
              >
                {busy ? "…" : t("pushNativeEnable")}
              </button>
              <button type="button" onClick={later} className="min-h-9 rounded-full px-3 text-xs text-muted-foreground hover:bg-muted">
                {t("pushCardLater")}
              </button>
            </div>
          </>
        ) : (
          <p className="text-xs leading-snug" data-testid="native-push-card-text">
            {state === "denied" ? t("pushNativeDenied") : t("pushNativeOn")}
          </p>
        )}
      </div>
      {state === "denied" && (
        <button
          type="button"
          onClick={later}
          aria-label={t("pushCardLater")}
          className="shrink-0 rounded-full px-1 text-muted-foreground hover:text-foreground"
        >
          ×
        </button>
      )}
    </div>
  );
}
