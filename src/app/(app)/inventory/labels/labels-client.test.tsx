// `?add=printer` (пришли по «Добавить» из листа печати): блок «Принтеры фирмы» открыт сразу
// с формой нового принтера; без параметра — свёрнут. Лента — только картинками для
// приложения Brother: PDF ленты нет (07.10), PDF — только у листа A4.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/site", () => ({ siteUrl: "https://kepwise.de" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/actions/inventory", () => ({ markLabelsApplied: vi.fn() }));
vi.mock("@/lib/actions/inventory-label-profiles", () => ({
  createLabelProfile: vi.fn(),
  deleteLabelProfile: vi.fn(),
  updateLabelProfile: vi.fn(),
}));

const { LabelsClient } = await import("./labels-client");
const { I18nProvider } = await import("@/lib/i18n/context");
const { messagesFor } = await import("@/lib/i18n/messages");

const ru = messagesFor("ru");
Element.prototype.scrollIntoView = vi.fn();

function view(openPrinterForm?: boolean) {
  render(
    <I18nProvider locale="ru" messages={ru}>
      <LabelsClient items={[]} canEdit readOnly={false} profiles={[]} companyId="c1" observer={false} preselect={null} openPrinterForm={openPrinterForm} />
    </I18nProvider>,
  );
}

afterEach(() => cleanup());

describe("LabelsClient: ?add=printer", () => {
  it("openPrinterForm — блок раскрыт, форма нового принтера на экране", () => {
    view(true);
    expect(screen.getByRole("button", { name: new RegExp(ru.invLblPrinters) }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText(ru.invLblPrinterName)).toBeTruthy();
  });

  it("без параметра — блок свёрнут, формы нет", () => {
    view();
    expect(screen.getByRole("button", { name: new RegExp(ru.invLblPrinters) }).getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText(ru.invLblPrinterName)).toBeNull();
  });
});

describe("LabelsClient: лента — только картинки", () => {
  const p24 = { id: "p24", name: "Büro", model: "PT-P750W", tape_mm: 24, updated_at: "2026-10-07T10:00:00Z" };
  const rows = [{ id: "i1", number: "INV-00001", name: "Bohrer", place: "Büro", own: false, applied: false, qrCode: "7KM2QX9A" }];
  const render2 = () =>
    render(
      <I18nProvider locale="ru" messages={ru}>
        <LabelsClient items={rows} canEdit readOnly={false} profiles={[p24]} companyId="c1" observer={false} preselect={null} />
      </I18nProvider>,
    );

  it("профиль ленты выбран по умолчанию: «Подготовить картинки» и строка «печатай с телефона», PDF нет", () => {
    localStorage.clear();
    render2();
    expect(screen.getByRole("button", { name: /Подготовить картинки \(1\)/ })).toBeTruthy();
    expect(screen.getByText(ru.invLblTapeFromPhone)).toBeTruthy();
    expect(screen.queryByRole("button", { name: ru.invLblCreate })).toBeNull();
  });

  it("лист A4 — PDF есть, картинок нет", () => {
    localStorage.clear();
    render2();
    fireEvent.click(screen.getAllByRole("radio").find((r) => r.closest("label")!.textContent!.includes("70 × 37"))!);
    expect(screen.getByRole("button", { name: ru.invLblCreate })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Подготовить картинки/ })).toBeNull();
  });
});
