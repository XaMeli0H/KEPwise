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
  "errTeamGrantAdminOnly",
  "errAccountAdminOnly",
  "errOwnAccess",
  "errOwnerProtected",
  "errAdminProtected",
  "errMemberOtherLocation",
  "errNoRightsHere",
  // Журнал выгрузки не записан — файл не отдан (fail-closed, спек досье § 9).
  "errReportAuditFailed",
  // Выгрузка досье машины (/api/reports/vehicle-dossier): клиент получает { error: код }.
  "rptErrParams",
  "rptErrBuild",
  "rptErrStorage",
  "rptErrNoRight",
  // История водителей не записалась (syncVehicleAssignment): закрытие или вставка отказали.
  "errVehicleHistory",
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
  // Импорт: у каждого отказа своя причина, и каждая объяснима человеку.
  already_rolled_back: "errRollbackAlready",
  rollback_expired: "errRollbackExpired",
  nothing_to_rollback: "errRollbackNothing",
  file_gone: "errFileGone",
  // Периоды занятости.
  employmentNoStart: "errPeriodNoStart",
  employmentNoEnd: "errPeriodNoEnd",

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
};

/**
 * Код ошибки, выброшенной server action. В прод-сборке Next стирает `message`
 * (остаётся общий текст «…omitted in production builds…»), а `digest` доносит —
 * `ActionError` кладёт код туда. В dev `message` цел, и он точнее хеша,
 * который Next вешает в `digest` обычным ошибкам.
 */
export function errorCode(e: unknown): string | null {
  if (!(e instanceof Error)) return null;
  const digest = (e as { digest?: unknown }).digest;
  const stripped = e.message.includes("omitted in production");
  if (stripped) return typeof digest === "string" && digest ? digest : null;
  return e.message || null;
}
