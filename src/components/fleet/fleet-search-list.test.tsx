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
const { SectionMenu } = await import("@/components/ui/section-menu");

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

describe("FleetSearchList — колонка на ПК", () => {
  it("«Электро» + стадия «Скоро сервис» оставляют только машины с обоими тегами", () => {
    pathname = "/fleet/zzz";
    render(<FleetSearchList cards={cards} {...texts} {...column} />);
    fireEvent.click(screen.getByRole("button", { name: /Электро/ }));
    expect(screen.getByText("Bravo")).toBeInTheDocument();
    expect(screen.getByText("Charlie")).toBeInTheDocument();
    expect(screen.queryByText("Alpha")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Скоро сервис/ }));
    expect(screen.getByText("Charlie")).toBeInTheDocument();
    expect(screen.queryByText("Bravo")).not.toBeInTheDocument();
    expect(screen.queryByText("Delta")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Электро/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /Скоро сервис/ })).toHaveAttribute("aria-pressed", "true");
    // Повторный клик снимает только свою ось.
    fireEvent.click(screen.getByRole("button", { name: /Скоро сервис/ }));
    expect(screen.getByText("Bravo")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Электро/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("счётчики стадий — по электро-срезу, когда тумблер включён; «Электро» — по всему парку", () => {
    pathname = "/fleet/zzz";
    render(<FleetSearchList cards={cards} {...texts} {...column} />);
    expect(screen.getByRole("button", { name: /Скоро сервис/ })).toHaveTextContent("2");
    expect(screen.getByRole("button", { name: /Электро/ })).toHaveTextContent("2");
    fireEvent.click(screen.getByRole("button", { name: /Электро/ }));
    expect(screen.getByRole("button", { name: /Скоро сервис/ })).toHaveTextContent("1");
    expect(screen.getByRole("button", { name: /Свободна/ })).toHaveTextContent("0");
    expect(screen.getByRole("button", { name: /Электро/ })).toHaveTextContent("2");
  });

  it("на корне раздела начальный фильтр берётся из ?stage= и ?fuel=", () => {
    search = "stage=service&fuel=electric";
    render(<FleetSearchList cards={cards} {...texts} {...column} />);
    expect(screen.getByRole("button", { name: /Скоро сервис/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /Электро/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Charlie")).toBeInTheDocument();
    expect(screen.queryByText("Delta")).not.toBeInTheDocument();
  });

  it("на корне чип ведёт адрес (как плитка обзора), в карточке — только состояние колонки", () => {
    search = "fuel=electric";
    const { unmount } = render(<FleetSearchList cards={cards} {...texts} {...column} />);
    fireEvent.click(screen.getByRole("button", { name: /В работе/ }));
    expect(replace).toHaveBeenCalledWith("/fleet?stage=working&fuel=electric", { scroll: false });
    fireEvent.click(screen.getByRole("button", { name: /Электро/ }));
    expect(replace).toHaveBeenLastCalledWith("/fleet", { scroll: false });
    unmount();

    pathname = "/fleet/zzz";
    render(<FleetSearchList cards={cards} {...texts} {...column} />);
    fireEvent.click(screen.getByRole("button", { name: /Скоро сервис/ }));
    expect(replace).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Charlie")).toBeInTheDocument();
    expect(screen.queryByText("Alpha")).not.toBeInTheDocument();
    // «Электро» с корня уже ушёл в состояние, стадия добавилась к нему.
    expect(JSON.parse(sessionStorage.getItem(STORE)!)).toEqual({ stage: "service", fuel: "electric" });
  });

  it("чип выбран, а машин в этом состоянии нет — своё объяснение", () => {
    pathname = "/fleet/zzz";
    render(<FleetSearchList cards={cards} {...texts} {...column} emptyForFilter="Нет машин в этом состоянии" />);
    fireEvent.click(screen.getByRole("button", { name: /Сломана/ }));
    expect(screen.getByText("Нет машин в этом состоянии")).toBeInTheDocument();
  });

  it("открытая карточка остаётся в колонке при чужом фильтре", () => {
    pathname = "/fleet/a";
    sessionStorage.setItem(STORE, JSON.stringify({ fuel: "electric" }));
    render(<FleetSearchList cards={cards} {...texts} {...column} />);
    expect(screen.getByText("Bravo")).toBeInTheDocument();
    expect(screen.getByText("Alpha").parentElement).toHaveAttribute("aria-current", "page");
    expect(screen.queryByText("Delta")).not.toBeInTheDocument();
  });

  it("фильтр хранится на фирму: другой filterScope чипа не наследует", () => {
    pathname = "/fleet/zzz";
    const a = render(<FleetSearchList cards={cards} {...texts} {...column} filterScope="org-a" />);
    fireEvent.click(screen.getByRole("button", { name: /Электро/ }));
    expect(JSON.parse(sessionStorage.getItem(`${STORE}:org-a`)!)).toEqual({ fuel: "electric" });
    a.unmount();
    render(<FleetSearchList cards={cards} {...texts} {...column} filterScope="org-b" />);
    expect(screen.getByRole("button", { name: /Электро/ })).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText("Alpha")).toBeInTheDocument();
  });

  it("?stage=foo и ?fuel=gas — без фильтра, в хранилище ничего; мусор в хранилище тоже не фильтр", () => {
    search = "stage=foo&fuel=gas";
    const r = render(<FleetSearchList cards={cards} {...texts} {...column} />);
    expect(screen.queryByRole("button", { pressed: true })).toBeNull();
    expect(screen.getByText("Delta")).toBeInTheDocument();
    expect(sessionStorage.getItem(STORE)).toBeNull();
    r.unmount();
    search = "";
    pathname = "/fleet/zzz";
    sessionStorage.setItem(STORE, JSON.stringify({ stage: "foo", fuel: "electric" }));
    render(<FleetSearchList cards={cards} {...texts} {...column} />);
    // Неизвестная стадия отброшена, известное топливо действует.
    expect(screen.getByRole("button", { name: /Электро/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText("Alpha")).not.toBeInTheDocument();
    cleanup();
    sessionStorage.setItem(STORE, "not json");
    render(<FleetSearchList cards={cards} {...texts} {...column} />);
    expect(screen.queryByRole("button", { pressed: true })).toBeNull();
    expect(screen.getByText("Alpha")).toBeInTheDocument();
  });

  it("выбранная строка помечена aria-current=page и рамкой", () => {
    pathname = "/fleet/b";
    render(<FleetSearchList cards={cards} {...texts} activeBase="/fleet/" />);
    const row = screen.getByText("Bravo").parentElement!;
    expect(row).toHaveAttribute("aria-current", "page");
    expect(row).toHaveClass("ring-2", "ring-accent");
    expect(screen.getByText("Alpha").parentElement).not.toHaveAttribute("aria-current");
  });

  it("шапка колонки неподвижна и без заливки, прокручиваются только строки с архивом (04.10)", () => {
    const { container } = render(
      <FleetSearchList
        {...texts}
        cards={cards}
        {...column}
        header={<h2>Автопарк 3</h2>}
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
    expect(head.querySelector("h2")?.textContent).toBe("Автопарк 3");
    expect(head.querySelector('input[type="search"]')).not.toBeNull();
    // Шесть чипов (пять стадий + «Электро») — одной полосой с горизонтальной
    // прокруткой, а не сеткой 3×2 (R22).
    const chips = head.querySelectorAll("[aria-pressed]");
    expect(chips).toHaveLength(6);
    const strip = chips[0].parentElement!;
    expect(strip).toHaveClass("no-scrollbar", "flex", "flex-nowrap", "overflow-x-auto");
    expect(strip.className).not.toMatch(/grid/);
    for (const c of chips) expect(c).toHaveClass("shrink-0", "whitespace-nowrap");
    // Кнопки раздела — сразу под липкой шапкой, не в ней (R22).
    const add = screen.getByText("Добавить");
    expect(head.contains(add)).toBe(false);
    expect(head.nextElementSibling).toBe(add);
    // Строки и архив — в своей прокрутке под кнопками, с запасом под чат.
    const scroller = add.nextElementSibling!;
    expect(scroller).toHaveClass("desk-scroll", "xl:min-h-0", "xl:flex-1", "xl:overflow-y-auto", "xl:pb-24");
    expect(scroller.firstElementChild).toHaveClass("stagger");
    expect(scroller.lastElementChild!.tagName).toBe("DETAILS");
    expect(root.lastElementChild).toBe(scroller);
    expect(scroller.contains(screen.getByText("Alpha"))).toBe(true);
  });

  it("переход на «Добавить авто» сбрасывает строку поиска (U-4)", () => {
    pathname = "/fleet/a";
    const { rerender } = render(<FleetSearchList cards={cards} {...texts} activeBase="/fleet/" />);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "1001" } });
    expect(screen.queryByText("Bravo")).not.toBeInTheDocument();
    pathname = "/fleet/new";
    rerender(<FleetSearchList cards={cards} {...texts} activeBase="/fleet/" />);
    expect(screen.getByRole("searchbox")).toHaveValue("");
    expect(screen.getByText("Bravo")).toBeInTheDocument();
  });

  it("парк без машин при нажатом чипе — «пока нет», а не текст фильтра (E-2)", () => {
    pathname = "/fleet/zzz";
    sessionStorage.setItem(STORE, JSON.stringify({ stage: "broken" }));
    render(<FleetSearchList cards={[]} {...texts} {...column} emptyForFilter="Нет машин в этом состоянии" />);
    expect(screen.getByRole("button", { name: /Сломана/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(texts.empty)).toBeInTheDocument();
    expect(screen.queryByText("Нет машин в этом состоянии")).not.toBeInTheDocument();
  });
});

// Задача 9 (дашборды ПК): колонка без чипов — метка активного фильтра по оси.
describe("FleetSearchList — chips=active", () => {
  const active = { ...column, chips: "active", clearFilterLabel: "Снять фильтр «{label}»" } as const;

  it("чипов нет, при фильтре — по метке на ось, без aria-pressed", () => {
    search = "stage=free&fuel=electric";
    const { container } = render(<FleetSearchList cards={cards} {...texts} {...active} />);
    expect(container.querySelector("[aria-pressed]")).toBeNull();
    expect(screen.getByRole("button", { name: "Снять фильтр «Свободна»" })).toHaveTextContent("Свободна ✕");
    expect(screen.getByRole("button", { name: "Снять фильтр «Электро»" })).toHaveTextContent("Электро ✕");
    cleanup();
    search = "";
    render(<FleetSearchList cards={cards} {...texts} {...active} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("автопарк: ✕ стадии сохраняет ⚡", () => {
    search = "stage=free&fuel=electric";
    render(<FleetSearchList cards={cards} {...texts} {...active} />);
    fireEvent.click(screen.getByRole("button", { name: "Снять фильтр «Свободна»" }));
    expect(replace).toHaveBeenCalledWith("/fleet?fuel=electric", { scroll: false });
    fireEvent.click(screen.getByRole("button", { name: "Снять фильтр «Электро»" }));
    expect(replace).toHaveBeenLastCalledWith("/fleet?stage=free", { scroll: false });
  });

  it("вне корня ✕ чистит свою ось в памяти, адрес не меняет", () => {
    pathname = "/fleet/zzz";
    sessionStorage.setItem(STORE, JSON.stringify({ stage: "free", fuel: "electric" }));
    render(<FleetSearchList cards={cards} {...texts} {...active} />);
    fireEvent.click(screen.getByRole("button", { name: "Снять фильтр «Свободна»" }));
    expect(replace).not.toHaveBeenCalled();
    expect(JSON.parse(sessionStorage.getItem(STORE)!)).toEqual({ fuel: "electric" });
    fireEvent.click(screen.getByRole("button", { name: "Снять фильтр «Электро»" }));
    expect(sessionStorage.getItem(STORE)).toBeNull();
  });

  it("без filters метки нет и фильтр из адреса не применяется", () => {
    search = "stage=free";
    render(<FleetSearchList cards={cards} {...texts} chips="active" clearFilterLabel="Снять фильтр «{label}»" activeBase="/fleet/" syncParam={{ stage: "stage", fuel: "fuel" }} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("Delta")).toBeInTheDocument();
  });
});

// «Все локации» (07.10): третья ось — локация; чипы «Все · <депо>», депо с нулём не пропадает.
describe("FleetSearchList — чипы локаций", () => {
  const locCards = [
    { ...cards[0], tags: ["free", "loc:H"] },
    { ...cards[1], tags: ["working", "electric", "loc:S"] },
    { ...cards[2], tags: ["service", "electric", "loc:S"] },
  ];
  const locs = { all: "Все", items: [{ key: "H", label: "Основная" }, { key: "S", label: "Süd" }, { key: "N", label: "Nord" }] };
  const allColumn = {
    filters: { ...filters, locs },
    activeBase: "/fleet/",
    syncParam: { stage: "stage", fuel: "fuel", loc: "loc" },
  } as const;

  it("депо с нулём в чипах; «Все» нажат без фильтра", () => {
    render(<FleetSearchList cards={locCards} {...texts} {...allColumn} />);
    expect(screen.getByRole("button", { name: /^0\s*Nord$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^2\s*Süd$/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^3\s*Все$/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("локация из адреса сужает список и числа стадий", () => {
    search = "loc=S";
    render(<FleetSearchList cards={locCards} {...texts} {...allColumn} />);
    expect(screen.queryByText("Alpha")).not.toBeInTheDocument();
    expect(screen.getByText("Bravo")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Süd/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /^0\s*Свободна$/ })).toBeInTheDocument();
  });

  it("клик по депо на корне ведёт адрес, держа другие оси", () => {
    search = "stage=service";
    render(<FleetSearchList cards={locCards} {...texts} {...allColumn} />);
    fireEvent.click(screen.getByRole("button", { name: /Süd/ }));
    expect(replace).toHaveBeenCalledWith("/fleet?stage=service&loc=S", { scroll: false });
  });

  // E1 (/qa 08.10): депо без машин — «в этой локации машин нет», а не текст
  // состояния; со стадией вместе — прежний текст фильтра.
  it("только чип пустого депо — emptyForLoc; со стадией — emptyForFilter", () => {
    search = "loc=N";
    const r = render(
      <FleetSearchList cards={locCards} {...texts} {...allColumn} emptyForFilter="Нет машин в этом состоянии" emptyForLoc="В этой локации машин нет" />,
    );
    expect(screen.getByText("В этой локации машин нет")).toBeInTheDocument();
    r.unmount();
    search = "loc=S&stage=broken";
    render(
      <FleetSearchList cards={locCards} {...texts} {...allColumn} emptyForFilter="Нет машин в этом состоянии" emptyForLoc="В этой локации машин нет" />,
    );
    expect(screen.getByText("Нет машин в этом состоянии")).toBeInTheDocument();
  });

  // U5 (/qa 08.10): «⋯ → Список (PDF)» в шапке колонки — по выбранному чипу локации.
  it("PDF-список в шапке колонки следует чипу локации; «Все» — без ?loc=", () => {
    const header = <SectionMenu items={[{ label: "Список (PDF)", href: "/api/lists/vehicles", icon: "download", listLoc: true }]} />;
    pathname = "/fleet/zzz";
    render(<FleetSearchList cards={locCards} {...texts} {...allColumn} header={header} />);
    fireEvent.click(screen.getByRole("button", { name: /Süd/ }));
    fireEvent.click(screen.getByRole("button", { name: "⋯" }));
    expect(screen.getByText("Список (PDF)").closest("a")).toHaveAttribute("href", "/api/lists/vehicles?loc=S");
    fireEvent.click(screen.getByRole("button", { name: "⋯" }));
    fireEvent.click(screen.getByRole("button", { name: /^3\s*Все$/ }));
    fireEvent.click(screen.getByRole("button", { name: "⋯" }));
    expect(screen.getByText("Список (PDF)").closest("a")).toHaveAttribute("href", "/api/lists/vehicles");
  });

  it("без filters.locs чипов локаций нет", () => {
    render(<FleetSearchList cards={cards} {...texts} {...column} />);
    expect(screen.queryByRole("button", { name: /Все/ })).not.toBeInTheDocument();
  });
});
