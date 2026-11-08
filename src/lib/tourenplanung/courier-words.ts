// src/lib/tourenplanung/courier-words.ts — состояние курьера словами, на языке экрана.
//
// Одна функция на «День», форму назначения и список заметок месячного листа: три
// копии уже расходились («тур 07, 09» против «тур 07 + 09», «едет с X, тур » без
// номера). Чистая: переводчики приходят аргументами — серверная страница даёт
// `t`/`tFormat` с локалью, клиентский хук — свои `t`/`tf`. Немецкие слова файла
// наружу — отдельно, `whereDe` (courier-month-file.ts): там больничный не называют.
import type { CourierState } from "./courier";

type Translate = (key: string) => string;
type TranslateWith = (key: string, params: Record<string, string | number>) => string;

/** «07 + 09»: несколько туров в день пишутся через плюс (спек § 3.2). */
const numbers = (tours: { tour_number: string }[]) => tours.map((x) => x.tour_number).join(" + ");

/**
 * Что курьер делает в этот день. Отсутствие — только причина («отпуск»); срок
 * («· до 15.10») дописывает тот, кому он нужен. «Не распределён» и «вне фирмы»
 * — пусто: знак для них у каждого экрана свой.
 */
export function courierStateWords(s: CourierState, t: Translate, tf: TranslateWith): string {
  switch (s.kind) {
    case "absent":
      return t(
        s.absence.reason === "vacation" ? "tpAbsVacation" : s.absence.reason === "unpaid" ? "tpAbsUnpaid" : s.absence.reason === "parental" ? "tpAbsParental" : s.absence.reason === "sick" ? "tpAbsSick" : "tpAbsOther",
      );
    case "drives":
      return tf("cdDrives", { n: numbers(s.tours) });
    // Тура у водителя в этот день может не оказаться — тогда только «едет с …», без «тур —».
    case "rides_with":
      return s.tours.length ? tf("cdRidesWith", { name: s.driver_name, n: numbers(s.tours) }) : tf("tpInternWith", { name: s.driver_name });
    case "tour_help":
      return tf("cdHelps", { n: s.tour_number });
    case "own_depot":
      return t("cdOwnDepot");
    case "other_place":
      return s.label;
    case "frei":
      return t("cdFrei");
    case "unassigned":
    case "outside":
      return "";
  }
}
