// Вкладки шторки KEPgeo (27.09): кнопки с ролью tab, стрелки листают, подписи из словаря.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import { KEPGEO_TABS } from "@/lib/telematics/kepgeo-view";
import { KepgeoTabs } from "./kepgeo-tabs";

const ru = messagesFor("ru");
afterEach(cleanup);

function show(current: (typeof KEPGEO_TABS)[number], onSelect = vi.fn()) {
  render(
    <I18nProvider locale="ru" messages={ru}>
      <KepgeoTabs tabs={KEPGEO_TABS} current={current} onSelect={onSelect} panelId="body" />
    </I18nProvider>,
  );
  return onSelect;
}

describe("вкладки шторки KEPgeo", () => {
  it("пять вкладок словами, выбрана одна, ссылок нет (карта не уходит)", () => {
    show("events");
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual([ru.kgTabVehicles, ru.kgEventsTitle, ru.kgTabZones, ru.kgTabReports, ru.kgTabJournal]);
    expect(tabs.filter((t) => t.getAttribute("aria-selected") === "true").map((t) => t.textContent)).toEqual([ru.kgEventsTitle]);
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(tabs[0]).toHaveAttribute("aria-controls", "body");
  });

  it("нажатие и стрелки выбирают вкладку, по кругу", () => {
    const onSelect = show("map");
    fireEvent.click(screen.getByRole("tab", { name: ru.kgTabZones }));
    expect(onSelect).toHaveBeenLastCalledWith("zones");
    fireEvent.keyDown(screen.getByRole("tablist"), { key: "ArrowLeft" });
    expect(onSelect).toHaveBeenLastCalledWith("journal");
    fireEvent.keyDown(screen.getByRole("tablist"), { key: "ArrowRight" });
    expect(onSelect).toHaveBeenLastCalledWith("events");
    fireEvent.keyDown(screen.getByRole("tablist"), { key: "End" });
    expect(onSelect).toHaveBeenLastCalledWith("journal");
  });
});
