"use client";

// Вкладки шторки KEPgeo: Машины · События · Зоны · Отчёты · Журнал (просьба
// владельца 27.09 — разделы живут в одной шторке над картой, без переходов
// на другие страницы). Кнопки, не ссылки: переключение меняет адрес
// (`pushState`, «назад» работает), карта остаётся на месте.
//
// Доступ ко всем пяти вкладкам — одно право «KEPgeo» (просмотр), как было у
// страниц; что можно менять внутри — решает сама вкладка. Список вкладок
// приходит сверху, чтобы вкладку без права можно было не показывать.
import { useEffect, useRef } from "react";
import { useI18n } from "@/lib/i18n/context";
import { KEPGEO_TAB_LABEL, type KepgeoTab } from "@/lib/telematics/kepgeo-view";

export function KepgeoTabs({
  tabs,
  current,
  onSelect,
  panelId,
}: {
  tabs: readonly KepgeoTab[];
  current: KepgeoTab;
  onSelect: (tab: KepgeoTab) => void;
  /** id прокручиваемого тела шторки — для aria-controls. */
  panelId: string;
}) {
  const { t } = useI18n();
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  // Длинные подписи (de, ro) не влезают в 390 px — выбранная вкладка всегда в кадре.
  // Только по горизонтали и только у ленты: scrollIntoView сдвинул бы и предков.
  useEffect(() => {
    const el = refs.current[current];
    const row = el?.parentElement;
    if (!el || !row) return;
    if (el.offsetLeft < row.scrollLeft) row.scrollLeft = el.offsetLeft - 4;
    else if (el.offsetLeft + el.offsetWidth > row.scrollLeft + row.clientWidth) row.scrollLeft = el.offsetLeft + el.offsetWidth - row.clientWidth + 4;
  }, [current]);

  // Стрелки влево/вправо, Home/End — как у любого tablist.
  const onKeyDown = (e: React.KeyboardEvent) => {
    const i = tabs.indexOf(current);
    let next: number | null = null;
    if (e.key === "ArrowRight") next = (i + 1) % tabs.length;
    else if (e.key === "ArrowLeft") next = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = tabs.length - 1;
    if (next === null) return;
    e.preventDefault();
    onSelect(tabs[next]);
    refs.current[tabs[next]]?.focus();
  };

  return (
    <div
      role="tablist"
      aria-label="KEPgeo"
      onKeyDown={onKeyDown}
      // Лента листается пальцем вбок; вертикальный жест по ней тянет шторку.
      className="relative mx-3 flex gap-1 overflow-x-auto rounded-full bg-foreground/[0.07] p-1 [scrollbar-width:none] [touch-action:pan-x]"
    >
      {tabs.map((tab) => {
        const on = tab === current;
        return (
          <button
            key={tab}
            ref={(el) => {
              refs.current[tab] = el;
            }}
            type="button"
            role="tab"
            id={`kg-tab-${tab}`}
            aria-selected={on}
            aria-controls={panelId}
            tabIndex={on ? 0 : -1}
            onClick={() => onSelect(tab)}
            className={`flex-auto shrink-0 whitespace-nowrap rounded-full px-2.5 py-1.5 text-[13px] transition-colors ${
              on ? "bg-card font-semibold text-foreground shadow-sm" : "text-muted-foreground"
            }`}
          >
            {t(KEPGEO_TAB_LABEL[tab])}
          </button>
        );
      })}
    </div>
  );
}
