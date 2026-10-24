// Окно согласия на ИИ с 24.10 открывается коротким (решение владельца): суть и кнопки;
// провайдер, регион и список шести функций — под «Was genau übermittelt wird».
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/layout/modal-inert", () => ({ ModalInert: () => null }));

const { AiConsentDialog } = await import("./ai-consent-dialog");
const { I18nProvider } = await import("@/lib/i18n/context");
const { messagesFor } = await import("@/lib/i18n/messages");

const de = messagesFor("de");

function mount() {
  return render(
    <I18nProvider locale="de" messages={de}>
      <AiConsentDialog pending={false} error={null} onAgree={() => {}} onDecline={() => {}} />
    </I18nProvider>,
  );
}

afterEach(cleanup);

describe("окно согласия на ИИ-функции", () => {
  it("свёрнуто: короткая суть, кнопки и ссылка на Datenschutz; список функций скрыт", () => {
    mount();
    expect(screen.getByText(/KI-Anbieter Anthropic/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Zustimmen" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Nicht jetzt" })).toBeTruthy();
    expect(screen.getByText("Mehr in der Datenschutzerklärung")).toBeTruthy();
    expect(screen.queryByText(/Marktzugang-Erkennung/)).toBeNull();
    expect(screen.queryByText(/EU-Standardvertragsklauseln/)).toBeNull();
  });

  it("«Was genau übermittelt wird» разворачивает полный текст и сворачивает обратно", () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: /Was genau übermittelt wird/ }));
    expect(screen.getByText(/Marktzugang-Erkennung/)).toBeTruthy();
    expect(screen.getByText(/EU-Standardvertragsklauseln/)).toBeTruthy();
    expect(screen.getByText(/jederzeit unter Einstellungen/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Einklappen/ }));
    expect(screen.queryByText(/Marktzugang-Erkennung/)).toBeNull();
  });
});
