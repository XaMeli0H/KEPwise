// «Действия» одной машины (QA 30.09): пустой текст не обещает правок зон и
// трекеров — это не команды машины; общий журнал — прежний текст.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";

const listCommandJournal = vi.fn(async (vehicle: string | null): Promise<never[]> => (void vehicle, []));
vi.mock("@/lib/actions/kepgeo-journal", () => ({ listCommandJournal: (v: string | null) => listCommandJournal(v) }));

const { JournalPanel } = await import("./journal-panel");
const ru = messagesFor("ru");

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("пустой журнал", () => {
  it("у машины — свой текст без зон и трекеров", async () => {
    render(
      <I18nProvider locale="ru" messages={ru}>
        <JournalPanel locale="ru" timezone="Europe/Berlin" vehicle="veh_1" />
      </I18nProvider>,
    );
    expect(await screen.findByText(ru.kgActionsEmpty)).toBeInTheDocument();
    expect(screen.queryByText(ru.kgJournalEmpty)).toBeNull();
    expect(listCommandJournal).toHaveBeenCalledWith("veh_1");
  });

  it("весь журнал — общий текст", async () => {
    render(
      <I18nProvider locale="ru" messages={ru}>
        <JournalPanel locale="ru" timezone="Europe/Berlin" />
      </I18nProvider>,
    );
    expect(await screen.findByText(ru.kgJournalEmpty)).toBeInTheDocument();
  });
});

describe("тексты", () => {
  it.each(["de", "ru", "ro", "en", "tr", "pl"] as const)("%s: пустые «Действия» машины не про зоны", (loc) => {
    const m = messagesFor(loc);
    const zone = m.kgTabZones.toLocaleLowerCase().slice(0, 3);
    expect(m.kgJournalEmpty.toLocaleLowerCase()).toContain(zone); // сторож сам не пустой
    expect(m.kgActionsEmpty.toLocaleLowerCase()).not.toContain(zone);
  });
});
