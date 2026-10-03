"use client";

// Раздел «список + карточка» на ПК (спек 03.10, этап 2): с xl (1280) слева
// колонка списка 420 px, справа — страница раздела. Обе панели прокручиваются
// сами (`main` в таких разделах с xl не прокручивается — app-shell.tsx), поэтому
// поиск, фильтр и позиция колонки переживают переходы между карточками. Ниже
// xl обёртки — обычные блоки без полей: телефон не меняется ни на пиксель.
//
// `list` — параллельный слот `@list`: Next всегда передаёт элемент, а пусто ли
// внутри (нет права, телефон по подсказке сервера), решает сам слот, возвращая
// null. Поэтому колонка схлопывается по `:empty`, а не по пропсу: без права
// карточка занимает всю ширину (решение прогулки 03.10 № 1).
import { usePathname } from "next/navigation";
import { canGoBackFrom, splitSectionOf } from "@/lib/layout/desktop";
import { DesktopBackBar } from "@/components/layout/desktop-back-bar";
import { DesktopRefresh } from "@/components/layout/desktop-refresh";

export function SplitView({ list, children }: { list: React.ReactNode; children: React.ReactNode }) {
  const pathname = usePathname();
  // Широкая страница раздела (/fleet/usage — ведомость по дням, решение № 12):
  // ни колонки, ни своей панели прокрутки — оболочка отдаёт ей всю ширину и
  // прокручивает `main` как обычную страницу; «назад» там ставит оболочка.
  // Дерево при этом ТО ЖЕ (обёртки без классов, aside спрятан): компонент
  // живёт в layout раздела, и если бы колонка размонтировалась, текст поиска
  // и фильтр пропадали бы при «⋯ → Ведомость → Назад» (ревью стыков 04.10, S2).
  const wide = splitSectionOf(pathname) === null;
  return (
    <div className={wide ? "split-view" : "split-view xl:flex xl:min-h-0 xl:flex-1 xl:-mx-6"}>
      {list && (
        // Запас снизу (pb-24): плавающие кнопки чата в углу окна не должны
        // закрывать последнюю строку списка.
        <aside
          className={`split-list desk-scroll hidden ${
            wide ? "" : "xl:flex "
          }xl:w-[420px] shrink-0 flex-col overflow-y-auto border-r border-border px-3 py-4 xl:pb-24 empty:hidden`}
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
            С xl строка обтекается слева (float): первая строка страницы — «⋯» у
            сотрудника, «Schadensaufnahme ⋯» у машины, заголовок у форм — встаёт
            в одну линию с «Назад», а не под пустой полосой (проверка 04.10, M1).
            Высота поплавка — 28 px (кнопка 32 минус -mb-1): ровно строка
            заголовка text-xl, следующий блок float уже не задевает. В DOM
            кнопка по-прежнему первая — с клавиатуры до неё один Tab. */}
        {!wide && (
          <div className="hidden xl:float-left xl:mr-3 xl:-mb-1 xl:block">
            <DesktopBackBar show={canGoBackFrom(pathname, true)} className="xl:mb-0" />
          </div>
        )}
        {!wide && <DesktopRefresh />}
        {children}
      </div>
    </div>
  );
}
