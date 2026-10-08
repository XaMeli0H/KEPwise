// Запрос поддержки в «Все локации» (/qa 08.10, R1): решение — действие компании,
// а общий вид только читает; кнопки «Одобрить/Отклонить» там вели к alert
// «Выбери локацию» без пути к выбору. Теперь в общем режиме кнопок нет: строка
// с причиной и ссылка, которая снимает общий вид и возвращает на эту же страницу.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";

vi.mock("next/navigation", () => ({ usePathname: () => "/employees" }));
vi.mock("@/lib/actions/organization", () => ({
  approveSupportRequest: vi.fn(),
  rejectSupportRequest: vi.fn(),
}));

const { SupportRequestBanner } = await import("./support-request-banner");
const ru = messagesFor("ru");

function show(allScope?: boolean) {
  return render(
    <I18nProvider locale="ru" messages={ru}>
      <SupportRequestBanner requestId="r1" reason="Тикет 42" createdAt="2026-10-08T09:00:00Z" allScope={allScope} />
    </I18nProvider>,
  );
}

afterEach(cleanup);

describe("SupportRequestBanner", () => {
  it("общий режим: без кнопок решения, причина и ссылка «Выбери локацию» с возвратом сюда", () => {
    show(true);
    expect(screen.queryByRole("button", { name: ru.supportRequestApprove })).toBeNull();
    expect(screen.queryByRole("button", { name: ru.supportRequestReject })).toBeNull();
    expect(screen.getByText(ru.allLocPickToEditShort)).toBeInTheDocument();
    const link = screen.getByRole("link", { name: ru.allLocReportPick });
    expect(link.getAttribute("href")).toBe(`/locations/pick/reset?next=${encodeURIComponent("/employees")}`);
    expect(screen.getByText("Тикет 42")).toBeInTheDocument();
  });

  it("обычный режим: кнопки как раньше, ссылки на выбор нет", () => {
    show(false);
    expect(screen.getByRole("button", { name: ru.supportRequestApprove })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: ru.supportRequestReject })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: ru.allLocReportPick })).toBeNull();
  });
});
