import { describe, expect, it } from "vitest";
import { LOCALES, messages } from "@/lib/i18n/messages";
import {
  CARD_CREATED_NOTE_KEY,
  IMPORT_HOLDER_NOTE_KEY,
  IMPORT_ROLLBACK_NOTE_KEY,
  MOVED_NOTE_KEY,
  changedCardNumbers,
  holderChangeHandovers,
  movedCardReturns,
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

describe("changedCardNumbers", () => {
  it("номер не менялся — пересчитывать нечего", () => {
    expect(changedCardNumbers("482682", "482682")).toEqual([]);
    // Края обрезаем: в реестре номер мог лежать с лишним пробелом.
    expect(changedCardNumbers(" 482682 ", "482682")).toEqual([]);
    expect(changedCardNumbers(null, "")).toEqual([]);
    expect(changedCardNumbers(undefined, undefined)).toEqual([]);
  });

  // Старый — чтобы строки отцепились от карты, новый — чтобы подцепились те, у которых
  // карты сейчас нет вовсе (card_id = null, ищутся только по card_number_raw).
  it("номер изменился — нужны и старый, и новый; пробелы внутри значащие", () => {
    expect(changedCardNumbers("482682", "7008 4412 0001")).toEqual(["482682", "7008 4412 0001"]);
  });

  it("одной стороны нет — берём только существующую", () => {
    expect(changedCardNumbers(null, "482682")).toEqual(["482682"]);
    expect(changedCardNumbers("482682", null)).toEqual(["482682"]);
    expect(changedCardNumbers("", "  482682  ")).toEqual(["482682"]);
  });
});

describe("movedCardReturns", () => {
  const d = "2026-09-16";
  const note = "Сотрудник переехал";
  /** Локации компании того, кто делает переезд. Чужая компания сюда не входит. */
  const company = ["berlin", "leipzig"];
  const cards = [
    { id: "left", organization_id: "berlin", current_holder_id: "e1" },
    { id: "moved-with-him", organization_id: "leipzig", current_holder_id: "e1" },
    { id: "someone-else", organization_id: "berlin", current_holder_id: "e2" },
    { id: "at-base", organization_id: "berlin", current_holder_id: null },
  ];

  it("возврат пишется только по картам ПОКИНУТОЙ локации и только этого человека", () => {
    expect(movedCardReturns(cards, "e1", "leipzig", d, note, company)).toEqual([
      { cardId: "left", orgId: "berlin", row: { action: "returned", employee_id: "e1", occurred_on: d, note } },
    ]);
  });

  it("переезд без карт в покинутой локации журнал не трогает", () => {
    expect(movedCardReturns(cards, "e2", "berlin", d, note, company)).toEqual([]);
    expect(movedCardReturns([], "e1", "leipzig", d, note, company)).toEqual([]);
  });

  // Карта чужой компании: id сотрудника приходит от клиента, а RLS чтения карт стоит на
  // member_org_ids() — она не ограничена одной компанией. Запись в чужую организацию идёт
  // под сервисным ключом, поэтому список локаций своей компании — белый список, не украшение.
  it("карта организации ВНЕ компании не попадает в журнал даже с тем же держателем", () => {
    const foreign = [
      { id: "foreign", organization_id: "other-company-org", current_holder_id: "e1" },
      ...cards,
    ];
    expect(movedCardReturns(foreign, "e1", "leipzig", d, note, company).map((r) => r.orgId)).toEqual(["berlin"]);
    expect(movedCardReturns(foreign, "e1", "leipzig", d, note, [])).toEqual([]);
  });
});

describe("пометки журнала", () => {
  it("каждая пометка есть во всех шести локалях — запись читают на своём языке", () => {
    const keys = [
      CARD_CREATED_NOTE_KEY,
      IMPORT_HOLDER_NOTE_KEY,
      IMPORT_ROLLBACK_NOTE_KEY,
      MOVED_NOTE_KEY,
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
