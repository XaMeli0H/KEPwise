import { describe, expect, it } from "vitest";
import { explainDbError } from "./explain-error";

describe("explainDbError — почему так нельзя", () => {
  it("нарушение проверки дат объясняет, что даты не сходятся", () => {
    // Именно этот случай человек видел как голое «Ошибка»: конец раньше начала.
    expect(
      explainDbError({ code: "23514", message: 'violates check constraint "leaves_dates"' }),
    ).toBe("errDatesConflict");
  });

  it("дубль табельного номера из правки карточки — «Код уже занят», как при создании", () => {
    expect(
      explainDbError({
        code: "23505",
        message: 'duplicate key value violates unique constraint "employees_org_code_uidx"',
      }),
    ).toBe("codeTaken");
  });

  it("дубль объясняет, что такая запись уже есть", () => {
    expect(explainDbError({ code: "23505", message: "duplicate key value" })).toBe(
      "errAlreadyExists",
    );
  });

  it("битая ссылка объясняет, что связанной записи больше нет", () => {
    expect(explainDbError({ code: "23503", message: "foreign key violation" })).toBe(
      "errLinkedRecordGone",
    );
  });

  it("отказ политики доступа объясняет, что не хватает прав на раздел", () => {
    expect(
      explainDbError({ code: "42501", message: "new row violates row-level security policy" }),
    ).toBe("errNoRightsHere");
  });

  it("отказ политики узнаётся и без кода — по тексту", () => {
    // PostgREST не всегда доносит код, а текст про row-level security приходит
    // всегда. Терять из-за этого объяснение нельзя.
    expect(explainDbError({ message: "new row violates row-level security policy for table x" })).toBe(
      "errNoRightsHere",
    );
  });

  it("обязательное поле объясняет, что чего-то не хватает", () => {
    expect(explainDbError({ code: "23502", message: "null value in column" })).toBe(
      "errFieldMissing",
    );
  });

  it("незнакомая ошибка даёт честное «не сохранилось», а не техтекст", () => {
    expect(explainDbError({ code: "XX000", message: "internal error" })).toBe("errSaveFailed");
  });

  it("пустая ошибка тоже даёт объяснение, а не пустоту", () => {
    expect(explainDbError({})).toBe("errSaveFailed");
  });

  it("вызывающий может подставить своё объяснение вместо общего", () => {
    // Например: удаление пункта, который ещё используется — тут у раздела
    // есть свой, более точный текст.
    expect(explainDbError({ code: "XX000", message: "?" }, "errItemInUse")).toBe("errItemInUse");
  });

  it("своё объяснение не перебивает более точное распознанное", () => {
    expect(explainDbError({ code: "23505", message: "duplicate" }, "errItemInUse")).toBe(
      "errAlreadyExists",
    );
  });

  it("отказы функций базы (149) объясняются своей причиной, а не общим «нет прав»", () => {
    expect(explainDbError({ code: "42501", message: "grant_too_much" })).toBe("errGrantTooMuch");
    expect(explainDbError({ code: "42501", message: "own_access" })).toBe("errOwnAccess");
    expect(explainDbError({ code: "42501", message: "team_grant_admin_only" })).toBe("errTeamGrantAdminOnly");
    expect(explainDbError({ code: "42501", message: "member_other_location" })).toBe("errMemberOtherLocation");
    expect(explainDbError({ code: "42501", message: "admin_protected" })).toBe("errAdminProtected");
    expect(explainDbError({ code: "P0001", message: "owner_protected" })).toBe("errOwnerProtected");
    expect(explainDbError({ code: "42501", message: "forbidden_org_settings" })).toBe("errNoRightsHere");
    expect(explainDbError({ code: "42501", message: "forbidden_depot_settings" })).toBe("errNoRightsHere");
    expect(explainDbError({ code: "42501", message: "forbidden_consent" })).toBe("errConsentMemberOnly");
  });

  it("242: пересчёт фирмы — пустая рамка и место не из рамки своей причиной", () => {
    expect(explainDbError({ code: "P0001", message: "places_required" })).toBe("invErrPlacesRequired");
    expect(explainDbError({ code: "P0001", message: "place_not_in_count" })).toBe("invErrPlaceNotInCount");
  });

  it("241: «Изменить, где место» — пересчёт, занятое имя и вид своей причиной", () => {
    expect(explainDbError({ code: "P0001", message: "place_in_count" })).toBe("invErrPlaceInCount");
    expect(explainDbError({ code: "P0001", message: "place_name_taken" })).toBe("invErrPlaceNameTaken");
    expect(explainDbError({ code: "P0001", message: "place_kind_invalid" })).toBe("errValueUnsupported");
  });

  it("240: место-локация, «только голова» и имя комнаты — своей причиной, а не «даты не сходятся»", () => {
    expect(explainDbError({ code: "P0001", message: "place_is_location" })).toBe("invErrPlaceIsLocation");
    expect(explainDbError({ code: "P0001", message: "place_parent_invalid" })).toBe("errRecordGone");
    expect(explainDbError({ code: "P0001", message: "place_other_company" })).toBe("errOtherCompany");
    expect(explainDbError({ code: "23514", message: "inventory_head_only" })).toBe("errSaveFailed");
    expect(
      explainDbError({
        code: "23505",
        message: 'duplicate key value violates unique constraint "inventory_places_room_name_key"',
      }),
    ).toBe("invErrPlaceNameTaken");
    expect(
      explainDbError({
        code: "23505",
        message: 'duplicate key value violates unique constraint "inventory_places_shared_name_key"',
      }),
    ).toBe("invErrPlaceNameTaken");
  });

  it("простой «forbidden» функции — это нет прав на раздел", () => {
    expect(explainDbError({ code: "42501", message: "forbidden" })).toBe("errNoRightsHere");
  });

  it("гонка на стражах инструктажа (153) объясняется своим кодом, а не общим 23514/42501", () => {
    expect(explainDbError({ code: "23514", message: "briefing_participants_pending" })).toBe(
      "briefingParticipantsPending",
    );
    expect(explainDbError({ code: "23514", message: "briefing_proof_incomplete" })).toBe(
      "briefingProofIncomplete",
    );
    expect(explainDbError({ code: "23514", message: "briefing_oral_required" })).toBe(
      "briefingOralRequired",
    );
    expect(explainDbError({ code: "23514", message: "briefing_no_participants" })).toBe(
      "briefingNoParticipants",
    );
    expect(explainDbError({ code: "42501", message: "briefing_signature_immutable" })).toBe(
      "briefingSignatureImmutable",
    );
    // «Закрытую не правят» — своя причина, а не «нет прав здесь» (правка после
    // ревью 17.09). Маскировка врала человеку, у которого право ЕСТЬ: он шёл к
    // администратору за доступом вместо того, чтобы аннулировать запись и
    // создать новую. Текст кода как раз это и предлагает.
    expect(explainDbError({ code: "42501", message: "briefing_closed_immutable" })).toBe(
      "briefingClosedImmutable",
    );
    expect(explainDbError({ code: "23514", message: "briefing_org_mismatch" })).toBe(
      "errNoRightsHere",
    );
  });

  it("сбой Storage без pg-кода различает «уже есть» и настоящий сбой сервиса", () => {
    // StorageApiError (upload с upsert:false на занятый путь) — нет `code`,
    // только `status`/`statusCode` HTTP-ответа.
    expect(explainDbError({ message: "The resource already exists", statusCode: "409" })).toBe(
      "errAlreadyExists",
    );
    expect(explainDbError({ message: "Duplicate", statusCode: "Duplicate", status: 400 })).toBe(
      "errAlreadyExists",
    );
    expect(explainDbError({ message: "resource already exists" })).toBe("errAlreadyExists");
    // Настоящий сбой (500, сеть) — не должен притвориться дублем.
    expect(explainDbError({ message: "internal server error", statusCode: "500", status: 500 })).toBe(
      "errSaveFailed",
    );
  });
});

describe("связанные фирмы: страж «как мяч» (238)", () => {
  it("«Вернуть в парк», «Удалить навсегда», откат импорта — с фирмой, где машина сейчас", () => {
    // P0001 не превращается в общий «не сохранилось», название фирмы — в исходном регистре.
    expect(explainDbError({ code: "P0001", message: "transferred_record_locked:Beta GmbH" })).toBe(
      "lnkErr_transferred_record_locked:Beta GmbH",
    );
  });
});
