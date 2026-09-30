// Права на экранах KEPgeo (/qa 26.09):
//  R1 — наблюдатель платформы без сессии поддержки: события и отчёты при открытии
//       не шлют запрос от имени фирмы (он тратит её лимит и кончался отказом «нет
//       прав, выдаёт администратор»), а говорят, что нужен режим поддержки;
//  R2 — подсказка «Подключи в Настройки → Телематика» и сырой текст провайдера —
//       только «Телематика: изменять» с пишущей подпиской (спек 25.09, решение 1).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";

const listEvents = vi.fn(async () => ({ events: [], plates: {}, since: "", until: "", clipped: false, clamped: null, truncated: false }));
const fleetDaily = vi.fn(async () => ({ rows: [], clamped: {}, plates: {}, drivers: {}, inFleet: [], since: "2026-09-20", until: "2026-09-26" }));
const listSchedules = vi.fn();
vi.mock("@/lib/actions/kepgeo-events", () => ({
  listEvents: (...a: unknown[]) => listEvents(...(a as [])),
  listSchedules: () => listSchedules(),
  saveSchedules: vi.fn(),
}));
vi.mock("@/lib/actions/kepgeo", () => ({ unblockVehicle: vi.fn() }));
vi.mock("@/lib/actions/kepgeo-reports", () => ({ fleetDaily: (...a: unknown[]) => fleetDaily(...(a as [])) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/kepgeo", useRouter: () => ({ refresh: () => {} }) }));

const { EventsPanel } = await import("./events-panel");
const { ReportsPanel } = await import("./reports-panel");
const { LocksPanel } = await import("./locks-panel");
const ru = messagesFor("ru");
const wrap = (node: React.ReactNode) => render(<I18nProvider locale="ru" messages={ru}>{node}</I18nProvider>);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("R1: наблюдатель без сессии поддержки не спрашивает провайдера", () => {
  it("события: ни одного запроса, строка «открой режим поддержки»", () => {
    wrap(<EventsPanel locale="ru" timezone="Europe/Berlin" vehicles={[]} vehicle={null} range="24h" today="2026-09-28" onChange={() => {}} canRead={false} />);
    expect(listEvents).not.toHaveBeenCalled();
    expect(screen.getByText(ru.kgObserverSupportOnly)).toBeInTheDocument();
  });

  it("отчёты: первая сводка не уходит сама", () => {
    wrap(<ReportsPanel locale="ru" timezone="Europe/Berlin" today="2026-09-26" canRead={false} />);
    expect(fleetDaily).not.toHaveBeenCalled();
    expect(screen.getByText(ru.kgObserverSupportOnly)).toBeInTheDocument();
  });

  it("блокировки: графики парка не читаются", () => {
    wrap(<LocksPanel points={[]} timezone="Europe/Berlin" canRead={false} canEdit={false} canClear={false} readOnly={false} onShowVehicle={() => {}} />);
    expect(listSchedules).not.toHaveBeenCalled();
    expect(screen.getByText(ru.kgObserverSupportOnly)).toBeInTheDocument();
  });

  it("обычный человек — события грузятся сразу, как раньше", () => {
    wrap(<EventsPanel locale="ru" timezone="Europe/Berlin" vehicles={[]} vehicle={null} range="24h" today="2026-09-28" onChange={() => {}} />);
    expect(listEvents).toHaveBeenCalledTimes(1);
  });
});

describe("страницы передают экрану правильные права", () => {
  const read = (p: string) => readFileSync(join(process.cwd(), "src/app/(app)/kepgeo", p), "utf8");

  it("R2: «isEditor» карты (и истории в её шторке) — «Телематика: изменять» + пишущая подписка, не просмотр", () => {
    expect(read("page.tsx")).toMatch(/const isEditor = canEditModule\(session, "telematics"\)/);
  });

  it("R2: сырой текст провайдера после «Обновить» — только держателю «Телематика: изменять»", () => {
    const src = readFileSync(join(process.cwd(), "src/lib/actions/kepgeo.ts"), "utf8");
    expect(src).toMatch(/message: hasModuleEditRight\(session, "telematics"\) \? result\.message : undefined/);
  });

  it("R1: история, события, отчёты и зоны — вкладки одной страницы, одно правило «можно спрашивать провайдера»", () => {
    const page = read("page.tsx");
    expect(page).toMatch(/const canRead = canQueryProvider\(session\)/);
    expect(page).toMatch(/canRefresh=\{canRead\}/);
    const screen = readFileSync(join(process.cwd(), "src/components/kepgeo/kepgeo-screen.tsx"), "utf8");
    // Каждая вкладка, которая ходит к провайдеру, получает то же правило.
    for (const panel of ["EventsPanel", "ZonesPanel", "ReportsPanel", "HistoryPanel", "LocksPanel"]) {
      const at = screen.indexOf(`<${panel}`);
      expect(at, panel).toBeGreaterThan(0);
      expect(screen.slice(at, screen.indexOf("/>", at)), panel).toMatch(/canRead=\{canRefresh\}/);
    }
  });

  it("старые адреса разделов ведут в шторку, а не в 404", () => {
    expect(read("events/page.tsx")).toMatch(/tab: "events"/);
    for (const tab of ["zones", "reports", "journal"]) expect(read(`${tab}/page.tsx`)).toContain(`/kepgeo?tab=${tab}`);
    expect(read("[id]/history/page.tsx")).toMatch(/history: id/);
  });
});
