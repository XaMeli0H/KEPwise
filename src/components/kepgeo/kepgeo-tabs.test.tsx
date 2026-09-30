// Вкладки шторки KEPgeo (27.09): кнопки с ролью tab, стрелки листают, подписи из словаря.
// С 30.09 в ленте «Машины · Зоны · Отчёты · Блокировки»: «События» и «Журнал» живут в машине.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import { KEPGEO_SHOWN_TABS, type KepgeoTab } from "@/lib/telematics/kepgeo-view";
import { KepgeoTabs } from "./kepgeo-tabs";

const ru = messagesFor("ru");
afterEach(cleanup);

function show(current: KepgeoTab, onSelect = vi.fn()) {
  render(
    <I18nProvider locale="ru" messages={ru}>
      <KepgeoTabs tabs={KEPGEO_SHOWN_TABS} current={current} onSelect={onSelect} panelId="body" />
    </I18nProvider>,
  );
  return onSelect;
}

describe("вкладки шторки KEPgeo", () => {
  it("четыре вкладки словами, выбрана одна, ссылок нет (карта не уходит)", () => {
    show("reports");
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual([ru.kgTabVehicles, ru.kgTabZones, ru.kgTabReports, ru.kgTabLocks]);
    expect(tabs.filter((t) => t.getAttribute("aria-selected") === "true").map((t) => t.textContent)).toEqual([ru.kgTabReports]);
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(tabs[0]).toHaveAttribute("aria-controls", "body");
  });

  it("нажатие и стрелки выбирают вкладку, по кругу", () => {
    const onSelect = show("map");
    fireEvent.click(screen.getByRole("tab", { name: ru.kgTabZones }));
    expect(onSelect).toHaveBeenLastCalledWith("zones");
    fireEvent.keyDown(screen.getByRole("tablist"), { key: "ArrowLeft" });
    expect(onSelect).toHaveBeenLastCalledWith("locks");
    fireEvent.keyDown(screen.getByRole("tablist"), { key: "ArrowRight" });
    expect(onSelect).toHaveBeenLastCalledWith("zones");
    fireEvent.keyDown(screen.getByRole("tablist"), { key: "End" });
    expect(onSelect).toHaveBeenLastCalledWith("locks");
  });
});
