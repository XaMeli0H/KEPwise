// Меню слева на ПК (спек 03.10): те же разделы и те же права, что у нижних
// вкладок телефона, — массив собирает оболочка, меню его только рисует.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import type { AppIconName } from "@/components/ui/app-icon";

vi.mock("next/navigation", () => ({
  usePathname: () => "/fleet",
  useRouter: () => ({ back: () => {}, refresh: () => {}, push: () => {} }),
}));

const { DesktopSidebar } = await import("./desktop-sidebar");
const ru = messagesFor("ru");

const modules: { href: string; label: string; icon: AppIconName; active: boolean }[] = [
  { href: "/employees", label: "Сотрудники", icon: "users", active: false },
  { href: "/fleet", label: "Автопарк", icon: "truck", active: true },
  { href: "/cards", label: "Карты", icon: "fuel", active: false },
];

function sidebar(tools: { label: string; active: boolean; badge: number } | null) {
  return render(
    <I18nProvider locale="ru" messages={ru}>
      <DesktopSidebar
        modules={modules}
        tools={tools}
        companyButton={<button type="button">Demo Nord</button>}
        bell={<span data-testid="bell" />}
      />
    </I18nProvider>,
  );
}

afterEach(() => cleanup());

describe("DesktopSidebar", () => {
  it("рисует разделы теми же ссылками, активный помечен aria-current=page", () => {
    sidebar({ label: "Инструменты", active: false, badge: 0 });
    // Меню названо для читалок: «Главное меню», а не безымянный landmark.
    expect(screen.getByRole("navigation", { name: ru.mainMenu })).toBeInTheDocument();
    const links = modules.map((m) => screen.getByRole("link", { name: m.label }));
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["/employees", "/fleet", "/cards"]);
    expect(links[1]).toHaveAttribute("aria-current", "page");
    expect(links[0]).not.toHaveAttribute("aria-current");
    expect(links[2]).not.toHaveAttribute("aria-current");
  });

  it("«Инструменты» ведут на /tools и несут бейдж обратной связи", () => {
    sidebar({ label: "Инструменты", active: true, badge: 2 });
    const tools = screen.getByRole("link", { name: /Инструменты/ });
    expect(tools).toHaveAttribute("href", "/tools");
    expect(tools).toHaveAttribute("aria-current", "page");
    expect(tools).toHaveTextContent("2");
  });

  it("без бейджа цифры нет", () => {
    sidebar({ label: "Инструменты", active: false, badge: 0 });
    expect(screen.getByRole("link", { name: /Инструменты/ })).not.toHaveTextContent("0");
  });

  it("в кабинете платформы (tools: null) ссылки на /tools нет", () => {
    sidebar(null);
    expect(screen.queryByRole("link", { name: /Инструменты/ })).toBeNull();
    expect(document.querySelector('a[href="/tools"]')).toBeNull();
    expect(screen.getAllByRole("link")).toHaveLength(3);
  });

  it("до ширины lg меню скрыто: корень несёт hidden и lg:flex", () => {
    const { container } = sidebar(null);
    const root = container.firstElementChild;
    expect(root?.tagName).toBe("ASIDE");
    expect(root).toHaveClass("app-sidebar", "hidden", "lg:flex");
  });

  it("кнопка фирмы и колокольчик — те же элементы, что в шапке телефона", () => {
    sidebar({ label: "Инструменты", active: false, badge: 0 });
    expect(screen.getByRole("button", { name: "Demo Nord" })).toBeInTheDocument();
    expect(screen.getByTestId("bell")).toBeInTheDocument();
  });
});
