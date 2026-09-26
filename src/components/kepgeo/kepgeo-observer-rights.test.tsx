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
const fleetSummary = vi.fn(async () => ({ rows: [], plates: {}, clamped: null, since: "2026-09-20", until: "2026-09-26" }));
vi.mock("@/lib/actions/kepgeo-events", () => ({ listEvents: (...a: unknown[]) => listEvents(...(a as [])) }));
vi.mock("@/lib/actions/kepgeo-reports", () => ({ fleetSummary: (...a: unknown[]) => fleetSummary(...(a as [])) }));
vi.mock("next/navigation", () => ({ usePathname: () => "/kepgeo/events", useRouter: () => ({ refresh: () => {} }) }));

const { EventsScreen } = await import("./events-screen");
const { ReportsScreen } = await import("./reports-screen");
const ru = messagesFor("ru");
const wrap = (node: React.ReactNode) => render(<I18nProvider locale="ru" messages={ru}>{node}</I18nProvider>);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("R1: наблюдатель без сессии поддержки не спрашивает провайдера", () => {
  it("события: ни одного запроса, строка «открой режим поддержки»", () => {
    wrap(<EventsScreen locale="ru" timezone="Europe/Berlin" vehicles={[]} initialVehicle={null} initialRange="24h" canRead={false} />);
    expect(listEvents).not.toHaveBeenCalled();
    expect(screen.getByText(ru.kgObserverSupportOnly)).toBeInTheDocument();
  });

  it("отчёты: первая сводка не уходит сама", () => {
    wrap(<ReportsScreen locale="ru" timezone="Europe/Berlin" today="2026-09-26" canRead={false} />);
    expect(fleetSummary).not.toHaveBeenCalled();
    expect(screen.getByText(ru.kgObserverSupportOnly)).toBeInTheDocument();
  });

  it("обычный человек — события грузятся сразу, как раньше", () => {
    wrap(<EventsScreen locale="ru" timezone="Europe/Berlin" vehicles={[]} initialVehicle={null} initialRange="24h" />);
    expect(listEvents).toHaveBeenCalledTimes(1);
  });
});

describe("страницы передают экрану правильные права", () => {
  const read = (p: string) => readFileSync(join(process.cwd(), "src/app/(app)/kepgeo", p), "utf8");

  it("R2: «isEditor» карты и истории — «Телематика: изменять» + пишущая подписка, не просмотр", () => {
    for (const page of ["page.tsx", "[id]/history/page.tsx"]) {
      expect(read(page)).toMatch(/const isEditor = canEditModule\(session, "telematics"\)/);
    }
  });

  it("R2: сырой текст провайдера после «Обновить» — только держателю «Телематика: изменять»", () => {
    const src = readFileSync(join(process.cwd(), "src/lib/actions/kepgeo.ts"), "utf8");
    expect(src).toMatch(/message: hasModuleEditRight\(session, "telematics"\) \? result\.message : undefined/);
  });

  it("R1: история, события, отчёты и зоны решают «можно спрашивать провайдера» одним правилом", () => {
    for (const page of ["[id]/history/page.tsx", "events/page.tsx", "reports/page.tsx", "zones/page.tsx", "page.tsx"]) {
      expect(read(page)).toMatch(/canQueryProvider\(session\)/);
    }
  });
});
