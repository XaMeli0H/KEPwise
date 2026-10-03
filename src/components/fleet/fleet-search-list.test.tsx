// Список парка с живым поиском (ПК 03.10, задача 5): фильтр по стадии и
// «Электро» и подсветка выбранной строки — новые необязательные пропсы; без них
// разметка телефона остаётся прежней (снимок снят ДО расширения компонента).
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

let pathname = "/fleet";
let search = "";
const replace = vi.fn();
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(search),
  useRouter: () => ({ back: () => {}, refresh: () => {}, push: () => {}, replace }),
}));

const { FleetSearchList } = await import("./fleet-search-list");

const cards = [
  { key: "a", haystack: "b-kep 1001 free diesel", node: <span>Alpha</span>, tags: ["free"] },
  { key: "b", haystack: "b-kep 1002 working electric", node: <span>Bravo</span>, tags: ["working", "electric"] },
  { key: "c", haystack: "b-kep 1003 service electric", node: <span>Charlie</span>, tags: ["service", "electric"] },
  { key: "d", haystack: "b-kep 1004 service diesel", node: <span>Delta</span>, tags: ["service"] },
];
const texts = { placeholder: "Поиск…", empty: "Пока нет автомобилей", noResults: "Ничего не найдено" };
const filters = {
  stages: [
    { key: "free", label: "Свободна" },
    { key: "working", label: "В работе" },
    { key: "service", label: "Скоро сервис" },
    { key: "in_repair", label: "На ремонте" },
    { key: "broken", label: "Сломана" },
  ],
  fuel: [{ key: "electric", label: "Электро" }],
};
const column = { filters, activeBase: "/fleet/", syncParam: { stage: "stage", fuel: "fuel" } } as const;
const STORE = "kepwise-roster-filter-vehicle";

afterEach(() => {
  cleanup();
  replace.mockClear();
  pathname = "/fleet";
  search = "";
  try {
    sessionStorage.clear();
  } catch {}
});

describe("FleetSearchList — телефон без новых пропсов", () => {
  it("разметка прежняя (снимок до расширения)", () => {
    const { container } = render(
      <FleetSearchList cards={cards.map((c) => ({ key: c.key, haystack: c.haystack, node: c.node }))} {...texts} />,
    );
    expect(container.innerHTML).toMatchInlineSnapshot(`"<div><div class="relative mb-4"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true"><circle cx="10.6" cy="10.6" r="6.4"></circle><path d="m15.4 15.4 5 5"></path></svg><input placeholder="Поиск…" class="min-h-11 w-full rounded-xl border border-border bg-card pl-9 pr-3 text-sm outline-none ring-blue-500 focus:ring-2" type="search" value=""></div><div class="stagger space-y-3"><div><span>Alpha</span></div><div><span>Bravo</span></div><div><span>Charlie</span></div><div><span>Delta</span></div></div></div>"`);
  });

  it("поиск сужает список, пусто — объясняет", () => {
    render(<FleetSearchList cards={cards} {...texts} />);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "1002" } });
    expect(screen.getByText("Bravo")).toBeInTheDocument();
    expect(screen.queryByText("Alpha")).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zzz" } });
    expect(screen.getByText(texts.noResults)).toBeInTheDocument();
  });
});
