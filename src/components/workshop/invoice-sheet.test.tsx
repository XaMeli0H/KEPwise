// Окно «Из счёта» у человека БЕЗ согласия на ИИ (прод 02.11, коллега в приложении):
// после выбора файла должен открыться диалог согласия, а «Отмена» — остаться живой.
// Раньше `ensure()` звался внутри `start(async …)` (useTransition): React 19 держит
// обновления состояния до конца действия, `setOpen(true)` провайдера не доезжал до экрана,
// а действие ждало ответа на невидимый диалог — форма молча замирала с выключенной «Отменой».
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import { AiConsentProvider } from "@/components/ai/ai-consent-provider";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }),
}));
vi.mock("@/lib/actions/workshop-invoice", () => ({
  bookInvoice: vi.fn(async () => ({ ok: true })),
  discardInvoice: vi.fn(async () => undefined),
}));
vi.mock("@/lib/actions/ai-consent", () => ({
  setAiConsent: vi.fn(async () => undefined),
}));
const uploadDirect = vi.fn(() => new Promise<{ path: string }>(() => {})); // загрузка «висит»: проверяем только шаг согласия
vi.mock("@/lib/storage/direct-upload", () => ({
  uploadDirect: (...a: unknown[]) => uploadDirect(...(a as [])),
  uploadErrorKey: () => null,
}));

const { InvoiceSheet } = await import("./invoice-sheet");
const ru = messagesFor("ru");

afterEach(cleanup);

function renderSheet(consented: boolean) {
  return render(
    <I18nProvider locale="ru" messages={ru}>
      <AiConsentProvider initial={consented}>
        <InvoiceSheet items={[]} suppliers={[]} companyId="c1" orgToday="2026-11-02" onClose={() => {}} />
      </AiConsentProvider>
    </I18nProvider>,
  );
}

const pickFile = () => {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  const file = new File([new Uint8Array(64)], "rechnung.jpg", { type: "image/jpeg" });
  fireEvent.change(input, { target: { files: [file] } });
};

describe("InvoiceSheet — согласие на ИИ", () => {
  it("без согласия: после выбора файла виден диалог согласия, «Отмена» не заблокирована, ИИ не зовётся", async () => {
    renderSheet(false);
    pickFile();
    await waitFor(() => expect(screen.getByRole("dialog", { name: new RegExp(ru.aiConsentTitle) })).toBeInTheDocument());
    const cancel = screen.getByRole("dialog", { name: ru.wsInvoiceTitle }).querySelector("button[type=button]:last-of-type")!;
    expect(cancel).toHaveTextContent(ru.cancel);
    expect(cancel).not.toBeDisabled();
    expect(uploadDirect).not.toHaveBeenCalled();
  });

  it("после «Согласен» разбор запускается: загрузка пошла, виден шаг «ИИ читает счёт»", async () => {
    renderSheet(false);
    pickFile();
    const agree = await screen.findByRole("button", { name: ru.aiConsentAgree });
    fireEvent.click(agree);
    await waitFor(() => expect(uploadDirect).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByText(ru.wsInvoiceParsing)).toBeInTheDocument());
  });

  it("с согласием диалог не показывается, разбор идёт сразу", async () => {
    uploadDirect.mockClear();
    renderSheet(true);
    pickFile();
    await waitFor(() => expect(uploadDirect).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("dialog", { name: new RegExp(ru.aiConsentTitle) })).toBeNull();
  });

  it("роут ответил aiNoAccess: названо право на ИИ, а не на мастерскую (17.11.2026)", async () => {
    uploadDirect.mockImplementationOnce(async () => ({ path: "inv/1.jpg" }));
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: "aiNoAccess" }), { status: 403 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      renderSheet(true);
      pickFile();
      expect(await screen.findByText(ru.aiNoAccess)).toBeInTheDocument();
      expect(screen.queryByText(ru.wsInvoiceNoRight)).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
