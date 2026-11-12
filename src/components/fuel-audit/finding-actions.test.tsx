// Поле комментария у решения находки: под ним строка о том, что комментарий попадёт в отчёт
// руководителю (полный отчёт PDF к итогу месяца, спек 2026-11-12) — у любого решения.
// Без провайдера словаря `t` отдаёт ключ: по ключам и проверяем.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/actions/fuel-audit", () => ({
  assignFindingVehicle: vi.fn(),
  getFindingDetails: vi.fn(async () => ({ ok: true, data: { assign: null, reassign: null } })),
  reassignFindingVehicle: vi.fn(),
  setFindingStatus: vi.fn(async () => ({ ok: true })),
}));

import { FindingActions } from "./finding-actions";

afterEach(cleanup);

const props = { id: "f1", status: "open" as const, note: "", hard: false, transactionId: "t1", canRebind: true };

describe("FindingActions: подсказка под комментарием", () => {
  it("«Нарушение» открывает поле — под ним строка «попадёт в отчёт руководителю»", () => {
    render(<FindingActions {...props} />);
    expect(screen.queryByText("auditNoteToReport")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "fuelVerdictViolation" }));
    const hint = screen.getByText("auditNoteToReport");
    const field = screen.getByPlaceholderText("auditNoteHint");
    // Строка стоит под полем, в его же обёртке.
    expect(field.parentElement?.contains(hint)).toBe(true);
    expect(field.compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("у критичной «В порядке» (поле обязательно) — та же строка рядом с требованием комментария", () => {
    render(<FindingActions {...props} hard />);
    fireEvent.click(screen.getByRole("button", { name: "fuelVerdictOk" }));
    expect(screen.getByText("auditNoteToReport")).toBeTruthy();
    expect(screen.getByText("fuelVerdictNoteHard")).toBeTruthy();
  });
});
