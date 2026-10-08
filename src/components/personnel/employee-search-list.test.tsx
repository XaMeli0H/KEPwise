// Список сотрудников с живым поиском (ПК 03.10, задача 4): фильтр по статусу
// и подсветка выбранной строки — новые необязательные пропсы; без них разметка
// телефона остаётся прежней (снимок снят ДО расширения компонента).
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

let pathname = "/employees";
let search = "";
const replace = vi.fn();
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useSearchParams: () => new URLSearchParams(search),
  useRouter: () => ({ back: () => {}, refresh: () => {}, push: () => {}, replace }),
}));

const { EmployeeSearchList } = await import("./employee-search-list");
const { SectionMenu } = await import("@/components/ui/section-menu");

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
  replace.mockClear();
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

describe("EmployeeSearchList — колонка на ПК", () => {
  it("фильтр «Отпуск» оставляет только карточки с этим тегом; повторный клик снимает", () => {
    render(<EmployeeSearchList cards={cards} {...texts} filters={filters} />);
    const chip = screen.getByRole("button", { name: /Отпуск/ });
    fireEvent.click(chip);
    expect(chip).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Boris")).toBeInTheDocument();
    expect(screen.queryByText("Anna")).not.toBeInTheDocument();
    expect(screen.queryByText("Clara")).not.toBeInTheDocument();
    fireEvent.click(chip);
    expect(chip).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("Anna")).toBeInTheDocument();
  });

  it("на корне раздела начальный фильтр берётся из ?status=", () => {
    search = "status=sick";
    render(<EmployeeSearchList cards={cards} {...texts} filters={filters} activeBase="/employees/" syncParam="status" />);
    expect(screen.getByRole("button", { name: /Больничный/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Clara")).toBeInTheDocument();
    expect(screen.queryByText("Anna")).not.toBeInTheDocument();
  });

  it("на корне чип ведёт адрес (как счётчик обзора), в карточке — только состояние колонки", () => {
    pathname = "/employees";
    const { unmount } = render(
      <EmployeeSearchList cards={cards} {...texts} filters={filters} activeBase="/employees/" syncParam="status" />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Отпуск/ }));
    expect(replace).toHaveBeenCalledWith("/employees?status=vacation", { scroll: false });
    unmount();

    pathname = "/employees/zzz";
    render(<EmployeeSearchList cards={cards} {...texts} filters={filters} activeBase="/employees/" syncParam="status" />);
    fireEvent.click(screen.getByRole("button", { name: /Больничный/ }));
    expect(replace).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Clara")).toBeInTheDocument();
    expect(screen.queryByText("Anna")).not.toBeInTheDocument();
    expect(sessionStorage.getItem("kepwise-roster-filter-employee")).toBe("sick");
  });

  it("чип выбран, а людей с таким статусом нет — своё объяснение, не «пока нет сотрудников»", () => {
    pathname = "/employees/zzz";
    render(
      <EmployeeSearchList
        cards={cards.filter((c) => c.key !== "b")}
        {...texts}
        emptyForFilter="По этому фильтру никого"
        filters={filters}
        activeBase="/employees/"
        syncParam="status"
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Отпуск/ }));
    expect(screen.getByText("По этому фильтру никого")).toBeInTheDocument();
  });

  it("открытая карточка остаётся в колонке при чужом фильтре", () => {
    pathname = "/employees/c";
    sessionStorage.setItem("kepwise-roster-filter-employee", "vacation");
    render(<EmployeeSearchList cards={cards} {...texts} filters={filters} activeBase="/employees/" syncParam="status" />);
    expect(screen.getByText("Boris")).toBeInTheDocument();
    expect(screen.getByText("Clara").parentElement).toHaveAttribute("aria-current", "page");
    expect(screen.queryByText("Anna")).not.toBeInTheDocument();
  });

  it("фильтр хранится на фирму: другой filterScope чипа не наследует", () => {
    pathname = "/employees/zzz";
    const a = render(<EmployeeSearchList cards={cards} {...texts} filters={filters} activeBase="/employees/" syncParam="status" filterScope="org-a" />);
    fireEvent.click(screen.getByRole("button", { name: /Отпуск/ }));
    expect(sessionStorage.getItem("kepwise-roster-filter-employee:org-a")).toBe("vacation");
    a.unmount();
    render(<EmployeeSearchList cards={cards} {...texts} filters={filters} activeBase="/employees/" syncParam="status" filterScope="org-b" />);
    expect(screen.getByRole("button", { name: /Отпуск/ })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("Anna")).toBeInTheDocument();
  });

  it("?status=foo — без фильтра и ничего не пишется в хранилище", () => {
    search = "status=foo";
    render(<EmployeeSearchList cards={cards} {...texts} filters={filters} activeBase="/employees/" syncParam="status" />);
    expect(screen.queryByRole("button", { pressed: true })).toBeNull();
    expect(screen.getByText("Anna")).toBeInTheDocument();
    expect(screen.getByText("Clara")).toBeInTheDocument();
    expect(sessionStorage.getItem("kepwise-roster-filter-employee")).toBeNull();
  });

  it("закладка ?status=sick у провайдера без чипа «Больничный» — без фильтра; чужое значение в хранилище тоже", () => {
    search = "status=sick";
    const noSick = filters.filter((f) => f.status !== "sick");
    const r = render(<EmployeeSearchList cards={cards} {...texts} filters={noSick} activeBase="/employees/" syncParam="status" />);
    expect(screen.queryByRole("button", { pressed: true })).toBeNull();
    expect(screen.getByText("Anna")).toBeInTheDocument();
    expect(sessionStorage.getItem("kepwise-roster-filter-employee")).toBeNull();
    r.unmount();
    search = "";
    pathname = "/employees/zzz";
    sessionStorage.setItem("kepwise-roster-filter-employee", "sick");
    render(<EmployeeSearchList cards={cards} {...texts} filters={noSick} activeBase="/employees/" syncParam="status" />);
    expect(screen.queryByRole("button", { pressed: true })).toBeNull();
    expect(screen.getByText("Boris")).toBeInTheDocument();
  });

  it("выбранная строка помечена aria-current=page и рамкой", () => {
    pathname = "/employees/b";
    render(<EmployeeSearchList cards={cards} {...texts} activeBase="/employees/" />);
    const row = screen.getByText("Boris").parentElement!;
    expect(row).toHaveAttribute("aria-current", "page");
    expect(row).toHaveClass("ring-2", "ring-accent");
    expect(screen.getByText("Anna").parentElement).not.toHaveAttribute("aria-current");
  });

  it("шапка колонки неподвижна и без заливки, прокручиваются только строки с архивом (04.10)", () => {
    const { container } = render(
      <EmployeeSearchList
        cards={cards}
        {...texts}
        filters={filters}
        activeBase="/employees/"
        header={<h2>Сотрудники 3</h2>}
        actions={<button type="button">Добавить</button>}
        footer={<details>архив</details>}
      />,
    );
    const root = container.firstElementChild!;
    expect(root).toHaveClass("xl:flex", "xl:min-h-0", "xl:flex-1", "xl:flex-col");
    const head = root.firstElementChild!;
    expect(head).toHaveClass("shrink-0", "-mx-3", "px-3");
    // Не липнет и без заливки: под шапкой ничего не проезжает.
    expect(head.className).not.toMatch(/sticky|split-head|bg-/);
    expect(container.querySelector(".split-head, .sticky")).toBeNull();
    expect(head.querySelector("h2")?.textContent).toBe("Сотрудники 3");
    expect(head.querySelector('input[type="search"]')).not.toBeNull();
    expect(head.querySelector('[aria-pressed]')).not.toBeNull();
    // Полоса чипов — одна строка с горизонтальной прокруткой (R22).
    const strip = head.querySelector("[aria-pressed]")!.parentElement!;
    expect(strip).toHaveClass("no-scrollbar", "flex", "flex-nowrap", "overflow-x-auto");
    expect(head.querySelector("[aria-pressed]")).toHaveClass("shrink-0", "whitespace-nowrap");
    // Кнопка раздела — сразу под липкой шапкой, не в ней (R22).
    const add = screen.getByText("Добавить");
    expect(head.contains(add)).toBe(false);
    expect(head.nextElementSibling).toBe(add);
    // Строки и архив — в своей прокрутке под кнопками, с запасом под чат.
    const scroller = add.nextElementSibling!;
    expect(scroller).toHaveClass("desk-scroll", "xl:min-h-0", "xl:flex-1", "xl:overflow-y-auto", "xl:pb-24");
    expect(scroller.firstElementChild).toHaveClass("stagger");
    expect(scroller.lastElementChild!.tagName).toBe("DETAILS");
    expect(root.lastElementChild).toBe(scroller);
    expect(scroller.contains(screen.getByText("Anna"))).toBe(true);
    expect(head.contains(screen.getByText("Anna"))).toBe(false);
  });

  it("переход на «Добавить сотрудника» сбрасывает строку поиска (U-4)", () => {
    pathname = "/employees/a";
    const { rerender } = render(<EmployeeSearchList cards={cards} {...texts} activeBase="/employees/" />);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "ann" } });
    expect(screen.queryByText("Boris")).not.toBeInTheDocument();
    pathname = "/employees/b";
    rerender(<EmployeeSearchList cards={cards} {...texts} activeBase="/employees/" />);
    expect(screen.getByRole("searchbox")).toHaveValue("ann"); // обычный переход поиск не трогает
    pathname = "/employees/new";
    rerender(<EmployeeSearchList cards={cards} {...texts} activeBase="/employees/" />);
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(screen.getByText("Boris")).toBeInTheDocument();
  });

  it("фирма без сотрудников при нажатом чипе — «пока нет», а не текст фильтра (E-2)", () => {
    pathname = "/employees/zzz";
    sessionStorage.setItem("kepwise-roster-filter-employee", "vacation");
    render(
      <EmployeeSearchList cards={[]} {...texts} emptyForFilter="По этому фильтру никого" filters={filters} activeBase="/employees/" syncParam="status" />,
    );
    expect(screen.getByRole("button", { name: /Отпуск/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(texts.empty)).toBeInTheDocument();
    expect(screen.queryByText("По этому фильтру никого")).not.toBeInTheDocument();
  });
});

describe("EmployeeSearchList — колёсико над шапкой колонки листает строки", () => {
  it("wheel вне контейнера строк прибавляет deltaY к его scrollTop", () => {
    const { container } = render(
      <EmployeeSearchList cards={cards} {...texts} filters={filters} activeBase="/employees/" header={<h2>Сотрудники</h2>} />,
    );
    const rows = container.querySelector('[class*="xl:overflow-y-auto"]') as HTMLDivElement;
    expect(rows).toBeTruthy();
    Object.defineProperty(rows, "scrollHeight", { value: 2000, configurable: true });
    Object.defineProperty(rows, "clientHeight", { value: 300, configurable: true });
    rows.scrollTop = 0;
    fireEvent.wheel(screen.getByText("Сотрудники"), { deltaY: 120 });
    expect(rows.scrollTop).toBe(120);
    // Над самими строками браузер листает сам — наш обработчик не вмешивается.
    fireEvent.wheel(rows, { deltaY: 120 });
    expect(rows.scrollTop).toBe(120);
  });
});

// Задача 9 (дашборды ПК): колонка без чипов — фильтр задаёт плитка дашборда,
// а в колонке остаётся метка активного фильтра «Отпуск ✕».
describe("EmployeeSearchList — chips=active", () => {
  const column = { filters, activeBase: "/employees/", syncParam: "status", chips: "active", clearFilterLabel: "Снять фильтр «{label}»" } as const;

  it("чипов нет, при фильтре — метка с крестиком без aria-pressed", () => {
    search = "status=vacation";
    const { container } = render(<EmployeeSearchList cards={cards} {...texts} {...column} />);
    expect(container.querySelector("[aria-pressed]")).toBeNull();
    const tag = screen.getByRole("button", { name: "Снять фильтр «Отпуск»" });
    expect(tag).toHaveTextContent("Отпуск ✕");
    expect(screen.getByText("Boris")).toBeInTheDocument();
    expect(screen.queryByText("Anna")).not.toBeInTheDocument();
    // Без фильтра метки нет совсем.
    cleanup();
    search = "";
    render(<EmployeeSearchList cards={cards} {...texts} {...column} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("на корне ✕ уводит адрес на корень", () => {
    search = "status=vacation";
    render(<EmployeeSearchList cards={cards} {...texts} {...column} />);
    fireEvent.click(screen.getByRole("button", { name: /Снять фильтр/ }));
    expect(replace).toHaveBeenCalledWith("/employees", { scroll: false });
  });

  it("вне корня ✕ чистит память, адрес не меняет", () => {
    pathname = "/employees/abc";
    sessionStorage.setItem("kepwise-roster-filter-employee", "vacation");
    render(<EmployeeSearchList cards={cards} {...texts} {...column} />);
    fireEvent.click(screen.getByRole("button", { name: "Снять фильтр «Отпуск»" }));
    expect(replace).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("kepwise-roster-filter-employee")).toBeNull();
    expect(screen.queryByRole("button", { name: /Снять фильтр/ })).toBeNull();
    expect(screen.getByText("Anna")).toBeInTheDocument();
  });

  it("без filters метки нет и фильтр из адреса не применяется", () => {
    search = "status=vacation";
    render(
      <EmployeeSearchList cards={cards} {...texts} chips="active" clearFilterLabel="Снять фильтр «{label}»" activeBase="/employees/" syncParam="status" />,
    );
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("Anna")).toBeInTheDocument();
    expect(screen.getByText("Boris")).toBeInTheDocument();
  });
});

// «Все локации» (07.10): вторая ось — локация; чипы «Все · <депо>», депо с нулём не пропадает.
describe("EmployeeSearchList — чипы локаций", () => {
  const locCards = [
    { key: "a", haystack: "anna", node: <span>Anna</span>, tags: ["available", "loc:H"] },
    { key: "b", haystack: "boris", node: <span>Boris</span>, tags: ["vacation", "loc:S"] },
    { key: "c", haystack: "clara", node: <span>Clara</span>, tags: ["available", "loc:S"] },
  ];
  const locs = { all: "Все", items: [{ key: "H", label: "Основная" }, { key: "S", label: "Süd" }, { key: "N", label: "Nord" }] };
  const allColumn = { filters, locs, activeBase: "/employees/", syncParam: "status", locParam: "loc" } as const;

  it("депо с нулём в чипах; «Все» нажат без фильтра", () => {
    render(<EmployeeSearchList cards={locCards} {...texts} {...allColumn} />);
    expect(screen.getByRole("button", { name: /^0\s*Nord$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^2\s*Süd$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^3\s*Все$/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("локация из адреса сужает список и числа статусов", () => {
    search = "loc=S";
    render(<EmployeeSearchList cards={locCards} {...texts} {...allColumn} />);
    expect(screen.queryByText("Anna")).not.toBeInTheDocument();
    expect(screen.getByText("Boris")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Süd/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /^1\s*Доступно$/ })).toBeInTheDocument();
  });

  it("на корне депо держит статус, статус держит депо", () => {
    search = "status=vacation";
    const r = render(<EmployeeSearchList cards={locCards} {...texts} {...allColumn} />);
    fireEvent.click(screen.getByRole("button", { name: /Süd/ }));
    expect(replace).toHaveBeenLastCalledWith("/employees?status=vacation&loc=S", { scroll: false });
    r.unmount();
    search = "loc=S";
    render(<EmployeeSearchList cards={locCards} {...texts} {...allColumn} />);
    fireEvent.click(screen.getByRole("button", { name: /Отпуск/ }));
    expect(replace).toHaveBeenLastCalledWith("/employees?status=vacation&loc=S", { scroll: false });
  });

  it("вне корня депо — состояние колонки на место, адрес не меняется", () => {
    pathname = "/employees/zzz";
    render(<EmployeeSearchList cards={locCards} {...texts} {...allColumn} filterScope="all" />);
    fireEvent.click(screen.getByRole("button", { name: /Основная/ }));
    expect(replace).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("kepwise-roster-filter-employee-loc:all")).toBe("H");
    expect(screen.getByText("Anna")).toBeInTheDocument();
    expect(screen.queryByText("Boris")).not.toBeInTheDocument();
  });

  // U5 (/qa 08.10): «⋯ → Список (PDF)» в шапке колонки — по выбранному чипу локации.
  it("PDF-список в шапке колонки следует чипу локации из адреса", () => {
    search = "loc=S";
    const header = <SectionMenu items={[{ label: "Список (PDF)", href: "/api/lists/employees", icon: "download", listLoc: true }]} />;
    render(<EmployeeSearchList cards={locCards} {...texts} {...allColumn} header={header} />);
    fireEvent.click(screen.getByRole("button", { name: "⋯" }));
    expect(screen.getByText("Список (PDF)").closest("a")).toHaveAttribute("href", "/api/lists/employees?loc=S");
  });

  it("без locs чипов локаций нет", () => {
    render(<EmployeeSearchList cards={cards} {...texts} filters={filters} />);
    expect(screen.queryByRole("button", { name: /Все/ })).not.toBeInTheDocument();
  });
});
