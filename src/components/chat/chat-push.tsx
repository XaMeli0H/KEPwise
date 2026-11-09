"use client";

// Push чата фирмы в самом чате (203; спек § 12.4):
//  * `ChatPushCard` — карточка вверху ленты: «Включить уведомления» (системный
//    запрос разрешения — только по этому нажатию), на iPhone в Safari —
//    инструкция «Добавь KEPwise на экран „Домой“», отказ в системе — где
//    включить. «Не сейчас» прячет карточку на 14 дней (память устройства).
//    В приложении KEPwise на iPhone — то же по-нативному (APNs): системное окно
//    iOS, отказ — путь в настройках iPhone; «Не сейчас» — у каждого человека
//    своё (общий планшет, § 3.7), и карточка перечитывает состояние, когда
//    меняется отметка «включено здесь» (`kw:native-push`).
//  * Выключатель «Уведомления чата» по фирме — НЕ здесь, а только в
//    «Настройках» (решение владельца 28.09: в чате никаких колокольчиков,
//    колокольчик в приложении один — напоминания).
//  * `useChatViewingPulse` — «читает сейчас»: пока чат открыт в видимой вкладке,
//    раз в 30 с отмечается `viewing_at`, и рассылка ему push не шлёт.
//  * `ChatCompanySwitch` / `ChatSwitchedBanner` — тап по push другой фирмы
//    (`/chat?company=B`): фирма переключается, и плашка говорит «Ты в фирме B» (Р6).
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n/context";
import { chatClient } from "@/lib/chat/live-client";
import { onUserResume, userIsActive } from "@/lib/activity/user-input";
import { currentBrowserSubscription, enablePush, readPushMode } from "@/lib/push/client";
import { switchCompany } from "@/lib/actions/depots";
import { AppIcon } from "@/components/ui/app-icon";
import { isDismissed } from "@/lib/pwa/install";
import {
  dismissNativeCard,
  enableNativePush,
  nativeCardDismissed,
  nativePushEnabledHere,
  nativePushPermission,
  onNativePushChange,
} from "@/lib/push/native-client";

const CARD_DISMISS_KEY = "kw-push-card-dismissed";
const SWITCHED_KEY = "kw-chat-switched";
const PULSE_MS = 30_000;

type CardState = "hidden" | "offer" | "ios" | "ios-old" | "denied" | "native-denied" | "enabled" | "failed";

function cardDismissed(): boolean {
  try {
    return isDismissed(localStorage.getItem(CARD_DISMISS_KEY), Date.now());
  } catch {
    return false;
  }
}

/** Эта подписка браузера уже записана за вошедшим? (RLS: видны только свои строки) */
async function savedForMe(endpoint: string): Promise<boolean> {
  try {
    const supabase = await chatClient();
    const { data } = await supabase.from("push_subscriptions").select("id").eq("endpoint", endpoint).limit(1);
    return Boolean(data && data.length);
  } catch {
    return false;
  }
}

export function ChatPushCard({
  pushKey,
  nativeOn,
  userId,
  disabled,
}: {
  /** Ключ VAPID; null — Web Push на этом сервере выключен. */
  pushKey: string | null;
  /** APNs на сервере включён (push в приложении KEPwise на iPhone). */
  nativeOn?: boolean;
  userId: string;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const [state, setState] = useState<CardState>("hidden");
  const [busy, setBusy] = useState(false);
  const [native, setNative] = useState(false);

  useEffect(() => {
    if ((!pushKey && !nativeOn) || disabled) return;
    let alive = true;
    const mode = readPushMode();
    // Приложение для Windows: уведомлений на компьютере нет — карточку не показываем.
    if (mode === "desktop-off") return;
    const check = async () => {
      let next: CardState = "hidden";
      if (mode === "native") {
        if (nativeOn && !nativePushEnabledHere(userId) && !nativeCardDismissed(userId)) {
          next = (await nativePushPermission()) === "denied" ? "native-denied" : "offer";
        }
        if (!alive) return;
        setNative(true);
        // Только что включили здесь — «Уведомления включены» дослушиваем до конца.
        setState((s) => (next === "hidden" && s === "enabled" ? s : next === "offer" && s === "failed" ? s : next));
        return;
      }
      if (!pushKey) {
        next = "hidden";
      } else if (mode === "supported") {
        const sub = await currentBrowserSubscription();
        const on = Boolean(sub && Notification.permission === "granted" && (await savedForMe(sub.endpoint)));
        next = on ? "hidden" : "offer";
      } else if (mode === "ios-home-screen") next = "ios";
      else if (mode === "ios-too-old") next = "ios-old";
      else if (mode === "denied") next = "denied";
      if (next !== "hidden" && cardDismissed()) next = "hidden";
      if (alive) setState(next);
    };
    void check();
    const offChange = mode === "native" ? onNativePushChange(() => void check()) : () => {};
    return () => {
      alive = false;
      offChange();
    };
  }, [pushKey, nativeOn, userId, disabled]);

  if (state === "hidden") return null;

  const later = () => {
    if (native) {
      dismissNativeCard(userId);
    } else {
      try {
        localStorage.setItem(CARD_DISMISS_KEY, String(Date.now()));
      } catch {
        /* память устройства недоступна — просто прячем до перезагрузки */
      }
    }
    setState("hidden");
  };

  const enable = () => {
    if (busy || (!native && !pushKey)) return;
    setBusy(true);
    // enablePush / enableNativePush сами первым делом спрашивают разрешение —
    // синхронно из этого нажатия (iOS без жеста не спросит).
    const run = native ? enableNativePush(userId) : enablePush(pushKey!);
    void run.then((r) => {
      setBusy(false);
      setState(r === "ok" ? "enabled" : r === "denied" ? (native ? "native-denied" : "denied") : "failed");
      if (r === "ok") setTimeout(() => setState("hidden"), 4000);
    });
  };

  const text =
    state === "ios"
      ? t("pushIosHomeScreen")
      : state === "ios-old"
        ? t("pushIosTooOld")
        : state === "native-denied"
          ? t("pushNativeDenied")
          : state === "denied"
          ? /iPhone|iPad/.test(typeof navigator === "undefined" ? "" : navigator.userAgent)
            ? t("pushDeniedIos")
            : t("pushDeniedOther")
          : state === "enabled"
            ? native ? t("pushNativeOn") : t("pushEnabled")
            : state === "failed"
              ? t("pushEnableFailed")
              : native
                ? t("pushNativeCardTitle")
                : t("pushCardTitle");

  return (
    <div className="mx-2 mt-2 flex shrink-0 items-start gap-3 rounded-3xl border border-accent/30 bg-accent/10 px-4 py-3" data-testid="chat-push-card">
      <AppIcon name="bell" className="mt-0.5 size-4 shrink-0 text-accent" />
      <div className="min-w-0 flex-1">
        <p className="text-xs leading-snug">{text}</p>
        {(state === "offer" || state === "failed") && (
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={enable}
              disabled={busy}
              className="rounded-full bg-accent px-3 py-1 text-xs font-medium text-accent-foreground disabled:opacity-60"
            >
              {busy ? "…" : native ? t("pushNativeEnable") : t("pushCardEnable")}
            </button>
            <button type="button" onClick={later} className="rounded-full px-3 py-1 text-xs text-muted-foreground hover:bg-muted">
              {t("pushCardLater")}
            </button>
          </div>
        )}
      </div>
      {state !== "offer" && state !== "failed" && state !== "enabled" && (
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

/**
 * «Читает сейчас»: пульс, пока чат открыт в видимой вкладке И человек не
 * простаивает (правило `activity/idle.ts`, 10 минут без ввода). Забытая открытой
 * вкладка иначе глушила push на телефон этого человека. Ушёл в простой — один
 * раз «не читаю»; ввод или возврат во вкладку — пульс снова.
 */
export function useChatViewingPulse(companyId: string, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setInterval> | null = null;
    let on = false;
    const send = (value: boolean) => {
      void chatClient()
        .then((s) => s.rpc("chat_set_viewing", { p_company: companyId, p_on: value }))
        .catch(() => undefined);
    };
    const tick = () => {
      if (userIsActive()) {
        on = true;
        send(true);
      } else if (on) {
        on = false;
        send(false);
      }
    };
    const start = () => {
      if (timer) return;
      tick();
      timer = setInterval(tick, PULSE_MS);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
      on = false;
      send(false);
    };
    const onVis = () => (document.visibilityState === "visible" ? start() : stop());
    onVis();
    const offResume = onUserResume(() => {
      if (timer && !on) tick();
    });
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("pagehide", stop);
    return () => {
      offResume();
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("pagehide", stop);
      stop();
    };
  }, [companyId, enabled]);
}

/** Push другой фирмы: переключить фирму и открыть её чат. */
export function ChatCompanySwitch({ companyId, name }: { companyId: string; name: string }) {
  const { tf } = useI18n();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    try {
      sessionStorage.setItem(SWITCHED_KEY, name);
    } catch {
      /* без плашки — фирма всё равно видна в шапке */
    }
    // switchCompany сам уводит на /chat уже новой фирмы.
    switchCompany(companyId, "/chat").catch((e) => {
      // redirect() из действия — не ошибка.
      if (e && typeof e === "object" && "digest" in e && String((e as { digest: unknown }).digest).startsWith("NEXT_REDIRECT")) return;
      setFailed(true);
    });
  }, [companyId, name]);
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">
      <p>{tf("chatSwitching", { name })}</p>
      {failed && (
        <a href="/chat" className="text-accent underline">
          /chat
        </a>
      )}
    </div>
  );
}

/** Плашка «Ты в фирме B» после перехода из push другой фирмы. */
export function ChatSwitchedBanner({ companyName }: { companyName: string }) {
  const { tf } = useI18n();
  const [shown, setShown] = useState<string | null>(null);
  useEffect(() => {
    let name: string | null = null;
    try {
      name = sessionStorage.getItem(SWITCHED_KEY);
    } catch {
      name = null;
    }
    if (!name) return;
    // Метку снимаем вместе с показом, а не при чтении: эффект может отработать
    // дважды (строгий режим), и второй прогон иначе не нашёл бы её.
    const id = setTimeout(() => {
      try {
        sessionStorage.removeItem(SWITCHED_KEY);
      } catch {
        /* нечего снимать */
      }
      setShown(companyName);
    }, 0);
    return () => clearTimeout(id);
  }, [companyName]);
  if (!shown) return null;
  return (
    <button
      type="button"
      onClick={() => setShown(null)}
      className="shrink-0 bg-accent/15 px-4 py-1.5 text-center text-xs font-medium text-accent"
      data-testid="chat-switched"
    >
      {tf("chatSwitchedTo", { name: shown })}
    </button>
  );
}
