import { describe, expect, it } from "vitest";
import { complaintsToClose, expiredExpected } from "./sweep";

const now = new Date("2026-10-18T02:30:00Z");
const DAY = 86_400_000;
const at = (msAgo: number) => new Date(now.getTime() - msAgo).toISOString();

describe("expiredExpected", () => {
  it("ровно `now − days` — входит; на миллисекунду моложе — нет", () => {
    const rows = [
      { id: "edge", status: "expected" as const, created_at: at(60 * DAY) },
      { id: "young", status: "expected" as const, created_at: at(60 * DAY - 1) },
      { id: "old", status: "expected" as const, created_at: at(90 * DAY) },
    ];
    expect(expiredExpected(rows, now, 60)).toEqual(["edge", "old"]);
  });

  it("только `expected`", () => {
    const rows = [
      { id: "o", status: "open" as const, created_at: at(200 * DAY) },
      { id: "n", status: "no_consequence" as const, created_at: at(200 * DAY) },
    ];
    expect(expiredExpected(rows, now, 60)).toEqual([]);
  });

  it("срок фирмы короче — закрывает раньше", () => {
    const rows = [{ id: "a", status: "expected" as const, created_at: at(8 * DAY) }];
    expect(expiredExpected(rows, now, 7)).toEqual(["a"]);
    expect(expiredExpected(rows, now, 60)).toEqual([]);
  });
});

describe("complaintsToClose", () => {
  it("жалоба закрывается, только если закрытое требование у неё единственное", () => {
    const closed = [
      { id: "w1", complaint_id: "c1" },
      { id: "w2", complaint_id: "c2" },
      { id: "w3", complaint_id: null },
    ];
    const counts = new Map([
      ["c1", 1],
      ["c2", 2],
    ]);
    expect(complaintsToClose(closed, counts)).toEqual([{ claimId: "w1", complaintId: "c1" }]);
  });
});
