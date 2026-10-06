"use client";

// Тонкая строка «назад» над содержимым на ПК (решение прогулки 03.10 № 9).
// Шапка с кнопкой «назад» с ширины lg скрыта, а установленное приложение и
// iPad без браузерной кнопки всё равно должны возвращаться с вложенных страниц
// (всё, что не в ROOT_PATHS). До lg строки нет — телефон не меняется.
import Link from "next/link";
import { useCallback } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { upwardPath } from "@/lib/layout/desktop";

/** Есть ли куда вернуться по истории этой вкладки. Navigation API знает точно;
 *  без него — по длине истории (новая вкладка из письма или push — одна запись). */
function hasHistoryBehind(): boolean {
  const nav = (window as unknown as { navigation?: { canGoBack?: unknown } }).navigation;
  if (typeof nav?.canGoBack === "boolean") return nav.canGoBack;
  return window.history.length > 1;
}

/** Одна логика «назад» для шапки телефона, свайпа от края и строки на ПК: по
 *  истории, а если её нет (страницу открыли ссылкой из письма, push-уведомления,
 *  QR-кода) — на уровень выше, заменой адреса, чтобы следующий «назад» тоже
 *  поднимался, а не возвращал вниз. Раньше этот выход давали свои ссылки
 *  «‹ Раздел» на страницах — вторая кнопка «назад» рядом с этой (06.10). */
export function useGoBack(): () => void {
  const router = useRouter();
  const pathname = usePathname();
  return useCallback(() => {
    const up = upwardPath(pathname);
    if (up && !hasHistoryBehind()) router.replace(up);
    else router.back();
  }, [router, pathname]);
}

/** Стрелка «назад» — одна и та же в шапке телефона и в строке на ПК. */
export function BackIcon({ className = "size-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M15 6l-6 6 6 6" />
    </svg>
  );
}

export function DesktopBackBar({
  show,
  hideAtXl = false,
  className,
  href,
}: {
  show: boolean;
  /** Куда ведёт «назад» вместо истории браузера: в разделах с колонкой — на уровень выше
   *  (с карточки — в раздел, с подстраницы машины — на её карточку). Иначе после
   *  десятка карточек стрелка возвращала к предыдущему сотруднику (владелец 04.10). */
  href?: string;
  /** Разделы с колонкой: с xl строку «назад» ставит сама панель карточки. */
  hideAtXl?: boolean;
  /** Добавка к классам строки (панель карточки снимает нижний отступ, чтобы строка стала в линию с действиями). */
  className?: string;
}) {
  const goBack = useGoBack();
  const { t } = useI18n();
  if (!show) return null;
  return (
    <div className={`desk-back mb-3 hidden items-center lg:flex${hideAtXl ? " xl:hidden" : ""}${className ? ` ${className}` : ""}`}>
      {href ? (
        <Link
          href={href}
          aria-label={t("back")}
          className="-ml-2 flex h-8 items-center gap-1 rounded-full pl-1.5 pr-3 text-sm text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent"
        >
          <BackIcon />
          {t("back")}
        </Link>
      ) : (
        <button
          type="button"
          onClick={goBack}
          aria-label={t("back")}
          className="-ml-2 flex h-8 items-center gap-1 rounded-full pl-1.5 pr-3 text-sm text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent"
        >
          <BackIcon />
          {t("back")}
        </button>
      )}
    </div>
  );
}
