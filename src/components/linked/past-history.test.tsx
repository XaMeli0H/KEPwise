import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import type { PastSegment } from "@/lib/linked/logic";

const openRecord = vi.fn<(...a: unknown[]) => Promise<void>>(async () => {});
vi.mock("@/lib/actions/linked-records", () => ({
  openRecordInOtherCompany: (...a: unknown[]) => openRecord(...a),
}));

const { PastHistory } = await import("./past-history");
const ru = messagesFor("ru");
const A = "00000000-0000-0000-0000-00000000000a";
const B = "00000000-0000-0000-0000-00000000000b";
const CARD_A = "aaaaaaaa-0000-4000-8000-000000000001";
const CARD_B = "bbbbbbbb-0000-4000-8000-000000000002";

const seg = (over: Partial<PastSegment>): PastSegment => ({
  companyName: "Alpha GmbH", from: null, to: "2026-10-07", orgId: A, recordId: CARD_A, ongoing: false, canOpen: true,
  ...over,
});

function show(segments: PastSegment[]) {
  return render(
    <I18nProvider locale="ru" messages={ru}>
      <PastHistory kind="vehicle" segments={segments} />
    </I18nProvider>,
  );
}

afterEach(() => {
  cleanup();
  openRecord.mockClear();
});

describe("PastHistory", () => {
  it("пусто — блока нет", () => {
    const { container } = show([]);
    expect(container.textContent).toBe("");
  });

  it("отрезки: «до …», «…–…» и хвост «с …»", () => {
    show([
      seg({}),
      seg({ companyName: "Beta GmbH", from: "2026-10-07", to: "2026-10-20", orgId: B, recordId: CARD_B, canOpen: false }),
      seg({ companyName: "Alpha GmbH", from: "2026-10-20", to: "2026-10-25", ongoing: true, canOpen: false }),
    ]);
    expect(screen.getByText("до 07.10.2026 — фирма «Alpha GmbH»")).toBeTruthy();
    expect(screen.getByText("07.10.2026–20.10.2026 — фирма «Beta GmbH»")).toBeTruthy();
    expect(screen.getByText("с 20.10.2026 — фирма «Alpha GmbH»")).toBeTruthy();
  });

  it("без членства в фирме — текст отрезка без кнопки", () => {
    show([seg({ canOpen: false })]);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("кнопка спрашивает окном приложения и открывает запись В ТОЙ фирме", async () => {
    show([seg({})]);
    fireEvent.click(screen.getByRole("button", { name: "Открыть в фирме «Alpha GmbH»" }));
    // Сначала вопрос — действие ещё не вызвано.
    expect(screen.getByText("Переключиться в фирму «Alpha GmbH» и открыть там эту карточку?")).toBeTruthy();
    expect(openRecord).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Переключиться" }));
    await waitFor(() => expect(openRecord).toHaveBeenCalledWith("vehicle", CARD_A));
  });

  it("отмена в окне — никуда не переключаемся", async () => {
    show([seg({})]);
    fireEvent.click(screen.getByRole("button", { name: "Открыть в фирме «Alpha GmbH»" }));
    fireEvent.click(screen.getByRole("button", { name: "Отмена" }));
    await waitFor(() => expect(screen.queryByText(/и открыть там эту карточку/)).toBeNull());
    expect(openRecord).not.toHaveBeenCalled();
  });
});
