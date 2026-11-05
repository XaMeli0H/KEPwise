import { describe, expect, it } from "vitest";
import {
  ACT_ODOMETER_JUMP_WARN_KM,
  actCorrectionRefusal,
  actOdometerUnchanged,
  actOdometerWarning,
  trackerConfirmsUnchanged,
  unchangedReasonOk,
} from "./odometer-rules";

describe("actOdometerWarning — предупреждение у поля пробега в акте", () => {
  it("лишняя цифра (KW BL 421, 05.10): 1 111 395 при 111 155 — скачок", () => {
    expect(actOdometerWarning(1_111_395, 111_155)).toBe("jump");
  });
  it("обычная неделя езды — без вопроса, граница включительно", () => {
    expect(actOdometerWarning(111_155 + 800, 111_155)).toBeNull();
    expect(actOdometerWarning(111_155 + ACT_ODOMETER_JUMP_WARN_KM, 111_155)).toBeNull();
    expect(actOdometerWarning(111_155 + ACT_ODOMETER_JUMP_WARN_KM + 1, 111_155)).toBe("jump");
  });
  it("тот же пробег — без вопроса; меньше — «ниже текущего»", () => {
    expect(actOdometerWarning(111_155, 111_155)).toBeNull();
    expect(actOdometerWarning(111_154, 111_155)).toBe("below");
  });
  it("машина без пробега (новая, импорт без числа) — сравнивать не с чем, молчим", () => {
    expect(actOdometerWarning(250_000, 0)).toBeNull();
    expect(actOdometerWarning(250_000, null)).toBeNull();
  });
  it("пустое поле или ноль — это другая ошибка (odoZeroReading), не предупреждение", () => {
    expect(actOdometerWarning(0, 100_000)).toBeNull();
    expect(actOdometerWarning(Number.NaN, 100_000)).toBeNull();
  });
});

describe("actCorrectionRefusal — верное число при исправлении пробега акта", () => {
  it("ниже числа в акте — ради этого исправление и есть", () => {
    expect(actCorrectionRefusal(111_395, 1_111_395)).toBeNull();
  });
  it("то же число, что в акте, — исправлять нечего", () => {
    expect(actCorrectionRefusal(1_111_395, 1_111_395)).toBe("odoActSameValue");
  });
  it("мусор и потолок — как у любого показания", () => {
    expect(actCorrectionRefusal(0, 1_111_395)).toBe("odoBadReading");
    expect(actCorrectionRefusal(123_456_789, 1_111_395)).toBe("odoBadReading");
  });
});

describe("actOdometerUnchanged — водитель сдаёт машину с прежним пробегом", () => {
  const last = { odometer: 127_731, recordedAt: "2026-10-01T06:19:07Z" };
  const at = (iso: string) => Date.parse(iso);

  it("KW BL 76 (прод, 29.10): то же число через 28 дней — неизменный пробег", () => {
    expect(actOdometerUnchanged(127_731, last, at("2026-10-29T06:09:25Z"))).toBe(true);
  });
  it("выдача и возврат в один день — честный ноль, не трогаем", () => {
    expect(actOdometerUnchanged(127_731, last, at("2026-10-01T18:00:00Z"))).toBe(false);
  });
  it("граница — ровно сутки включительно", () => {
    expect(actOdometerUnchanged(127_731, last, at("2026-10-02T06:19:06Z"))).toBe(false);
    expect(actOdometerUnchanged(127_731, last, at("2026-10-02T06:19:07Z"))).toBe(true);
  });
  it("число изменилось — проверять нечего, хоть +1 км", () => {
    expect(actOdometerUnchanged(127_732, last, at("2026-10-29T06:09:25Z"))).toBe(false);
  });
  it("дробное число округляется так же, как запись в журнал", () => {
    expect(actOdometerUnchanged(127_731.4, last, at("2026-10-29T06:09:25Z"))).toBe(true);
  });
  it("у машины нет живых точек (импорт без пробега) — сравнивать не с чем", () => {
    expect(actOdometerUnchanged(127_731, null, at("2026-10-29T06:09:25Z"))).toBe(false);
  });
  it("пустое поле или ноль — это другая ошибка (odoZeroReading)", () => {
    expect(actOdometerUnchanged(0, last, at("2026-10-29T06:09:25Z"))).toBe(false);
    expect(actOdometerUnchanged(Number.NaN, last, at("2026-10-29T06:09:25Z"))).toBe(false);
  });
});

describe("unchangedReasonOk — причина «машина не ездила»", () => {
  it("нужна осмысленная строка: пробелы и пара букв не считаются", () => {
    expect(unchangedReasonOk("   ")).toBe(false);
    expect(unchangedReasonOk("ok")).toBe(false);
    expect(unchangedReasonOk(null)).toBe(false);
    expect(unchangedReasonOk("Водитель болел, машина стояла у дома")).toBe(true);
  });
  it("не длиннее 500 символов", () => {
    expect(unchangedReasonOk("x".repeat(500))).toBe(true);
    expect(unchangedReasonOk("x".repeat(501))).toBe(false);
  });
});

describe("trackerConfirmsUnchanged — прибор подтверждает простой", () => {
  const now = Date.parse("2026-10-29T06:09:25Z");
  it("свежее показание трекера с тем же числом — машина правда стоит", () => {
    expect(trackerConfirmsUnchanged(127_731, { km: 127_731, at: "2026-10-29T05:00:00Z" }, now)).toBe(true);
  });
  it("трекер видел другое число — не подтверждение", () => {
    expect(trackerConfirmsUnchanged(127_731, { km: 128_900, at: "2026-10-29T05:00:00Z" }, now)).toBe(false);
  });
  it("показание трекера старше суток — не подтверждение", () => {
    expect(trackerConfirmsUnchanged(127_731, { km: 127_731, at: "2026-10-27T05:00:00Z" }, now)).toBe(false);
  });
  it("трекера нет — не подтверждение", () => {
    expect(trackerConfirmsUnchanged(127_731, null, now)).toBe(false);
  });
});
