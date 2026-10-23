// «История» карточки машины с 23.10 несёт и акты передачи (блока «Передачи» больше нет):
// карандаш исправления пробега акта (221) стоит у строки акта и только у админа.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/lib/actions/fuel-odometer", () => ({ correctHandoverOdometer: vi.fn() }));

const { VehicleHistorySection } = await import("./vehicle-history-section");
const { I18nProvider } = await import("@/lib/i18n/context");
const { messagesFor } = await import("@/lib/i18n/messages");

const de = messagesFor("de");
const events = [
  {
    sort: "2026-09-13T10:00:00Z",
    date: "2026-09-13",
    icon: "arrowRight" as const,
    tone: "success" as const,
    title: "Ausgegeben",
    detail: "Depot → Mihai Ionescu · 77400 km",
    reportUrl: "/fleet/v1/handover-report/h1",
    handoverId: "h1",
    odometerCorrectable: true,
  },
  {
    sort: "2026-09-11T10:00:00Z",
    date: "2026-09-11",
    icon: "arrowLeft" as const,
    tone: "danger" as const,
    title: "Zurückgenommen",
    detail: "Mihai Ionescu → Depot · 77200 km",
    handoverId: "h0",
    odometerCorrectable: false,
  },
];

function view(canCorrect: boolean) {
  render(
    <I18nProvider locale="de" messages={de}>
      <VehicleHistorySection
        events={events}
        title="Historie"
        showAllLabel="Alle"
        emptyLabel="—"
        showReportLinks
        reportLinkAriaLabel="Protokoll"
        canCorrect={canCorrect}
      />
    </I18nProvider>,
  );
}

afterEach(cleanup);

describe("VehicleHistorySection: акты в ленте", () => {
  it("админ видит карандаш только у акта с живой точкой пробега", () => {
    view(true);
    const pencils = screen.getAllByRole("button", { name: de.odoActFix });
    expect(pencils).toHaveLength(1);
    expect(screen.getByText("Ausgegeben")).toBeTruthy();
    expect(screen.getByText("Zurückgenommen")).toBeTruthy();
    // Стрелки цветные: выдача зелёная, возврат красный (23.10).
    const icons = Array.from(document.querySelectorAll("li")).map((li) => li.querySelector("svg")?.getAttribute("class") || "");
    expect(icons[0]).toContain("text-success");
    expect(icons[1]).toContain("text-danger");
  });

  it("обычный сотрудник карандаша не видит, строки и ссылка на акт остаются", () => {
    view(false);
    expect(screen.queryByRole("button", { name: de.odoActFix })).toBeNull();
    expect(screen.getByLabelText("Protokoll").getAttribute("href")).toBe("/fleet/v1/handover-report/h1");
  });
});
