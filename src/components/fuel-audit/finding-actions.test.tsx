// Кнопки решения у находки и поле комментария: под ним строка о том, что комментарий попадёт
// в отчёт руководителю (полный отчёт PDF к итогу месяца, спек 2026-11-12) — у любого решения.
// С 13.11.2026 объяснение обязательно не только у критичной находки, но и у трёх заметных
// («две подряд», «нерабочий день», «праздник») — `noteRequired`.
// Без провайдера словаря `t` отдаёт ключ: по ключам и проверяем.
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/actions/fuel-audit", () => ({
  assignFindingVehicle: vi.fn(async () => ({ ok: true })),
  getFindingDetails: vi.fn(async () => ({ ok: true, data: { assign: null, reassign: null } })),
  reassignFindingVehicle: vi.fn(async () => ({ ok: true })),
  setFindingStatus: vi.fn(async () => ({ ok: true })),
}));

import { getFindingDetails, reassignFindingVehicle, setFindingStatus } from "@/lib/actions/fuel-audit";
import { FindingActions } from "./finding-actions";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const props = { id: "f1", status: "open" as const, note: "", noteRequired: null, transactionId: "t1", canRebind: true };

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
    render(<FindingActions {...props} noteRequired="hard" />);
    fireEvent.click(screen.getByRole("button", { name: "fuelVerdictOk" }));
    expect(screen.getByText("auditNoteToReport")).toBeTruthy();
    expect(screen.getByText("fuelVerdictNoteHard")).toBeTruthy();
    expect(screen.queryByText("fuelVerdictNoteRule")).toBeNull();
  });
});

describe("FindingActions: объяснение у «двух подряд», «нерабочего дня» и «праздника»", () => {
  it("обычная заметная: «В порядке» сохраняется одним нажатием, без формы", async () => {
    render(<FindingActions {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "fuelVerdictOk" }));
    await waitFor(() => expect(setFindingStatus).toHaveBeenCalledWith("f1", "ok", ""));
    expect(screen.queryByPlaceholderText("auditNoteHint")).toBeNull();
  });

  it("«В порядке» не сохраняет сразу, а открывает обязательное поле со своей подсказкой", () => {
    render(<FindingActions {...props} noteRequired="rule" />);
    fireEvent.click(screen.getByRole("button", { name: "fuelVerdictOk" }));
    expect(setFindingStatus).not.toHaveBeenCalled();
    const field = screen.getByPlaceholderText("auditNoteHint") as HTMLInputElement;
    expect(field.required).toBe(true);
    // Слово «критичная» у заметной находки было бы неправдой: подсказка своя.
    expect(screen.getByText("fuelVerdictNoteRule")).toBeTruthy();
    expect(screen.queryByText("fuelVerdictNoteHard")).toBeNull();
  });

  it("пробелы — не объяснение: решение не уходит, человек видит причину", () => {
    render(<FindingActions {...props} noteRequired="rule" />);
    fireEvent.click(screen.getByRole("button", { name: "fuelVerdictViolation" }));
    const field = screen.getByPlaceholderText("auditNoteHint");
    fireEvent.change(field, { target: { value: "   " } });
    fireEvent.submit(field.closest("form")!);
    expect(setFindingStatus).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe("findingNoteRequired");
  });

  it("с объяснением решение уходит вместе с текстом", async () => {
    render(<FindingActions {...props} noteRequired="rule" />);
    fireEvent.click(screen.getByRole("button", { name: "fuelVerdictOk" }));
    const field = screen.getByPlaceholderText("auditNoteHint");
    fireEvent.change(field, { target: { value: "Воскресная смена по графику" } });
    fireEvent.submit(field.closest("form")!);
    await waitFor(() => expect(setFindingStatus).toHaveBeenCalledWith("f1", "ok", "Воскресная смена по графику"));
  });

  it("«Вернуть» объяснения не требует", async () => {
    render(<FindingActions {...props} status="ok" note="" noteRequired="rule" />);
    fireEvent.click(screen.getByRole("button", { name: "fuelVerdictReturn" }));
    await waitFor(() => expect(setFindingStatus).toHaveBeenCalledWith("f1", "open", ""));
  });

  it("«Не та машина» с названной машиной — привязка: поле необязательно, подсказки «обязательно» нет", async () => {
    vi.mocked(getFindingDetails).mockResolvedValueOnce({
      ok: true,
      data: { assign: null, reassign: { vehicles: [{ id: "v2", plate_number: "KW BL 54", location: null, is_archived: false }] } },
    } as never);
    render(<FindingActions {...props} noteRequired="rule" />);
    fireEvent.click(screen.getByRole("button", { name: "fuelVerdictWrongVehicle" }));
    const select = (await screen.findByLabelText("fuelVerdictRightVehicle")) as HTMLSelectElement;
    // Машину ещё не назвали — это решение, и объяснение обязательно.
    expect(screen.getByText("fuelVerdictNoteRule")).toBeTruthy();
    fireEvent.change(select, { target: { value: "v2" } });
    const field = screen.getByPlaceholderText("auditNoteHint") as HTMLInputElement;
    expect(field.required).toBe(false);
    expect(screen.queryByText("fuelVerdictNoteRule")).toBeNull();
    fireEvent.submit(field.closest("form")!);
    await waitFor(() => expect(reassignFindingVehicle).toHaveBeenCalledWith("f1", "v2", ""));
    expect(setFindingStatus).not.toHaveBeenCalled();
  });
});

describe("FindingActions: прежнее объяснение при новом решении", () => {
  const withOld = { ...props, note: "Mit dem Fahrer besprochen", noteRequired: "rule" as const };

  it("поле начинается пустым: старый текст не уезжает в новое решение одним нажатием", () => {
    render(<FindingActions {...withOld} />);
    fireEvent.click(screen.getByRole("button", { name: "fuelVerdictOk" }));
    const field = screen.getByPlaceholderText("auditNoteHint") as HTMLInputElement;
    expect(field.value).toBe("");
    fireEvent.submit(field.closest("form")!);
    expect(setFindingStatus).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe("findingNoteRequired");
  });

  it("«Вставить прежнее объяснение» возвращает текст в поле — и кнопка уходит", async () => {
    render(<FindingActions {...withOld} />);
    fireEvent.click(screen.getByRole("button", { name: "fuelVerdictViolation" }));
    fireEvent.click(screen.getByRole("button", { name: "fuelVerdictReusePrev" }));
    const field = screen.getByPlaceholderText("auditNoteHint") as HTMLInputElement;
    expect(field.value).toBe("Mit dem Fahrer besprochen");
    expect(screen.queryByRole("button", { name: "fuelVerdictReusePrev" })).toBeNull();
    fireEvent.submit(field.closest("form")!);
    await waitFor(() => expect(setFindingStatus).toHaveBeenCalledWith("f1", "violation", "Mit dem Fahrer besprochen"));
  });

  it("прежнего объяснения нет — кнопки нет", () => {
    render(<FindingActions {...props} noteRequired="rule" />);
    fireEvent.click(screen.getByRole("button", { name: "fuelVerdictOk" }));
    expect(screen.queryByRole("button", { name: "fuelVerdictReusePrev" })).toBeNull();
  });

  it("«Вернуть» по-прежнему отправляет сохранённое объяснение, а не пустую строку", async () => {
    render(<FindingActions {...withOld} status="violation" />);
    fireEvent.click(screen.getByRole("button", { name: "fuelVerdictReturn" }));
    await waitFor(() => expect(setFindingStatus).toHaveBeenCalledWith("f1", "open", "Mit dem Fahrer besprochen"));
  });

  it("обычная заметная с прежним текстом: «В порядке» одним нажатием прежний текст не стирает", async () => {
    render(<FindingActions {...props} note="Tankstelle an der Tour" />);
    fireEvent.click(screen.getByRole("button", { name: "fuelVerdictOk" }));
    await waitFor(() => expect(setFindingStatus).toHaveBeenCalledWith("f1", "ok", "Tankstelle an der Tour"));
  });
});
