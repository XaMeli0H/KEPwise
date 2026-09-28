// QA-8: экран «Собрать подписи» не открывается пустым без объяснения.
import { describe, expect, it } from "vitest";
import { defaultOnlyPending, roundEmptyReason } from "./round-filter";
import type { BriefingParticipantStatus } from "@/types/database";

const rows = (...s: BriefingParticipantStatus[]) => s.map((status) => ({ status }));

describe("фильтр «Только неподписавшие» по умолчанию", () => {
  it("включён у черновика с правом и неподписавшими", () => {
    expect(defaultOnlyPending(true, rows("pending", "signed"))).toBe(true);
  });
  it("выключен у закрытой/аннулированной или без права (editable=false)", () => {
    expect(defaultOnlyPending(false, rows("pending", "signed"))).toBe(false);
    expect(defaultOnlyPending(false, rows("signed", "absent"))).toBe(false);
  });
  it("выключен, когда неподписавших нет", () => {
    expect(defaultOnlyPending(true, rows("signed", "paper", "absent"))).toBe(false);
    expect(defaultOnlyPending(true, rows())).toBe(false);
  });
});

describe("почему список пуст", () => {
  it("живых строк нет — «0 из 0», пересобрать состав", () => {
    expect(roundEmptyReason(rows(), true, 0)).toBe("no_participants");
    expect(roundEmptyReason(rows("voided"), false, 0)).toBe("no_participants");
  });
  it("фильтр спрятал всех — «Неподписавших нет»", () => {
    expect(roundEmptyReason(rows("signed", "absent"), true, 0)).toBe("all_hidden");
  });
  it("пусто только из-за поиска — без плашки", () => {
    expect(roundEmptyReason(rows("pending"), true, 0)).toBeNull();
    expect(roundEmptyReason(rows("signed"), false, 0)).toBeNull();
  });
  it("список не пуст — без плашки", () => {
    expect(roundEmptyReason(rows("pending"), true, 1)).toBeNull();
  });
});
