// «Связанные фирмы» в настройках: действия идут через окно подтверждения приложения
// с текстом последствий; подтверждает и рвёт только собственник; отказ базы
// называется причиной, а не «Ошибкой».
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import type { CompanyLinkView } from "@/lib/actions/company-links";

const respondCompanyLink = vi.fn();
const dissolveCompanyLink = vi.fn();
vi.mock("@/lib/actions/company-links", () => ({
  respondCompanyLink: (...a: unknown[]) => respondCompanyLink(...a),
  dissolveCompanyLink: (...a: unknown[]) => dissolveCompanyLink(...a),
}));

const { LinkedCompanies } = await import("./linked-companies");
const ru = messagesFor("ru");

const link = (over: Partial<CompanyLinkView> = {}): CompanyLinkView => ({
  id: "l1",
  status: "proposed",
  otherCompany: { id: "c2", name: "Nord Logistik GmbH" },
  myConfirmedAt: null,
  otherConfirmedAt: null,
  proposedAt: "2026-10-07T09:00:00Z",
  ...over,
});

function show(links: CompanyLinkView[], opts: { isOwner?: boolean; canWrite?: boolean } = {}) {
  return render(
    <I18nProvider locale="ru" messages={ru}>
      <LinkedCompanies links={links} isOwner={opts.isOwner ?? true} canWrite={opts.canWrite ?? true} timezone="Europe/Berlin" />
    </I18nProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("пустое состояние", () => {
  it("без связок — объяснение, как её получить, и ни одной кнопки", () => {
    show([]);
    expect(screen.getByText(ru.lnkEmpty)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
});

describe("подтверждение", () => {
  it("«Подтвердить» открывает окно приложения с последствиями, ответ уходит после согласия", async () => {
    respondCompanyLink.mockResolvedValue(undefined);
    show([link()]);
    fireEvent.click(screen.getByRole("button", { name: ru.lnkAccept }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(ru.lnkAcceptAsk.replace("{name}", "Nord Logistik GmbH"))).toBeInTheDocument();
    expect(respondCompanyLink).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: ru.lnkAccept }));
    await waitFor(() => expect(respondCompanyLink).toHaveBeenCalledWith("l1", true));
  });

  it("отмена в окне ничего не отправляет", async () => {
    show([link()]);
    fireEvent.click(screen.getByRole("button", { name: ru.lnkDecline }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: ru.cancel }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(respondCompanyLink).not.toHaveBeenCalled();
  });

  it("отказ базы показан причиной на языке экрана", async () => {
    respondCompanyLink.mockRejectedValue(Object.assign(new Error("x"), { digest: "lnkErr_link_closed" }));
    show([link()]);
    fireEvent.click(screen.getByRole("button", { name: ru.lnkAccept }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: ru.lnkAccept }));
    expect(await screen.findByText(ru.lnkErr_link_closed)).toBeInTheDocument();
  });
});

describe("разрыв", () => {
  it("активная связка: окно называет, что останется, и разрывает после согласия", async () => {
    dissolveCompanyLink.mockResolvedValue(undefined);
    show([link({ status: "active", myConfirmedAt: "2026-10-08T10:00:00Z", otherConfirmedAt: "2026-10-08T11:00:00Z" })]);
    fireEvent.click(screen.getByRole("button", { name: ru.lnkDissolve }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Новые передачи сразу станут недоступны/)).toBeInTheDocument();
    expect(within(dialog).getByText(/журнал останутся/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: ru.lnkDissolve }));
    await waitFor(() => expect(dissolveCompanyLink).toHaveBeenCalledWith("l1"));
  });

  it("закрытые связки видны без кнопок", () => {
    show([link({ id: "l2", status: "dissolved" }), link({ id: "l3", status: "declined" })]);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText(ru.lnkStatusDissolved)).toBeInTheDocument();
    expect(screen.getByText(ru.lnkStatusDeclined)).toBeInTheDocument();
  });
});

describe("права", () => {
  it("админ без роли собственника видит статус и подсказку, кнопок нет", () => {
    show([link()], { isOwner: false });
    expect(screen.getByText(ru.lnkOwnerOnly)).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("подписка «только чтение» — кнопок нет", () => {
    show([link()], { canWrite: false });
    expect(screen.queryByRole("button")).toBeNull();
  });
});
