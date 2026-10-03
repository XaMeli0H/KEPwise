// Список сотрудников с живым поиском (ПК 03.10, задача 4): фильтр по статусу
// и подсветка выбранной строки — новые необязательные пропсы; без них разметка
// телефона остаётся прежней (снимок снят ДО расширения компонента).
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

let pathname = "/employees";
let search = "";
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(search),
  useRouter: () => ({ back: () => {}, refresh: () => {}, push: () => {}, replace: () => {} }),
}));

const { EmployeeSearchList } = await import("./employee-search-list");

const cards = [
  { key: "a", haystack: "anna", node: <span>Anna</span>, tags: ["available" as const] },
  { key: "b", haystack: "boris", node: <span>Boris</span>, tags: ["vacation" as const] },
  { key: "c", haystack: "clara", node: <span>Clara</span>, tags: ["sick" as const] },
];
const texts = { placeholder: "Поиск…", empty: "Пока нет сотрудников", noResults: "Ничего не найдено" };
const filters = [
  { status: "available", label: "Доступно", n: 1 },
  { status: "vacation", label: "Отпуск", n: 1 },
  { status: "sick", label: "Больничный", n: 1 },
];

afterEach(() => {
  cleanup();
  pathname = "/employees";
  search = "";
  try {
    sessionStorage.clear();
  } catch {}
});

describe("EmployeeSearchList — телефон без новых пропсов", () => {
  it("разметка прежняя (снимок до расширения)", () => {
    const { container } = render(
      <EmployeeSearchList cards={cards.map((c) => ({ key: c.key, haystack: c.haystack, node: c.node }))} {...texts} />,
    );
    expect(container.innerHTML).toMatchInlineSnapshot(`"<div><div class="relative mb-3"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" class="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true"><circle cx="10.6" cy="10.6" r="6.4"></circle><path d="m15.4 15.4 5 5"></path></svg><input placeholder="Поиск…" class="min-h-11 w-full rounded-xl border border-border bg-card pl-9 pr-3 text-sm outline-none ring-blue-500 focus:ring-2" type="search" value=""></div><div class="stagger space-y-2"><div><span>Anna</span></div><div><span>Boris</span></div><div><span>Clara</span></div></div></div>"`);
  });

  it("поиск сужает список, пусто — объясняет", () => {
    render(<EmployeeSearchList cards={cards} {...texts} />);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "bor" } });
    expect(screen.getByText("Boris")).toBeInTheDocument();
    expect(screen.queryByText("Anna")).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zzz" } });
    expect(screen.getByText(texts.noResults)).toBeInTheDocument();
  });
});
