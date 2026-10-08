// U5 (/qa 08.10): PDF-список следует чипу локации — `?loc=` только при выбранном чипе.
import { describe, expect, it } from "vitest";
import { listPdfHref } from "./list-href";

describe("listPdfHref", () => {
  it("чип выбран — ?loc= с id депо", () => {
    expect(listPdfHref("/api/lists/vehicles", "S")).toBe("/api/lists/vehicles?loc=S");
    expect(listPdfHref("/api/lists/employees", "a b&c")).toBe("/api/lists/employees?loc=a%20b%26c");
  });
  it("без чипа (обычный режим, «Все») — адрес прежний", () => {
    expect(listPdfHref("/api/lists/vehicles", null)).toBe("/api/lists/vehicles");
    expect(listPdfHref("/api/lists/vehicles", "")).toBe("/api/lists/vehicles");
    expect(listPdfHref("/api/lists/vehicles", undefined)).toBe("/api/lists/vehicles");
  });
});
