"use client";

// Месячный лист курьеров: то, что в нём живое. Таблицу рисует сервер
// (`CourierMonthSheet`), а нажатие на клетку открывает форму назначения прямо поверх
// листа — без перехода в «День» (решение владельца 11.10: после каждой клетки
// возвращаться в месяц стоило многих кнопок). Здесь только состояние «чья клетка
// открыта» и плашка после отпуска; сама форма — та же, что у «Дня» (`CourierSheet`),
// и то, что с днём можно сделать, решает то же правило (`courierRowAction`).
//
// Сохранение и «убрать» закрывают лист и перечитывают экран (`router.refresh`) —
// адрес не меняется, прокрутка таблицы остаётся на месте.
//
// Отсюда наружу — только компоненты и типы: серверная таблица импортирует этот модуль, а
// любой его экспорт для неё — клиентская ссылка (сторож `qa/tourenplanung-client-boundary.test.ts`).
import { createContext, useCallback, useContext, useMemo, useState } from "react";
import { courierRowAction } from "@/lib/tourenplanung/courier";
import { monthCellKey, type CourierDayRow } from "@/lib/tourenplanung/courier-rows";
import { calendarWeek, mondayOf } from "@/lib/tourenplanung/week";
import { CourierRemoveSheet, CourierSheet, LeaveNoticeBar, type CourierTour, type LeaveNotice } from "./courier-sheet";

/** Всё, что нужно форме дня курьера в месячном листе: то же, что получает «День». */
export interface CourierMonthForm {
  /** Дни курьеров за месяц (`courierDayRows`): платформенному аккаунту — уже без заметок и вписанных мест. */
  rows: CourierDayRow[];
  tours: CourierTour[];
  /** Дни месяца, которых нет в колонках «Туров»: воскресенья, при пятидневке и субботы. */
  offTourDates: string[];
  /** Остальные локации фирмы, подсказки мест и остаток отпуска — только правящему; иначе пусто. */
  locations: { id: string; name: string }[];
  suggestions: string[];
  vacationLeft: Record<string, number | null>;
  canEdit: boolean;
  subscriptionReadOnly: boolean;
  moduleLabel: string;
}

const OpenCell = createContext<(key: string) => void>(() => {});

/**
 * Клетка, с днём которой есть что делать. Имя события в журнале активности постоянное:
 * подпись для чтения с экрана несёт имя курьера, а журнал читает платформенный кабинет.
 */
export function MonthCellButton({ cellKey, label, className, children }: {
  cellKey: string; label: string; className: string; children: React.ReactNode;
}) {
  const open = useContext(OpenCell);
  return (
    <button type="button" data-track="courier-month:cell" aria-label={label} onClick={() => open(cellKey)} className={className}>
      {children}
    </button>
  );
}

export function CourierMonthHost({ month, today, locale, providerBlocked, form, children }: {
  /** YYYY-MM: дни вне месяца в чипы формы не попадают — их строк на экране нет. */
  month: string;
  today: string;
  locale: string;
  providerBlocked: boolean;
  form: CourierMonthForm;
  children: React.ReactNode;
}) {
  // Чья клетка открыта. Строка берётся из свежих данных: после router.refresh она уже новая.
  const [target, setTarget] = useState<string | null>(null);
  // Плашка «✓ … · Отменить» живёт здесь: лист к этому времени уже закрыт, а обновление экрана её не снимает.
  const [notice, setNotice] = useState<LeaveNotice | null>(null);
  const open = useCallback((key: string) => setTarget(key), []);
  const close = useCallback(() => setTarget(null), []);
  const byKey = useMemo(() => new Map(form.rows.map((r) => [monthCellKey(r.employee_id, r.date), r])), [form.rows]);

  const row = target ? (byKey.get(target) ?? null) : null;
  const action = row ? courierRowAction(row) : "none";
  // Без заметок править нельзя (как на «Дне»): платформенному аккаунту — только чтение.
  const editable = form.canEdit && !providerBlocked;
  const dayHref = row ? `/tourenplanung?view=day&date=${row.date}` : undefined;
  // Неделя нажатого дня, но только дни показанного месяца.
  const weekDates = row ? calendarWeek(mondayOf(row.date)).filter((d) => d.slice(0, 7) === month) : [];

  return (
    <OpenCell.Provider value={open}>
      <div className="space-y-2">
        {notice && <LeaveNoticeBar notice={notice} onClose={() => setNotice(null)} />}
        {children}
      </div>
      {row && action === "form" && (
        <CourierSheet
          // Другая клетка — другая форма: выбранные дни и вид не переезжают.
          key={target}
          row={row}
          week={form.rows.filter((r) => r.employee_id === row.employee_id)}
          weekDates={weekDates}
          offTourDates={form.offTourDates}
          today={today}
          tours={form.tours}
          locations={form.locations}
          suggestions={form.suggestions}
          vacationLeft={form.vacationLeft[row.employee_id]}
          locale={locale}
          canEdit={editable}
          subscriptionReadOnly={form.subscriptionReadOnly}
          moduleLabel={form.moduleLabel}
          providerBlocked={providerBlocked}
          dayHref={dayHref}
          onClose={close}
          onNotice={setNotice}
        />
      )}
      {row && action === "remove" && (
        <CourierRemoveSheet
          key={target}
          row={row}
          locale={locale}
          canEdit={editable}
          subscriptionReadOnly={form.subscriptionReadOnly}
          moduleLabel={form.moduleLabel}
          providerBlocked={providerBlocked}
          dayHref={dayHref}
          onClose={close}
        />
      )}
    </OpenCell.Provider>
  );
}
