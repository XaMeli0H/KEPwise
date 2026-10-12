import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { deadlineMonths, type DeadlineItem } from "@/lib/dashboard/deadlines";
import { BlockSkeleton, upTo } from "./block-skeleton";
import { FailedBlock } from "./failed-block";
import { DashTiles } from "./tiles";
import { DeadlineStrip } from "./deadline-strip";
import { ListCard } from "./list-card";

afterEach(cleanup);

describe("DashTiles", () => {
  it("ссылка с aria-pressed и текстом «N подпись»", () => {
    render(
      <DashTiles
        tiles={[
          { label: "в работе", n: 41, href: "/fleet?stage=active", pressed: true, tone: "text-success" },
          { label: "свободны", n: 5, href: "/fleet?stage=free", pressed: false },
        ]}
      />,
    );
    const a = screen.getByRole("link", { name: /41/ });
    expect(a).toHaveAttribute("aria-pressed", "true");
    expect(a).toHaveAttribute("href", "/fleet?stage=active");
    expect(a).toHaveTextContent("41 в работе");
    expect(screen.getByRole("link", { name: /5/ })).toHaveAttribute("aria-pressed", "false");
  });
});

describe("DashTiles: плитка-переход", () => {
  it("nav — без aria-pressed: это ссылка в раздел, а не фильтр страницы", () => {
    render(<DashTiles tiles={[{ label: "Закупить", n: 3, href: "/workshop/stock?low=1", pressed: false, nav: true }]} />);
    const a = screen.getByRole("link", { name: /3/ });
    expect(a).toHaveAttribute("href", "/workshop/stock?low=1");
    expect(a).not.toHaveAttribute("aria-pressed");
  });

  it("плитка без href — не ссылка: число есть, вести некуда (ноль «Сломана, ремонта нет»)", () => {
    render(
      <DashTiles
        tiles={[
          { label: "Сломана, ремонта нет", n: 0, pressed: false, nav: true },
          { label: "Закупить", n: 3, href: "/workshop/stock?low=1", pressed: false, nav: true },
        ]}
      />,
    );
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByText("Сломана, ремонта нет").parentElement).toHaveTextContent("0 Сломана, ремонта нет");
    expect(screen.getByText("Сломана, ремонта нет").closest("a")).toBeNull();
  });
});

describe("ListCard", () => {
  const lines = Array.from({ length: 8 }, (_, i) => ({ text: `Строка ${i + 1}`, href: i === 0 ? "/x" : undefined }));
  it("лимит 6, «Ещё 2» раскрывает", () => {
    render(<ListCard title="Свободны" lines={lines} emptyText="Никого" moreLabel={(n) => `Ещё ${n}`} lessLabel="Свернуть" />);
    expect(screen.getAllByRole("listitem")).toHaveLength(6);
    expect(screen.getByRole("link", { name: "Строка 1" })).toHaveAttribute("href", "/x");
    fireEvent.click(screen.getByRole("button", { name: "Ещё 2" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(8);
    const btn = screen.getByRole("button", { name: "Свернуть" });
    expect(btn).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(btn);
    expect(screen.getAllByRole("listitem")).toHaveLength(6);
  });
  it("пусто — emptyText", () => {
    render(<ListCard title="Свободны" lines={[]} emptyText="Никого" moreLabel={(n) => `Ещё ${n}`} lessLabel="Свернуть" />);
    expect(screen.getByText("Никого")).toBeInTheDocument();
  });
});

describe("DeadlineStrip", () => {
  const today = "2026-10-05";
  const items: DeadlineItem[] = [
    { date: "2026-10-01", kind: "hu", vehicleId: "1", plate: "KW 1", orgId: "H", overdue: true },
    { date: "2026-11-14", kind: "registration", vehicleId: "2", plate: "KW 2", orgId: "H", overdue: false },
  ];
  const kindLabels = { hu: "HU", registration: "Zulassung", insuranceDoc: "Vers.", leasing: "Leasing", warranty: "Garantie", maintenancePackage: "Wartung", policyEnd: "Police", policyNotice: "Kündigung", extinguisher: "Löscher" };
  // Строка — несколько текстовых узлов (номер и дата в неразрывном span): ищем по title.
  const line = (text: string) => document.querySelector(`[title="${text}"]`);
  it("три месяца, строки «вид · номер · дата», просрочка красным с пометкой", () => {
    const { container } = render(
      <DeadlineStrip title="Сроки" months={deadlineMonths(items, today)} locale="ru" kindLabels={kindLabels} hiddenNote="Полисы скрыты" overdueLabel="просрочено" />,
    );
    expect(line("HU · KW 1 · 01.10 · просрочено")).toHaveClass("text-danger");
    expect(line("HU · KW 1 · 01.10 · просрочено")).toHaveTextContent("HU · KW 1 · 01.10 · просрочено");
    expect(line("Zulassung · KW 2 · 14.11")).not.toHaveClass("text-danger");
    expect(screen.getByText("Полисы скрыты")).toBeInTheDocument();
    expect(container.querySelectorAll("circle")).toHaveLength(2);
  });

  it("срок текущего месяца — красным и точка, и строка; без пометки «просрочено»", () => {
    const soon: DeadlineItem[] = [{ date: "2026-10-20", kind: "leasing", vehicleId: "3", plate: "KW 3", orgId: "H", overdue: false }];
    const { container } = render(
      <DeadlineStrip title="Сроки" months={deadlineMonths(soon, today)} locale="ru" kindLabels={kindLabels} overdueLabel="просрочено" />,
    );
    expect(line("Leasing · KW 3 · 20.10")).toHaveClass("text-danger");
    expect(container.querySelector("circle")).toHaveClass("fill-danger-vivid");
  });
});

describe("DeadlineStrip — одна строка на вид срока", () => {
  const today = "2026-10-05";
  const kindLabels = { hu: "HU/TÜV", registration: "Zulassung", insuranceDoc: "Vers.", leasing: "Leasing", warranty: "Garantie", maintenancePackage: "Wartung", policyEnd: "Police", policyNotice: "Kündigung", extinguisher: "Löscher" };
  const hu = (date: string, plate: string, overdue = false): DeadlineItem => ({ date, kind: "hu", vehicleId: `v-${plate}`, plate, orgId: "H", overdue });
  const strip = (items: DeadlineItem[]) =>
    render(<DeadlineStrip title="Сроки" months={deadlineMonths(items, today)} locale="ru" kindLabels={kindLabels} overdueLabel="просрочено" />);
  // Ни один кусок текста строки не начинается с «·» — висячей точки в начале переноса нет.
  const noLeadingDot = (root: Element) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) expect(n.textContent!.trimStart().startsWith("·")).toBe(false);
  };

  it("HU с тремя разными датами в ноябре — одна строка «HU/TÜV — 3», клик раскрывает три по дате и сворачивает", () => {
    const { container } = strip([hu("2026-11-20", "B-KEP 1003"), hu("2026-11-02", "B-KEP 1001"), hu("2026-11-14", "B-KEP 1002")]);
    const btn = screen.getByRole("button");
    expect(btn).toHaveTextContent(/^HU\/TÜV — 3 ▸$/);
    expect(btn).toHaveAttribute("aria-expanded", "false");
    expect(btn).not.toHaveClass("text-danger");
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(container.querySelectorAll("circle")).toHaveLength(3);
    fireEvent.click(btn);
    expect(btn).toHaveAttribute("aria-expanded", "true");
    const links = screen.getAllByRole("link");
    expect(links.map((a) => a.textContent!.replace(/\s+/g, " "))).toEqual(["B-KEP 1001 · 02.11", "B-KEP 1002 · 14.11", "B-KEP 1003 · 20.11"]);
    expect(links[0]).toHaveAttribute("href", "/fleet/v-B-KEP 1001");
    noLeadingDot(container);
    fireEvent.click(btn);
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });

  it("один срок вида — строка-ссылка «вид · номер · дата», номер с датой неразрывны", () => {
    const { container } = strip([hu("2026-12-01", "B-KEP 1004")]);
    expect(screen.queryByRole("button")).toBeNull();
    const a = screen.getByRole("link");
    expect(a).toHaveTextContent("HU/TÜV · B-KEP 1004 · 01.12");
    expect(a).toHaveAttribute("href", "/fleet/v-B-KEP 1004");
    expect(a.querySelector(".whitespace-nowrap")).toHaveTextContent("B-KEP 1004 · 01.12");
    noLeadingDot(container);
  });

  it("просрочка: свёрнутая — красная со счётом «— 3 · 2 просрочено», пометка — у самих сроков", () => {
    const { container } = strip([hu("2026-09-01", "KW 1", true), hu("2026-09-15", "KW 2", true), hu("2026-10-20", "KW 3")]);
    const btn = screen.getByRole("button");
    expect(btn).toHaveClass("text-danger");
    expect(btn).toHaveTextContent("HU/TÜV — 3 · 2 просрочено");
    fireEvent.click(btn);
    const links = screen.getAllByRole("link");
    expect(links.map((a) => a.textContent!.replace(/\s+/g, " "))).toEqual(["KW 1 · 01.09 · просрочено", "KW 2 · 15.09 · просрочено", "KW 3 · 20.10"]);
    for (const a of links) expect(a).toHaveClass("text-danger");
    noLeadingDot(container);
    // Просроченное ложится в начало октября одной точкой, 20.10 — своей.
    expect(container.querySelectorAll("circle")).toHaveLength(2);
  });

  it("группа в текущем месяце без просрочки — красная, но без «просрочено»", () => {
    strip([hu("2026-10-10", "KW 1"), hu("2026-10-25", "KW 2")]);
    const btn = screen.getByRole("button");
    expect(btn).toHaveClass("text-danger");
    expect(btn).not.toHaveTextContent("просрочено");
  });

  it("виды по самой ранней дате; полис без машины в группе — подпись без ссылки", () => {
    const items: DeadlineItem[] = [
      hu("2026-11-20", "KW A"),
      hu("2026-11-21", "KW B"),
      { date: "2026-11-05", kind: "registration", vehicleId: "z", plate: "KW Z", orgId: "H", overdue: false },
      { date: "2026-12-15", kind: "policyNotice", vehicleId: null, plate: null, label: "Allianz", orgId: "H", overdue: false },
      { date: "2026-12-01", kind: "policyNotice", vehicleId: null, plate: null, label: "HDI", orgId: "H", overdue: false },
    ];
    const { container } = strip(items);
    const nov = container.querySelectorAll(".grid > div")[1];
    expect(nov.textContent!.replace(/\s+/g, " ")).toMatch(/Zulassung · KW Z · 05\.11.*HU\/TÜV — 2/);
    fireEvent.click(screen.getByRole("button", { name: /Kündigung/ }));
    const ps = [screen.getByText(/HDI/), screen.getByText(/Allianz/)];
    expect(ps.map((p) => p.tagName)).toEqual(["P", "P"]);
    expect(ps[0].compareDocumentPosition(ps[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    noLeadingDot(container);
  });

  it("сроки одной даты — одна точка на шкале", () => {
    const { container } = strip([hu("2026-11-01", "KW 1"), hu("2026-11-01", "KW 2"), { date: "2026-11-01", kind: "registration", vehicleId: "z", plate: "KW Z", orgId: "H", overdue: false }]);
    expect(container.querySelectorAll("circle")).toHaveLength(1);
  });
});
