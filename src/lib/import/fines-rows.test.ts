import { describe, expect, it } from "vitest";
import { planFineRows, type FineRowContext } from "./fines-rows";
import type { FineCandidate } from "./schema";

const person = (id: string, first: string, last: string, archived_at: string | null = null) => ({
  id,
  first_name: first,
  last_name: last,
  full_name: `${first} ${last}`,
  archived_at,
});

function ctx(over: Partial<FineRowContext> = {}): FineRowContext {
  return {
    organizationId: "org1",
    orgNames: ["Sigma Logistik GmbH"],
    vehicles: [{ id: "v1", plate_number: "KW BL 420" }],
    people: [person("e1", "Rudolf", "Deutzer")],
    periods: new Map([["e1", [{ starts_on: "2020-01-01", ends_on: null }]]]),
    existingCaseKeys: new Set(),
    existingFallbackKeys: new Set(),
    importDay: "2026-10-26",
    tz: "Europe/Berlin",
    locale: "de",
    ...over,
  };
}

const row = (over: Partial<FineCandidate> = {}): FineCandidate => ({
  occurred_on: "2026-07-01",
  occurred_time: "09:30",
  case_number: "A-1",
  violation: "Geschwindigkeitsüberschreitung (17 km/h)",
  plate: "KW BL 420",
  driver: "",
  amount: 35,
  status: "",
  ...over,
});

const one = (r: Partial<FineCandidate>, c = ctx()) => planFineRows([row(r)], c)[0];

describe("planFineRows", () => {
  it("машина из парка по любому написанию номера", () => {
    const r = one({ plate: "kW BL  420" });
    expect(r.note.vehicle).toBe("linked");
    expect(r.insert?.vehicle_id).toBe("v1");
    expect(r.insert?.plate_text).toBe("kW BL 420");
  });

  it("номер у двух машин — текст и ambiguous", () => {
    const r = one({}, ctx({ vehicles: [{ id: "v1", plate_number: "KW BL 420" }, { id: "v2", plate_number: "KWBL420" }] }));
    expect(r.note.vehicle).toBe("ambiguous");
    expect(r.insert?.vehicle_id).toBeNull();
  });

  it("имя «Deutzer R.» привязывает единственного сотрудника в периоде работы", () => {
    const r = one({ driver: "Deutzer R." });
    expect(r.note.driver).toBe("linked");
    expect(r.insert).toMatchObject({ driver_id: "e1", driver_source: "manual", driver_name: "Deutzer R." });
  });

  it("сотрудник принят позже нарушения — текст и later_hire", () => {
    const c = ctx({ periods: new Map([["e1", [{ starts_on: "2026-09-01", ends_on: null }]]]) });
    const r = one({ driver: "Deutzer R." }, c);
    expect(r.note.driver).toBe("later_hire");
    expect(r.insert).toMatchObject({ driver_id: null, driver_name: "Deutzer R." });
  });

  it("три брата Curarari A. — ambiguous", () => {
    const c = ctx({ people: ["Adrian", "Andrei", "Alin"].map((n, i) => person(`c${i}`, n, "Curarari")) });
    const r = one({ driver: "Curarari A." }, c);
    expect(r.note.driver).toBe("ambiguous");
    expect(r.insert?.driver_id).toBeNull();
  });

  it("название фирмы в колонке водителя — driver_unresolved", () => {
    const a = one({ driver: "BRO LOGISTIK GmbH" }, ctx({ orgNames: ["BRO LOGISTIK GmbH"] }));
    expect(a.note.driver).toBe("company");
    expect(a.insert).toMatchObject({ driver_unresolved: true, driver_name: "BRO LOGISTIK GmbH" });
    const b = one({ driver: "Sigma" });
    expect(b.note.driver).toBe("company");
    expect(b.insert?.driver_unresolved).toBe(true);
  });

  it("Versandt с датой → forwarded_on точный", () => {
    const r = one({ status: "Versandt", status_on: "2026-07-10" });
    expect(r.insert).toMatchObject({ forwarded_on: "2026-07-10", estimated_dates: [] });
  });

  it("Versandt без даты → forwarded_on = importDay и estimated_dates", () => {
    const r = one({ status: "Versandt" });
    expect(r.insert).toMatchObject({ forwarded_on: "2026-10-26", estimated_dates: ["forwarded_on"] });
    expect(r.note.warnings).toContain("estimated_date");
  });

  it("Bezahlt с Versand Datum → paid_on и estimated_dates", () => {
    const r = one({ status: "Bezahlt", status_on: "2026-07-10" });
    expect(r.insert).toMatchObject({ paid_on: "2026-07-10", estimated_dates: ["paid_on"] });
  });

  it("Bezahlt am 11.07.2022 → paid_on точный", () => {
    const r = one({ occurred_on: "2022-07-01", status: "Bezahlt am 11.07.2022" });
    expect(r.insert).toMatchObject({ paid_on: "2022-07-11", estimated_dates: [] });
  });

  it("Bezahlt при сумме «?» → paid_on не ставится, предупреждение paid_without_amount, note содержит «Status in Tabelle: Bezahlt»", () => {
    const r = one({ status: "Bezahlt", amount: "?" });
    expect(r.insert?.paid_on).toBeNull();
    expect(r.insert?.charged_to_driver).toBe(false);
    expect(r.note.warnings).toContain("paid_without_amount");
    expect(r.insert?.note).toContain("Status in Tabelle: Bezahlt");
  });

  it("Bezahlt Privat с суммой → charged_to_driver и charged_amount = amount", () => {
    const r = one({ status: "Privat Bezahlt", amount: 50, status_on: "2026-07-05" });
    expect(r.insert).toMatchObject({ charged_to_driver: true, charged_amount: 50, paid_on: "2026-07-05" });
  });

  it("дата отправки раньше нарушения → отброшена в note, estimated", () => {
    const r = one({ status: "Versandt", status_on: "2026-06-01" });
    expect(r.note.warnings).toContain("date_before_offence");
    expect(r.insert).toMatchObject({ forwarded_on: "2026-10-26", estimated_dates: ["forwarded_on"] });
    expect(r.insert?.note).toContain("Datum in Tabelle: 2026-06-01");
  });

  it("дата из будущего отбрасывается", () => {
    const r = one({ status: "Versandt", status_on: "2027-01-01" });
    expect(r.note.warnings).toContain("date_in_future");
  });

  it("строка без даты → skip no_date", () => {
    const r = one({ occurred_on: "" });
    expect(r.note).toMatchObject({ action: "skip", code: "no_date" });
    expect(r.insert).toBeNull();
  });

  it("строка без номера машины → skip plate_required", () => {
    const r = one({ plate: "  " });
    expect(r.note).toMatchObject({ action: "skip", code: "plate_required" });
  });

  it("повтор дела с одной машиной сливается: последняя строка побеждает, прежние даты в note, mergedFrom=3", () => {
    const out = planFineRows(
      [
        row({ status: "Versandt", status_on: "2026-07-05" }),
        row({ status: "Versandt", status_on: "2026-07-08" }),
        row({ status: "Bezahlt", status_on: "2026-07-20" }),
      ],
      ctx(),
    );
    expect(out).toHaveLength(3);
    expect(out[0].note).toMatchObject({ action: "skip", code: "merged_away" });
    expect(out[1].note.code).toBe("merged_away");
    expect(out[2].note).toMatchObject({ action: "create", mergedFrom: 3 });
    expect(out[2].insert?.paid_on).toBe("2026-07-20");
    expect(out[2].insert?.note).toContain("Frühere Zustellungen: 05.07.2026, 08.07.2026");
  });

  it("повтор дела с разными машинами остаётся двумя строками", () => {
    const out = planFineRows([row(), row({ plate: "OTHER 1" })], ctx());
    expect(out.map((o) => o.note.action)).toEqual(["create", "create"]);
  });

  it("дело уже есть в базе → duplicate (skip по умолчанию)", () => {
    const r = one({ case_number: "a-1" }, ctx({ existingCaseKeys: new Set(["A-1"]) }));
    expect(r.note).toMatchObject({ action: "skip", code: "duplicate" });
  });

  it("пустой номер дела: дубль по дню+номеру+сумме", () => {
    const c = ctx({ existingFallbackKeys: new Set(["2026-07-01|KWBL420|35"]) });
    expect(one({ case_number: "" }, c).note.code).toBe("duplicate");
    expect(one({ case_number: "", amount: 36 }, c).note.action).toBe("create");
  });

  it("вид «u elektronischer Geraet» → secondary_kind phone, note с исходным текстом", () => {
    const r = one({ violation: "Geschwindigkeitsüberschreitung u elektronischer Geraet" });
    expect(r.insert).toMatchObject({ kind: "speed", secondary_kind: "phone" });
    expect(r.insert?.note).toContain("Verstoßart in Tabelle: Geschwindigkeitsüberschreitung u elektronischer Geraet");
  });

  it("время-доля суток из ячейки читается как HH:MM", () => {
    const a = one({ occurred_time: "0.5" });
    const b = one({ occurred_time: "12:00" });
    expect(a.insert?.occurred_at).toBe(b.insert?.occurred_at);
  });

  it("amountMissing только для корзины «к оплате»", () => {
    expect(one({ driver: "Deutzer R.", amount: "?" }).note.amountMissing).toBe(true);
    expect(one({ driver: "Deutzer R.", amount: "?", status: "Versandt" }).note.amountMissing).toBe(false);
  });

  it("результат выровнен со входом, пользовательская заметка идёт первой", () => {
    const out = planFineRows([row({ note: "Мой текст", violation: "Unbekannt" })], ctx());
    expect(out[0].insert?.note.split("\n")[0]).toBe("Мой текст");
  });
});
