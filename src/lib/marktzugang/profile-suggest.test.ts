import { describe, expect, it } from "vitest";
import { profileSuggestions, type SuggestDoc } from "./profile-suggest";

const doc = (doc_type: string, extracted: Record<string, unknown>, issued_on = "2026-07-01", status = "ok"): SuggestDoc => ({ doc_type, extracted, issued_on, status });

describe("profileSuggestions — номера из документов в пустые поля", () => {
  const docs = [
    doc("PQ_CERT", { reference_number: "KEP010.62209", addressee_name: "BRO LOGISTIK GmbH" }, "2025-10-23"),
    doc("IHK", { reference_number: "445140", register_number: "HRB 14698" }, "2025-10-02"),
    doc("UB_KK", { betriebsnummer: "92386388" }),
  ];
  it("пустой профиль — подсказки по всем полям (прогон BRO)", () => {
    expect(profileSuggestions(docs, null)).toEqual({
      legal_name: "BRO LOGISTIK GmbH",
      pq_reg_nr: "KEP010.62209",
      ihk_ident: "445140",
      hr_number: "HRB 14698",
      betriebsnummer: "92386388",
    });
  });
  it("заполненное поле не подсказываем — расхождение ловят правила C", () => {
    const s = profileSuggestions(docs, { pq_reg_nr: "KEP010.1", betriebsnummer: "12345678", legal_name: "BRO Logistik GmbH" });
    expect(s.pq_reg_nr).toBeUndefined();
    expect(s.betriebsnummer).toBeUndefined();
    expect(s.legal_name).toBeUndefined();
    expect(s.ihk_ident).toBe("445140");
  });
  it("неподтверждённый документ и мусор в номере — не источник", () => {
    expect(profileSuggestions([doc("PQ_CERT", { reference_number: "KEP010.1" }, "2026-01-01", "needs_confirmation")], null)).toEqual({});
    expect(profileSuggestions([doc("UB_KK", { betriebsnummer: "226480019631001" })], null)).toEqual({});
  });
  it("из нескольких — самый свежий", () => {
    const s = profileSuggestions([doc("UB_KK", { betriebsnummer: "11111111" }, "2025-01-01"), doc("UB_KK", { betriebsnummer: "22222222" }, "2026-01-01")], null);
    expect(s.betriebsnummer).toBe("22222222");
  });
});
