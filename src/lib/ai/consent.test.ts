// Согласие на ИИ-функции (272): чистая логика двух дат и куки демо.
import { describe, expect, it } from "vitest";
import { consentState, effectiveConsentAt, parseConsentCookie } from "./consent";

describe("effectiveConsentAt — действует, если дано и не отозвано", () => {
  it("нет профиля или дат — null", () => {
    expect(effectiveConsentAt(null)).toBeNull();
    expect(effectiveConsentAt(undefined)).toBeNull();
    expect(effectiveConsentAt({ ai_consent_at: null, ai_consent_revoked_at: null })).toBeNull();
    // Профиль из старого кода без колонок (до миграции 272) — тоже «не спрашивали».
    expect(effectiveConsentAt({})).toBeNull();
  });

  it("дано и не отозвано — дата согласия", () => {
    expect(effectiveConsentAt({ ai_consent_at: "2026-10-19T10:00:00.000Z", ai_consent_revoked_at: null })).toBe(
      "2026-10-19T10:00:00.000Z",
    );
  });

  it("отозвано — null, хотя дата согласия осталась (п. 4 прогулки)", () => {
    expect(
      effectiveConsentAt({ ai_consent_at: "2026-10-19T10:00:00.000Z", ai_consent_revoked_at: "2026-10-20T08:00:00.000Z" }),
    ).toBeNull();
  });
});

describe("consentState — статус для секции в Профиле", () => {
  it("три состояния", () => {
    expect(consentState({ ai_consent_at: null, ai_consent_revoked_at: null })).toBe("none");
    expect(consentState({ ai_consent_at: "2026-10-19T10:00:00.000Z", ai_consent_revoked_at: null })).toBe("granted");
    expect(
      consentState({ ai_consent_at: "2026-10-19T10:00:00.000Z", ai_consent_revoked_at: "2026-10-20T08:00:00.000Z" }),
    ).toBe("revoked");
  });

  it("отзыв без согласия (битые данные) — как «не дано»", () => {
    expect(consentState({ ai_consent_at: null, ai_consent_revoked_at: "2026-10-20T08:00:00.000Z" })).toBe("none");
  });
});

describe("parseConsentCookie — кука демо-аккаунта", () => {
  it("валидная дата ISO — как есть", () => {
    expect(parseConsentCookie("2026-10-19T10:00:00.000Z")).toBe("2026-10-19T10:00:00.000Z");
  });

  it("пусто, мусор, не дата — null (кука подделана или стара)", () => {
    expect(parseConsentCookie(undefined)).toBeNull();
    expect(parseConsentCookie("")).toBeNull();
    expect(parseConsentCookie("yes")).toBeNull();
    expect(parseConsentCookie("1")).toBeNull();
    expect(parseConsentCookie("2026-13-45")).toBeNull();
  });
});
