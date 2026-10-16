"use client";

// Экраны ожидания разделов нижнего меню по форме экрана (перф 16.10, спек
// 2026-10-16 § 5.6): тап по вкладке сразу показывает настоящий заголовок раздела
// и рамки его строк — мерцают только строки, как у заглушек дашборда (владелец
// 05.10: пустые коробки читались как зависание). Заголовок берётся из словаря
// оболочки (I18nProvider стоит выше loading.tsx) — без запроса к серверу.
//
// loading.tsx раздела ловит и его вложенные адреса без своего экрана ожидания
// (/workshop/stock, /kepgeo/events…). Форма раздела верна только для корня, поэтому
// на остальных адресах — общий логотип (PageSkeleton), как было.
//
// Пометка data-kw-loading="page" — для сторожа зависаний и замера перехода (10.10).
import { usePathname } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { KepwiseLogo } from "@/components/brand/kepwise-logo";

const BAR = "animate-pulse rounded-md bg-foreground/5";

/** Корень раздела: только на нём форма заглушки совпадает с экраном. */
function useAtRoot(root: string): boolean {
  const pathname = usePathname();
  return pathname === root;
}

/** Строка хаба — та же рамка, что у HubLink: значок, название и описание мерцают. */
function HubRowSkeleton() {
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-card p-4 shadow-sm">
      <span className="size-9 shrink-0 rounded-xl bg-accent/15" />
      <span className="min-w-0 flex-1 space-y-2">
        <span className={`block h-3.5 w-2/5 ${BAR}`} />
        <span className={`block h-3 w-3/4 ${BAR}`} />
      </span>
    </div>
  );
}

/** Хаб («Инструменты», «Мастерская»): заголовок раздела и строки-пункты. */
export function HubSkeleton({ root, title, subtitle, rows }: { root: string; title: string; subtitle: string; rows: number }) {
  const { t } = useI18n();
  if (!useAtRoot(root)) return <PageSkeleton />;
  return (
    <div className="space-y-3" aria-busy="true" data-kw-loading="page" data-kw-skel={root}>
      <div>
        <h1 className="page-title">{t(title)}</h1>
        <p className="text-sm text-muted-foreground">{t(subtitle)}</p>
      </div>
      {Array.from({ length: rows }, (_, i) => (
        <HubRowSkeleton key={i} />
      ))}
    </div>
  );
}

/** Список с заголовком (реестр топливных карт): поиск, чипы, карточки строк. */
export function ListSkeleton({ root, title }: { root: string; title: string }) {
  const { t } = useI18n();
  if (!useAtRoot(root)) return <PageSkeleton />;
  return (
    <div className="space-y-3" aria-busy="true" data-kw-loading="page" data-kw-skel={root}>
      <h1 className="page-title">{t(title)}</h1>
      <div className={`h-11 ${BAR} rounded-xl`} />
      <div className="flex gap-1.5">
        {["w-16", "w-24", "w-20", "w-20"].map((w, i) => (
          <div key={i} className={`h-8 ${w} ${BAR} rounded-full`} />
        ))}
      </div>
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
          <div className={`h-4 w-1/3 ${BAR}`} />
          <div className={`h-3 w-2/3 ${BAR}`} />
          <div className={`h-3 w-1/2 ${BAR}`} />
        </div>
      ))}
    </div>
  );
}

/** Карта (KEPgeo): область карты на всю высоту, логотип по центру — как у входа в раздел. */
export function MapSkeleton({ root }: { root: string }) {
  if (!useAtRoot(root)) return <PageSkeleton />;
  return (
    <div
      className="relative flex min-h-[60vh] flex-1 items-center justify-center bg-muted/40"
      aria-hidden="true"
      data-kw-loading="page"
      data-kw-skel={root}
    >
      <KepwiseLogo size={28} animate="loop" />
    </div>
  );
}
