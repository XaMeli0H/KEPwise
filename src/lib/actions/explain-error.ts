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

  // Отказы, которые функции и триггеры базы поднимают сами (149): у каждого
  // своя причина, и она точнее общего «нет прав». Код 42501 у них тот же, что у
  // политики, поэтому узнаём их по тексту и раньше.
  for (const [raised, key] of RAISED) {
    if (text === raised || text.startsWith(`${raised} `) || text.includes(`"${raised}"`)) return key;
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
