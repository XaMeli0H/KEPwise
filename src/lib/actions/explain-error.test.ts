import { describe, expect, it } from "vitest";
import { explainDbError } from "./explain-error";

describe("explainDbError — почему так нельзя", () => {
  it("нарушение проверки дат объясняет, что даты не сходятся", () => {
    // Именно этот случай человек видел как голое «Ошибка»: перевод на контракт
    // в день начала стажировки закрывал период вчерашним днём.
    expect(
      explainDbError({ code: "23514", message: 'violates check constraint "employment_periods_dates"' }),
    ).toBe("errDatesConflict");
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
});
