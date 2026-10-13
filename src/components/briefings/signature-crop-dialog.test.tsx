// Рамка бумажной подписи (/qa 13.10): отказ сервера виден В РАМКЕ, а у приёмной
// ведомости рамка предупреждает, что сохранение её закроет.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import { SignatureCropDialog } from "./signature-crop-dialog";

const ru = messagesFor("ru");
beforeAll(() => {
  URL.createObjectURL = vi.fn(() => "blob:x");
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => cleanup());

function renderDialog(props: Partial<Parameters<typeof SignatureCropDialog>[0]> = {}) {
  render(
    <I18nProvider locale="ru" messages={ru}>
      <SignatureCropDialog
        file={new File(["x"], "a.jpg", { type: "image/jpeg" })}
        name="Ion Popescu"
        busy={false}
        onSave={vi.fn()}
        onRetake={vi.fn()}
        onCancel={vi.fn()}
        {...props}
      />
    </I18nProvider>,
  );
}

describe("SignatureCropDialog", () => {
  it("в заголовке — чья подпись; отказ сервера показан внутри рамки", () => {
    renderDialog({ error: ru.briefingPaperSignatureEmpty });
    expect(screen.getByRole("dialog").getAttribute("aria-label")).toContain("Ion Popescu");
    expect(screen.getByRole("alert").textContent).toBe(ru.briefingPaperSignatureEmpty);
    // «Переснять» и «Отмена» на месте — рамка не закрылась.
    expect(screen.getByRole("button", { name: ru.briefingCropRetake })).toBeTruthy();
  });

  it("приёмная ведомость: предупреждение, что сохранение её закроет; у обычной его нет", () => {
    renderDialog({ closesOnSave: true });
    expect(screen.getByText(ru.briefingCropAutoClose)).toBeTruthy();
    cleanup();
    renderDialog();
    expect(screen.queryByText(ru.briefingCropAutoClose)).toBeNull();
  });
});
