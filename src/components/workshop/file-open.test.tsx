// «Счёт» закупки и файлы оборудования (QA U1): на телефоне и в приложении просмотр открывается
// по нажатию, ссылку сервер подписывает уже в нём (openSignedAfter) — ✕ и новое нажатие отменяют
// показ. На ПК — ровно как было: ссылка, затем загрузка (openSigned = downloadSigned), отказ — под
// кнопкой.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActionError } from "@/lib/actions/action-error";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";

const m = vi.hoisted(() => ({
  wants: false,
  invoiceFileUrl: vi.fn<(id: string) => Promise<{ url: string | null; name: string }>>(),
  equipmentFileUrl: vi.fn<(id: string) => Promise<{ url: string | null; name: string }>>(),
  openSigned: vi.fn<(url: string, name: string | undefined, startedAt?: number) => Promise<boolean>>(async () => true),
  openSignedAfter: vi.fn<(title: string, startedAt: number, getUrl: () => Promise<unknown>) => Promise<boolean>>(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {}, back: () => {} }) }));
vi.mock("@/lib/viewer/where", () => ({ wantsInPageViewer: () => m.wants }));
vi.mock("@/lib/download/client", () => ({ openSigned: m.openSigned, openSignedAfter: m.openSignedAfter, gestureStart: () => 42 }));
vi.mock("@/lib/actions/workshop-invoice", () => ({ invoiceFileUrl: m.invoiceFileUrl }));
vi.mock("@/lib/actions/workshop-equipment-files", () => ({
  equipmentFileUrl: m.equipmentFileUrl,
  addEquipmentFile: vi.fn(),
  discardEquipmentUpload: vi.fn(),
}));
vi.mock("@/lib/storage/direct-upload", () => ({ uploadDirect: vi.fn(), uploadErrorKey: () => null }));

import { InvoiceLink } from "./invoice-link";
import { EquipmentFiles } from "./equipment-files";

const ru = messagesFor("ru");
const URL_A = "https://x.supabase.co/storage/v1/object/sign/documents/c1/invoices/1732712345678-ab12cd34-r.pdf?token=1";

const wrap = (node: React.ReactNode) => render(<I18nProvider locale="ru" messages={ru}>{node}</I18nProvider>);

beforeEach(() => {
  m.wants = false;
  m.invoiceFileUrl.mockReset().mockResolvedValue({ url: URL_A, name: "Rechnung 4711.pdf" });
  m.equipmentFileUrl.mockReset().mockResolvedValue({ url: URL_A, name: "Garantie.pdf" });
  m.openSigned.mockClear();
  // Как настоящий: ссылку берёт сам, один раз; без хоста отказ — отказом промиса
  m.openSignedAfter.mockReset().mockImplementation(async (_title, _at, getUrl) => {
    await getUrl();
    return true;
  });
});
afterEach(cleanup);

describe("InvoiceLink", () => {
  const button = () => screen.getByRole("button", { name: ru.wsInvoiceOpen });

  it("телефон: просмотр сразу по нажатию, ссылка — уже в нём; кнопка не заперта", async () => {
    m.wants = true;
    let issue!: (v: { url: string | null; name: string }) => void;
    m.invoiceFileUrl.mockImplementation(() => new Promise((r) => (issue = r)));
    let link!: Promise<unknown>;
    m.openSignedAfter.mockImplementation(async (_title, _at, getUrl) => {
      link = getUrl();
      await link;
      return true;
    });
    wrap(<InvoiceLink fileId="f1" />);
    fireEvent.click(button());
    expect(m.openSignedAfter).toHaveBeenCalledTimes(1);
    expect(m.openSignedAfter).toHaveBeenCalledWith(ru.wsInvoiceOpen, 42, expect.any(Function));
    expect(m.invoiceFileUrl).toHaveBeenCalledTimes(1);
    expect(m.invoiceFileUrl).toHaveBeenCalledWith("f1");
    expect(button()).not.toBeDisabled();
    issue({ url: URL_A, name: "Rechnung 4711.pdf" });
    await expect(link).resolves.toEqual({ url: URL_A, name: "Rechnung 4711.pdf" });
    expect(m.openSigned).not.toHaveBeenCalled();
  });

  it("телефон: ссылки нет — «Файл есть, но открыть его сейчас не вышло» (без просмотра на странице — под кнопкой)", async () => {
    m.wants = true;
    m.invoiceFileUrl.mockResolvedValue({ url: null, name: "" });
    wrap(<InvoiceLink fileId="f1" />);
    fireEvent.click(button());
    expect(await screen.findByText(ru.invFileNoLink)).toBeInTheDocument();
    // Код отказа — свой ключ словаря: в просмотре он же (openSignedAfter → showError)
    await expect(m.openSignedAfter.mock.calls[0][2]()).rejects.toThrow("invFileNoLink");
  });

  it("ПК: как было — ссылка, затем загрузка; ссылки нет — текст под кнопкой", async () => {
    wrap(<InvoiceLink fileId="f1" />);
    fireEvent.click(button());
    await waitFor(() => expect(m.openSigned).toHaveBeenCalledWith(URL_A, "Rechnung 4711.pdf", 42));
    expect(m.openSignedAfter).not.toHaveBeenCalled();

    m.invoiceFileUrl.mockResolvedValueOnce({ url: null, name: "" });
    fireEvent.click(button());
    expect(await screen.findByText(ru.invFileNoLink)).toBeInTheDocument();
    expect(m.openSigned).toHaveBeenCalledTimes(1);
  });
});

describe("EquipmentFiles", () => {
  const files = [{ id: "e1f1", name: "Garantie Bohrmaschine.pdf", on: "2026-11-02", authorName: "Anna" }];
  const show = () => wrap(<EquipmentFiles equipmentId="eq1" companyId="c1" files={files} canEdit={false} />);
  const button = () => screen.getByRole("button", { name: /Garantie Bohrmaschine\.pdf/ });

  it("телефон: просмотр сразу по нажатию с именем файла, ссылка — уже в нём", async () => {
    m.wants = true;
    let link!: Promise<unknown>;
    m.openSignedAfter.mockImplementation(async (_title, _at, getUrl) => {
      link = getUrl();
      await link;
      return true;
    });
    show();
    fireEvent.click(button());
    expect(m.openSignedAfter).toHaveBeenCalledTimes(1);
    expect(m.openSignedAfter).toHaveBeenCalledWith("Garantie Bohrmaschine.pdf", 42, expect.any(Function));
    expect(m.equipmentFileUrl).toHaveBeenCalledTimes(1);
    expect(m.equipmentFileUrl).toHaveBeenCalledWith("e1f1");
    await expect(link).resolves.toEqual({ url: URL_A, name: "Garantie.pdf" });
    expect(button()).not.toBeDisabled();
    expect(m.openSigned).not.toHaveBeenCalled();

    // Сервер имени не знает — имя строки
    m.equipmentFileUrl.mockResolvedValueOnce({ url: URL_A, name: "" });
    fireEvent.click(button());
    await expect(link).resolves.toEqual({ url: URL_A, name: "Garantie Bohrmaschine.pdf" });
  });

  it("телефон без просмотра на странице: отказ сервера — под списком, как раньше", async () => {
    m.wants = true;
    m.equipmentFileUrl.mockRejectedValue(new ActionError("forbidden"));
    show();
    fireEvent.click(button());
    expect(await screen.findByRole("alert")).toHaveTextContent(ru.errNoRightsHere);
  });

  it("ПК: как было — ссылка, затем загрузка", async () => {
    show();
    fireEvent.click(button());
    await waitFor(() => expect(m.openSigned).toHaveBeenCalledWith(URL_A, "Garantie.pdf", 42));
    expect(m.openSignedAfter).not.toHaveBeenCalled();
  });
});
