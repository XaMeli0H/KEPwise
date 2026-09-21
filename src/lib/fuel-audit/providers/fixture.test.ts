import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { INVOICE_FIXTURE } from "./__fixtures__/path";

describe("опора счёта", () => {
  it("файл лежит в репозитории и не пустой", () => {
    const buf = readFileSync(INVOICE_FIXTURE);
    expect(buf.length).toBeGreaterThan(5_000);
    expect(buf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
  });
});
