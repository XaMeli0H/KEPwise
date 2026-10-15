"use client";

// «Настройки → Уведомления на этом устройстве» (203; спек § 12.4): состояние
// этого устройства (вкл / выкл / не поддерживается / запрещено в системе /
// iPhone не с экрана «Домой»), включить или выключить здесь; «Уведомления
// чата: вкл/выкл» по каждой фирме человека (`muted`, на все его устройства —
// решение владельца 28.09: выключатель только здесь, в чате его нет); список
// своих устройств с «Убрать».
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { currentBrowserSubscription, disablePushHere, enablePush, readPushMode } from "@/lib/push/client";
import { removePushDevice, setChatMuted } from "@/lib/actions/push";
import type { PushDeviceMode } from "@/lib/push/device";

type HereState = "loading" | "on" | "off" | Exclude<PushDeviceMode, "supported" | "native">;

export function PushSettingsSection({
  pushKey,
  devices,
  thisDeviceId,
  companies,
}: {
  pushKey: string;
  nativeEnabled: boolean;
  devices: { id: string; user_agent: string; created_at: string }[];
  thisDeviceId: string | null;
  companies: { id: string; name: string; muted: boolean }[];
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [here, setHere] = useState<HereState>("loading");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const mode = readPushMode();
      // «native» — временно как «не поддерживается»: нативный экран делает Task 6.
      let next: HereState = mode === "supported" ? "off" : mode === "native" ? "unsupported" : mode;
      if (mode === "supported") {
        const sub = await currentBrowserSubscription();
        // «Включено» — подписка браузера есть и записана за этим человеком
        // (cookie устройства ставит сохранение подписки).
        if (sub && Notification.permission === "granted" && thisDeviceId && devices.some((d) => d.id === thisDeviceId)) {
          next = "on";
        }
      }
      if (alive) setHere(next);
    })();
    return () => {
      alive = false;
    };
  }, [devices, thisDeviceId]);

  const run = (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    fn()
      .then(() => router.refresh())
      .catch((e) => {
        const code = errorCode(e);
        setError(code ? tError(code) : t("error"));
      })
      .finally(() => setBusy(false));
  };

  const stateText: Record<HereState, string> = {
    loading: "…",
    on: t("pushStateOn"),
    off: t("pushStateOff"),
    "ios-home-screen": t("pushIosHomeScreen"),
    "ios-too-old": t("pushIosTooOld"),
    denied: /iPhone|iPad/.test(typeof navigator === "undefined" ? "" : navigator.userAgent)
      ? t("pushDeniedIos")
      : t("pushDeniedOther"),
    unsupported: t("pushStateUnsupported"),
  };

  return (
    <div className="space-y-3" data-testid="push-settings">
      <p className="text-xs text-muted-foreground">{t("pushSettingsHint")}</p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm" data-testid="push-state">{stateText[here]}</p>
        {here === "on" && (
          <button
            type="button"
            disabled={busy}
            onClick={() => run(() => disablePushHere())}
            className="rounded-full border border-border px-3 py-1 text-xs hover:bg-muted disabled:opacity-60"
          >
            {t("pushSettingsOff")}
          </button>
        )}
        {here === "off" && (
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              run(async () => {
                // Системный запрос — из этого нажатия (enablePush спрашивает первым делом).
                const r = await enablePush(pushKey);
                if (r === "denied") setHere("denied");
                else if (r !== "ok") setError(t("pushEnableFailed"));
              })
            }
            className="rounded-full bg-accent px-3 py-1 text-xs font-medium text-accent-foreground disabled:opacity-60"
          >
            {t("pushCardEnable")}
          </button>
        )}
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
      {companies.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-medium text-muted-foreground">{t("pushChatNotifications")}</p>
          <ul className="divide-y divide-border rounded-xl border border-border">
            {companies.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                <span className="min-w-0 truncate">{c.name}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={!c.muted}
                  aria-label={`${t("pushChatNotifications")} · ${c.name}`}
                  disabled={busy}
                  data-testid="push-company-toggle"
                  onClick={() => run(() => setChatMuted(c.id, !c.muted))}
                  className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground disabled:opacity-60"
                >
                  {c.muted ? t("pushToggleOff") : t("pushToggleOn")}
                  <span
                    aria-hidden="true"
                    className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${c.muted ? "bg-muted" : "bg-accent"}`}
                  >
                    <span
                      className={`inline-block size-4 rounded-full bg-white shadow transition-transform ${c.muted ? "translate-x-0.5" : "translate-x-[18px]"}`}
                    />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {devices.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-medium text-muted-foreground">{t("pushDevices")}</p>
          <ul className="divide-y divide-border rounded-xl border border-border">
            {devices.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                <span className="min-w-0 truncate">
                  {d.user_agent || t("pushDeviceUnknown")}
                  {d.id === thisDeviceId && <span className="ml-1 text-xs text-muted-foreground">· {t("pushDeviceThis")}</span>}
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      // Это устройство — снимаем и подписку браузера, иначе «Включить» потом не спросит заново.
                      if (d.id === thisDeviceId) await disablePushHere();
                      await removePushDevice(d.id);
                    })
                  }
                  className="shrink-0 rounded-full px-2 py-0.5 text-xs text-muted-foreground hover:bg-muted disabled:opacity-60"
                >
                  {t("pushDeviceRemove")}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
