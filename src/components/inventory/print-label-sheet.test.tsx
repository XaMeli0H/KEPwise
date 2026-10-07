// Лист печати одной наклейки из карточки вещи: без запомненного выбора ничего не выбрано
// (первый профиль молча не берём); лента — только картинкой для приложения Brother (PDF
// ленты нет с 07.10), A4 — PDF; «Наклеено» — только после печати и только с правом правки.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/site", () => ({ siteUrl: "https://kepwise.de" }));
const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
const markLabelsApplied = vi.fn<(...a: unknown[]) => Promise<number>>(async () => 1);
vi.mock("@/lib/actions/inventory", () => ({ markLabelsApplied: (...a: unknown[]) => markLabelsApplied(...a) }));
const downloadSigned = vi.fn<(...a: unknown[]) => Promise<boolean>>(async () => true);
const downloadBlob = vi.fn<(...a: unknown[]) => Promise<void>>(async () => {});
vi.mock("@/lib/download/client", async (orig) => ({
  ...(await orig<typeof import("@/lib/download/client")>()),
  downloadSigned: (...a: unknown[]) => downloadSigned(...a),
  downloadBlob: (...a: unknown[]) => downloadBlob(...a),
}));

const { PrintLabelSheet } = await import("./print-label-sheet");
const { I18nProvider } = await import("@/lib/i18n/context");
const { messagesFor } = await import("@/lib/i18n/messages");
const { storageKey } = await import("@/lib/inventory/print-target-store");

const ru = messagesFor("ru");
const COMPANY = "c1";
const item = { id: "11111111-1111-4111-8111-111111111111", number: "INV-00001", name: "Bohrmaschine", qrCode: "7KM2QX9A" };
const p24 = { id: "p24", name: "Büro · P750W", model: "PT-P750W", tape_mm: 24, updated_at: "2026-10-07T10:00:00Z" };

function view(opts: { profiles?: (typeof p24)[]; canEdit?: boolean; readOnly?: boolean } = {}) {
  const onClose = vi.fn();
  render(
    <I18nProvider locale="ru" messages={ru}>
      <PrintLabelSheet
        item={item}
        title="Печать наклейки"
        profiles={opts.profiles ?? [p24]}
        companyId={COMPANY}
        canEdit={opts.canEdit ?? true}
        readOnly={opts.readOnly ?? false}
        onClose={onClose}
      />
    </I18nProvider>,
  );
  return onClose;
}

const pdfButton = () => screen.getByRole("button", { name: /PDF/ }) as HTMLButtonElement;
const radios = () => screen.getAllByRole("radio") as HTMLInputElement[];
const prepareButton = () => screen.getByRole("button", { name: /Подготовить картинки \(1\)/ });
const pngResponse = () =>
  new Response(new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }), {
    headers: { "content-type": "image/png", "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent("INV-00001 · 24 mm.png")}` },
  });

/** Лента: «Подготовить картинки» → (jsdom не делится файлами) «Сохранить картинку» — картинка отдана. */
async function deliverPng() {
  fetchMock.mockResolvedValueOnce(pngResponse());
  fireEvent.click(prepareButton());
  fireEvent.click(await screen.findByRole("button", { name: /INV-00001 · 24 mm\.png/ }));
}

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  localStorage.clear();
  fetchMock = vi.fn(async () => new Response(JSON.stringify({ url: "https://storage/x.pdf", fileName: "x.pdf" }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  refresh.mockReset();
  markLabelsApplied.mockClear();
  downloadSigned.mockClear();
  downloadBlob.mockClear();
});

describe("PrintLabelSheet", () => {
  it("устройство ничего не запомнило — ничего не выбрано, печать закрыта", () => {
    view();
    expect(radios().some((r) => r.checked)).toBe(false);
    expect(pdfButton().disabled).toBe(true);
    expect(screen.getByText(ru.invLblPickTarget)).toBeTruthy();
  });

  it("запомненного принтера больше нет — тоже не выбрано, а не первый профиль", () => {
    localStorage.setItem(storageKey(COMPANY), JSON.stringify({ kind: "tape", profileId: "gone" }));
    view();
    expect(radios().some((r) => r.checked)).toBe(false);
    expect(pdfButton().disabled).toBe(true);
  });

  it("лента: только картинка для приложения Brother — PDF ленты нет; картинка → «Наклеено» → отметка", async () => {
    localStorage.setItem(storageKey(COMPANY), JSON.stringify({ kind: "tape", profileId: "p24" }));
    const onClose = view();
    expect(screen.getByText(/в принтере должна стоять кассета 24 мм/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /PDF/ })).toBeNull();
    // На компьютере (pointer: fine) строка «печатай с телефона» видна через CSS; в разметке она есть всегда.
    expect(screen.getByText(ru.invLblTapeFromPhone)).toBeTruthy();
    expect(screen.queryByRole("button", { name: ru.invLblAppliedOne })).toBeNull();
    await deliverPng();
    const url = String((fetchMock.mock.calls[0] as unknown as [string])[0]);
    expect(url).toMatch(/^\/api\/inventory\/labels\/png\?/);
    expect(new URL(url, "http://x").searchParams.get("profile")).toBe("p24");
    fireEvent.click(await screen.findByRole("button", { name: ru.invLblAppliedOne }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(markLabelsApplied).toHaveBeenCalledWith([item.id], true);
    expect(refresh).toHaveBeenCalled();
  });

  it("отметка не встала (вещь списали) — причина, лист открыт", async () => {
    markLabelsApplied.mockResolvedValueOnce(0);
    localStorage.setItem(storageKey(COMPANY), JSON.stringify({ kind: "tape", profileId: "p24" }));
    const onClose = view();
    await deliverPng();
    fireEvent.click(await screen.findByRole("button", { name: ru.invLblAppliedOne }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("без права правки печать есть, «Наклеено» — нет", async () => {
    localStorage.setItem(storageKey(COMPANY), JSON.stringify({ kind: "tape", profileId: "p24" }));
    view({ canEdit: false });
    await deliverPng();
    await waitFor(() => expect(downloadBlob).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: ru.invLblAppliedOne })).toBeNull();
  });

  it("выбранный здесь принтер удалили (404 → обновление) — снова ничего не выбрано и подсказка", async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: "invLblProfileGone" }), { status: 404 }));
    const sheet = (profiles: (typeof p24)[]) => (
      <I18nProvider locale="ru" messages={ru}>
        <PrintLabelSheet item={item} title="Печать наклейки" profiles={profiles} companyId={COMPANY} canEdit readOnly={false} onClose={vi.fn()} />
      </I18nProvider>
    );
    const { rerender } = render(sheet([p24]));
    fireEvent.click(radios()[0]);
    expect(radios()[0].checked).toBe(true);
    fireEvent.click(prepareButton());
    await screen.findByText(ru.invLblProfileGone);
    expect(refresh).toHaveBeenCalled();
    // Сервер после refresh прислал список без удалённого профиля.
    rerender(sheet([]));
    expect(radios().some((r) => r.checked)).toBe(false);
    expect(pdfButton().disabled).toBe(true);
    expect(screen.getByText(ru.invLblPickTarget)).toBeTruthy();
  });

  it("выбор A4 запоминается, PDF — со стартовой позицией", async () => {
    view();
    fireEvent.click(radios().find((r) => r.closest("label")!.textContent!.includes("70 × 37"))!);
    expect(JSON.parse(localStorage.getItem(storageKey(COMPANY))!)).toEqual({ kind: "sheet", format: "70x37" });
    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "7" } });
    fireEvent.click(pdfButton());
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body).toEqual({ ids: [item.id], target: { kind: "sheet", format: "70x37", start: 7, frame: false } });
  });

  it("нет принтеров: без права — строка про право; при подписке только для чтения — ничего", () => {
    view({ profiles: [], canEdit: false });
    expect(screen.getByText(ru.invLblNoPrintersView)).toBeTruthy();
    cleanup();
    view({ profiles: [], canEdit: false, readOnly: true });
    expect(screen.queryByText(ru.invLblNoPrintersView)).toBeNull();
  });

  it("нет принтеров, есть право — «Добавить» ведёт на экран наклеек с открытой формой принтера", () => {
    view({ profiles: [], canEdit: true });
    const link = screen.getByRole("link", { name: ru.invLblPrinterAdd });
    expect(link.getAttribute("href")).toBe(`/inventory/labels?item=${item.id}&add=printer`);
  });
});
