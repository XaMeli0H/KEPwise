// src/lib/tourenplanung/courier-rows.ts — дни курьеров в том виде, в каком они уходят в браузер.
//
// Чистая логика без I/O (спек 2026-10-11-flex-courier-day-plan, § 3.6, § 4).
// Страница «Дня» считает дни на сервере (`courierDays`) и отдаёт экрану только
// то, что нужно списку и форме. Здесь же — вычистка заметок для платформенного
// аккаунта: она обязана случиться на сервере, а не прятаться в браузере.
import type { CourierDay } from "./courier";
import type { CourierDayEntry } from "@/types/database";

/** Запись дня для экрана: без идентификаторов строки и авторов. */
export type CourierEntryLite = Pick<CourierDayEntry, "kind" | "tour_id" | "place_org_id" | "label" | "note">;
/** День курьера для экрана: тот же `CourierDay`, запись урезана. */
export type CourierDayRow = Omit<CourierDay, "entry"> & { entry: CourierEntryLite | null };

/**
 * Дни курьеров для экрана «День». `hideNotes` — платформенный аккаунт: заметок
 * нет вовсе, ни текста, ни самой записи «только заметка». Больничные от него
 * скрыты, и «krank bis Fr» под обычным с виду днём выдала бы то, что скрыто.
 */
export function courierDayRows(days: CourierDay[], orgId: string, hideNotes: boolean): CourierDayRow[] {
  return days.map((d) => {
    const e = d.entry;
    return {
      employee_id: d.employee_id,
      name: d.name,
      date: d.date,
      is_flex: d.is_flex,
      state: d.state,
      shadowed: d.shadowed,
      note: hideNotes ? "" : d.note,
      entry:
        !e || (hideNotes && e.kind === "note")
          ? null
          : {
              // «Своё депо» прежней локации после перевода — уже чужое место (то же правило, что у состояния дня).
              kind: e.kind === "own_depot" && e.place_org_id !== orgId ? "other_place" : e.kind,
              tour_id: e.tour_id,
              place_org_id: e.place_org_id,
              label: e.label,
              note: hideNotes ? "" : e.note,
            },
    };
  });
}
