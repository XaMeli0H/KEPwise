import { describe, expect, it } from "vitest";
import {
  canEditFuelIn,
  cardMoveTargets,
  cleanVoidReason,
  holderAfterVoid,
  moveCardErrorKey,
  voidableHandoverId,
  voidHandoverErrorKey,
  voidBlocker,
  handoverDateFloor,
  handoverDateError,
  handoverDateDbErrorKey,
  restorableLabel,
  VOID_BLOCK_KEY,
} from "./corrections";

const depots = [
  { id: "head", name: "" },
  { id: "sud", name: "Depot Süd" },
  { id: "nord", name: "Depot Nord" },
];

describe("перенос карты: куда можно (198)", () => {
  it("одна локация — пункта меню нет", () => {
    expect(cardMoveTargets([depots[0]], "head", [])).toEqual([]);
  });

  it("только другие локации, где есть право записи «Топливо»", () => {
    const got = cardMoveTargets(depots, "head", [
      { organization_id: "sud", is_owner: false, module_access: { fuel: "edit" } },
      { organization_id: "nord", is_owner: false, module_access: { fuel: "view" } },
      { organization_id: "head", is_owner: false, module_access: { fuel: "edit" } },
    ]);
    expect(got.map((d) => d.id)).toEqual(["sud"]);
  });

  it("владелец и админ пишут везде; пустые права — нигде", () => {
    expect(canEditFuelIn({ organization_id: "x", is_owner: true, module_access: {} })).toBe(true);
    expect(canEditFuelIn({ organization_id: "x", is_owner: false, module_access: { admin: "edit" } })).toBe(true);
    expect(canEditFuelIn({ organization_id: "x", is_owner: null, module_access: null })).toBe(false);
  });

  it("отказ базы — словами, карта на руках называется прямо", () => {
    expect(moveCardErrorKey("card_held")).toBe("errCardHeldMove");
    expect(moveCardErrorKey("card_number_taken")).toBe("errCardNumberTakenTarget");
    expect(moveCardErrorKey("same_location")).toBe("errSameLocation");
    expect(moveCardErrorKey("other_company")).toBe("errOtherCompany");
    expect(moveCardErrorKey("forbidden")).toBe("errNoRightsHere");
    expect(moveCardErrorKey("boom")).toBe("error");
  });
});

describe("отмена ошибочной передачи (198)", () => {
  const row = (id: string, occurred_on: string, created_at: string, voided_at: string | null = null) => ({
    id, occurred_on, created_at, voided_at,
  });

  it("пустой журнал или всё отменено — отменять нечего", () => {
    expect(voidableHandoverId([])).toBeNull();
    expect(voidableHandoverId([row("a", "2026-09-01", "2026-09-01T08:00:00Z", "2026-09-02T08:00:00Z")])).toBeNull();
  });

  it("последняя НЕотменённая: по дате на бумаге, потом по моменту ввода", () => {
    const rows = [
      row("old", "2026-09-01", "2026-09-05T08:00:00Z"),
      row("late-entry", "2026-09-03", "2026-09-03T08:00:00Z"),
      row("same-day-later", "2026-09-03", "2026-09-03T09:00:00Z"),
      row("voided", "2026-09-04", "2026-09-04T08:00:00Z", "2026-09-04T09:00:00Z"),
    ];
    expect(voidableHandoverId(rows)).toBe("same-day-later");
  });

  it("отменили выдачу — на базе; отменили возврат — снова у того, от кого приняли", () => {
    expect(holderAfterVoid({ action: "issued", employee_id: "e1" })).toBeNull();
    expect(holderAfterVoid({ action: "returned", employee_id: "e1" })).toBe("e1");
  });

  it("причина обязательна и не длиннее 500 знаков", () => {
    expect(cleanVoidReason("   ")).toBeNull();
    expect(cleanVoidReason(42)).toBeNull();
    expect(cleanVoidReason("x".repeat(501))).toBeNull();
    expect(cleanVoidReason("  выдали не тому ")).toBe("выдали не тому");
  });

  it("отказы базы — словами", () => {
    expect(voidHandoverErrorKey("not_latest")).toBe("errVoidNotLatest");
    expect(voidHandoverErrorKey("operation_split")).toBe("errVoidOperationSplit");
    expect(voidHandoverErrorKey("already_voided")).toBe("errVoidAlready");
    expect(voidHandoverErrorKey("void_reason_required")).toBe("errVoidReasonRequired");
    expect(voidHandoverErrorKey("card_not_active")).toBe("errVoidCardNotActive");
    expect(voidHandoverErrorKey("holder_unavailable")).toBe("errVoidHolderUnavailable");
  });
});

describe("QA 28.09: отмена, которую база не пропустит, не обещается (R4)", () => {
  const base = {
    handoverCreatedAt: "2026-09-20T10:00:00Z",
    lastMoveAt: null,
    holderAfterId: null,
    cardStatus: "active",
    holderAfterAvailable: true,
  };
  it("запись до переноса — «moved», даже если карта ушла бы на базу", () => {
    expect(voidBlocker({ ...base, lastMoveAt: "2026-09-21T08:00:00Z" })).toBe("moved");
    expect(voidBlocker({ ...base, lastMoveAt: "2026-09-19T08:00:00Z" })).toBeNull();
  });
  it("вернуть карту водителю нельзя, если карта не в работе или водителя здесь нет", () => {
    expect(voidBlocker({ ...base, holderAfterId: "e1", cardStatus: "blocked" })).toBe("notActive");
    expect(voidBlocker({ ...base, holderAfterId: "e1", holderAfterAvailable: false })).toBe("holderGone");
    expect(voidBlocker({ ...base, holderAfterId: "e1" })).toBeNull();
  });
  it("отмена выдачи (карта на базу) не зависит от статуса и штата", () => {
    expect(voidBlocker({ ...base, cardStatus: "blocked", holderAfterAvailable: false })).toBeNull();
  });
  it("у каждой причины — объяснение словами и код базы переводится", () => {
    expect(VOID_BLOCK_KEY).toEqual({
      moved: "errVoidMovedAfter",
      notActive: "errVoidCardNotActive",
      holderGone: "errVoidHolderUnavailable",
    });
    expect(voidHandoverErrorKey("moved_after")).toBe("errVoidMovedAfter");
  });
});

describe("QA 28.09: дата передачи не раньше переноса (T2)", () => {
  it("граница — позднее из последней записи и дня переноса", () => {
    expect(handoverDateFloor("2026-09-10", "2026-09-15")).toBe("2026-09-15");
    expect(handoverDateFloor("2026-09-20", "2026-09-15")).toBe("2026-09-20");
    expect(handoverDateFloor(null, "2026-09-15")).toBe("2026-09-15");
    expect(handoverDateFloor(undefined, undefined)).toBeNull();
  });
  it("отказ называет, какая граница нарушена", () => {
    expect(handoverDateError("2026-09-09", "2026-09-10", "2026-09-05")).toBe("errHandoverBeforeLast");
    expect(handoverDateError("2026-09-14", "2026-09-10", "2026-09-15")).toBe("errHandoverBeforeMove");
    expect(handoverDateError("2026-09-15", "2026-09-10", "2026-09-15")).toBeNull();
    expect(handoverDateDbErrorKey("ERROR: handover_before_move")).toBe("errHandoverBeforeMove");
    expect(handoverDateDbErrorKey("handover_before_last")).toBe("errHandoverBeforeLast");
    expect(handoverDateDbErrorKey("card_not_available")).toBeNull();
  });
});

describe("QA 28.09: метку при переносе обратно предлагаем вернуть (U4)", () => {
  const move = { from_org_id: "head", label_before: "KURIER 3" };
  it("только в ту локацию, откуда карту привезли, и только карте без метки", () => {
    expect(restorableLabel(move, "head", "")).toBe("KURIER 3");
    expect(restorableLabel(move, "sud", "")).toBeNull();
    expect(restorableLabel(move, "head", "KURIER 9")).toBeNull();
    expect(restorableLabel({ ...move, label_before: "" }, "head", "")).toBeNull();
    expect(restorableLabel(null, "head", "")).toBeNull();
  });
});
