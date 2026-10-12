// Заглушка блока дашборда на время стрима (Suspense) — уже настоящая карточка:
// та же рамка и тот же заголовок, мерцают только строки. Владелец 05.10: «как
// будто с пингом прогружается», «как будто просто долго загружается» — пустые
// коробки читались как зависание, а подмена карточки целиком — как рывок.
//
// Размер = размер блока, чтобы подмена не двигала соседей:
// «chart» повторяет строение графика — строка заголовка, поле с пропорцией
// viewBox (460×182 — у «Отсутствуют по дням», самого высокого) и две строки
// сноски, поэтому высота растёт с шириной ровно как у самого графика;
// «list» — «Требует внимания» и списки: их высота зависит от данных, так что
// заглушка берёт типичную (четыре строки) и тянется по высоте ряда (h-full),
// если сосед в ряду уже выше.
//
// Класс animate-pulse — на мерцающих строках: на нём держится ожидание
// qa-desktop (снимок ждёт, пока заглушек не останется).
import { Suspense, type CSSProperties, type ReactNode } from "react";
import { AppIcon } from "@/components/ui/app-icon";

const BAR = "animate-pulse rounded-md bg-foreground/5";

export function BlockSkeleton({ kind, title, icon }: { kind: "list" | "chart"; title: string; icon?: "warn" }) {
  const heading = (
    <h3 className="text-sm font-semibold">
      {icon && (
        <>
          <AppIcon name={icon} className="inline size-4 -translate-y-px" />{" "}
        </>
      )}
      {title}
    </h3>
  );
  if (kind === "list") {
    return (
      <section aria-busy="true" data-kw-loading="part" data-dash-skel="list" className="h-full min-h-50 space-y-2 rounded-2xl bg-card p-4 shadow-sm">
        {heading}
        <div aria-hidden="true" className="space-y-3 pt-1">
          {["w-3/4", "w-2/3", "w-4/5", "w-1/2"].map((w) => (
            <div key={w} className={`h-4 ${w} ${BAR}`} />
          ))}
        </div>
      </section>
    );
  }
  return (
    <section aria-busy="true" data-kw-loading="part" data-dash-skel="chart" className="h-full rounded-2xl bg-card p-4 shadow-sm">
      <div className="flex items-baseline justify-between gap-3">{heading}</div>
      <div aria-hidden="true">
        <div className={`mt-2 aspect-[460/182] ${BAR}`} />
        <div className="mt-1 h-8 space-y-1.5 pt-1">
          <div className={`h-3 w-4/5 ${BAR}`} />
          <div className={`h-3 w-1/3 ${BAR}`} />
        </div>
      </div>
    </section>
  );
}

/** Блок дашборда в своём Suspense: заглушка-карточка того же размера с тем же
 *  заголовком, а пришедшее содержимое проявляется под неподвижным заголовком
 *  (`.dash-in`, globals.css). Обёртка монтируется только вместе с содержимым,
 *  поэтому анимация идёт один раз — при первом появлении; router.refresh()
 *  (DesktopRefresh) обновляет те же узлы и её не повторяет.
 *  `grid` — карточка тянется на высоту ряда, как и без обёртки. */
export function DashSlot({
  kind,
  title,
  icon,
  children,
}: {
  kind: "list" | "chart";
  title: string;
  icon?: "warn";
  children: ReactNode;
}) {
  return (
    <Suspense fallback={<BlockSkeleton kind={kind} title={title} icon={icon} />}>
      <div className="dash-in grid">{children}</div>
    </Suspense>
  );
}

/**
 * Сетки дашборда, открытого кнопкой (`always`, спек 2026-10-12): ниже xl — одна колонка,
 * с xl — как на компьютере. `minmax(0,1fr)`, а не `1fr`: график держит свою наименьшую
 * ширину и прокручивается внутри рамки (`.dash-scroll`), а не распирает колонку и страницу.
 */
export const ONE_COL_5 = "grid-cols-[minmax(0,1fr)] xl:grid-cols-5";
export const ONE_COL_2 = "grid-cols-[minmax(0,1fr)] xl:grid-cols-2";

/** Ряд дашборда в каскаде первого показа: 0 / 60 / 120 мс сверху вниз (`.dash-rise`). */
export function riseStyle(i: number): CSSProperties {
  return { "--dash-i": i } as CSSProperties;
}

/**
 * Ряд ниже ждёт ряд выше, но не дольше `ms`: обычно блоки приходят почти
 * вместе, и тогда графики появляются вместе с «Требует внимания» — её рост не
 * сдвигает уже показанные графики. Если «Внимание» (лента движка — самый
 * тяжёлый блок) задержалось дольше, графики его не ждут.
 */
export function upTo(p: Promise<unknown>, ms: number): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([p, new Promise((r) => (timer = setTimeout(r, ms)))]).finally(() => clearTimeout(timer));
}
