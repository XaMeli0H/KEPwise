// Отказ стража «как мяч» (238) у вещи — свой текст «Вещь передана…», а не машинный.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/session", () => ({}));

const { inventoryDbError } = await import("./require-server");

describe("inventoryDbError", () => {
  it("переданная вещь — текст про вещь с фирмой, где она сейчас", () => {
    const e = inventoryDbError({ code: "P0001", message: "transferred_record_locked:Alpha GmbH" });
    expect(e.digest).toBe("lnkErr_transferred_item_locked:Alpha GmbH");
  });

  it("прочие отказы — как раньше", () => {
    expect(inventoryDbError({ code: "P0001", message: "item_has_history" }).digest).toBe("invErrItemHasHistory");
  });
});
