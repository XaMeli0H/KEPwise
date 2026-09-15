// Имена событий → то, что человек понимает. ЧИСТАЯ логика, ключи i18n наружу.
//
// В журнал события попадают тремя разными способами, и по имени это видно:
//   • `action` — имя функции сервера: `addCardHandover`, `recordOdometer`.
//     Список конечный, его и описываем словами.
//   • `click` с именем `link:/fleet` — переход по ссылке. Имя ссылки не берём
//     никогда (в списках это фамилии и госномера), только путь — значит
//     показываем название раздела.
//   • `click` с текстом — надпись на кнопке, снятая с экрана сотрудника, то
//     есть НА ЕГО ЯЗЫКЕ: в одном списке окажутся «Zurück», «Finalizează
//     predarea» и «Назад». Перевести это нечем, поэтому честно помечаем, что
//     это надпись из чужого интерфейса.
import { pathLabelKey } from "@/lib/activity/aggregate";

/**
 * Действия, которые пишет `trackAction`. Ключ — имя функции, значение — ключ
 * словаря с описанием «что человек сделал».
 *
 * Сторож `event-labels.test.ts` сверяет этот список с вызовами `trackAction`
 * в коде: появилось новое действие без описания — тесты падают. Иначе на
 * экране владельца копится латиница вроде `replaceFuelCard`, и статистику
 * перестают читать.
 */
export const ACTION_LABEL_KEYS: Record<string, string> = {
  addCardHandover: "actAddCardHandover",
  addCard: "actAddCard",
  replaceFuelCard: "actReplaceFuelCard",
  addEmployeeDocument: "actAddEmployeeDocument",
  setOnboardingItem: "actSetOnboardingItem",
  importAll: "actImportAll",
  createEmployee: "actCreateEmployee",
  archiveEmployee: "actArchiveEmployee",
  createVehicle: "actCreateVehicle",
  archiveVehicle: "actArchiveVehicle",
  setVehicleStatus: "actSetVehicleStatus",
  recordOdometer: "actRecordOdometer",
  addFuelEntry: "actAddFuelEntry",
  saveRepair: "actSaveRepair",
  completeRepair: "actCompleteRepair",
  addInspection: "actAddInspection",
  createTourForEmployee: "actCreateTour",
  saveServicePlanItem: "actSaveServicePlanItem",
  reportExported: "actReportExported",
};

export type EventLabel =
  /** Известное действие: описание словами, под ним имя в коде. */
  | { form: "action"; labelKey: string; code: string }
  /** Действие, которого нет в словаре (старое событие из истории). */
  | { form: "unknownAction"; code: string }
  /** Переход по ссылке: название раздела и путь. */
  | { form: "section"; sectionKey: string | null; path: string }
  /** Надпись на кнопке — на языке того сотрудника. */
  | { form: "button"; text: string };

/** Как показать строку журнала. */
export function describeEvent(kind: "click" | "action", name: string): EventLabel {
  if (kind === "action") {
    const labelKey = ACTION_LABEL_KEYS[name];
    return labelKey ? { form: "action", labelKey, code: name } : { form: "unknownAction", code: name };
  }
  if (name.startsWith("link:")) {
    const path = name.slice(5);
    return { form: "section", sectionKey: pathLabelKey(path), path };
  }
  return { form: "button", text: name };
}
