import { describe, expect, it } from "vitest";
import {
  awaitingMyConfirmation,
  blockerKey,
  historySegments,
  linkSideFor,
  transferErrorCode,
} from "./logic";
import type { CompanyLinkSides, TransferJournalRow } from "./types";

const A = "00000000-0000-0000-0000-00000000000a";
const B = "00000000-0000-0000-0000-00000000000b";
const C = "00000000-0000-0000-0000-00000000000c";

const link = (over: Partial<CompanyLinkSides> = {}): CompanyLinkSides => ({
  company_a: A,
  company_b: B,
  status: "proposed",
  a_confirmed_at: null,
  b_confirmed_at: null,
  ...over,
});

describe("blockerKey", () => {
  it("ключ словаря = lnkBlock_ + код", () => {
    expect(blockerKey("handed_out")).toBe("lnkBlock_handed_out");
    expect(blockerKey("tracker_check_failed")).toBe("lnkBlock_tracker_check_failed");
  });
});

describe("transferErrorCode: отказы передачи", () => {
  it("номер в тексте переживает разбор (решение A)", () => {
    expect(transferErrorCode("… plate_taken:KW-BL 21")).toBe("lnkBlock_plate_taken:KW-BL 21");
    expect(transferErrorCode("vin_taken:WDB9066331S123456")).toBe("lnkBlock_vin_taken:WDB9066331S123456");
    expect(transferErrorCode("inventory_number_taken:INV-00042")).toBe("lnkBlock_inventory_number_taken:INV-00042");
  });

  it("каждый блокер превью отдаёт ключ lnkBlock_<код>", () => {
    for (const code of [
      "link_inactive", "forbidden", "handed_out", "open_repairs", "unsigned_damage", "open_tasks",
      "count_open", "qty_invalid", "place_other_org", "item_missing", "place_required",
      "target_item_invalid", "place_archived",
    ]) {
      expect(transferErrorCode(code)).toBe(`lnkBlock_${code}`);
    }
  });

  it("не путает код с похожим подстрочным: transfer_origin_forbidden ≠ forbidden", () => {
    expect(transferErrorCode("transfer_origin_forbidden")).toBe("lnkErr_transfer_origin_forbidden");
  });

  it("распознаёт код, обёрнутый текстом", () => {
    expect(transferErrorCode("Error: open_repairs (P0001)")).toBe("lnkBlock_open_repairs");
  });

  it("неизвестное уходит в общий разбор базы, а не в сырой текст", () => {
    expect(transferErrorCode("something odd")).toBe("errSaveFailed");
    // Нарушение политики — тот же отказ, что у остальных действий.
    expect(transferErrorCode("new row violates row-level security policy")).toBe("errNoRightsHere");
  });
});

describe("transferErrorCode: шаги связки", () => {
  it("коды связки — lnkErr_<код>", () => {
    for (const code of [
      "not_found", "invalid_argument", "accept_required", "same_company", "not_a_company",
      "link_exists", "link_closed", "already_confirmed",
    ]) {
      expect(transferErrorCode(code)).toBe(`lnkErr_${code}`);
    }
  });

  it("forbidden: у передачи — блокер, у связки — свой отказ", () => {
    expect(transferErrorCode("forbidden")).toBe("lnkBlock_forbidden");
    expect(transferErrorCode("forbidden", "link")).toBe("lnkErr_forbidden");
    expect(transferErrorCode("link_inactive", "link")).toBe("lnkBlock_link_inactive");
  });
});

describe("linkSideFor / awaitingMyConfirmation", () => {
  it("сторона определяется по id фирмы", () => {
    expect(linkSideFor(link(), A)).toBe("a");
    expect(linkSideFor(link(), B)).toBe("b");
    expect(linkSideFor(link(), C)).toBeNull();
  });

  it("ждёт ответа только сторона без отметки при proposed", () => {
    const l = link({ a_confirmed_at: "2026-10-07T10:00:00Z" });
    expect(awaitingMyConfirmation(l, A)).toBe(false);
    expect(awaitingMyConfirmation(l, B)).toBe(true);
    expect(awaitingMyConfirmation(l, C)).toBe(false);
    expect(awaitingMyConfirmation(link(), A)).toBe(true);
    expect(awaitingMyConfirmation(link(), B)).toBe(true);
  });

  it("закрытая или действующая связка ответа не ждёт", () => {
    for (const status of ["active", "declined", "dissolved"] as const) {
      expect(awaitingMyConfirmation(link({ status }), A)).toBe(false);
      expect(awaitingMyConfirmation(link({ status }), B)).toBe(false);
    }
  });
});

describe("historySegments", () => {
  const row = (over: Partial<TransferJournalRow>): TransferJournalRow => ({
    source_org: A,
    target_org: B,
    source_name: "Фирма А",
    target_name: "Фирма Б",
    transferred_at: "2026-10-07T09:00:00Z",
    object_key: "k",
    ...over,
  });

  it("А→Б→А: «А до 07.10» и «Б 07.10–20.10», текущая фирма не выводится", () => {
    const rows = [
      row({ transferred_at: "2026-10-20T08:00:00Z", source_org: B, target_org: A, source_name: "Фирма Б", target_name: "Фирма А" }),
      row({}),
    ]; // порядок входа не важен
    expect(historySegments(rows, "Фирма А", "2026-10-25")).toEqual([
      { companyName: "Фирма А", from: null, to: "2026-10-07", orgId: A },
      { companyName: "Фирма Б", from: "2026-10-07", to: "2026-10-20", orgId: B },
    ]);
  });

  it("одна передача: у получателя виден один отрезок прежней фирмы", () => {
    expect(historySegments([row({})], "Фирма Б", "2026-10-25")).toEqual([
      { companyName: "Фирма А", from: null, to: "2026-10-07", orgId: A },
    ]);
  });

  it("цепочка А→Б→В: два отрезка по порядку", () => {
    const rows = [
      row({}),
      row({ source_org: B, target_org: C, source_name: "Фирма Б", target_name: "Фирма В", transferred_at: "2026-10-12T08:00:00Z" }),
    ];
    expect(historySegments(rows, "Фирма В", "2026-10-25").map((s) => [s.companyName, s.from, s.to])).toEqual([
      ["Фирма А", null, "2026-10-07"],
      ["Фирма Б", "2026-10-07", "2026-10-12"],
    ]);
  });

  it("со стороны прежней фирмы показывает, куда карточка уехала: хвост до сегодня", () => {
    expect(historySegments([row({})], "Фирма А", "2026-10-25")).toEqual([
      { companyName: "Фирма А", from: null, to: "2026-10-07", orgId: A },
      { companyName: "Фирма Б", from: "2026-10-07", to: "2026-10-25", orgId: B },
    ]);
  });

  it("дата — по Берлину, а не по UTC: в 23:30 UTC уже следующий день", () => {
    const s = historySegments([row({ transferred_at: "2026-10-06T23:30:00Z" })], "Фирма Б", "2026-10-25");
    expect(s[0].to).toBe("2026-10-07");
  });

  it("удалённая фирма: orgId пуст, имя остаётся из снимка", () => {
    const s = historySegments([row({ source_org: null })], "Фирма Б", "2026-10-25");
    expect(s[0]).toEqual({ companyName: "Фирма А", from: null, to: "2026-10-07", orgId: null });
  });

  it("пустой журнал — пустой список", () => {
    expect(historySegments([], "Фирма А", "2026-10-25")).toEqual([]);
  });
});
