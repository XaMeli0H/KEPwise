import { describe, expect, it } from "vitest";
import { entryNeedsReason, shouldRenewSupport, supportEntryState } from "./support-request";

describe("supportEntryState", () => {
  it("своя организация — всегда own, независимо от согласия и запросов", () => {
    expect(
      supportEntryState({ isOwnOrg: true, supportEnabled: false, requestPending: true }),
    ).toBe("own");
    expect(
      supportEntryState({ isOwnOrg: true, supportEnabled: true, requestPending: false }),
    ).toBe("own");
  });

  it("согласие включено — вход, даже если висит старый pending", () => {
    expect(
      supportEntryState({ isOwnOrg: false, supportEnabled: true, requestPending: true }),
    ).toBe("enter");
    expect(
      supportEntryState({ isOwnOrg: false, supportEnabled: true, requestPending: false }),
    ).toBe("enter");
  });

  it("согласия нет, запрос отправлен — pending", () => {
    expect(
      supportEntryState({ isOwnOrg: false, supportEnabled: false, requestPending: true }),
    ).toBe("pending");
  });

  it("согласия нет и запроса нет — request", () => {
    expect(
      supportEntryState({ isOwnOrg: false, supportEnabled: false, requestPending: false }),
    ).toBe("request");
  });
});

describe("entryNeedsReason", () => {
  it("своя организация и открытый доступ — входим молча", () => {
    expect(entryNeedsReason("own")).toBe(false);
    expect(entryNeedsReason("enter")).toBe(false);
  });

  it("доступ закрыт — причина обязательна, её увидит клиент", () => {
    expect(entryNeedsReason("request")).toBe(true);
  });

  it("пока запрос висит, спрашивать причину заново незачем", () => {
    expect(entryNeedsReason("pending")).toBe(false);
  });
});

describe("shouldRenewSupport", () => {
  const observer = { observerMode: true, supportEnabled: true };

  it("продлевает, когда до конца часа осталось мало", () => {
    expect(shouldRenewSupport({ ...observer, minutesLeft: 4 })).toBe(true);
    expect(shouldRenewSupport({ ...observer, minutesLeft: 0 })).toBe(true);
  });

  it("не дёргает продление в начале сессии", () => {
    expect(shouldRenewSupport({ ...observer, minutesLeft: 59 })).toBe(false);
    expect(shouldRenewSupport({ ...observer, minutesLeft: 6 })).toBe(false);
  });

  it("клиент отключил доступ — молча не продлеваем, это его решение", () => {
    expect(
      shouldRenewSupport({ observerMode: true, supportEnabled: false, minutesLeft: 0 }),
    ).toBe(false);
  });

  it("в своей организации продлевать нечего", () => {
    expect(
      shouldRenewSupport({ observerMode: false, supportEnabled: true, minutesLeft: 0 }),
    ).toBe(false);
  });
});
