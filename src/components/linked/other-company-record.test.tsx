import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";

const openRecord = vi.fn<(...a: unknown[]) => Promise<void>>(async () => {});
vi.mock("@/lib/actions/linked-records", () => ({
  openRecordInOtherCompany: (...a: unknown[]) => openRecord(...a),
}));

const { OtherCompanyRecord } = await import("./other-company-record");
const ru = messagesFor("ru");
const ID = "11111111-2222-4333-8444-555555555555";

function screenFor(placeName: string | null = null) {
  return render(
    <I18nProvider locale="ru" messages={ru}>
      <OtherCompanyRecord kind="vehicle" recordId={ID} companyName="Beta GmbH" placeName={placeName} currentName="Alpha GmbH" homeHref="/tools" />
    </I18nProvider>,
  );
}

afterEach(() => {
  cleanup();
  openRecord.mockClear();
});

describe("OtherCompanyRecord", () => {
  it("называет фирму записи и текущую фирму", () => {
    screenFor();
    expect(screen.getByText("Эта запись в фирме «Beta GmbH» — переключиться?")).toBeTruthy();
    expect(screen.getByText(/Сейчас ты в «Alpha GmbH»/)).toBeTruthy();
  });

  it("запись в локации — локация рядом с фирмой", () => {
    screenFor("Bremen");
    expect(screen.getByText("Эта запись в фирме «Beta GmbH · Bremen» — переключиться?")).toBeTruthy();
  });

  it("кнопка «Переключиться» зовёт действие с видом и id записи — не организацией", async () => {
    screenFor();
    fireEvent.click(screen.getByRole("button", { name: "Переключиться" }));
    await waitFor(() => expect(openRecord).toHaveBeenCalledWith("vehicle", ID));
  });

  it("есть путь назад — ссылка домой", () => {
    screenFor();
    expect(screen.getByRole("link", { name: "На главную" }).getAttribute("href")).toBe("/tools");
  });
});
