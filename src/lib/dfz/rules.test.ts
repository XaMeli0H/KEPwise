import { describe, expect, it } from "vitest";
import type { DfzCopy } from "./copies";
import {
  canActivate,
  canConfirm,
  canDiscardQr,
  canInvalidate,
  canIssue,
  canMarkQr,
  canRevoke,
  canWaive,
  notBefore,
} from "./rules";

function copy(employeeId: string, status: DfzCopy["status"]): DfzCopy {
  return { employeeId, status, since: "2026-11-02", linkSent: false, reliefUntil: null, issuedEventId: status === "waived" ? "" : "e1" };
}

const base = {
  state: "active" as const,
  copies: [] as DfzCopy[],
  employeeId: "emp1",
  employeeArchived: false,
  on: "2026-11-05",
  lastPairDate: null as string | null,
};

describe("canIssue", () => {
  it("активный оригинал, копии нет — можно", () => {
    expect(canIssue(base)).toBeNull();
  });
  it("оригинал не в приложении — errDfzNotActive", () => {
    expect(canIssue({ ...base, state: "qr_issued" })).toBe("errDfzNotActive");
    expect(canIssue({ ...base, state: "none" })).toBe("errDfzNotActive");
    expect(canIssue({ ...base, state: "invalid" })).toBe("errDfzNotActive");
  });
  it("архивный сотрудник — errDfzEmployeeArchived", () => {
    expect(canIssue({ ...base, employeeArchived: true })).toBe("errDfzEmployeeArchived");
  });
  it("повторная выдача тому же — errDfzCopyExists (ждёт и подтверждена)", () => {
    expect(canIssue({ ...base, copies: [copy("emp1", "pending")] })).toBe("errDfzCopyExists");
    expect(canIssue({ ...base, copies: [copy("emp1", "confirmed")] })).toBe("errDfzCopyExists");
  });
  it("копия у другого или отметка «без приложения» у этого — не мешает", () => {
    expect(canIssue({ ...base, copies: [copy("emp2", "pending")] })).toBeNull();
    expect(canIssue({ ...base, copies: [copy("emp1", "waived")] })).toBeNull();
  });
  it("дата раньше последней по паре — errDfzBeforeLast; тот же день — можно", () => {
    expect(canIssue({ ...base, lastPairDate: "2026-11-06" })).toBe("errDfzBeforeLast");
    expect(canIssue({ ...base, lastPairDate: "2026-11-05" })).toBeNull();
  });
  it("по другой паре позже — не мешает (lastPairDate только своей пары)", () => {
    // Вызывающий передаёт lastDateForPair(events, employeeId): события другого
    // сотрудника сюда не попадают — подмена задним числом проходит.
    expect(canIssue({ ...base, lastPairDate: null })).toBeNull();
  });
});

describe("canRevoke / canConfirm / canWaive", () => {
  it("отозвать можно копию на руках", () => {
    expect(canRevoke([copy("emp1", "pending")], "emp1")).toBeNull();
    expect(canRevoke([copy("emp1", "confirmed")], "emp1")).toBeNull();
  });
  it("копии нет или «без приложения» — errDfzNoCopy", () => {
    expect(canRevoke([], "emp1")).toBe("errDfzNoCopy");
    expect(canRevoke([copy("emp2", "pending")], "emp1")).toBe("errDfzNoCopy");
    expect(canRevoke([copy("emp1", "waived")], "emp1")).toBe("errDfzNoCopy");
  });
  it("подтвердить можно только ждущую копию", () => {
    expect(canConfirm([copy("emp1", "pending")], "emp1")).toBeNull();
    expect(canConfirm([copy("emp1", "confirmed")], "emp1")).toBe("errDfzNoCopy");
    expect(canConfirm([], "emp1")).toBe("errDfzNoCopy");
  });
  it("«без приложения» нельзя при копии на руках", () => {
    expect(canWaive([], "emp1")).toBeNull();
    expect(canWaive([copy("emp1", "pending")], "emp1")).toBe("errDfzCopyExists");
    expect(canWaive([copy("emp1", "confirmed")], "emp1")).toBe("errDfzCopyExists");
  });
});

describe("оригинал", () => {
  it("QR-код: из none и invalid — да, из active — errDfzAlreadyActive, повтор QR — да", () => {
    expect(canMarkQr("none")).toBeNull();
    expect(canMarkQr("invalid")).toBeNull();
    expect(canMarkQr("qr_issued")).toBeNull();
    expect(canMarkQr("active")).toBe("errDfzAlreadyActive");
  });
  it("в приложении: из none и qr_issued; из active — уже; из invalid — только через новый QR", () => {
    expect(canActivate("none")).toBeNull();
    expect(canActivate("qr_issued")).toBeNull();
    expect(canActivate("active")).toBe("errDfzAlreadyActive");
    expect(canActivate("invalid")).toBe("errDfzNeedNewQr");
  });
  it("QR не использован — только из qr_issued", () => {
    expect(canDiscardQr("qr_issued")).toBeNull();
    expect(canDiscardQr("none")).toBe("errDfzNoQr");
    expect(canDiscardQr("active")).toBe("errDfzNoQr");
  });
  it("оригинал удалён — только из active", () => {
    expect(canInvalidate("active")).toBeNull();
    expect(canInvalidate("qr_issued")).toBe("errDfzNotActive");
    expect(canInvalidate("invalid")).toBe("errDfzNotActive");
    expect(canInvalidate("none")).toBe("errDfzNotActive");
  });
  it("дата оригинала не раньше последнего события", () => {
    expect(notBefore("2026-11-05", null)).toBeNull();
    expect(notBefore("2026-11-05", "2026-11-05")).toBeNull();
    expect(notBefore("2026-11-04", "2026-11-05")).toBe("errDfzBeforeLast");
  });
});
