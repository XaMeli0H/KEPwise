"use client";

// Общий слой множественного выбора для списков машин и сотрудников (23.09).
//
// Зачем отдельный файл: оба списка (`fleet-search-list`, `employee-search-list`)
// устроены одинаково — карточки рисует сервер, клиент только фильтрует. Значит и
// галочки, и нижняя панель, и потолок выбора должны жить в одном месте, иначе
// через месяц они разойдутся.
//
// Два решения, которые легко потерять при правке:
//   * ВЫБОР ПЕРЕЖИВАЕТ СМЕНУ ФИЛЬТРА. Чипы стадий на `/fleet` и фильтр статуса на
//     `/employees` — это ссылки, то есть навигация: компонент перемонтируется, и
//     двенадцать отмеченных галочек исчезли бы без предупреждения. Держим выбор в
//     sessionStorage по виду списка.
//   * АППАРАТНАЯ «НАЗАД» ВЫХОДИТ ИЗ РЕЖИМА, а не со страницы. В режиме выбора
//     человек ждёт именно этого; уход со страницы стоил бы ему всех галочек.
//     Пишем в историю запись с тем же адресом — навигации не происходит.
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { BULK_LIST_PATH, BULK_MOVE_MAX, type BulkKind } from "@/lib/locations/bulk";

export { BULK_MOVE_MAX };
export type { BulkKind };

// Ключ хранилища — на фирму/локацию (`scope` = id активной организации), как у
// фильтра колонки: смена места в другой вкладке или в этой не должна тащить за
// собой галочки чужой локации — их владелец в новом списке не видит, а панель
// «Переместить» отправила бы их на сервер (U-1, 04.10). Без scope — прежний ключ.
const storageKey = (kind: BulkKind, scope?: string) => (scope ? `kepwise-bulk-${kind}:${scope}` : `kepwise-bulk-${kind}`);
const CHANGED = "kepwise-bulk-changed";

/**
 * Выбор живёт в sessionStorage, а компонент на него ПОДПИСАН.
 *
 * Почему не состоянием с восстановлением в эффекте: правка состояния прямо в
 * эффекте вызывает каскад перерисовок (и линтер это запрещает), а главное —
 * список из трёхсот карточек перерисовывался бы на каждую галочку. Подписка
 * через `useSyncExternalStore` даёт ровно одно значение-строку, которое меняется
 * только при настоящем изменении выбора.
 *
 * Наличие ключа = режим выбора включён (даже когда не отмечено ничего). Так
 * «включил режим, снял все галочки» не выбрасывает человека из режима.
 */
function readRaw(kind: BulkKind, scope?: string): string {
  try {
    return sessionStorage.getItem(storageKey(kind, scope)) ?? "";
  } catch {
    // Приватное окно или запрет хранилища: режим просто не переживёт навигацию.
    return "";
  }
}

function writeRaw(kind: BulkKind, value: string | null, scope?: string) {
  try {
    if (value === null) sessionStorage.removeItem(storageKey(kind, scope));
    else sessionStorage.setItem(storageKey(kind, scope), value);
  } catch {
    // См. выше: без хранилища работаем, но выбор не переживает переход.
  }
  window.dispatchEvent(new Event(CHANGED));
}

function subscribe(cb: () => void) {
  window.addEventListener(CHANGED, cb);
  // Вкладка рядом тоже могла менять выбор — редкость, но подписка бесплатна.
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(CHANGED, cb);
    window.removeEventListener("storage", cb);
  };
}

function parseIds(raw: string): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Включить режим выбора снаружи — из панели перевода одного объекта (23.09).
 * Человек нажал «⋯ → Переместить в…», увидел «Выбрать несколько» и ушёл в
 * список: тот, с чьей карточки он пришёл, уже отмечен — иначе пришлось бы
 * искать его в списке заново.
 *
 * Уже отмеченное НЕ затирается (U-3, 04.10): человек набрал галочки в списке,
 * открыл карточку, нажал «Выбрать несколько» — его набор остаётся, новый id
 * добавляется к нему (без дублей, до потолка).
 */
export function startBulkSelection(kind: BulkKind, ids: string[] = [], scope?: string) {
  const merged = [...new Set([...parseIds(readRaw(kind, scope)), ...ids])];
  writeRaw(kind, JSON.stringify(merged.slice(0, BULK_MOVE_MAX)), scope);
}

export function useBulkSelection(kind: BulkKind, scope?: string) {
  const raw = useSyncExternalStore(
    subscribe,
    () => readRaw(kind, scope),
    () => "", // на сервере выбора нет: режим включается только в браузере
  );
  const active = raw !== "";
  const ids = useMemo(() => parseIds(raw), [raw]);

  const toggle = useCallback(
    (id: string) => {
      const next = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
      // Потолок держим на входе: набрать 80 галочек и узнать об этом на
      // подтверждении — потерянная работа.
      if (next.length > BULK_MOVE_MAX) return;
      writeRaw(kind, JSON.stringify(next), scope);
    },
    [ids, kind, scope],
  );

  const enter = useCallback(() => writeRaw(kind, "[]", scope), [kind, scope]);
  const exit = useCallback(() => writeRaw(kind, null, scope), [kind, scope]);

  // «Назад» в режиме выбора снимает режим, а не уводит со страницы.
  // Запись в историю одна на режим: на ПК список страницы (xl:hidden) и
  // колонка держат по экземпляру хука, и без проверки «назад» пришлось бы
  // нажимать дважды.
  //
  // Запись делаем ТОЛЬКО на корне раздела. На ПК колонка стоит и на карточке:
  // «Выбрать несколько» из шторки перевода включает режим (sessionStorage) и
  // тут же зовёт router.replace("/employees"); пока Next ждёт ответ сервера,
  // этот эффект успевал сделать pushState с адресом карточки, а Next любой
  // чужой pushState считает навигацией (ACTION_RESTORE) и ОТБРАСЫВАЕТ
  // незавершённый replace — адрес оставался на карточке, шторка не закрывалась
  // (проверка 04.10, D1). На телефоне хук монтируется уже в списке, то есть
  // после навигации, — там и раньше было так.
  //
  // И слушатель «назад» — тоже только на корне (I-3, 04.10): колонка держит хук и
  // на карточке, и «назад» браузера С КАРТОЧКИ (обычный уход к списку) иначе
  // стирал бы набранные галочки.
  const pathname = usePathname();
  const onListRoot = pathname === BULK_LIST_PATH[kind];
  useEffect(() => {
    if (!active || !onListRoot) return;
    const onPop = () => writeRaw(kind, null, scope);
    if (!(window.history.state as { kwBulk?: boolean } | null)?.kwBulk) {
      window.history.pushState({ kwBulk: true }, "", window.location.href);
    }
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [active, kind, onListRoot, scope]);

  return { active, ids, toggle, enter, exit, atLimit: ids.length >= BULK_MOVE_MAX };
}

/**
 * Карточка в режиме выбора: тап отмечает, а не открывает. Сама карточка —
 * серверная ссылка, поэтому гасим её события, а не подменяем разметку.
 */
export function SelectableCard({
  selected,
  disabled,
  onToggle,
  children,
}: {
  selected: boolean;
  /** Потолок набран, и эта карточка не отмечена: отметить нельзя. */
  disabled: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      className={`relative rounded-2xl ${selected ? "ring-2 ring-accent" : ""} ${disabled ? "opacity-40" : ""}`}
      onClickCapture={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!disabled) onToggle();
      }}
    >
      <span
        aria-hidden
        className={`absolute left-2 top-2 z-10 flex size-6 items-center justify-center rounded-full border text-xs ${
          selected ? "border-accent bg-accent text-accent-foreground" : "border-border bg-card text-transparent"
        }`}
      >
        ✓
      </span>
      {/* Внутренняя ссылка не должна ловить фокус клавиатурой в режиме выбора. */}
      <div className="pointer-events-none">{children}</div>
    </div>
  );
}
