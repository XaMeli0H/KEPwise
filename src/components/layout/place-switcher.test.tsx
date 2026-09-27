// Смена фирмы и локации по названию в шапке (27.09).
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import type { DepotInfo } from "@/lib/auth/active-org";

const switchDepot = vi.fn<(...a: unknown[]) => Promise<void>>(async () => {});
const switchCompany = vi.fn<(...a: unknown[]) => Promise<void>>(async () => {});
vi.mock("@/lib/actions/depots", () => ({
  switchDepot: (...a: unknown[]) => switchDepot(...a),
  switchCompany: (...a: unknown[]) => switchCompany(...a),
}));
vi.mock("@/lib/actions/platform", () => ({
  clearActiveOrg: vi.fn(),
  startSupportSession: vi.fn(),
  endSupportSession: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/fleet",
  useRouter: () => ({ back: () => {}, refresh: () => {}, push: () => {} }),
}));

// jsdom без ResizeObserver; FitText в шапке его ждёт.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const { AppShell } = await import("./app-shell");
const { DepotSwitcher } = await import("./depot-switcher");
const ru = messagesFor("ru");

const head: DepotInfo = { id: "org-head", name: "", isHead: true, federal_state: null };
const nord: DepotInfo = { id: "org-nord", name: "Hamburg", isHead: false, federal_state: null };
const two = [
  { id: "org-head", name: "Demo Nord" },
  { id: "org-b", name: "Zweite GmbH" },
];

function shell(props: Partial<React.ComponentProps<typeof AppShell>>) {
  return render(
    <I18nProvider locale="ru" messages={ru}>
      <AppShell activeOrgId="org-head" companyName="Demo Nord" companyId="org-head" {...props}>
        <p>page</p>
      </AppShell>
    </I18nProvider>,
  );
}
const headerButton = () => screen.queryByRole("button", { expanded: false, name: /Сменить/ });

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("кнопка на названии компании", () => {
  it("одна фирма и одна локация — названия как текст, кнопки нет", () => {
    shell({ companies: [two[0]], depots: [head] });
    expect(headerButton()).toBeNull();
    expect(screen.getByText("Demo Nord")).toBeInTheDocument();
  });

  it("две фирмы — кнопка «Сменить фирму», в панели только фирмы", () => {
    shell({ companies: two, depots: [head] });
    fireEvent.click(screen.getByRole("button", { name: ru.companySwitch }));
    const dialog = screen.getByRole("dialog", { name: ru.companySwitch });
    expect(dialog).toHaveTextContent("Zweite GmbH");
    expect(dialog).not.toHaveTextContent(ru.depots);
  });

  it("одна фирма, две локации — кнопка «Сменить локацию», в панели только локации с «Основной»", () => {
    shell({ companies: [two[0]], depots: [head, nord] });
    fireEvent.click(screen.getByRole("button", { name: ru.depotSwitch }));
    const dialog = screen.getByRole("dialog", { name: ru.depotSwitch });
    expect(dialog).toHaveTextContent(ru.depotHead);
    expect(dialog).toHaveTextContent("Hamburg");
    expect(dialog).not.toHaveTextContent(ru.placeCompanies);
  });

  it("и фирмы, и локации — обе секции, текущие отмечены", () => {
    shell({ companies: two, depots: [head, nord] });
    fireEvent.click(screen.getByRole("button", { name: ru.placeSwitch }));
    screen.getByRole("dialog", { name: ru.placeSwitch });
    const current = screen.getAllByRole("button").filter((b) => b.getAttribute("aria-current") === "true");
    expect(current.map((b) => b.textContent)).toEqual([`Demo Nord${ru.companyCurrent}`, `${ru.depotHead}${ru.companyCurrent}`]);
  });

  it("наблюдатель платформы без сессии поддержки — локации из шапки не меняет", () => {
    shell({ companies: [two[0]], depots: [head, nord], isPlatformAdmin: true, observerMode: true, activeOrgName: "Demo Nord" });
    expect(headerButton()).toBeNull();
  });

  it("провайдер в режиме поддержки — локации этой фирмы в шапке, чужих фирм нет", async () => {
    const soon = new Date(Date.now() + 45 * 60_000).toISOString();
    shell({
      companies: [],
      depots: [head, nord],
      isPlatformAdmin: true,
      observerMode: true,
      supportMode: true,
      supportExpiresAt: soon,
      activeOrgName: "Demo Nord",
    });
    fireEvent.click(screen.getByRole("button", { name: ru.depotSwitch }));
    const dialog = screen.getByRole("dialog", { name: ru.depotSwitch });
    expect(dialog).toHaveTextContent("Hamburg");
    expect(dialog).not.toHaveTextContent(ru.placeCompanies);
    fireEvent.click(screen.getByRole("button", { name: /Hamburg/ }));
    await vi.waitFor(() => expect(switchDepot).toHaveBeenCalledWith("org-nord", "/fleet"));
  });

  it("кабинет платформы без компании — кнопки нет", () => {
    shell({ companies: two, depots: [head, nord], isPlatformAdmin: true, activeOrgId: null });
    expect(headerButton()).toBeNull();
  });
});

describe("смена — те же действия, что в «Инструментах»", () => {
  it("локация из шапки зовёт switchDepot, как DepotSwitcher, плюс текущую страницу", async () => {
    shell({ companies: [two[0]], depots: [head, nord] });
    fireEvent.click(screen.getByRole("button", { name: ru.depotSwitch }));
    fireEvent.click(screen.getByRole("button", { name: /Hamburg/ }));
    await vi.waitFor(() => expect(switchDepot).toHaveBeenCalledWith("org-nord", "/fleet"));
    cleanup();

    render(
      <I18nProvider locale="ru" messages={ru}>
        <DepotSwitcher depots={[head, nord]} activeId="org-head" companyName="Demo Nord" />
      </I18nProvider>,
    );
    fireEvent.change(screen.getByLabelText(ru.depotSwitch), { target: { value: "org-nord" } });
    await vi.waitFor(() => expect(switchDepot).toHaveBeenLastCalledWith("org-nord"));
    expect(switchCompany).not.toHaveBeenCalled();
  });

  it("фирма — switchCompany; отказ сервера показан текстом, а не молчанием", async () => {
    switchCompany.mockRejectedValueOnce(new Error("Forbidden"));
    shell({ companies: two, depots: [head] });
    fireEvent.click(screen.getByRole("button", { name: ru.companySwitch }));
    fireEvent.click(screen.getByRole("button", { name: /Zweite GmbH/ }));
    await vi.waitFor(() => expect(switchCompany).toHaveBeenCalledWith("org-b", "/fleet"));
    expect(await screen.findByRole("alert")).not.toBeEmptyDOMElement();
  });
});
