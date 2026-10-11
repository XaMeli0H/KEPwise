import { describe, expect, it } from "vitest";
import { nextStage, prevStage, repairActions, vehicleStatusFor, type RepairStage } from "./repair-stage";

describe("nextStage / prevStage", () => {
  it("goes forward new → in_progress → done", () => {
    expect(nextStage("new")).toBe("in_progress");
    expect(nextStage("in_progress")).toBe("done");
    expect(nextStage("done")).toBeNull();
    expect(nextStage("cancelled")).toBeNull();
  });
  it("goes back done → in_progress → new", () => {
    expect(prevStage("done", "repair")).toBe("in_progress");
    expect(prevStage("in_progress", "repair")).toBe("new");
    expect(prevStage("new", "repair")).toBeNull();
    expect(prevStage("cancelled", "repair")).toBeNull();
  });
  it("a recorded work was never in progress: no step back", () => {
    expect(prevStage("done", "recorded")).toBeNull();
  });
});

describe("repairActions", () => {
  const rights = { maintenanceEdit: true };
  const none = { maintenanceEdit: false };
  const mk = (
    status: RepairStage,
    o: Partial<{
      kind: "repair" | "recorded";
      liveParts: number;
      stockPartsEver: number;
      isMine: boolean;
      vehicleArchived: boolean;
    }> = {},
  ) => ({ status, kind: "repair" as const, liveParts: 0, stockPartsEver: 0, isMine: false, vehicleArchived: false, ...o });

  it("master: new repair can advance, cancel and be deleted", () => {
    const a = repairActions(mk("new"), rights);
    expect(a).toMatchObject({ advance: true, stepBack: false, cancel: true, restore: false, delete: true });
  });
  it("author without workshop right deletes his own empty new repair", () => {
    const a = repairActions(mk("new", { isMine: true }), none);
    expect(a.delete).toBe(true);
    expect(a.advance).toBe(false);
    expect(a.cancel).toBe(false);
  });
  it("delete is false with live parts, even for the master", () => {
    expect(repairActions(mk("new", { isMine: true, liveParts: 1 }), none).delete).toBe(false);
    expect(repairActions(mk("new", { liveParts: 2 }), rights).delete).toBe(false);
  });
  it("delete is false once a stock part was ever written off, even if removed", () => {
    expect(repairActions(mk("new", { stockPartsEver: 1 }), rights).delete).toBe(false);
    expect(repairActions(mk("new", { isMine: true, stockPartsEver: 1 }), none).delete).toBe(false);
    expect(repairActions(mk("done", { kind: "recorded", stockPartsEver: 2 }), rights).delete).toBe(false);
  });
  it("recorded done can be cancelled by the master, a plain done cannot", () => {
    expect(repairActions(mk("done", { kind: "recorded" }), rights).cancel).toBe(true);
    expect(repairActions(mk("done", { kind: "recorded" }), none).cancel).toBe(false);
    expect(repairActions(mk("done"), rights).cancel).toBe(false);
  });
  it("a cancelled recorded work cannot be restored", () => {
    expect(repairActions(mk("cancelled", { kind: "recorded" }), rights).restore).toBe(false);
    expect(repairActions(mk("cancelled"), rights).restore).toBe(true);
  });
  it("stranger without the right cannot delete someone else's repair", () => {
    expect(repairActions(mk("new"), none).delete).toBe(false);
  });
  it("in progress: parts can be added, cancel and step back allowed", () => {
    const a = repairActions(mk("in_progress", { liveParts: 3 }), rights);
    expect(a).toMatchObject({ advance: true, stepBack: true, cancel: true, addParts: true, delete: false });
  });
  it("done is closed (253): view only, the way to change it is a step back", () => {
    const a = repairActions(mk("done", { liveParts: 2, stockPartsEver: 1 }), rights);
    expect(a).toEqual({
      advance: false,
      stepBack: true,
      cancel: false,
      restore: false,
      delete: false,
      addParts: false,
      removeParts: false,
      // Деньги — не содержание работы: цена запчасти и счёт правятся и у закрытого.
      setPartPrice: true,
      editDone: false,
      editMoney: true,
    });
  });
  it("money edit: only a closed real repair, also on an archived vehicle; recorded work edits in place", () => {
    expect(repairActions(mk("done", { vehicleArchived: true }), rights)).toMatchObject({ editMoney: true, stepBack: false });
    expect(repairActions(mk("done", { kind: "recorded" }), rights)).toMatchObject({ editMoney: false, editDone: true });
    expect(repairActions(mk("in_progress"), rights).editMoney).toBe(false);
    expect(repairActions(mk("done"), none).editMoney).toBe(false);
  });
  it("recorded done: no step back, can be deleted by the master", () => {
    const a = repairActions(mk("done", { kind: "recorded" }), rights);
    expect(a).toMatchObject({ stepBack: false, editDone: true, delete: true, cancel: true });
  });
  it("cancelled: only restore", () => {
    expect(repairActions(mk("cancelled"), rights)).toEqual({
      advance: false,
      stepBack: false,
      cancel: false,
      restore: true,
      delete: false,
      addParts: false,
      removeParts: false,
      setPartPrice: false,
      editDone: false,
      editMoney: false,
    });
  });
  it("a «new» repair that came back from work keeps its parts: they can be removed (not added), so it is not a dead end", () => {
    const a = repairActions(mk("new", { liveParts: 2, stockPartsEver: 1 }), rights);
    // Удалить нельзя (не пуст, было списание), добавить нельзя (этап), но убрать — можно: 248 repair_remove_part.
    expect(a).toMatchObject({ delete: false, addParts: false, removeParts: true, cancel: true });
    expect(repairActions(mk("in_progress"), rights).removeParts).toBe(true);
    expect(repairActions(mk("done"), rights).removeParts).toBe(false);
    expect(repairActions(mk("done", { kind: "recorded" }), rights)).toMatchObject({ removeParts: true, addParts: true });
    expect(repairActions(mk("cancelled", { kind: "recorded" }), rights).removeParts).toBe(false);
    // Автор без права мастерской запчасти не трогает.
    expect(repairActions(mk("new", { liveParts: 1, isMine: true }), none).removeParts).toBe(false);
  });
  it("a cancelled recorded work is not a dead end: the master deletes it (248: stage check is for kind = repair only)", () => {
    const a = repairActions(mk("cancelled", { kind: "recorded" }), rights);
    expect(a).toMatchObject({ delete: true, restore: false, cancel: false, addParts: false, editDone: false });
    expect(repairActions(mk("cancelled", { kind: "recorded" }), none).delete).toBe(false);
    // Было складское списание — журнал склада ссылается на запчасть, удалить нельзя.
    expect(repairActions(mk("cancelled", { kind: "recorded", stockPartsEver: 1 }), rights).delete).toBe(false);
  });
  it("archived vehicle: the repair only moves towards closure — no step back, no restore", () => {
    const arch = { vehicleArchived: true };
    expect(repairActions(mk("in_progress", arch), rights)).toMatchObject({
      advance: true,
      stepBack: false,
      cancel: true,
      addParts: true,
    });
    // Закрыт и без шага назад: завершённый ремонт архивной машины не правится вовсе.
    expect(repairActions(mk("done", arch), rights)).toMatchObject({ stepBack: false, editDone: false, addParts: false });
    expect(repairActions(mk("cancelled", arch), rights).restore).toBe(false);
    expect(repairActions(mk("new", arch), rights)).toMatchObject({ advance: true, cancel: true, delete: true });
    expect(repairActions(mk("done", { kind: "recorded", ...arch }), rights)).toMatchObject({ cancel: true, delete: true });
  });
  it("no workshop right and not the author: nothing allowed", () => {
    const a = repairActions(mk("in_progress"), none);
    expect(Object.values(a).every((v) => v === false)).toBe(true);
  });
});

describe("vehicleStatusFor", () => {
  it("any in_progress repair → in_maintenance", () => {
    expect(vehicleStatusFor([{ status: "new" }, { status: "in_progress" }], "active")).toBe("in_maintenance");
  });
  it("only new repairs → out_of_service", () => {
    expect(vehicleStatusFor([{ status: "new" }], "active")).toBe("out_of_service");
  });
  it("no open repairs → the status before", () => {
    expect(vehicleStatusFor([], "active")).toBe("active");
    expect(vehicleStatusFor([], "reserved")).toBe("reserved");
  });
  it("before = broken or in repair → at_base", () => {
    expect(vehicleStatusFor([], "out_of_service")).toBe("at_base");
    expect(vehicleStatusFor([], "in_maintenance")).toBe("at_base");
  });
});
