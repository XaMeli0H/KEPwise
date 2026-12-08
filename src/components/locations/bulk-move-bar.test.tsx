// Диалог массового перевода — портал в body (ревью стыков 04.10, S1): на ПК
// список страницы (xl:hidden) и колонка держат по экземпляру панели, и без
// своего класса у корня диалога оба вставали бы в body друг на друге. Класс
// приходит сверху: страница — `xl:hidden`, колонка — `hidden xl:flex`.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";

vi.mock("next/navigation", () => ({
  usePathname: () => "/employees",
  useSearchParams: () => new URLSearchParams(""),
  useRouter: () => ({ back: () => {}, refresh: () => {}, push: () => {}, replace: () => {} }),
}));
vi.mock("@/lib/actions/depots", () => ({
  moveImpactPreview: async () => ({ numberChanges: 0, cardsStay: [], cardsAlong: [], vehiclesAlong: [], driverBlocked: [], tourBlocked: [] }),
  moveManyToLocation: async () => [],
}));

const { EmployeeSearchList } = await import("@/components/personnel/employee-search-list");
const { startBulkSelection } = await import("./bulk-select");
const { BulkMoveBar } = await import("./bulk-move-bar");
const { BulkExtraActionsProvider } = await import("./bulk-extra-actions");
const de = messagesFor("de");

const cards = [{ key: "a", haystack: "anna", node: <span>Anna</span> }];
const bulk = {
  labels: { a: "Anna" },
  locations: [
    { id: "l1", name: "Hauptstandort", city: null, is_head: true },
    { id: "l2", name: "Depot Süd", city: null, is_head: false },
  ],
  currentId: "l1",
} as unknown as NonNullable<Parameters<typeof EmployeeSearchList>[0]["bulk"]>;
const texts = { placeholder: "Suche…", empty: "leer", noResults: "nichts" };

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

describe("BulkMoveBar — два списка на ПК", () => {
  it("в режиме выбора диалог страницы спрятан с xl, диалог колонки — до xl: виден ровно один", () => {
    render(
      <I18nProvider locale="de" messages={de}>
        <EmployeeSearchList cards={cards} {...texts} bulk={bulk} className="xl:hidden" dialogClassName="xl:hidden" />
        <EmployeeSearchList cards={cards} {...texts} bulk={bulk} activeBase="/employees/" dialogClassName="hidden xl:flex" />
      </I18nProvider>,
    );
    act(() => startBulkSelection("employee", ["a"], "l1"));
    // Обе панели в режиме, у каждой своя кнопка «Verschieben» — открываем оба диалога.
    const open = screen.getAllByRole("button", { name: de.locMove });
    expect(open).toHaveLength(2);
    fireEvent.click(open[0]);
    fireEvent.click(open[1]);
    const dialogs = screen.getAllByRole("dialog");
    expect(dialogs).toHaveLength(2);
    expect(dialogs.every((d) => d.parentElement === document.body)).toBe(true);
    expect(dialogs[0]).toHaveClass("fixed", "inset-0", "xl:hidden");
    expect(dialogs[0]).not.toHaveClass("hidden");
    expect(dialogs[1]).toHaveClass("fixed", "inset-0", "hidden", "xl:flex");
    expect(dialogs[1]).not.toHaveClass("xl:hidden");
  });

  it("без класса корень диалога прежний — телефон не меняется", () => {
    render(
      <I18nProvider locale="de" messages={de}>
        <EmployeeSearchList cards={cards} {...texts} bulk={bulk} />
      </I18nProvider>,
    );
    act(() => startBulkSelection("employee", ["a"], "l1"));
    fireEvent.click(screen.getByRole("button", { name: de.locMove }));
    expect(screen.getByRole("dialog").className).toBe(
      "fixed inset-0 z-[70] flex h-[100dvh] items-end justify-center bg-black/60 p-0",
    );
  });
});

describe("BulkMoveBar — слот дополнительных действий", () => {
  const barProps = {
    kind: "vehicle" as const,
    labels: {},
    locations: bulk.locations,
    currentId: "l1",
    onCancel: () => {},
    onDone: () => {},
  };
  const renderBar = (ids: string[], extraActions?: React.ComponentProps<typeof BulkMoveBar>["extraActions"]) =>
    render(
      <I18nProvider locale="de" messages={de}>
        <BulkMoveBar {...barProps} ids={ids} extraActions={extraActions} />
      </I18nProvider>,
    );

  it("две кнопки слота зовут onRun с выбранными id", () => {
    const a = vi.fn();
    const b = vi.fn();
    renderBar(["x", "y"], [
      { key: "a", label: "Aktion A", onRun: a },
      { key: "b", label: "Aktion B", onRun: b },
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Aktion A" }));
    fireEvent.click(screen.getByRole("button", { name: "Aktion B" }));
    expect(a).toHaveBeenCalledWith(["x", "y"]);
    expect(b).toHaveBeenCalledWith(["x", "y"]);
  });

  it("при пустом выборе кнопки слота недоступны", () => {
    const a = vi.fn();
    renderBar([], [{ key: "a", label: "Aktion A", onRun: a }]);
    const btn = screen.getByRole("button", { name: "Aktion A" });
    expect(btn).toBeDisabled();
    fireEvent.click(btn);
    expect(a).not.toHaveBeenCalled();
  });

  it("без пропа панель прежняя: только «Отмена» и «Переместить»", () => {
    renderBar(["x"]);
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual([de.cancel, de.locMove]);
  });
});

describe("BulkExtraActionsProvider — слот через контекст", () => {
  const renderList = (provider: boolean, onRun = vi.fn()) => {
    const list = <EmployeeSearchList cards={cards} {...texts} bulk={bulk} />;
    render(
      <I18nProvider locale="de" messages={de}>
        {provider ? (
          <BulkExtraActionsProvider actions={{ employee: [{ key: "t", label: "Übergeben", onRun }] }}>{list}</BulkExtraActionsProvider>
        ) : (
          list
        )}
      </I18nProvider>,
    );
    act(() => startBulkSelection("employee", ["a"], "l1"));
    return onRun;
  };

  it("без провайдера список рисует панель как раньше", () => {
    renderList(false);
    expect(screen.getAllByRole("button").map((b) => b.textContent)).not.toContain("Übergeben");
    expect(screen.getByRole("button", { name: de.locMove })).toBeInTheDocument();
  });

  it("с провайдером кнопка слота в панели списка, onRun получает выбранные id", () => {
    const onRun = renderList(true);
    fireEvent.click(screen.getByRole("button", { name: "Übergeben" }));
    expect(onRun).toHaveBeenCalledWith(["a"]);
  });
});
