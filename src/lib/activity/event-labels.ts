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
/**
 * Имя действия «выгрузка отчёта» — одно на оба входа: общий вход выгрузок модулей
 * (reports/export-db-server.ts) и маршрут досье машины (reports/vehicle/export-server.ts,
 * через deps.track). Константа, а не две строки: сторож видит оба вызова (IS4).
 */
export const REPORT_EXPORTED_ACTION = "reportExported";

/** Константы имён действий, которые сторож event-labels.test.ts умеет подставить. */
export const ACTION_NAME_CONSTANTS: Record<string, string> = { REPORT_EXPORTED_ACTION };

/**
 * Действия, которых в коде больше нет, а события в журнале активности остались (история не
 * стирается). Подпись у них есть, вызова `trackAction` — нет, и это правильно: сторож
 * (event-labels.test.ts) пропускает только имена из этого списка и следит, чтобы ни одно из
 * них не вернулось в код незаметно.
 *   • addFuelEntry / deleteFuelEntry — старый ручной месячный учёт топлива;
 *   • recomputeFuelTransactions — кнопка «Пересчитать» в «Заправках» (её заменил «Повторить»,
 *     который пишет `recomputeFuelAudit`).
 */
export const RETIRED_ACTION_NAMES: readonly string[] = ["addFuelEntry", "deleteFuelEntry", "recomputeFuelTransactions"];

export const ACTION_LABEL_KEYS: Record<string, string> = {
  // Digitaler Fahrzeugschein (283).
  markDfzQrIssued: "actMarkDfzQrIssued",
  markDfzActivated: "actMarkDfzActivated",
  markDfzQrDiscarded: "actMarkDfzQrDiscarded",
  markDfzInvalidated: "actMarkDfzInvalidated",
  updateDfzHolderNote: "actUpdateDfzHolderNote",
  markDfzHolderPhoneChanged: "actMarkDfzHolderPhoneChanged",
  issueDfzCopy: "actIssueDfzCopy",
  confirmDfzCopy: "actConfirmDfzCopy",
  revokeDfzCopy: "actRevokeDfzCopy",
  waiveDfzCopy: "actWaiveDfzCopy",
  markDfzLinkResent: "actMarkDfzLinkResent",
  voidDfzEvent: "actVoidDfzEvent",
  activateDfzMany: "actActivateDfzMany",
  markDfzQrIssuedMany: "actMarkDfzQrIssuedMany",
  markDfzActivatedMany: "actMarkDfzActivatedMany",
  addCardHandover: "actAddCardHandover",
  addCard: "actAddCard",
  updateCard: "actUpdateCard",
  setCardStatus: "actSetCardStatus",
  replaceFuelCard: "actReplaceFuelCard",
  addEmployeeDocument: "actAddEmployeeDocument",
  setOnboardingItem: "actSetOnboardingItem",
  importAll: "actImportAll",
  createEmployee: "actCreateEmployee",
  archiveEmployee: "actArchiveEmployee",
  cancelScheduledDismissal: "actCancelDismissal",
  createVehicle: "actCreateVehicle",
  archiveVehicle: "actArchiveVehicle",
  setVehicleStatus: "actSetVehicleStatus",
  recordOdometer: "actRecordOdometer",
  // Исправление пробега акта передачи (221): верная точка + аннулирование точки акта.
  correctHandoverOdometer: "actCorrectHandoverOdometer",
  // Аудит топлива, фазы 2–3: обход одометра и разбор находок. Сторож двусторонний —
  // подпись без вызова он тоже не пропустит, поэтому здесь ровно пять живых действий.
  voidOdometerEntry: "actVoidOdometerEntry",
  setFuelFindingStatus: "actSetFuelFindingStatus",
  saveFuelAuditSettings: "actSaveFuelAuditSettings",
  recomputeFuelAudit: "actRecomputeFuelAudit",
  // Ремонты в три этапа (248): каждое действие из actions/repairs.ts пишется в журнал —
  // сторож двусторонний, поэтому список здесь совпадает с вызовами trackAction там.
  createRepair: "actCreateRepair",
  recordDoneWork: "actRecordDoneWork",
  setRepairStage: "actSetRepairStage",
  updateRepair: "actUpdateRepair",
  cancelRepair: "actCancelRepair",
  restoreRepair: "actRestoreRepair",
  deleteRepair: "actDeleteRepair",
  addStockPart: "actAddStockPart",
  addOneOffPart: "actAddOneOffPart",
  removeRepairPart: "actRemoveRepairPart",
  setPartPrice: "actSetPartPrice",
  addInspection: "actAddInspection",
  createTourForEmployee: "actCreateTour",
  updateTour: "actUpdateTour",
  saveFlexNorm: "actSaveFlexNorm",
  setEmployeeFlex: "actSetEmployeeFlex",
  saveServicePlanItem: "actSaveServicePlanItem",
  [REPORT_EXPORTED_ACTION]: "actReportExported",
  // Аудит топлива (151): выписка, цены, счёт, станции и правки заправок.
  importFuelStatement: "actImportFuelStatement",
  deleteFuelStatement: "actDeleteFuelStatement",
  recomputeFuelTransactions: "actRecomputeFuelTransactions",
  // Старый месячный учёт топлива (убран в аудите по месяцам). Действий больше нет, но их
  // события лежат в журнале активности — он append-only, и без подписи старая строка
  // показалась бы владельцу сырым кодом. См. RETIRED_ACTION_NAMES.
  addFuelEntry: "actAddFuelEntry",
  deleteFuelEntry: "actDeleteFuelEntry",
  saveFuelPrice: "actSaveFuelPrice",
  deleteFuelPrice: "actDeleteFuelPrice",
  renameFuelStation: "actRenameFuelStation",
  assignFuelFindingVehicle: "actAssignFuelFindingVehicle",
  undoFuelFindingVehicle: "actUndoFuelFindingVehicle",
  reassignFuelFindingVehicle: "actReassignFuelFindingVehicle",
  voidFuelMonthOdometer: "actVoidFuelMonthOdometer",
  closeFuelMonth: "actCloseFuelMonth",
  collectFuelMonthSummary: "actCollectFuelMonthSummary",
  resendFuelMonthSummaryMail: "actResendFuelMonthSummaryMail",
  reopenFuelMonth: "actReopenFuelMonth",
  excludeFuelVehicles: "actExcludeFuelVehicles",
  includeFuelVehicle: "actIncludeFuelVehicle",
  acceptFuelHalf: "actAcceptFuelHalf",
  unacceptFuelHalf: "actUnacceptFuelHalf",
  addFuelMonthOdometer: "actAddFuelMonthOdometer",
  saveFuelInvoice: "actSaveFuelInvoice",
  clearFuelInvoice: "actClearFuelInvoice",
  // Счёт Hoyer (168) — отдельно от выписки: у владельца в статистике должно быть
  // видно, документ загрузили или портальный экспорт.
  importFuelInvoice: "actImportFuelInvoice",
  deleteFuelInvoice: "actDeleteFuelInvoice",
  overrideFuelVehicle: "actOverrideFuelVehicle",
  voidFuelTransaction: "actVoidFuelTransaction",
  // Штрафы (162). Сторож двусторонний — подпись без вызова он тоже не пропустит,
  // поэтому здесь ровно десять живых действий из src/lib/actions/fines.ts.
  createFine: "actCreateFine",
  updateFine: "actUpdateFine",
  setFineDriver: "actSetFineDriver",
  setFineStatusDate: "actSetFineStatusDate",
  setFineCharge: "actSetFineCharge",
  setFineHistory: "actSetFineHistory",
  voidFine: "actVoidFine",
  // Обратный путь у пометки: ошиблись, пометив ошибочным, — возвращаем в работу.
  unvoidFine: "actUnvoidFine",
  deleteFine: "actDeleteFine",
  addFineFile: "actAddFineFile",
  deleteFineFile: "actDeleteFineFile",
  // ДТП (164). Поблочные правки карточки пишутся ОДНИМ именем `updateAccident`:
  // человеку на экране владельца важно «правил ДТП», а не «правил блок места»,
  // а сторож требует, чтобы каждое имя было описано словами.
  createAccident: "actCreateAccident",
  updateAccident: "actUpdateAccident",
  setAccidentDriver: "actSetAccidentDriver",
  signAccident: "actSignAccident",
  linkDamageAct: "actLinkDamageAct",
  unlinkDamageAct: "actUnlinkDamageAct",
  // Второй способ закрыть обязательный шаг «Повреждения»: своих повреждений нет.
  setNoOwnDamage: "actSetNoOwnDamage",
  setAccidentInsurance: "actSetAccidentInsurance",
  setAccidentDates: "actSetAccidentDates",
  voidAccident: "actVoidAccident",
  unvoidAccident: "actUnvoidAccident",
  // Сборка Europäischer Unfallbericht: отдельным именем, а не `updateAccident`,
  // — документ уходит страховой, и «кто собрал бланк» спрашивают отдельно.
  buildUnfallbericht: "actBuildUnfallbericht",
  // Фото ДТП (185) — обязательный шаг; в журнал только факт, без снимка.
  addAccidentPhoto: "actAddAccidentPhoto",
  setAccidentPhotoKind: "actSetAccidentPhotoKind",
  deleteAccidentPhoto: "actDeleteAccidentPhoto",
  // «Фото нет» с причиной — второй способ закрыть шаг «Фото»; постановка и
  // снятие одним именем, как у «своих повреждений нет». Причину не пишем.
  setAccidentNoPhotos: "actSetAccidentNoPhotos",
  // Библиотека материалов инструктажей (166). В журнал идёт только ФАКТ: тема,
  // язык и тем более сотрудник сюда не попадают — это общий бланк, а не
  // документ фирмы. «Взял образец» отдельной строкой больше нет: копию делает
  // создание ведомости, и оно уже записано в журнал аудита.
  downloadBriefingTemplate: "actDownloadBriefingTemplate",
  // Сторож зависшей загрузки (10.10) — их пишет браузер, не trackAction (см. CLIENT_ACTIONS).
  navStuck: "actNavStuck",
  navRecovered: "actNavRecovered",
};

/**
 * Действия, которые пишет сам браузер прямо в /api/track, минуя trackAction:
 * сторож зависшей загрузки (components/layout/loading-watchdog.tsx). Сторож
 * event-labels.test.ts сверяет, что каждое имя действительно отправляется там.
 */
export const CLIENT_ACTIONS = ["navStuck", "navRecovered"] as const;
export type ClientAction = (typeof CLIENT_ACTIONS)[number];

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
