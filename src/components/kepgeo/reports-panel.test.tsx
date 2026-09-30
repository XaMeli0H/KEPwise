// Отчёты KEPgeo, вариант C (владелец 30.09): поиск сверху, «нет данных» вместо
// ложного 0 л, таблица по дням по нажатию, период по календарю фирмы.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";

type Row = { vehicleId: string; day: string; distanceKm: number; liters: number | null };
const fleetDaily = vi.fn(async (input: { since: string; until: string }) => ({
  rows: [
    { vehicleId: "veh_1", day: "2026-09-27", distanceKm: 180, liters: null },
    { vehicleId: "veh_1", day: "2026-09-28", distanceKm: 200, liters: 24 },
    { vehicleId: "veh_2", day: "2026-09-28", distanceKm: 50, liters: 5 },
  ] as Row[],
  clamped: {},
  plates: { veh_1: "B-KW 214", veh_2: "P-KD 552" } as Record<string, string>,
  drivers: { veh_1: "Ion Popescu", veh_2: "Marek Nowak" } as Record<string, string>,
  inFleet: ["veh_1", "veh_2"],
  since: input.since,
  until: input.until,
}));
vi.mock("@/lib/actions/kepgeo-reports", () => ({ fleetDaily: (i: { since: string; until: string }) => fleetDaily(i) }));

const { ReportsPanel } = await import("./reports-panel");
const ru = messagesFor("ru");

function show() {
  return render(
    <I18nProvider locale="ru" messages={ru}>
      <ReportsPanel locale="ru" timezone="Europe/Berlin" today="2026-09-30" />
    </I18nProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("отчёты по дням", () => {
  it("открывается неделей пн–сегодня; ‹ — прошлая неделя, › к будущему закрыта", async () => {
    show();
    await waitFor(() => expect(fleetDaily).toHaveBeenCalledWith({ since: "2026-09-28", until: "2026-09-30" }));
    await screen.findByRole("button", { name: /B-KW 214/ });
    expect(screen.getByRole("button", { name: ru.kgRepNext })).toBeDisabled();
    await waitFor(() => expect(screen.getByRole("button", { name: ru.kgRepPrev })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: ru.kgRepPrev }));
    await waitFor(() => expect(fleetDaily).toHaveBeenLastCalledWith({ since: "2026-09-21", until: "2026-09-27" }));
  });

  it("итог по машине — известные литры; день без литров — «нет данных», не 0", async () => {
    show();
    const row = await screen.findByRole("button", { name: /B-KW 214/ });
    expect(row).toHaveTextContent("24,0 л · 380 km");
    expect(screen.getByText(ru.kgRepPartial.replace("{n}", "1"))).toBeInTheDocument();
    fireEvent.click(row);
    expect(screen.getByText(ru.kgRepNoData)).toBeInTheDocument();
    expect(screen.getByText(ru.kgRepNoDataHint)).toBeInTheDocument();
  });

  it("литров нет ни за один день — «нет данных» в строке машины и у парка, не 0,0 (QA 30.09)", async () => {
    fleetDaily.mockImplementationOnce(async (input) => ({
      rows: [
        { vehicleId: "veh_1", day: "2026-09-27", distanceKm: 180, liters: null },
        { vehicleId: "veh_1", day: "2026-09-28", distanceKm: 200, liters: null },
      ],
      clamped: {},
      plates: { veh_1: "B-KW 214" },
      drivers: { veh_1: "Ion Popescu" },
      inFleet: ["veh_1"],
      since: input.since,
      until: input.until,
    }));
    show();
    const row = await screen.findByRole("button", { name: /B-KW 214/ });
    expect(row).toHaveTextContent(`${ru.kgRepNoData} · 380 km`);
    expect(row).not.toHaveTextContent("0,0");
    expect(screen.getByText(ru.kgRepNoLiters)).toBeInTheDocument();
    expect(screen.queryByText(ru.kgRepPartial.replace("{n}", "2"))).toBeNull();
    // Итог парка — тоже словом, не нулём.
    expect(screen.getAllByText(ru.kgRepNoData)).toHaveLength(2);
  });

  it("поиск по водителю и номеру сужает список и итог", async () => {
    show();
    await screen.findByRole("button", { name: /B-KW 214/ });
    fireEvent.change(screen.getByLabelText(ru.kgSearchPlaceholder), { target: { value: "nowak" } });
    expect(screen.queryByRole("button", { name: /B-KW 214/ })).toBeNull();
    expect(screen.getByRole("button", { name: /P-KD 552/ })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(ru.kgSearchPlaceholder), { target: { value: "bkw214" } });
    expect(screen.getByRole("button", { name: /B-KW 214/ })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(ru.kgSearchPlaceholder), { target: { value: "zzz" } });
    expect(screen.getByText(ru.nothingFound)).toBeInTheDocument();
  });
});
