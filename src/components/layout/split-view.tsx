"use client";

// Раздел «список + карточка» на ПК (спек 03.10, этап 2): с xl (1280) слева
// колонка списка 420 px (автопарк шире), справа — страница раздела. Обе панели
// прокручиваются сами, у колонки — только строки под неподвижной шапкой (`main`
// в таких разделах с xl не прокручивается — app-shell.tsx), поэтому поиск,
// фильтр и позиция колонки переживают переходы между карточками. Ниже
// xl обёртки — обычные блоки без полей: телефон не меняется ни на пиксель.
//
// `list` — параллельный слот `@list`: Next всегда передаёт элемент, а пусто ли
// внутри (нет права, телефон по подсказке сервера), решает сам слот, возвращая
// null. Поэтому колонка схлопывается по `:empty`, а не по пропсу: без права
// карточка занимает всю ширину (решение прогулки 03.10 № 1).
import { usePathname } from "next/navigation";
import { canGoBackFrom, splitSectionOf } from "@/lib/layout/desktop";
import { useSplitBackHref } from "@/components/layout/split-origin";
import { DesktopBackBar } from "@/components/layout/desktop-back-bar";
import { DesktopRefresh } from "@/components/layout/desktop-refresh";

/** Ширина колонки списка. От 1536 (2xl): сотрудники 420 px, автопарк 560 px (карточка
 *  машины с логотипом, водителем, номером и пробегом в 420 px тесна — просьба владельца
 *  04.10). На 1280–1535 (13" iPad горизонтально, ноутбук) колонка уже — 380/420 px, а меню
 *  256 (globals.css): иначе дашборду справа оставалось ~470 px, и плитки с блоками ломались
 *  в два ряда (владелец 26.10: «дашборд выглядит ужасно»). */
export type SplitListWidth = "default" | "wide";
const LIST_WIDTH: Record<SplitListWidth, string> = {
  default: "xl:w-[380px] 2xl:w-[420px]",
  wide: "xl:w-[420px] 2xl:w-[560px]",
};

export function SplitView({ list, children, listWidth = "default" }: { list: React.ReactNode; children: React.ReactNode; listWidth?: SplitListWidth }) {
  const pathname = usePathname();
  // Широкая страница раздела (/fleet/usage — ведомость по дням, решение № 12):
  // ни колонки, ни своей панели прокрутки — оболочка отдаёт ей всю ширину и
  // прокручивает `main` как обычную страницу; «назад» там ставит оболочка.
  // Дерево при этом ТО ЖЕ (обёртки без классов, aside спрятан): компонент
  // живёт в layout раздела, и если бы колонка размонтировалась, текст поиска
  // и фильтр пропадали бы при «⋯ → Ведомость → Назад» (ревью стыков 04.10, S2).
  const wide = splitSectionOf(pathname) === null;
  // На уровень выше, а на карточке, куда вошли из другого раздела, — обратно туда (07.10).
  const backHref = useSplitBackHref(pathname);
  return (
    <div className={wide ? "split-view" : "split-view xl:flex xl:min-h-0 xl:flex-1 xl:-mx-6"}>
      {list && (
        // Колонка сама НЕ прокручивается (просьба владельца 04.10): шапка списка
        // (заголовок, поиск, чипы) стоит на месте, прокручиваются только строки —
        // это контейнер внутри списка (employee/fleet-search-list), и запас снизу
        // под плавающие кнопки чата (pb-24) теперь у него. Поэтому шапке не нужна
        // заливка: под ней ничего не проезжает, и колонка показывает тот же фон
        // страницы, что меню слева.
        <aside
          className={`split-list hidden ${
            wide ? "" : "xl:flex "
          }${LIST_WIDTH[listWidth]} shrink-0 flex-col xl:overflow-hidden border-r border-border px-3 py-4 empty:hidden`}
        >
          {list}
        </aside>
      )}
      {/* lg:@container — ширина самой панели решает, в одну или две колонки
          карточка (решение прогулки 03.10 № 7); только с lg: container-type в
          старом WebKit меняет containing block у fixed-потомков (конфетти,
          подложка меню), телефону это ни к чему. pb-28 — запас под плавающие
          кнопки чата. */}
      <div className={wide ? undefined : "split-pane lg:@container desk-scroll min-w-0 flex-1 xl:overflow-y-auto xl:px-6 xl:pt-4 xl:pb-28"}>
        {/* «Назад» на ПК (решение № 9): на lg строку ставит оболочка, с xl — панель.
            По умолчанию с xl это своя строка НАД страницей. В одну линию с
            первой строкой страницы (проверка 04.10, M1) — только когда эта
            строка есть: страница помечает её классом `split-lead` («⋯» у
            сотрудника, «Schadensaufnahme ⋯» у машины, заголовок у форм), и
            тогда globals.css делает обёртку поплавком слева. Высота поплавка —
            28 px (кнопка 32 минус -mb-1): ровно строка заголовка text-xl.
            Поплавок без такой строки сдвигал вправо первую же коробку карточки
            (она — свой контекст форматирования и обтекает float целиком):
            провайдер-наблюдатель и роль «только смотреть» видели карточку
            съехавшей (прод, 06.10). Пустая `split-lead` (у зрителя нет «⋯») —
            тоже «строки нет». В DOM кнопка по-прежнему первая — с клавиатуры
            до неё один Tab. */}
        {!wide && (
          <div className="split-back hidden xl:block">
            <DesktopBackBar show={canGoBackFrom(pathname, true)} href={backHref} />
          </div>
        )}
        {!wide && <DesktopRefresh />}
        {/* На широких мониторах содержимое панели не тянется на всю ширину: карточка
            и обзор раздела — не шире ~1300 px и по центру, иначе на 2560 px плитки
            и блоки расползались, а под ними зияла пустота (владелец 04.10). */}
        {wide ? children : <div className="xl:mx-auto xl:w-full xl:max-w-6xl">{children}</div>}
      </div>
    </div>
  );
}
