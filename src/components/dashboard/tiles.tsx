// Плитки-счётчики дашборда: те же ссылки-фильтры, что на телефоне, — «N подпись».
// Серверный компонент. aria-pressed + replace — как у плиток статусов списка.
import Link from "next/link";
import type { ReactNode } from "react";

export type DashTile = {
  label: string;
  n: number;
  /** Куда ведёт плитка. Без адреса плитка — не ссылка: число есть, а вести некуда. */
  href?: string;
  pressed: boolean;
  /** Класс цвета числа: text-success / text-warning / text-danger. */
  tone?: string;
  /** Мелкая плитка (второй ряд). */
  small?: boolean;
  /**
   * Плитка-переход, а не фильтр этой же страницы («Обзор» мастерской ведёт в разделы):
   * без `replace` — «назад» возвращает на обзор — и без `aria-pressed`.
   */
  nav?: boolean;
  /** Значок перед подписью (⚡ у «Электро»); aria-hidden — имя плитки то же, что на телефоне. */
  icon?: ReactNode;
};

export function DashTiles({
  tiles,
  push = false,
}: {
  tiles: DashTile[];
  /**
   * Дашборд открыт кнопкой (`?dash=1`, спек 2026-10-12, § 8.5): плитка уводит с дашборда
   * в список с фильтром — переходом с историей, чтобы «назад» вернул на дашборд. На
   * компьютере плитка фильтрует ту же страницу и остаётся `replace`.
   */
  push?: boolean;
}) {
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(7rem,1fr))] gap-3">
      {tiles.map((t) => {
        const className = `rounded-2xl p-3 shadow-sm ${t.pressed ? "bg-accent/10 ring-1 ring-accent" : "bg-card"}`;
        const body = (
          <>
            <p className={`font-semibold tabular-nums ${t.small ? "text-xl" : "text-3xl"} ${t.tone ?? ""}`}>{t.n}</p>
            {/* пробел между блоками: имя ссылки и текст читаются как «41 в работе» */}
            {" "}
            <p className={`text-xs text-muted-foreground${t.icon ? " inline-flex items-center gap-0.5" : ""}`}>
              {t.icon}
              {t.label}
            </p>
          </>
        );
        // Без адреса — та же плитка, но не ссылка (ноль «Сломана, ремонта нет»: блока,
        // к которому она прокручивает, при нуле на странице нет).
        if (!t.href) {
          return (
            <div key={t.label} className={className}>
              {body}
            </div>
          );
        }
        return (
          <Link
            key={t.href + t.label}
            replace={!t.nav && !push}
            prefetch={false}
            href={t.href}
            aria-pressed={t.nav ? undefined : t.pressed}
            className={className}
          >
            {body}
          </Link>
        );
      })}
    </div>
  );
}
