// Единая маскировка ошибок server actions для UI.
//
// `t()` при неизвестном ключе возвращает сам ключ. Раньше экшены умели вернуть
// сырой `error.message` Postgres/GoTrue, и он показывался пользователю как есть
// («duplicate key value violates unique constraint …») на любой локали.
// Здесь единый белый список: известный ключ переводим, всё остальное — generic
// "error", а сырой текст уходит в консоль, чтобы не потеряться при отладке.
export const KNOWN_ACTION_ERRORS = new Set([
  "notFound",
  "alreadyLinked",
  // Доступ архивному сотруднику не выдаётся (17.10): сначала вернуть карточку.
  "errEmployeeArchived",
  "accountEmailRequired",
  "emailExists",
  "errAlreadyInCompany",
  "depotAtLeastOne",
  "errUserBelongsElsewhere",
  "subscription_read_only",
  "emailInvalid",
  "serviceKeyMissing",
  "inviteRateLimited",
  "emailSendFailed",
  "forbidden",
  "errSameLocation",
  "errOtherCompany",
  "ownerEmailRequired",
  "ownerLinkFailed",
  // Отказы прав в «Команде и правах» (149): формы приглашения и повторного
  // письма разбирают результат через этот список, без них был бы «Ошибка».
  "errGrantTooMuch",
  "errGrantAiOff",
  "errTeamGrantAdminOnly",
  "errAccountAdminOnly",
  "errOwnAccess",
  // Удаление аккаунта (deleteMember): не админ — свой отказ, а не «Ошибка»;
  // членство снято, а GoTrue отказал удалить сам аккаунт — полусделанное
  // называем прямо, иначе экран врал бы «Ошибка» при уже снятом доступе.
  "errDeleteAccountAdminOnly",
  "errAccountDeleteHalfDone",
  // Вход снят, а учётная запись осталась ради журналов (restrict, 200) — не сбой.
  "errAccountKeptForRecords",
  // Стирание по ст. 17 уволенного с открытым входом: закрыть вход не вышло — сначала руками.
  "errEraseCloseAccessFirst",
  "errOwnerProtected",
  "errAdminProtected",
  // Срок огнетушителя в обходе (211): не месяц или опечатка дальше трёх лет.
  "errFxDueInvalid",
  "errFxDueTooFar",
  "errMemberOtherLocation",
  "errNoRightsHere",
  // Задача по машине (271): второй ответственный нажал «Готово» после первого —
  // подпись «выполнил» остаётся за первым; «Открыть снова» у уже открытой.
  "taskAlreadyDone",
  "taskAlreadyOpen",
  // Ответственные (271): тот же человек во второй слот; место заняли/заменили
  // между открытием экрана и выбором (другой админ, двойной тап).
  "respSameMemberTwice",
  "respSlotTaken",
  // «Добавить из фирмы …»: связку разорвали или человек ушёл из той фирмы (Task 10).
  "lnkErr_candidate_gone",
  // Удаление депо, по картам или машинам которого есть заправки фирмы (230): база
  // отказывает `depot_has_fuel`, экран называет, что сделать сначала.
  "errDepotHasFuel",
  // То же для учёта рабочего времени депо (232, `depot_has_worktime`).
  "errDepotHasWorktime",
  // И для инвентаря депо (240, `depot_has_inventory`): живые вещи — перенести;
  // протоколы, списанные вещи и файлы — хранят 10 лет, удалить нельзя.
  "errDepotHasInventory",
  "errDepotHasInventoryRecords",
  // И для ремонтов депо со списаниями со склада мастерской (249, `depot_has_repairs`):
  // сначала перенести машины в другую локацию.
  "errDepotHasRepairs",
  // Журнал выгрузки не записан — файл не отдан (fail-closed, спек досье § 9).
  "errReportAuditFailed",
  // Schwerbehinderung (215) не прочиталась: выгрузка DSGVO не отдаётся без неё
  // молча — пустое значение выглядело бы как «не указано».
  "errHealthReadFailed",
  // Годы отпуска (214) не прочитались — та же логика: выгрузка без переноса
  // и якоря выглядела бы полной.
  "errVacationYearsReadFailed",
  // Выгрузка досье машины (/api/reports/vehicle-dossier): клиент получает { error: код }.
  "rptErrParams",
  "rptErrBuild",
  "rptErrStorage",
  "rptErrNoRight",
  // Personalfragebogen (/qa 01.10): отказ прав называет право «Personal» в
  // локации сотрудника, а не «Berichte»; стёртому по ст. 17 листа нет.
  "pfbErrNoRight",
  "pfbErrErased",
  // Загрузка редакции материала инструктажа (/api/platform/briefing-templates, 166).
  "briefTplErrTopic",
  "briefTplErrFile",
  "briefTplErrTooBig",
  "briefTplErrSave",
  "briefTplErrExists",
  "briefTplErrLocale",
  // Библиотека материалов инструктажей (166): редакции нет в реестре, образец не
  // от той темы (выбор пережил смену темы в форме) либо копия в хранилище фирмы
  // не записалась.
  "errTemplateMissing",
  "errTemplateMismatch",
  "errUploadFailed",
  // История водителей не записалась (syncVehicleAssignment): закрытие или вставка отказали.
  "errVehicleHistory",
  // Публичное демо (212): опасное закрыто, демо ещё не собрано, пересборка из кабинета упала.
  "errDemoRestricted",
  "errDemoNotReady",
  "errDemoResetFailed",
  // Отметка дня на листе «Использование машин» (217): дальше месяца вперёд — опечатка.
  "errUsageDayTooFar",
  // Наклейки на ленту P-touch (/api/inventory/labels): профиль принтера удалён,
  // изменён после превью либо больше не годится — ответ { error: код } несёт причину.
  "invLblProfileGone",
  "invLblProfileChanged",
  "invLblProfileUnsupported",
  // Профили принтеров (createLabelProfile и др.): ошибки ввода и занятое название.
  "invLblErrName",
  "invLblErrNameTaken",
  "invLblErrModel",
  "invLblErrTape",
  "invLblErrTapeNoQr",
  // «Все локации» (07.10): общий режим — только чтение; правка — в одной локации.
  "allLocPickToEdit",
  // Ремонты Веркштата (248): отказы функций repair_* — каждый со своей причиной.
  "repairErrNoAccess",
  "repairErrVehicleArchived",
  "repairErrOdometerBelow",
  "repairErrWrongStage",
  "repairErrReasonRequired",
  "repairErrInvalidPayload",
  "repairErrNotEmpty",
  "repairErrNotAuthor",
  "repairErrCrossCompany",
  "repairErrPartRemoved",
  "repairErrPriceKnown",
  "repairErrRecordedNoStepBack",
  // Свободный расход со склада без причины.
  "wsErrReasonRequired",
  // Закупки (252): поставщик, архивная позиция, отмена ошибочного прихода.
  "wsErrSupplierLong",
  "wsErrItemArchived",
  "wsErrReversalInvalid",
  "wsErrAlreadyReversed",
  // Штуки и комплекты — только целым числом (сервер проверяет то же, что форма).
  "repairQtyWhole",
  "repairErrHasStockHistory",
  "repairErrDoneClosed",
  "repairErrInternal",
  "repairErrStatusHeld",
  // Аудит топлива по месяцам (11.10): действия месяца и решения у находки возвращают
  // эти коды в `error` — без списка формы, читающие результат через actionErrorKey,
  // показали бы общее «Ошибка».
  "fuelMonthNotReady",
  "fuelMonthNotClosable",
  "fuelMonthOpenFirst",
  "fuelSummaryNotClosed",
  "fuelSummaryFailed",
  "fuelReasonRequired",
  "fuelHalfNothingToAccept",
  "odoNotGrowing",
  "findingVerdictNotAllowed",
  "findingChangedMeanwhile",
  // Согласие на ИИ (272): роуты и действия ИИ отказывают этим кодом, пока человек не
  // нажал «Zustimmen»; клиент показывает диалог, а не «Ошибка».
  "aiConsentRequired",
  "error",
]);

// Возвращает i18n-ключ, который можно безопасно отдать в t().
export function actionErrorKey(raw?: string): string {
  return raw && KNOWN_ACTION_ERRORS.has(raw) ? raw : "error";
}

// То же + не теряем неизвестный текст: он уходит в консоль браузера.
export function reportActionError(raw?: string): string {
  const key = actionErrorKey(raw);
  if (raw && raw !== key) console.error("[action error]", raw);
  return key;
}

// Снэйк-кейс коды server actions → i18n-ключи. Экшены исторически возвращают
// технические коды (invalid_signatures, vehicle_not_found …) — без карты они
// утекали в UI как есть. Неизвестный код через tError() станет общим "error".
export const ACTION_ERROR_ALIASES: Record<string, string> = {
  // Технические коды доступа и поиска — в объяснения. Голое «Ошибка» человеку
  // ничего не говорит: он не понимает, он ли ошибся, и пробует то же самое ещё
  // раз. Текст должен сказать, ЧТО не так и что с этим делать.
  Unauthorized: "errSessionExpired",
  // Подписка закрыла запись. До этого код нигде не переводился: даже там, где
  // его ловили, человек видел общее «Ошибка» — а причина одна и понятная.
  subscription_read_only: "billingReadOnlyBanner",
  preview_failed: "importPreviewFailed",
  // Импорт «Инвентаря» без архива загрузки (225): отката не будет — не пишем.
  import_archive_failed: "invImpArchiveFailed",
  // Файл не ушёл из хранилища: строка документа при этом уже удалена, поэтому
  // человеку важно знать, что повторить нужно именно удаление.
  storage_remove_failed: "errStorageRemoveFailed",
  // Коды, которые до прогона 11.09 не переводились ни одним путём.
  vehicle_archived: "errVehicleArchived",
  vehicle_occupied: "errVehicleOccupied",
  driver_has_vehicle: "errDriverHasVehicle",
  employee_not_found: "errEmployeeNotFound",
  not_archived: "errNotArchived",
  empty: "errTourNumberEmpty",
  create_failed: "errTourCreateFailed",
  telemSyncFailed: "errTelemSync",
  invalid: "errCouponInvalid",
  unauthorized: "errSessionExpired",
  Forbidden: "errNoRightsHere",
  forbidden: "errNoRightsHere",
  "no permission": "errNoRightsHere",
  "Not found": "errRecordGone",
  not_found: "errRecordGone",
  // Штрафы (162): страж удаления в базе кидает коды, а не текст. Без перевода
  // человек видел бы «Ошибка» там, где причина простая и поправимая: у штрафа
  // уже есть исход или к нему приложены файлы. Оплаченный штраф — расход фирмы,
  // он не стирается, а помечается ошибочным с причиной.
  fine_has_outcome: "errFineHasOutcome",
  fine_has_files: "errFineHasFiles",
  // Машины и люди для подсказки водителя читаются узкой служебной функцией:
  // у человека с правом «ДТП и штрафы» своего доступа к автопарку и кадрам нет.
  lookupFailed: "errIncidentsLookupFailed",
  // Отказы действий по штрафам. Каждый объясняет ПРИЧИНУ: человек с письмом из
  // органа в руках должен понять, он ли ошибся, а не пробовать то же ещё раз.
  fine_not_found: "errRecordGone",
  fine_voided: "errFineVoided",
  // Возврат в работу не помеченного штрафа: соседняя вкладка успела снять пометку.
  fine_not_voided: "errRecordGone",
  vehicle_locked: "errFineVehicleLocked",
  vehicle_or_plate_required: "errFineVehicleOrPlate",
  amount_required_to_pay: "errFineAmountRequired",
  secondary_kind_same: "errFineSecondarySame",
  invalid_speed: "errValueUnsupported",
  date_in_future: "errDateInFuture",
  date_before_offence: "errDateBeforeOffence",
  driver_conflict: "errFineDriverConflict",
  vehicle_required: "errFieldMissing",
  reason_required: "errFieldMissing",
  invalid_field: "errValueUnsupported",
  notSaved: "errSaveFailed",
  // ДТП (164). Отказы по той же причине, что у штрафов: человек стоит на
  // обочине с телефоном, и «Ошибка» вместо причины означает, что он бросит
  // программу и запишет всё на бумагу.
  accident_not_found: "errRecordGone",
  accident_voided: "errAccidentVoided",
  accident_not_voided: "errRecordGone",
  // Страж 164: ДТП не удаляется вовсе — по нему мог уйти Unfallbericht страховой.
  accident_not_deletable: "errAccidentNotDeletable",
  // Страж 164 `accident_link_same_org()`: подпись или связь из другой фирмы.
  // Сработать не должен — экшены сами фильтруют по организации сессии.
  accident_cross_org: "errRecordGone",
  invalid_coords: "errInvalidCoords",
  police_case_without_police: "errPoliceCaseNoPolice",
  settle_needs_report: "errSettleNeedsReport",
  // Порядок двух дат: урегулирование не бывает раньше сообщения страховой.
  settle_before_report: "errSettleBeforeReport",
  too_many_witnesses: "errTooManyWitnesses",
  already_linked: "errAlreadyLinked",
  act_other_vehicle: "errActOtherVehicle",
  // Снимок повреждений, перенесённый передачей из связанной фирмы (237), — не акт.
  act_carried_snapshot: "lnkErrActCarried",
  accNeedDriverSignature: "errNeedDriverSignature",
  // Шаг «Повреждения» обязателен (решение владельца 20.09): без акта и без
  // отметки «своих повреждений нет» ни подпись, ни бланк не собираются.
  accNeedDamageStep: "errNeedDamageStep",
  // Шаг «Фото» обязателен (решение владельца 26.09, 185): без снимка или
  // отметки «Фото нет» не собирается бланк; подписи от фото не зависят (26.09).
  accNeedPhotoStep: "errNeedPhotoStep",
  // Страж 185: снимок, вшитый в собранный Unfallbericht, — улика.
  accident_photo_in_report: "errAccidentPhotoInReport",
  too_many_photos: "errTooManyPhotos",
  // Импорт: у каждого отказа своя причина, и каждая объяснима человеку.
  already_rolled_back: "errRollbackAlready",
  rollback_expired: "errRollbackExpired",
  nothing_to_rollback: "errRollbackNothing",
  // Часть загрузки — в местах «Инвентаря», которых человек не видит (243, R16).
  rollback_hidden_rows: "errRollbackHiddenRows",
  // Проверку видимости строк загрузки не удалось сделать — откат закрыт, но без «не видишь».
  rollback_check_failed: "errRollbackCheckFailed",
  file_gone: "errFileGone",

  // Незаполненное обязательное — говорим, чего именно не хватает по смыслу,
  // а не «проверьте форму».
  name_required: "errFieldMissing",
  issued_on_required: "errFieldMissing",
  valid_until_required: "errFieldMissing",
  provisional_until_required: "errFieldMissing",
  no_file: "errFieldMissing",
  "Empty carrier": "errFieldMissing",

  // Значение не из списка. Такое приходит, когда форму подделали или список
  // изменился под руками — человеку надо просто выбрать заново.
  invalid_kind: "errValueUnsupported",
  invalid_scope: "errValueUnsupported",
  invalid_doc_type: "errValueUnsupported",
  "Invalid feature": "errValueUnsupported",
  "Invalid model": "errValueUnsupported",
  "Invalid timezone": "errValueUnsupported",
  "Unsupported locale": "errValueUnsupported",
  "Unsupported style": "errValueUnsupported",
  "Unsupported theme": "errValueUnsupported",

  invalid_date: "errDateInvalid",
  // Конец раньше начала — тот же смысл, что у периодов занятости.
  invalid_date_range: "errDatesConflict",
  invalid_amount: "errAmountInvalid",
  file_too_large: "errFileTooLarge",

  "Vehicle not found": "errRecordGone",
  policy_not_found: "errRecordGone",
  premium_not_found: "errRecordGone",

  delete_denied: "errNoRightsHere",

  // Жалобы: запись пропала (удалили в соседней вкладке) или водитель/тур из
  // формы не этой фирмы; фото не из папки жалоб фирмы — подделанная форма.
  complaint_not_found: "errRecordGone",
  driver_not_found: "errEmployeeNotFound",
  tour_not_found: "errRecordGone",
  invalid_photo_path: "errValueUnsupported",
  // Ядро жалоб (14.10): номер посылки обязателен; задача уже есть (`complaint_task_exists:<id>` —
  // форма берёт id для ссылки, в тексте его нет); статус сменили в соседней вкладке или
  // переход не разрешён; отмена комментария — автор или админ; пустой комментарий.
  parcel_required: "complaintErrParcelRequired",
  complaint_task_exists: "complaintErrTaskExists",
  complaint_bad_transition: "complaintErrBadTransition",
  comment_cancel_denied: "complaintErrCommentCancelDenied",
  comment_empty: "complaintErrCommentEmpty",
  // Warenschaden (267): каждый отказ называет причину; `warenschaden_exists:<id>` — форма берёт
  // id для ссылки, в тексте его нет. Чужой путь файла — подделанная форма или сбой загрузки.
  warenschaden_not_found: "errWarenschadenNotFound",
  warenschaden_bad_transition: "errWarenschadenBadTransition",
  warenschaden_proof_required: "errWarenschadenProofRequired",
  warenschaden_reason_required: "errWarenschadenReasonRequired",
  warenschaden_amount_required: "errWarenschadenAmountRequired",
  warenschaden_split_mismatch: "errWarenschadenSplitMismatch",
  warenschaden_fault_required: "errWarenschadenFaultRequired",
  warenschaden_exists: "errWarenschadenExists",
  warenschaden_no_driver_share: "errWarenschadenNoDriverShare",
  warenschaden_other_depot: "errWarenschadenOtherDepot",
  warenschaden_split_locked: "errWarenschadenSplitLocked",
  // Бумага Warenschaden нужна ИИ, а согласия человека (272) нет — причина в карточке файла.
  ai_consent_required: "aiConsentRequired",
  invalid_file_path: "errInvalidFilePath",
  invalid_month: "errInvalidMonth",
  head_only: "errHeadOnly",
  document_link_denied: "errNoRightsHere",
  file_delete_denied: "errNoRightsHere",
  profile_save_denied: "errNoRightsHere",
  registration_save_denied: "errNoRightsHere",
  subcontractor_archive_denied: "errNoRightsHere",
  delete_failed: "errDeleteFailed",

  // Владелец компании защищён намеренно: без него некому раздавать доступы.
  "Cannot change owner access": "errOwnerProtected",
  "Cannot deactivate owner": "errOwnerProtected",
  // Коды функций и триггеров базы (149), если дошли до клиента как есть.
  grant_too_much: "errGrantTooMuch",
  own_access: "errOwnAccess",
  team_grant_admin_only: "errTeamGrantAdminOnly",
  member_other_location: "errMemberOtherLocation",
  admin_protected: "errAdminProtected",
  owner_protected: "errOwnerProtected",
  forbidden_org_settings: "errNoRightsHere",
  forbidden_depot_settings: "errNoRightsHere",
  forbidden_consent: "errConsentMemberOnly",
  invalid_mark: "error",
  invalid_payload: "error",
  // Больше 12 фото на машину в акте (QA 05.10, U1): убрать лишние крестиком и сохранить снова.
  handover_too_many_photos: "handoverTooManyPhotos",
  // Замена: машину заняли, пока мастер был открыт, — снять прежнего водителя без согласия нельзя (05.10).
  donor_not_confirmed: "replaceDonorNotConfirmed",
  // Передача авто без показания одометра (21.09): ноль — пустое поле, а не измерение.
  // Общее «Ошибка» здесь особенно дорого: человек перезаходит в мастер и подписывает
  // акт заново, а нужно вписать одно число — и без него месяц учёта топлива слепой.
  odometer_zero: "odoZeroReading",
  // Показание выше MAX_ODOMETER (2 000 000 км) — опечатка лишней цифрой (27.09).
  odometer_too_high: "odoTooHigh",
  // Машину сдаёт водитель с тем же пробегом, что и больше суток назад, и без причины (05.11):
  // пробег водителя пропал бы из аудита топлива — впиши число с одометра или причину.
  odometer_unchanged: "odoActUnchangedRefused",
  invalid_photo: "dmgPhotoError",
  invalid_signatures: "errSignatureInvalid",
  invalid_signature_image: "errSignatureInvalid",
  vehicle_not_found: "notFound",
  culprit_not_found: "notFound",
  marks_not_found: "notFound",
  inspection_not_found: "notFound",
  already_closed: "dmgErrAlreadyClosed",
  already_complete: "errAlreadyComplete",
  telemRateLimit: "telemRateLimitMsg",
  failed: "error",
  // Ремонты Веркштата (248): функции базы кидают код, действие отдаёт его как есть.
  repair_no_access: "repairErrNoAccess",
  repair_vehicle_archived: "repairErrVehicleArchived",
  repair_odometer_below_current: "repairErrOdometerBelow",
  repair_wrong_stage: "repairErrWrongStage",
  repair_reason_required: "repairErrReasonRequired",
  repair_invalid_payload: "repairErrInvalidPayload",
  repair_not_empty: "repairErrNotEmpty",
  repair_not_author: "repairErrNotAuthor",
  repair_cross_company: "repairErrCrossCompany",
  repair_part_removed: "repairErrPartRemoved",
  repair_price_already_known: "repairErrPriceKnown",
  repair_recorded_no_step_back: "repairErrRecordedNoStepBack",
  repair_has_stock_history: "repairErrHasStockHistory",
  repair_done_closed: "repairErrDoneClosed",
  // Статус машины держит открытый ремонт (триггер 248): действие отказывает кодом, не молчит.
  vehicle_status_held_by_repair: "repairErrStatusHeld",
  repair_vehicle_org_mismatch: "repairErrInternal",
  workshop_part_other_company: "repairErrInternal",
  workshop_part_item_mismatch: "repairErrInternal",
  workshop_head_only: "repairErrInternal",
  // Digitaler Fahrzeugschein (283): бизнес-отказы src/lib/actions/dfz.ts.
  dfz_not_active: "errDfzNotActive",
  dfz_copy_exists: "errDfzCopyExists",
  dfz_no_copy: "errDfzNoCopy",
  dfz_before_last: "errDfzBeforeLast",
  dfz_employee_archived: "errDfzEmployeeArchived",
  dfz_already_active: "errDfzAlreadyActive",
  dfz_already_voided: "errDfzAlreadyVoided",
};

/**
 * Текст ошибки server action по словарю активной локали. Код с деталью
 * (`errTourNumberTaken:6402`) переводится по коду, а деталь встаёт в `{n}` —
 * до 27.09 такой код разбирал только экран переезда, а одиночный переезд
 * показывал «Ошибка» (ночной QA, OPS M9). Неизвестное — `null`: вызывающий
 * маскирует общим «Ошибка» и пишет сырой текст в консоль.
 */
export function translateActionError(dict: Record<string, string>, raw: string): string | null {
  const key = ACTION_ERROR_ALIASES[raw] ?? raw;
  if (dict[key] !== undefined) return dict[key];
  const m = /^([A-Za-z][\w]*):(.+)$/s.exec(raw);
  if (!m) return null;
  const codeKey = ACTION_ERROR_ALIASES[m[1]] ?? m[1];
  const template = dict[codeKey];
  if (template === undefined) return null;
  const detail = m[2].trim();
  return template.split("{n}").join(detail).split("{detail}").join(detail);
}

/**
 * Похож ли `digest` на код `ActionError`: идентификатор словаря с необязательной
 * деталью через двоеточие (`errTourExists:6402`, `subscription_read_only`).
 * Обычным ошибкам Next вешает в `digest` числовой хеш, а своим служебным —
 * `NEXT_REDIRECT;…`, `NEXT_HTTP_ERROR_FALLBACK;404`, `DYNAMIC_SERVER_USAGE`:
 * ни то, ни другое не код словаря.
 */
const ACTION_CODE_RE = /^[A-Za-z]\w*(?::[\s\S]+)?$/;
const NEXT_INTERNAL_DIGESTS = new Set(["DYNAMIC_SERVER_USAGE", "BAILOUT_TO_CLIENT_SIDE_RENDERING"]);

function actionCodeDigest(digest: unknown): string | null {
  if (typeof digest !== "string" || !digest) return null;
  if (digest.startsWith("NEXT_") || NEXT_INTERNAL_DIGESTS.has(digest)) return null;
  return ACTION_CODE_RE.test(digest) ? digest : null;
}

/**
 * Текст, которым прод-сборка заменяет `message` ошибки из server action. Next
 * 16.3 (React 19.2) отдаёт в браузер «Minified React error #441…», раньше был
 * «…specific message is omitted in production builds…» — его оставляем ради
 * серверного рендера и старых сборок.
 */
function isStrippedMessage(message: string): boolean {
  return message.includes("omitted in production") || /Minified React error #\d+/.test(message);
}

/**
 * Код ошибки, выброшенной server action. В прод-сборке Next стирает `message`,
 * а `digest` доносит как есть — `ActionError` кладёт код туда. Поэтому digest,
 * похожий на код, читаем ПЕРВЫМ и независимо от текста `message`: до 06.10 код
 * брался только при «omitted in production», а Next 16.3 стирает текст иначе
 * («Minified React error #441»), и каждый отказ на проде показывал «Ошибка».
 * Иначе — `message`, если он не стёрт: в dev он цел, а клиентский
 * `throw new Error("код")` прод-сборка не трогает.
 */
export function errorCode(e: unknown): string | null {
  if (!(e instanceof Error)) return null;
  const code = actionCodeDigest((e as { digest?: unknown }).digest);
  if (code) return code;
  if (isStrippedMessage(e.message)) return null;
  return e.message || null;
}
