// Кнопка дашборда (спек 2026-10-12-phone-dashboards, § 8): значок в шапке телефона и
// строка бокового меню. Раздел и нажатое состояние — по адресу; открытие — push,
// закрытие — replace; дашборд не предзагружается; на компьютере с xl строки нет.
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { LOCALES, messagesFor } from "@/lib/i18n/messages";

let pathname = "/employees";
let search = "";
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(search),
}));

// Подставной Link показывает то, чего в DOM нет: replace и prefetch — пропсы, не атрибуты.
vi.mock("next/link", () => ({
  default: ({ href, children, replace, prefetch, ...rest }: { href: string; children: ReactNode; replace?: boolean; prefetch?: boolean }) => (
    <a href={href} data-replace={String(Boolean(replace))} data-prefetch={String(prefetch)} {...rest}>
      {children}
    </a>
  ),
}));

const { DashButton } = await import("./dash-button");
const { DesktopSidebar } = await import("./desktop-sidebar");
const ru = messagesFor("ru");
const ALL = { employees: true, fleet: true, workshop: true };

function button(props: Partial<Parameters<typeof DashButton>[0]> = {}) {
  return render(
    <I18nProvider locale="ru" messages={ru}>
      <DashButton variant="icon" rights={ALL} {...props} />
    </I18nProvider>,
  );
}

afterEach(() => {
  cleanup();
  pathname = "/employees";
  search = "";
});

describe("DashButton — значок в шапке", () => {
  it("в «Сотрудниках» ведёт на дашборд: push, без предзагрузки, не нажата", () => {
    button();
    const a = screen.getByRole("link", { name: ru.dashButton });
    expect(a).toHaveAttribute("href", "/employees?dash=1");
    expect(a).toHaveAttribute("aria-pressed", "false");
    expect(a).toHaveAttribute("data-replace", "false");
    expect(a).toHaveAttribute("data-prefetch", "false");
  });

  it("на открытом дашборде нажата и возвращает в корень раздела через replace", () => {
    search = "dash=1";
    button();
    const a = screen.getByRole("link", { name: ru.dashButton });
    expect(a).toHaveAttribute("href", "/employees");
    expect(a).toHaveAttribute("aria-pressed", "true");
    expect(a).toHaveAttribute("data-replace", "true");
    expect(a).toHaveAttribute("data-prefetch", "false");
  });

  it("у каждого раздела свой дашборд", () => {
    pathname = "/fleet/abc-1";
    button();
    expect(screen.getByRole("link", { name: ru.dashButton })).toHaveAttribute("href", "/fleet?dash=1");
    cleanup();
    pathname = "/workshop/repairs";
    button();
    expect(screen.getByRole("link", { name: ru.dashButton })).toHaveAttribute("href", "/workshop/overview");
  });

  it("обзор мастерской: кнопка нажата и ведёт на /workshop", () => {
    pathname = "/workshop/overview";
    button();
    const a = screen.getByRole("link", { name: ru.dashButton });
    expect(a).toHaveAttribute("href", "/workshop");
    expect(a).toHaveAttribute("aria-pressed", "true");
    expect(a).toHaveAttribute("data-replace", "true");
  });

  it("вне разделов с дашбордом, без права и на форме кнопки нет", () => {
    pathname = "/tools";
    expect(button().container).toBeEmptyDOMElement();
    cleanup();
    pathname = "/fleet";
    expect(button({ rights: { ...ALL, fleet: false } }).container).toBeEmptyDOMElement();
    cleanup();
    pathname = "/employees/new";
    expect(button().container).toBeEmptyDOMElement();
    cleanup();
    pathname = "/employees/abc-1";
    search = "edit=1";
    expect(button().container).toBeEmptyDOMElement();
  });

  it("вид и размер — как у колокольчика: значок 20 px в кнопке с полем p-2", () => {
    const { container } = button();
    const a = screen.getByRole("link", { name: ru.dashButton });
    expect(a).toHaveClass("shrink-0", "rounded-lg", "p-2", "text-muted-foreground");
    expect(container.querySelector("svg")).toHaveClass("size-5");
  });

  it("имя для диктора есть во всех шести локалях; немецкое — Übersicht", () => {
    expect(messagesFor("de").dashButton).toBe("Übersicht");
    for (const l of LOCALES) expect(messagesFor(l).dashButton, l).toBeTruthy();
  });
});

describe("DashButton — строка бокового меню", () => {
  it("строка с подписью; на компьютере (подсказка «не мобильное») с xl скрыта", () => {
    button({ variant: "row", desktop: true });
    const a = screen.getByRole("link", { name: ru.dashButton });
    expect(a).toHaveTextContent(ru.dashButton);
    expect(a).toHaveAttribute("href", "/employees?dash=1");
    expect(a).toHaveClass("xl:hidden", "rounded-xl", "px-3");
  });

  it("мастерская: строки в меню нет — обзор открывает значок у заголовка", () => {
    pathname = "/workshop";
    button({ variant: "row", desktop: true });
    expect(screen.queryByRole("link", { name: ru.dashButton })).toBeNull();
    cleanup();
    button({ variant: "title" });
    const a = screen.getByRole("link", { name: ru.dashButton });
    expect(a).toHaveAttribute("href", "/workshop/overview");
    expect(a).toHaveClass("hidden", "lg:inline-flex");
    cleanup();
    pathname = "/workshop/overview";
    button({ variant: "title" });
    const b = screen.getByRole("link", { name: ru.dashButton });
    expect(b).toHaveAttribute("href", "/workshop");
    expect(b).toHaveAttribute("aria-pressed", "true");
  });

  it("«мобильный» планшет шире xl: строка остаётся", () => {
    button({ variant: "row", desktop: false });
    expect(screen.getByRole("link", { name: ru.dashButton })).not.toHaveClass("xl:hidden");
  });

  it("нажатая строка подсвечена и закрывает дашборд через replace", () => {
    pathname = "/fleet";
    search = "dash=1";
    button({ variant: "row", desktop: true });
    const a = screen.getByRole("link", { name: ru.dashButton });
    expect(a).toHaveAttribute("aria-pressed", "true");
    expect(a).toHaveAttribute("href", "/fleet");
    expect(a).toHaveAttribute("data-replace", "true");
    expect(a).toHaveClass("text-accent");
  });

  it("в меню стоит НАД строкой уведомлений", () => {
    pathname = "/fleet";
    render(
      <I18nProvider locale="ru" messages={ru}>
        <DesktopSidebar
          modules={[]}
          tools={null}
          companyButton={null}
          dashRow={<DashButton variant="row" rights={ALL} desktop />}
          bellRow={<a href="/reminders" data-testid="bell">Уведомления</a>}
        />
      </I18nProvider>,
    );
    const dash = screen.getByRole("link", { name: ru.dashButton });
    const bell = screen.getByTestId("bell");
    expect(dash.parentElement).toBe(bell.parentElement);
    expect(dash.compareDocumentPosition(bell) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
