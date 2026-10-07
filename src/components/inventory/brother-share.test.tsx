// Печать с телефона: два шага (подготовить → поделиться синхронно), предел 20, запасной путь
// «Скачать картинку», если устройство не делится файлами.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
const downloadBlob = vi.fn(async () => {});
vi.mock("@/lib/download/client", async (orig) => ({
  ...(await orig<typeof import("@/lib/download/client")>()),
  downloadBlob: (...a: unknown[]) => downloadBlob(...(a as [])),
}));

const { BrotherShare } = await import("./brother-share");
const { I18nProvider } = await import("@/lib/i18n/context");
const { messagesFor } = await import("@/lib/i18n/messages");

const ru = messagesFor("ru");
const profile = { id: "p1", updated_at: "2026-10-07T10:00:00Z", tape_mm: 12, model: "PT-P750W" };
const items = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `id-${i + 1}` }));

function view(n: number, onDelivered = vi.fn()) {
  render(
    <I18nProvider locale="ru" messages={ru}>
      <BrotherShare items={items(n)} profile={profile} onDelivered={onDelivered} />
    </I18nProvider>,
  );
  return onDelivered;
}

const pngResponse = (name: string) =>
  new Response(new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" }), {
    headers: { "content-type": "image/png", "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}` },
  });

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn(async (url: string) => {
    const id = new URL(url, "http://x").searchParams.get("item")!;
    return pngResponse(`INV-${id} · 12 mm.png`);
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  // jsdom: share/canShare подкладываем на navigator в тестах — убираем.
  delete (navigator as unknown as Record<string, unknown>).share;
  delete (navigator as unknown as Record<string, unknown>).canShare;
  refresh.mockReset();
  downloadBlob.mockClear();
});

describe("BrotherShare", () => {
  it("больше 20 — кнопка закрыта и подсказка «пачками по 20»", () => {
    view(21);
    expect((screen.getByRole("button", { name: /Подготовить картинки \(21\)/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/печатай пачками по 20/i)).toBeTruthy();
  });

  it("подготовка → «Открыть в приложении Brother» делится файлами в самом обработчике тапа", async () => {
    const share = vi.fn(async () => {});
    Object.assign(navigator, { canShare: () => true, share });
    const onDelivered = view(2);
    fireEvent.click(screen.getByRole("button", { name: /Подготовить картинки \(2\)/ }));
    const open = await screen.findByRole("button", { name: "Открыть в приложении Brother" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0][0])).toContain("/api/inventory/labels/png?item=id-1&profile=p1&v=");
    fireEvent.click(open);
    // Синхронно: share вызван до любого await.
    expect(share).toHaveBeenCalledTimes(1);
    const files = (share.mock.calls[0] as unknown as [{ files: File[] }])[0].files;
    expect(files.map((f) => f.name)).toEqual(["INV-id-1 · 12 mm.png", "INV-id-2 · 12 mm.png"]);
    await waitFor(() => expect(onDelivered).toHaveBeenCalledWith(["id-1", "id-2"]));
  });

  it("устройство не делится файлами — кнопки «Скачать картинку» по одной", async () => {
    Object.assign(navigator, { canShare: () => false });
    const onDelivered = view(2);
    fireEvent.click(screen.getByRole("button", { name: /Подготовить картинки/ }));
    const second = await screen.findByRole("button", { name: /Скачать картинку · INV-id-2 · 12 mm\.png/ });
    fireEvent.click(second);
    await waitFor(() => expect(onDelivered).toHaveBeenCalledWith(["id-2"]));
    expect(downloadBlob).toHaveBeenCalledTimes(1);
  });

  it("компьютер (pointer: fine) и браузер умеет делиться — всё равно только «Скачать картинку»", async () => {
    const share = vi.fn(async () => {});
    Object.assign(navigator, { canShare: () => true, share });
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === "(pointer: fine)", media: q }));
    const onDelivered = view(2);
    fireEvent.click(screen.getByRole("button", { name: /Подготовить картинки \(2\)/ }));
    const first = await screen.findByRole("button", { name: /Скачать картинку · INV-id-1 · 12 mm\.png/ });
    expect(screen.getByRole("button", { name: /Скачать картинку · INV-id-2 · 12 mm\.png/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Открыть в приложении Brother" })).toBeNull();
    fireEvent.click(first);
    await waitFor(() => expect(onDelivered).toHaveBeenCalledWith(["id-1"]));
    expect(share).not.toHaveBeenCalled();
  });

  it("двойной тап в одном кадре — один цикл запросов (одна строка журнала на картинку)", async () => {
    Object.assign(navigator, { canShare: () => true, share: vi.fn(async () => {}) });
    view(2);
    const prepare = screen.getByRole("button", { name: /Подготовить картинки \(2\)/ });
    // Оба тапа в одном act: React не перерисует между ними, как и в одном кадре браузера.
    act(() => {
      prepare.click();
      prepare.click();
    });
    await screen.findByRole("button", { name: "Открыть в приложении Brother" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("профиль изменился — причина на экране и обновление страницы", async () => {
    fetchMock.mockImplementation(async () =>
      new Response(JSON.stringify({ error: "invLblProfileChanged" }), { status: 409, headers: { "content-type": "application/json" } }),
    );
    view(1);
    fireEvent.click(screen.getByRole("button", { name: /Подготовить картинки/ }));
    expect((await screen.findByRole("alert")).textContent).toBe(ru.invLblProfileChanged);
    expect(refresh).toHaveBeenCalled();
  });
});
