// Договор (AVV) в «Все локации» (/qa 08.10, R5): подписывают из одной локации.
// Ссылка «Выбери локацию» снимала общий вид и вела на /tools — человек терял
// страницу, с которой пришёл. Теперь возвращает на неё же (`next` = текущий путь).
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import { ActionError } from "@/lib/actions/action-error";

vi.mock("next/navigation", () => ({ usePathname: () => "/fleet" }));
const acceptAvv = vi.fn();
vi.mock("@/lib/actions/organization", () => ({ acceptAvv: () => acceptAvv() }));
vi.mock("@/lib/actions/auth", () => ({ signOut: vi.fn() }));

const { AvvGate } = await import("./avv-gate");
const ru = messagesFor("ru");

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("AvvGate в общем режиме", () => {
  it("отказ allLocPickToEdit — короткая причина и ссылка с возвратом на текущий путь", async () => {
    acceptAvv.mockRejectedValue(new ActionError("allLocPickToEdit"));
    render(
      <I18nProvider locale="ru" messages={ru}>
        <AvvGate />
      </I18nProvider>,
    );
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: ru.accept }));
    const link = await screen.findByRole("link", { name: ru.allLocReportPick });
    expect(link.getAttribute("href")).toBe(`/locations/pick/reset?next=${encodeURIComponent("/fleet")}`);
    expect(screen.getByRole("alert").textContent).toBe(ru.allLocPickToEditShort);
  });
});
