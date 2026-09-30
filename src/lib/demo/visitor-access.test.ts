import { describe, expect, it } from "vitest";
import { demoVisitorAccess } from "./seed";

describe("права посетителя демо", () => {
  it("закрыты команда, KEPgeo и настройки компании; ответственные — только смотреть", () => {
    const a = demoVisitorAccess();
    for (const k of ["team", "kepgeo", "depots", "telematics", "billing", "org", "admin"]) expect(a[k], k).toBeUndefined();
    expect(a.responsibilities).toBe("view");
    expect(a.fleet).toBe("edit");
    expect(a.marktzugang).toBe("edit");
    expect(a.ai).toBeUndefined();
  });
});
