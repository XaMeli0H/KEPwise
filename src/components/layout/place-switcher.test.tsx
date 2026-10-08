// Смена фирмы и локации по названию в шапке (27.09).
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import type { DepotInfo } from "@/lib/auth/active-org";

const switchDepot = vi.fn<(...a: unknown[]) => Promise<void>>(async () => {});
const switchCompany = vi.fn<(...a: unknown[]) => Promise<void>>(async () => {});
const switchToAllLocations = vi.fn<(...a: unknown[]) => Promise<void>>(async () => {});
vi.mock("@/lib/actions/depots", () => ({
  switchDepot: (...a: unknown[]) => switchDepot(...a),
  switchCompany: (...a: unknown[]) => switchCompany(...a),
  switchToAllLocations: (...a: unknown[]) => switchToAllLocations(...a),
}));
vi.mock("@/lib/actions/platform", () => ({
  clearActiveOrg: vi.fn(),
  startSupportSession: vi.fn(),
  endSupportSession: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/fleet",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ back: () => {}, refresh: () => {}, push: () => {} }),
}));

// jsdom без ResizeObserver; FitText в шапке его ждёт.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const { AppShell } = await import("./app-shell");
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
// С 03.10 кнопка фирмы стоит в разметке дважды — в шапке телефона и в меню
// слева на ПК (видна одна, CSS в jsdom нет): ждём ровно две и жмём первую.
const headerButton = () => screen.queryAllByRole("button", { expanded: false, name: /Сменить/ })[0] ?? null;
const switchButton = (name: string | RegExp) => {
  const all = screen.getAllByRole("button", { name });
  expect(all).toHaveLength(2);
  return all[0];
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("кнопка на названии компании", () => {
  it("одна фирма и одна локация — названия как текст, кнопки нет", () => {
    shell({ companies: [two[0]], depots: [head] });
    expect(headerButton()).toBeNull();
    expect(screen.getAllByText("Demo Nord").length).toBeGreaterThan(0);
  });

  it("две фирмы — кнопка «Сменить фирму», в панели только фирмы", () => {
    shell({ companies: two, depots: [head] });
    fireEvent.click(switchButton(ru.companySwitch));
    const dialog = screen.getByRole("dialog", { name: ru.companySwitch });
    expect(dialog).toHaveTextContent("Zweite GmbH");
    expect(dialog).not.toHaveTextContent(ru.depots);
  });

  it("одна фирма, две локации — кнопка «Сменить локацию», в панели только локации с «Основной»", () => {
    shell({ companies: [two[0]], depots: [head, nord] });
    fireEvent.click(switchButton(ru.depotSwitch));
    const dialog = screen.getByRole("dialog", { name: ru.depotSwitch });
    expect(dialog).toHaveTextContent(ru.depotHead);
    expect(dialog).toHaveTextContent("Hamburg");
    expect(dialog).not.toHaveTextContent(ru.placeCompanies);
  });

  it("и фирмы, и локации — обе секции, текущие отмечены", () => {
    shell({ companies: two, depots: [head, nord] });
    fireEvent.click(switchButton(ru.placeSwitch));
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
    fireEvent.click(switchButton(ru.depotSwitch));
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

describe("смена из шапки", () => {
  it("локация из шапки зовёт switchDepot с текущей страницей", async () => {
    shell({ companies: [two[0]], depots: [head, nord] });
    fireEvent.click(switchButton(ru.depotSwitch));
    fireEvent.click(screen.getByRole("button", { name: /Hamburg/ }));
    await vi.waitFor(() => expect(switchDepot).toHaveBeenCalledWith("org-nord", "/fleet"));
    expect(switchCompany).not.toHaveBeenCalled();
  });

  it("фирма — switchCompany; отказ сервера показан текстом, а не молчанием", async () => {
    switchCompany.mockRejectedValueOnce(new Error("Forbidden"));
    shell({ companies: two, depots: [head] });
    fireEvent.click(switchButton(ru.companySwitch));
    fireEvent.click(screen.getByRole("button", { name: /Zweite GmbH/ }));
    await vi.waitFor(() => expect(switchCompany).toHaveBeenCalledWith("org-b", "/fleet"));
    expect(await screen.findByRole("alert")).not.toBeEmptyDOMElement();
  });
});

describe("«Все локации» в панели (07.10)", () => {
  const depotButtons = () =>
    screen.getAllByRole("button").filter((b) => b.closest("section[aria-labelledby='place-depots']"));

  it("метка доступна — «Все локации» первым пунктом раздела локаций", () => {
    shell({ companies: [two[0]], depots: [head, nord], allEligible: true });
    fireEvent.click(switchButton(ru.depotSwitch));
    const labels = depotButtons().map((b) => b.textContent);
    expect(labels[0]).toContain(ru.allLocTitle);
    expect(labels).toHaveLength(3);
  });

  it("метки нет (нет права на автопарк и кадры) — пункта нет", () => {
    shell({ companies: [two[0]], depots: [head, nord], allEligible: false });
    fireEvent.click(switchButton(ru.depotSwitch));
    expect(screen.getByRole("dialog")).not.toHaveTextContent(ru.allLocTitle);
  });

  it("нажатие зовёт switchToAllLocations с текущей страницей", async () => {
    shell({ companies: [two[0]], depots: [head, nord], allEligible: true });
    fireEvent.click(switchButton(ru.depotSwitch));
    fireEvent.click(screen.getByRole("button", { name: new RegExp(ru.allLocTitle) }));
    await vi.waitFor(() => expect(switchToAllLocations).toHaveBeenCalledWith("/fleet"));
    expect(switchDepot).not.toHaveBeenCalled();
  });

  it("…и с её фильтрами: сервер оставит фильтры списка (/qa 08.10, U4)", async () => {
    switchToAllLocations.mockClear();
    window.history.replaceState(null, "", "/fleet?loc=org-nord&stage=active");
    try {
      shell({ companies: [two[0]], depots: [head, nord], allEligible: true });
      fireEvent.click(switchButton(ru.depotSwitch));
      fireEvent.click(screen.getByRole("button", { name: new RegExp(ru.allLocTitle) }));
      await vi.waitFor(() => expect(switchToAllLocations).toHaveBeenCalledWith("/fleet?loc=org-nord&stage=active"));
    } finally {
      window.history.replaceState(null, "", "/");
    }
  });

  it("в общем режиме отмечены «Все локации», а не активная локация; выход — нажать на локацию", async () => {
    shell({ companies: [two[0]], depots: [head, nord], allEligible: true, allActive: true });
    fireEvent.click(switchButton(ru.depotSwitch));
    const current = depotButtons().filter((b) => b.getAttribute("aria-current") === "true");
    expect(current.map((b) => b.textContent)).toEqual([`${ru.allLocTitle}${ru.companyCurrent}`]);
    // Активная локация не отмечена — её можно нажать, чтобы выйти из общего вида.
    fireEvent.click(screen.getByRole("button", { name: new RegExp(ru.depotHead) }));
    await vi.waitFor(() => expect(switchDepot).toHaveBeenCalledWith("org-head", "/fleet"));
  });

  it("шапка в общем режиме — «Все локации» вместо имени локации", () => {
    shell({ companies: [two[0]], depots: [head, nord], allEligible: true, allActive: true });
    expect(switchButton(ru.depotSwitch)).toHaveTextContent(ru.allLocTitle);
    expect(switchButton(ru.depotSwitch)).not.toHaveTextContent(ru.depotHead);
  });
});
