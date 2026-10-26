import { describe, expect, it } from "vitest";
import { payloadRowsFor } from "./wizard-payload";

describe("payloadRowsFor", () => {
  const rows = [
    { id: "a", plan: { code: "merged_away" } },
    { id: "b", plan: { code: "duplicate" } },
    { id: "c" },
    { id: "d" },
  ];

  it("слитый повтор штрафа уходит на сервер, даже будучи исключённым", () => {
    const out = payloadRowsFor("fines", rows, new Set(["fines:0", "fines:1", "fines:2"]));
    expect(out.map((r) => r.id)).toEqual(["a", "d"]);
  });

  it("в других разделах исключённые строки не уходят", () => {
    const out = payloadRowsFor("employees", rows, new Set(["employees:0", "employees:1"]));
    expect(out.map((r) => r.id)).toEqual(["c", "d"]);
  });

  it("без исключений уходит всё", () => {
    expect(payloadRowsFor("fines", rows, new Set())).toHaveLength(4);
  });
});
