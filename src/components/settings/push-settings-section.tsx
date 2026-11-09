"use client";

// «Настройки → Уведомления на этом устройстве» (203; спек § 12.4): состояние
// этого устройства (вкл / выкл / не поддерживается / запрещено в системе /
// iPhone не с экрана «Домой»), включить или выключить здесь; «Уведомления
// чата: вкл/выкл» по каждой фирме человека (`muted`, на все его устройства —
// решение владельца 28.09: выключатель только здесь, в чате его нет); список
// своих устройств с «Убрать».
// В приложении KEPwise на iPhone (режим «native», APNs) — то же по-нативному:
// включить (системное окно iOS), выключить здесь, отказ — путь в настройках iPhone.
// Без действующего членства (платформенный аккаунт) «Включить» не предлагаем:
// база ответит отказом. Состояние перечитывается, когда меняется отметка
// «включено здесь» (`kw:native-push`) и при возврате в приложение.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { currentBrowserSubscription, disablePushHere, enablePush, readPushMode } from "@/lib/push/client";
import { removePushDevice, sendTestPush, setChatMuted } from "@/lib/actions/push";
import type { PushDeviceMode } from "@/lib/push/device";
import {
  disableNativePush,
  enableNativePush,
  nativeDeviceLabel,
  nativePushDeviceId,
  nativePushPermission,
  onNativePushChange,
} from "@/lib/push/native-client";

type HereState =
  | "loading"
  | "on"
  | "off"
  | "native-on"
  | "native-off"
  | "native-denied"
  | Exclude<PushDeviceMode, "supported" | "native">;

export function PushSettingsSection({
  userId,
  pushKey,
  nativeEnabled,
  nativeCanEnable,
  devices,
  thisDeviceId,
  companies,
}: {
  userId: string;
  /** Ключ VAPID; "" — Web Push на этом сервере выключен (только APNs). */
  pushKey: string;
  /** APNs на сервере включён. */
  nativeEnabled: boolean;
  /** Есть действующее членство — без него база не запишет устройство приложения. */
  nativeCanEnable: boolean;
  devices: { id: string; user_agent: string; created_at: string; kind: string }[];
  thisDeviceId: string | null;
  companies: { id: string; name: string; muted: boolean }[];
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [here, setHere] = useState<HereState>("loading");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const mode = readPushMode();
    const check = async () => {
      let next: HereState;
      // Приложение для Windows: уведомлений на компьютере нет — раздел пустой.
      if (mode === "desktop-off") {
        if (alive) setHere("desktop-off");
        return;
      }
      if (mode === "native") {
        if (!nativeEnabled) next = "unsupported";
        else {
          const permission = await nativePushPermission();
          const id = nativePushDeviceId(userId);
          // «Включено» — отметка этого приложения есть, строка ещё в списке
          // (не убрана с другого устройства) и iOS не отозвал разрешение.
          next =
            permission === "denied"
              ? "native-denied"
              : id && permission === "granted" && devices.some((d) => d.id === id)
                ? "native-on"
                : "native-off";
          // Без членства включить нельзя; уже включённое — можно выключить.
          if (!nativeCanEnable && next !== "native-on") next = "unsupported";
        }
      } else if (!pushKey) {
        // Сервер только с APNs: в браузере ни Web Push, ни совета «на экран Домой».
        next = "unsupported";
      } else if (mode === "supported") {
        next = "off";
      } else {
        next = mode;
      }
      if (mode === "supported" && pushKey) {
        const sub = await currentBrowserSubscription();
        // «Включено» — подписка браузера есть и записана за этим человеком
        // (cookie устройства ставит сохранение подписки).
        if (sub && Notification.permission === "granted" && thisDeviceId && devices.some((d) => d.id === thisDeviceId)) {
          next = "on";
        }
      }
      if (alive) setHere(next);
    };
    void check();
    if (mode !== "native") {
      return () => {
        alive = false;
      };
    }
    const offChange = onNativePushChange(() => void check());
    const onVisible = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      offChange();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [devices, thisDeviceId, nativeEnabled, nativeCanEnable, pushKey, userId]);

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

  if (here === "desktop-off") return null;

  const stateText: Record<Exclude<HereState, "desktop-off">, string> = {
    loading: "…",
    on: t("pushStateOn"),
    off: t("pushStateOff"),
    "ios-home-screen": t("pushIosHomeScreen"),
    "ios-too-old": t("pushIosTooOld"),
    denied: /iPhone|iPad/.test(typeof navigator === "undefined" ? "" : navigator.userAgent)
      ? t("pushDeniedIos")
      : t("pushDeniedOther"),
    unsupported: t("pushStateUnsupported"),
    "native-on": t("pushNativeOn"),
    "native-off": t("pushNativeOff"),
    "native-denied": t("pushNativeDenied"),
  };
  const nativeId = here === "native-on" ? nativePushDeviceId(userId) : null;

  const sendTest = () => {
    setBusy(true);
    setError(null);
    setTestResult(null);
    sendTestPush()
      .then((r) => setTestResult(r.delivered ? t("pushTestSent") : t("pushTestNotDelivered")))
      .catch((e) => {
        const code = errorCode(e);
        setError(code ? tError(code) : t("error"));
      })
      .finally(() => setBusy(false));
  };

  return (
    <div className="space-y-3" data-testid="push-settings">
      <p className="text-xs text-muted-foreground">{t("pushSettingsHint")}</p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm" data-testid="push-state">{stateText[here]}</p>
        {(here === "on" || here === "native-on") && (
          <button
            type="button"
            disabled={busy}
            onClick={() => run(() => (here === "native-on" ? disableNativePush(userId) : disablePushHere()))}
            className="rounded-full border border-border px-3 py-1 text-xs hover:bg-muted disabled:opacity-60"
          >
            {t("pushSettingsOff")}
          </button>
        )}
        {(here === "off" || here === "native-off") && (
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              run(async () => {
                // Системный запрос — из этого нажатия (enable* спрашивают первым делом).
                const native = here === "native-off";
                const r = native ? await enableNativePush(userId) : await enablePush(pushKey);
                if (r === "denied") setHere(native ? "native-denied" : "denied");
                else if (r !== "ok") setError(t("pushEnableFailed"));
              })
            }
            className="rounded-full bg-accent px-3 py-1 text-xs font-medium text-accent-foreground disabled:opacity-60"
          >
            {here === "native-off" ? t("pushNativeEnable") : t("pushCardEnable")}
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
          <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium text-muted-foreground">{t("pushDevices")}</p>
            <button
              type="button"
              disabled={busy}
              onClick={sendTest}
              data-testid="push-test"
              className="rounded-full border border-border px-3 py-1 text-xs hover:bg-muted disabled:opacity-60"
            >
              {t("pushTestSend")}
            </button>
          </div>
          {testResult && (
            <p className="mb-2 text-xs text-muted-foreground" role="status">
              {testResult}
            </p>
          )}
          <ul className="divide-y divide-border rounded-xl border border-border">
            {devices.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                <span className="min-w-0 truncate">
                  {d.kind === "apns" ? nativeDeviceLabel(d.user_agent) : d.user_agent || t("pushDeviceUnknown")}
                  {(d.id === thisDeviceId || d.id === nativeId) && <span className="ml-1 text-xs text-muted-foreground">· {t("pushDeviceThis")}</span>}
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      // Это приложение — выключаем здесь целиком (строка, отметка, APNs).
                      if (d.id === nativeId) return disableNativePush(userId);
                      // Этот браузер — снимаем и подписку, иначе «Включить» потом не спросит заново.
                      if (d.id === thisDeviceId && d.kind !== "apns") await disablePushHere();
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
