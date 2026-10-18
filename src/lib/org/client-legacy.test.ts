import { describe, expect, it } from "vitest";
import { legacyListCode, legacyPayloadKeys } from "./client-legacy";

describe("legacyListCode", () => {
  it("старый код GLS из открытой вкладки → AUFTRAGGEBER", () => {
    expect(legacyListCode("GLS")).toBe("AUFTRAGGEBER");
  });
  it("новые и незнакомые коды — как есть", () => {
    expect(legacyListCode("AUFTRAGGEBER")).toBe("AUFTRAGGEBER");
    expect(legacyListCode("BNETZA")).toBe("BNETZA");
    expect(legacyListCode("toString")).toBe("toString");
  });
});

describe("legacyPayloadKeys", () => {
  it("старые ключи → новые, новый побеждает", () => {
    expect(legacyPayloadKeys({ glsTaskNo: "A", glsTaskStatus: "S", glsClaimNo: "C", x: 1 })).toEqual({ clientTaskNo: "A", clientTaskStatus: "S", clientClaimNo: "C", x: 1 });
    expect(legacyPayloadKeys({ glsTaskNo: "OLD", clientTaskNo: "NEW" })).toEqual({ clientTaskNo: "NEW" });
  });
});
