"use client";

// Кнопка дашборда раздела (спек 2026-10-12-phone-dashboards, § 8). Одна кнопка, а
// дашборд свой у раздела: «Сотрудники», «Автопарк», «Мастерская». Стоит в двух местах:
//   icon — в шапке телефона слева от колокольчика (шапка живёт до lg);
//   row  — строкой бокового меню над «Уведомлениями» (с lg).
// Раздел, адрес и нажатое состояние — по адресу страницы (dashButtonFor); права приходят
// из оболочки пропсами, запросов и ожиданий здесь нет. Дашборд не предзагружается
// (`prefetch={false}`): его загрузчики тяжелее списка, а нажимают кнопку не все.
// История: открытие — push («назад» вернёт туда, откуда пришли), закрытие — replace.
//
// Там, где дашборд уже стоит на странице, кнопки нет: это компьютер — не мобильное
// устройство по подсказке сервера (`desktop`) И ширина от xl. Ширину решает CSS
// (`xl:hidden`), поэтому у «мобильного» планшета шире xl строка остаётся.
//
// useSearchParams требует границу Suspense — её ставит оболочка.
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { AppIcon } from "@/components/ui/app-icon";
import { useI18n } from "@/lib/i18n/context";
import { dashButtonFor, type DashRights } from "@/lib/layout/dash-button";

export function DashButton({
  variant,
  rights,
  desktop = false,
}: {
  /** `icon` — значок в шапке телефона; `row` — строка бокового меню; `title` — значок у
   *  заголовка страницы на компьютере (с lg, где шапки телефона нет). */
  variant: "icon" | "row" | "title";
  rights: DashRights;
  /** Не мобильное устройство по подсказке сервера: с xl дашборд стоит на странице. */
  desktop?: boolean;
}) {
  const pathname = usePathname();
  const search = useSearchParams();
  const { t } = useI18n();
  const state = dashButtonFor(pathname, search, rights);
  if (!state) return null;
  const label = t("dashButton");
  const hideAtXl = desktop ? " xl:hidden" : "";

  if (variant === "row") {
    // У мастерской строки в меню нет: на компьютере её обзор открывает и закрывает значок
    // справа от заголовка «Мастерская» (решение владельца 12.10; `variant="title"`).
    if (state.section === "workshop") return null;
    // Классы повторяют SidebarLink и BellRow — строка меню должна совпадать с соседними.
    return (
      <Link
        href={state.href}
        prefetch={false}
        replace={state.pressed}
        aria-pressed={state.pressed}
        data-dash-button="row"
        className={`relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-accent ${
          state.pressed ? "bg-accent/15 text-accent" : "text-muted-foreground hover:bg-muted hover:text-foreground"
        }${hideAtXl}`}
      >
        <AppIcon name="chart" className="size-5 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{label}</span>
      </Link>
    );
  }
  // Размер и вид — как у колокольчика (BellLink): значок 20 px в кнопке 36 px.
  return (
    <Link
      href={state.href}
      prefetch={false}
      replace={state.pressed}
      aria-label={label}
      aria-pressed={state.pressed}
      data-dash-button={variant}
      title={variant === "title" ? label : undefined}
      className={`relative shrink-0 rounded-lg p-2 ${variant === "title" ? "hidden lg:inline-flex " : ""}${
        state.pressed ? "bg-accent/15 text-accent dark:text-blue-400" : "text-muted-foreground hover:bg-muted"
      }`}
    >
      <AppIcon name="chart" className="size-5" />
    </Link>
  );
}
