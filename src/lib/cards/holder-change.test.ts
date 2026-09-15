import { describe, expect, it } from "vitest";
import { LOCALES, messages } from "@/lib/i18n/messages";
import {
  CARD_CREATED_NOTE_KEY,
  IMPORT_HOLDER_NOTE_KEY,
  IMPORT_ROLLBACK_NOTE_KEY,
  holderChangeHandovers,
  statusReturnNoteKey,
} from "./holder-change";

describe("statusReturnNoteKey", () => {
  it("утеря, блокировка и архив снимают держателя — у каждого своя пометка", () => {
    expect(statusReturnNoteKey("lost")).toBe("fcNoteLost");
    expect(statusReturnNoteKey("blocked")).toBe("fcNoteBlocked");
    expect(statusReturnNoteKey("archived")).toBe("fcNoteArchived");
  });

  it("активная карта держателя не теряет", () => {
    expect(statusReturnNoteKey("active")).toBeNull();
  });
});

describe("holderChangeHandovers", () => {
  const d = "2026-09-16";
  const note = "Импорт файла";

  it("без изменения держателя журнал не трогаем", () => {
    expect(holderChangeHandovers("e1", "e1", d, note)).toEqual([]);
    expect(holderChangeHandovers(null, null, d, note)).toEqual([]);
  });

  it("смена держателя — returned прежнему, затем issued новому, одной датой", () => {
    expect(holderChangeHandovers("e1", "e2", d, note)).toEqual([
      { action: "returned", employee_id: "e1", occurred_on: d, note },
      { action: "issued", employee_id: "e2", occurred_on: d, note },
    ]);
  });

  it("первый держатель — только issued; снятие — только returned", () => {
    expect(holderChangeHandovers(null, "e2", d, note).map((r) => r.action)).toEqual(["issued"]);
    expect(holderChangeHandovers("e1", null, d, note).map((r) => r.action)).toEqual(["returned"]);
  });

  it("снятие держателя статусом — один returned с пометкой статуса", () => {
    expect(holderChangeHandovers("e1", null, d, "Карта утеряна")).toEqual([
      { action: "returned", employee_id: "e1", occurred_on: d, note: "Карта утеряна" },
    ]);
  });
});

describe("пометки журнала", () => {
  it("каждая пометка есть во всех шести локалях — запись читают на своём языке", () => {
    const keys = [
      CARD_CREATED_NOTE_KEY,
      IMPORT_HOLDER_NOTE_KEY,
      IMPORT_ROLLBACK_NOTE_KEY,
      statusReturnNoteKey("lost")!,
      statusReturnNoteKey("blocked")!,
      statusReturnNoteKey("archived")!,
    ];
    for (const key of keys) {
      for (const locale of LOCALES) {
        expect(messages[locale][key], `${key} отсутствует в ${locale}`).toBeTruthy();
      }
    }
  });
});
