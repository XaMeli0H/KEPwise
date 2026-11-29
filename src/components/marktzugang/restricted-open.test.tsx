// MaRestrictedOpen: ПК — окно/переход как было; телефон и приложение — просмотр открывается по
// нажатию, ссылку на минуту сервер выдаёт уже в нём (openSignedAfter, QA U1). Действие — ровно
// одно на нажатие: выдача ссылки пишет журнал (решение №109).
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActionError } from "@/lib/actions/action-error";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";

const m = vi.hoisted(() => ({
  wants: false,
  native: false,
  openAction: vi.fn(),
  openSignedAfter: vi.fn(),
}));
vi.mock("@/lib/actions/marktzugang", () => ({ openMaRestrictedFile: m.openAction }));
vi.mock("@/lib/viewer/where", () => ({ wantsInPageViewer: () => m.wants }));
vi.mock("@/lib/native/bridge", () => ({ isNativeApp: () => m.native }));
vi.mock("@/lib/download/client", () => ({ openSignedAfter: m.openSignedAfter, gestureStart: () => 123 }));

import { MaRestrictedOpen } from "./restricted-open";

const ru = messagesFor("ru");

beforeEach(() => {
  m.wants = false;
  m.native = false;
  m.openAction.mockReset().mockResolvedValue("https://s/signed");
  // Как настоящий: ссылку берёт сам, один раз
  m.openSignedAfter.mockReset().mockImplementation(async (_title: string, _at: number, getUrl: () => Promise<unknown>) => {
    await getUrl();
    return true;
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const show = () =>
  render(
    <I18nProvider locale="ru" messages={ru}>
      <MaRestrictedOpen id="d1" />
    </I18nProvider>,
  );
const click = () => fireEvent.click(screen.getByRole("button"));

describe("MaRestrictedOpen", () => {
  it("ПК — window.open, без просмотра; действие одно", async () => {
    const open = vi.spyOn(window, "open").mockReturnValue({} as Window);
    show();
    click();
    await waitFor(() => expect(open).toHaveBeenCalledWith("https://s/signed", "_blank", "noopener"));
    expect(m.openSignedAfter).not.toHaveBeenCalled();
    expect(m.openAction).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["телефон", false],
    ["приложение", true],
  ])("%s — просмотр открывается сразу по нажатию, ссылку сервер выдаёт уже в нём; действие одно на нажатие", async (_n, native) => {
    m.wants = true;
    m.native = native;
    let issue!: (url: string) => void;
    m.openAction.mockImplementation(() => new Promise<string>((r) => (issue = r)));
    const open = vi.spyOn(window, "open").mockReturnValue({} as Window);
    show();
    click();
    // Сразу, а не после ответа сервера
    expect(m.openSignedAfter).toHaveBeenCalledTimes(1);
    expect(m.openSignedAfter).toHaveBeenCalledWith(ru.maDocOpenFile, 123, expect.any(Function));
    expect(m.openAction).toHaveBeenCalledTimes(1);
    expect(m.openAction).toHaveBeenCalledWith({ id: "d1" });
    // Кнопка не заперта ожиданием: закрыл просмотр — можно нажать снова
    expect(screen.getByRole("button")).not.toBeDisabled();
    issue("https://s/signed");
    await expect(m.openSignedAfter.mock.results[0].value).resolves.toBe(true);

    click();
    expect(m.openSignedAfter).toHaveBeenCalledTimes(2);
    expect(m.openAction).toHaveBeenCalledTimes(2);
    expect(open).not.toHaveBeenCalled();
  });

  it("телефон: повторный тап, пока просмотр ещё открывается, — не вторая ссылка и не вторая строка журнала", async () => {
    m.wants = true;
    let done!: (v: boolean) => void;
    m.openSignedAfter.mockImplementation(() => new Promise<boolean>((r) => (done = r)));
    show();
    click();
    click();
    expect(m.openSignedAfter).toHaveBeenCalledTimes(1);
    done(true);
    await Promise.resolve();
    await Promise.resolve();
    click();
    expect(m.openSignedAfter).toHaveBeenCalledTimes(2);
  });

  it("телефон без просмотра на странице — отказ сервера рядом с кнопкой, как раньше", async () => {
    m.wants = true;
    m.openAction.mockRejectedValue(new ActionError("maErrRestrictedAdminOnly"));
    show();
    click();
    expect(await screen.findByText(ru.maErrRestrictedAdminOnly)).toBeInTheDocument();
  });
});
