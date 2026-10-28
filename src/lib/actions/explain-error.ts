// src/lib/actions/explain-error.ts — почему действие не прошло, словами.
//
// Сырой текст Postgres пользователю не показываем никогда: на любой локали он
// выглядит как «violates check constraint "leaves_dates"». Но и
// голое «Ошибка» никуда не годится — человек не понимает, он ли ошибся, и
// пробует то же самое ещё раз.
//
// Между этими крайностями и работает этот модуль: он узнаёт причину по коду
// ошибки базы и отдаёт ключ словаря с ОБЪЯСНЕНИЕМ. Не «что-то пошло не так», а
// «даты не сходятся: конец периода раньше начала».
//
// Без I/O: причина выводится из ответа базы, поэтому её можно проверить тестом.

import { lockedRecordCode } from "@/lib/linked/locked";

/**
 * Коды `raise exception`, которые база отдаёт сообщением (149), → объяснение.
 * Порядок не важен: сообщение совпадает с кодом целиком.
 */
const RAISED: [string, string][] = [
  ["grant_too_much", "errGrantTooMuch"],
  ["team_grant_admin_only", "errTeamGrantAdminOnly"],
  ["member_other_location", "errMemberOtherLocation"],
  ["own_access", "errOwnAccess"],
  ["admin_protected", "errAdminProtected"],
  ["owner_protected", "errOwnerProtected"],
  ["at_least_one_depot", "depotAtLeastOne"],
  ["user_belongs_elsewhere", "errUserBelongsElsewhere"],
  ["forbidden_org_settings", "errNoRightsHere"],
  // Водитель машины — только актом (265): страж базы на vehicles / vehicle_assignments.
  ["vehicle_assignment_act_required", "vehicleReleaseViaHandover"],
  // Назначение по акту: пока мастер был открыт, машину уже переписали.
  ["vehicle_driver_changed", "errVehicleOccupied"],
  ["vehicle_archived", "errVehicleArchived"],
  ["handover_signatures_required", "errSignaturesRequired"],
  // «Кому» акта — не сотрудник этой организации (265).
  ["employee_not_found", "errEmployeeNotFound"],
  ["forbidden_depot_settings", "errNoRightsHere"],
  ["forbidden_consent", "errConsentMemberOnly"],
  // Журнал передач карты: дата раньше последней записи (триггер 195, функция 189).
  ["handover_before_last", "errHandoverBeforeLast"],
  // Стражи инструктажа (153). Приложение проверяет то же самое ДО отправки
  // (canClose/явные гарды в briefings.ts) — сюда попадает только гонка
  // (два человека закрывают/подписывают одновременно), и текст обязан
  // совпасть с тем, что уже объяснил интерфейс, а не откатиться к общему
  // "не сошлись даты" через код 23514.
  ["briefing_signature_immutable", "briefingSignatureImmutable"],
  ["briefing_participants_pending", "briefingParticipantsPending"],
  ["briefing_proof_incomplete", "briefingProofIncomplete"],
  ["briefing_oral_required", "briefingOralRequired"],
  ["briefing_no_participants", "briefingNoParticipants"],
  ["briefing_org_mismatch", "errNoRightsHere"],
  // «Закрытую не правят» — своя причина, а не «нет прав здесь»: человек с
  // правом решит, что у него отобрали доступ, и пойдёт к администратору вместо
  // того, чтобы аннулировать запись и создать новую.
  ["briefing_closed_immutable", "briefingClosedImmutable"],
  // Стражи приёмной ведомости (155). Причина у них своя по той же причине, что
  // и у «закрытую не правят»: оба кода — 42501, и без разбора человек прочёл бы
  // «нет прав здесь» там, где дело не в правах, а в том, что ведомость заведена
  // лично на одного сотрудника.
  ["briefing_hire_target_immutable", "briefingHireTargetImmutable"],
  ["briefing_hire_single_employee", "briefingHireSingleEmployee"],
  // Стражи 200: режим состава неизменен (у черновика «закрытую не правят» было
  // бы неправдой) и момент проведения бумажного листа не в будущем.
  ["briefing_mode_immutable", "briefingModeImmutable"],
  ["briefing_held_invalid", "briefingHeldInvalid"],
  // Общие коды функций с переносом между локациями (132, 198, 224 …) и узких
  // чтений. До 06.10 их разбирал каждый раздел сам (depots.ts, service-plan.ts),
  // а остальные показывали «не сохранилось» там, где причина простая.
  ["not_found", "errRecordGone"],
  ["no_right", "errNoRightsHere"],
  ["same_location", "errSameLocation"],
  ["other_company", "errOtherCompany"],
  ["target_other_company", "errOtherCompany"],
  // «Инвентарь» (223/224). Каждый код — своя причина: человек с вещью в руках
  // должен понять, ошибся ли он (дата, номер, место) или вещь держит пересчёт.
  ["support_session_forbidden", "invErrSupportSession"],
  // С названием пересчёта (DETAIL) текст собирает inventoryDbError в действиях.
  ["item_in_open_count", "invErrItemInCountPlain"],
  // Место назначения в рамке открытого пересчёта (R13); название — тоже из DETAIL.
  ["target_in_open_count", "invErrTargetInCountPlain"],
  ["added_line_zero", "invErrAddedLineZero"],
  ["quantity_invalid", "invErrQuantityInvalid"],
  ["inventory_seq_exhausted", "invErrNumberSeqExhausted"],
  ["number_taken_here", "invErrNumberTakenHere"],
  // 240: все вещи на голове, «номер в другой локации» — тот же «номер занят в фирме».
  ["number_taken_other_location", "invErrNumberTakenCompany"],
  ["number_required", "invErrNumberRequired"],
  ["occurred_on_future", "errDateInFuture"],
  ["occurred_on_before_count", "invErrBeforeCount"],
  ["dispose_before_count", "invErrDisposeBeforeCount"],
  ["item_has_history", "invErrItemHasHistory"],
  ["item_disposed", "invErrItemDisposed"],
  ["place_not_empty", "invErrPlaceNotEmpty"],
  ["place_archived", "invErrPlaceArchived"],
  // 240: место не на голове вещи — его удалили или оно другой фирмы (места других
  // локаций теперь той же фирмы и сюда не попадают).
  ["place_other_location", "errRecordGone"],
  ["piece_quantity", "invErrPieceQuantity"],
  ["quantity_negative", "invErrQuantityNegative"],
  ["book_kind_invalid", "errValueUnsupported"],
  ["reason_missing", "invErrReasonMissing"],
  ["void_reason_required", "invErrReasonMissing"],
  ["annul_reason_required", "invErrReasonMissing"],
  ["item_kind_immutable", "invErrKindImmutable"],
  // Стражи 223: состояние вещи и журнал меняют только функции. Через действия
  // сюда не попасть — но если попали, это «делай через кнопку», а не «нет прав».
  ["item_state_via_function", "invErrImmutable"],
  ["item_immutable", "invErrImmutable"],
  ["item_company_immutable", "invErrImmutable"],
  ["item_number_source_immutable", "invErrImmutable"],
  ["place_immutable", "invErrImmutable"],
  // 240: место-локацию не переименовать, не в архив, не удалить; комната — только в
  // месте-локации (родитель пропал — гонка с удалением локации); локация места — той же
  // фирмы. «Только голова» — забытый inventoryOrgId в коде: человек тут ни при чём,
  // честное «не сохранилось», а не «даты не сходятся» по коду 23514.
  ["place_is_location", "invErrPlaceIsLocation"],
  ["place_parent_invalid", "errRecordGone"],
  ["place_other_company", "errOtherCompany"],
  ["inventory_head_only", "errSaveFailed"],
  // 241: «Изменить, где место» — место, его вещь или место-локация цели в открытом
  // пересчёте (название — в DETAIL); имя занято в новом родителе — та же причина, что
  // у уникального индекса, но словами раньше него; вид — только комната или общее место.
  ["place_in_count", "invErrPlaceInCount"],
  ["place_name_taken", "invErrPlaceNameTaken"],
  ["place_kind_invalid", "errValueUnsupported"],
  ["inventory_event_immutable", "invErrImmutable"],
  // 242: пересчёт фирмы — рамка обязательна; место находки, новой вещи и «перенести
  // сюда» — только из рамки (другое место — не «нет прав», а «не тот пересчёт»).
  ["places_required", "invErrPlacesRequired"],
  ["place_not_in_count", "invErrPlaceNotInCount"],
  // Пересчёт (Inventur).
  ["count_open", "invErrCountOpen"],
  ["count_not_open", "invErrCountNotOpen"],
  ["count_status_invalid", "invErrCountNotOpen"],
  ["count_transition_invalid", "invErrCountNotOpen"],
  ["count_closed_immutable", "invErrCountClosed"],
  ["count_closed_final", "invErrCountClosed"],
  ["count_not_deletable", "invErrCountClosed"],
  ["count_immutable", "invErrProtocolAppendOnly"],
  ["count_line_immutable", "invErrProtocolAppendOnly"],
  ["count_entry_immutable", "invErrProtocolAppendOnly"],
  ["count_signature_immutable", "invErrProtocolAppendOnly"],
  ["count_org_mismatch", "errNoRightsHere"],
  ["lines_open", "invErrLinesOpen"],
  ["counter_signature_missing", "invErrCounterSignatureMissing"],
  ["counter_signature_stale", "invErrCounterSignatureStale"],
  ["leader_signature_missing", "invErrLeaderSignatureMissing"],
  ["snapshot_changed", "invErrSnapshotChanged"],
  ["not_company_member", "invErrNotCompanyMember"],
  ["line_not_added", "invErrLineNotAdded"],
  ["line_kind_mismatch", "invErrLineKindMismatch"],
  ["signature_path_invalid", "errSignatureInvalid"],
  // Ремонты Веркштата (248). Действия ремонтов отдают сам код (workshopDbError), а этот
  // разбор страхует остальные пути (сервисные чтения, ассистент).
  ["repair_no_access", "repairErrNoAccess"],
  ["repair_vehicle_archived", "repairErrVehicleArchived"],
  ["repair_odometer_below_current", "repairErrOdometerBelow"],
  ["repair_wrong_stage", "repairErrWrongStage"],
  ["repair_reason_required", "repairErrReasonRequired"],
  ["repair_invalid_payload", "repairErrInvalidPayload"],
  ["repair_not_empty", "repairErrNotEmpty"],
  ["repair_not_author", "repairErrNotAuthor"],
  ["repair_cross_company", "repairErrCrossCompany"],
  ["repair_part_removed", "repairErrPartRemoved"],
  ["repair_price_already_known", "repairErrPriceKnown"],
  ["repair_recorded_no_step_back", "repairErrRecordedNoStepBack"],
  ["repair_has_stock_history", "repairErrHasStockHistory"],
  ["repair_done_closed", "repairErrDoneClosed"],
  // 279: закупку уже удалили или заменили в другой вкладке/сессии.
  ["workshop_purchase_gone", "wsErrPurchaseGone"],
  ["workshop_item_archived", "wsErrItemArchived"],
  ["vehicle_status_held_by_repair", "repairErrStatusHeld"],
  ["repair_vehicle_org_mismatch", "repairErrInternal"],
  ["workshop_part_other_company", "repairErrInternal"],
  ["workshop_part_item_mismatch", "repairErrInternal"],
  ["workshop_head_only", "repairErrInternal"],
];

/**
 * Ограничения, которые база нарушает без своего кода: гонка двух вставок одного
 * номера (уникальный индекс, 23505) и форма вещи (CHECK, 23514). Узнаём по имени
 * ограничения в тексте — раньше общих 23505/23514, чей текст говорит про даты.
 */
const CONSTRAINTS: [string, string][] = [
  // Табельный номер уникален в фирме (002): дубль из правки карточки — «Код уже занят»,
  // как и при создании сотрудника, а не безликое «уже есть».
  ["employees_org_code_uidx", "codeTaken"],
  // Два человека одновременно завели вещь с одним своим номером: проверка
  // триггера прошла у обоих, второй упёрся в индекс. Где именно занят номер,
  // уточняет действие (inventoryDbError) — здесь честное «уже занят».
  ["inventory_items_company_number_key", "invErrNumberTakenHere"],
  ["inventory_items_piece_shape", "invErrPieceQuantity"],
  ["inventory_items_stock_shape", "invErrStockSerial"],
  ["inventory_places_name_key", "invErrPlaceNameTaken"],
  // 240: имя комнаты — в пределах места-локации, общего места — в пределах фирмы.
  ["inventory_places_room_name_key", "invErrPlaceNameTaken"],
  ["inventory_places_shared_name_key", "invErrPlaceNameTaken"],
  ["inventory_places_shape", "errValueUnsupported"],
  // 246: расход со склада без ремонта обязан назвать причину.
  ["workshop_movements_free_out_reason_check", "wsErrReasonRequired"],
  // 252: поставщик, вид прихода и сторно ошибочного прихода.
  ["workshop_movements_supplier_check", "wsErrSupplierLong"],
  ["workshop_already_reversed", "wsErrAlreadyReversed"],
  ["workshop_movements_reverses_key", "wsErrAlreadyReversed"],
  ["workshop_reversal_invalid", "wsErrReversalInvalid"],
  ["workshop_movements_reversal_check", "wsErrReversalInvalid"],
  ["workshop_movements_adjustment_check", "wsErrReversalInvalid"],
  // 255: отмена ошибочной проверки UVV.
  ["workshop_check_already_voided", "wsErrCheckAlreadyVoided"],
  ["workshop_equipment_checks_voids_key", "wsErrCheckAlreadyVoided"],
  ["workshop_check_void_invalid", "wsErrCheckVoidInvalid"],
  ["workshop_equipment_checks_void_check", "wsErrCheckVoidInvalid"],
  // 271: два ответственных на раздел — гонка двух админов или двойной тап.
  ["org_responsibilities_org_category_member_key", "respSameMemberTwice"],
  ["org_responsibilities_org_category_slot_key", "respSlotTaken"],
];

/** Ответ базы в том виде, в каком его отдаёт supabase-js. */
export interface DbFailure {
  code?: string | null;
  message?: string | null;
  // Ошибки Storage (StorageApiError из @supabase/storage-js) не несут pg
  // `code` вообще — только `statusCode`/`status` HTTP-ответа. Без этого поля
  // ЛЮБОЙ сбой Storage (дубль пути, реальный сбой сервиса, сеть) молча
  // схлопывался в общее "не сохранилось": человек не мог понять, стоит ли
  // пробовать снова.
  statusCode?: string | number | null;
  status?: number | null;
}

/**
 * Ключ словаря с объяснением.
 *
 * `fallback` — объяснение для случая, когда причина не распознана, а вызывающий
 * знает своё место лучше: «пункт ещё используется», «карта уже выдана». Более
 * точную распознанную причину он не перебивает.
 */
export function explainDbError(error: DbFailure, fallback = "errSaveFailed"): string {
  const code = error.code ?? "";
  const text = (error.message ?? "").toLowerCase();

  // Связанные фирмы (238): переданную машину или вещь у прежней фирмы не оживить и не
  // удалить мимо передачи. Название фирмы — из исходного текста (регистр важен), это
  // ответ на «откуда её возвращать». Текст по умолчанию — машинный; действия «Инвентаря»
  // меняют его на «вещь» (inventoryDbError).
  const locked = lockedRecordCode(error.message);
  if (locked) return locked;

  // Отказы, которые функции и триггеры базы поднимают сами (149): у каждого
  // своя причина, и она точнее общего «нет прав». Код 42501 у них тот же, что у
  // политики, поэтому узнаём их по тексту и раньше.
  for (const [raised, key] of RAISED) {
    if (text === raised || text.startsWith(`${raised} `) || text.includes(`"${raised}"`)) return key;
  }
  for (const [constraint, key] of CONSTRAINTS) {
    if ((code === "23505" || code === "23514") && text.includes(constraint)) return key;
  }

  // Storage (upload с upsert:false на путь, где файл уже есть) — HTTP 409 /
  // statusCode "Duplicate", без pg-кода. Отличаем от настоящего сбоя сервиса
  // (500, сеть): "уже есть" — понятная причина, а не "что-то сломалось".
  const statusCode = String(error.statusCode ?? "");
  if (
    error.status === 409 ||
    statusCode === "409" ||
    statusCode.toLowerCase() === "duplicate" ||
    text.includes("already exists") ||
    text.includes("resource already exists")
  ) {
    return "errAlreadyExists";
  }

  // Проверка условия: даты, отрицательные числа, недопустимые сочетания. Самая
  // частая причина «я сделал всё правильно, а мне отказ» — противоречивые даты.
  if (code === "23514") return "errDatesConflict";
  if (code === "23505") return "errAlreadyExists";
  if (code === "23503") return "errLinkedRecordGone";
  if (code === "23502") return "errFieldMissing";
  // Политика доступа. Код приходит не всегда — PostgREST местами доносит только
  // текст, — а объяснение здесь важнее всего: человек должен понять, что дело в
  // правах на раздел, а не в его данных.
  if (code === "42501" || text.includes("row-level security") || text.includes("permission denied")) {
    return "errNoRightsHere";
  }

  return fallback;
}
