// `?add=printer` (пришли по «Добавить» из листа печати): блок «Принтеры фирмы» открыт сразу
// с формой нового принтера; без параметра — свёрнут.
import { cleanup, render, screen } from "@testing-library/react";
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
