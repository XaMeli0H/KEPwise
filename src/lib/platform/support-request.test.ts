import { describe, expect, it } from "vitest";
import { supportEntryState } from "./support-request";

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
