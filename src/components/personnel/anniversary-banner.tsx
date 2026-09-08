"use client";

// Плашка «годовщина в компании». В отличие от дня рождения её МОЖНО закрыть:
// повод рабочий, а не личный, и человеку, который уже поздравил, незачем видеть
// её до конца смены.
//
// Закрывается на день: ключ хранит дату, поэтому следующая годовщина придёт.
import { useCallback, useSyncExternalStore } from "react";
import { useI18n } from "@/lib/i18n/context";
import { yearsLabel } from "@/lib/personnel/celebrations";

const KEY = "kepwise:anniversary-dismissed";
const EVENT = "kepwise:anniversary-dismiss";

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(EVENT, onChange);
  };
}

export function AnniversaryBanner({
  people,
  today,
}: {
  people: { name: string; years: number }[];
  today: string;
}) {
  const { t, locale } = useI18n();
  // Внешнее хранилище читаем через useSyncExternalStore, а не setState в эффекте.
  const dismissed = useSyncExternalStore(
    subscribe,
    () => {
      try {
        return localStorage.getItem(KEY) === today;
      } catch {
        return false; // приватный режим — просто показываем
      }
    },
    () => false,
  );

  const dismiss = useCallback(() => {
    try {
      localStorage.setItem(KEY, today);
    } catch {
      // не сохранилось — плашка вернётся на следующей странице
    }
    window.dispatchEvent(new Event(EVENT));
  }, [today]);

  if (!people.length || dismissed) return null;

  return (
    <div className="mb-3 flex items-center gap-2 rounded-2xl border border-emerald-400/40 bg-gradient-to-r from-emerald-500/15 via-card to-sky-500/10 px-3 py-2 text-sm">
      <span aria-hidden>🎉</span>
      <p className="min-w-0 flex-1 line-clamp-2">
        <span className="font-medium">{t("anniversaryToday")}</span>
        <span className="text-muted-foreground">
          {" — "}
          {people.map((p) => `${p.name} (${yearsLabel(p.years, locale)})`).join(", ")}
        </span>
      </p>
      <button
        type="button"
        aria-label={t("cancel")}
        className="shrink-0 px-1 text-muted-foreground"
        onClick={dismiss}
      >
        ✕
      </button>
    </div>
  );
}
