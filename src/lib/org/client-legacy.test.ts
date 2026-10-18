import { describe, expect, it } from "vitest";
import { legacyListCode } from "./client-legacy";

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
