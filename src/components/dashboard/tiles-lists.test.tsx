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
    { date: "2026-10-01", kind: "hu", vehicleId: "1", plate: "KW 1", overdue: true },
    { date: "2026-11-14", kind: "registration", vehicleId: "2", plate: "KW 2", overdue: false },
  ];
  const kindLabels = { hu: "HU", registration: "Zulassung", insuranceDoc: "Vers.", leasing: "Leasing", warranty: "Garantie", maintenancePackage: "Wartung", policyEnd: "Police", policyNotice: "Kündigung", extinguisher: "Löscher" };
  // Строка — несколько текстовых узлов (номер и дата в неразрывном span): ищем по title.
  const line = (text: string) => document.querySelector(`[title="${text}"]`);
  it("три месяца, строки «вид · номер · дата», просрочка красным с пометкой", () => {
    const { container } = render(
      <DeadlineStrip title="Сроки" months={deadlineMonths(items, today)} locale="ru" kindLabels={kindLabels} vehiclesLabel="машин: {count}" hiddenNote="Полисы скрыты" overdueLabel="просрочено" />,
    );
    expect(line("HU · KW 1 · 01.10 · просрочено")).toHaveClass("text-danger");
    expect(line("HU · KW 1 · 01.10 · просрочено")).toHaveTextContent("HU · KW 1 · 01.10 · просрочено");
    expect(line("Zulassung · KW 2 · 14.11")).not.toHaveClass("text-danger");
    expect(screen.getByText("Полисы скрыты")).toBeInTheDocument();
    expect(container.querySelectorAll("circle")).toHaveLength(2);
  });

  it("срок текущего месяца — красным и точка, и строка; без пометки «просрочено»", () => {
    const soon: DeadlineItem[] = [{ date: "2026-10-20", kind: "leasing", vehicleId: "3", plate: "KW 3", overdue: false }];
    const { container } = render(
      <DeadlineStrip title="Сроки" months={deadlineMonths(soon, today)} locale="ru" kindLabels={kindLabels} vehiclesLabel="машин: {count}" overdueLabel="просрочено" />,
    );
    expect(line("Leasing · KW 3 · 20.10")).toHaveClass("text-danger");
    expect(container.querySelector("circle")).toHaveClass("fill-danger");
  });
});

describe("DeadlineStrip — одна дата на нескольких машинах", () => {
  const today = "2026-10-05";
  const kindLabels = { hu: "HU/TÜV", registration: "Zulassung", insuranceDoc: "Vers.", leasing: "Leasing", warranty: "Garantie", maintenancePackage: "Wartung", policyEnd: "Police", policyNotice: "Kündigung", extinguisher: "Löscher" };
  const hu = (n: number, date: string, overdue = false): DeadlineItem[] =>
    Array.from({ length: n }, (_, i) => ({ date, kind: "hu" as const, vehicleId: `v${date}-${i}`, plate: `KW ${date.slice(5, 7)}${i}`, overdue }));
  const strip = (items: DeadlineItem[]) =>
    render(<DeadlineStrip title="Сроки" months={deadlineMonths(items, today)} locale="ru" kindLabels={kindLabels} vehiclesLabel="машин: {count}" overdueLabel="просрочено" />);

  it("17 машин с HU на 01.11 — одна строка «HU/TÜV · 01.11 — машин: 17», клик раскрывает 17 ссылок и сворачивает", () => {
    const { container } = strip(hu(17, "2026-11-01"));
    const btn = screen.getByRole("button", { name: /HU\/TÜV · 01\.11 — машин: 17/ });
    expect(btn).toHaveTextContent("HU/TÜV · 01.11 — машин: 17");
    expect(btn).toHaveAttribute("aria-expanded", "false");
    expect(btn).not.toHaveClass("text-danger");
    expect(screen.queryAllByRole("link")).toHaveLength(0);
    // одна точка на группу
    expect(container.querySelectorAll("circle")).toHaveLength(1);
    fireEvent.click(btn);
    expect(btn).toHaveAttribute("aria-expanded", "true");
    const links = screen.getAllByRole("link");
    expect(links).toHaveLength(17);
    expect(links[0]).toHaveAttribute("href", "/fleet/v2026-11-01-0");
    expect(links[0]).toHaveTextContent("KW 110");
    fireEvent.click(btn);
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });

  it("группа из одной машины — прежняя строка-ссылка «вид · номер · дата»", () => {
    strip(hu(1, "2026-12-01"));
    expect(screen.queryByRole("button")).toBeNull();
    const a = screen.getByRole("link");
    expect(a).toHaveTextContent("HU/TÜV · KW 120 · 01.12");
    expect(a).toHaveAttribute("href", "/fleet/v2026-12-01-0");
  });

  it("просроченная группа — красная, с пометкой «просрочено»", () => {
    strip(hu(3, "2026-09-01", true));
    const btn = screen.getByRole("button");
    expect(btn).toHaveClass("text-danger");
    expect(btn).toHaveTextContent("HU/TÜV · 01.09 — машин: 3 · просрочено");
    fireEvent.click(btn);
    for (const a of screen.getAllByRole("link")) expect(a).toHaveClass("text-danger");
  });

  it("разные даты не сливаются; полис без машины в группе — подпись без ссылки", () => {
    const items: DeadlineItem[] = [
      ...hu(2, "2026-11-01"),
      ...hu(2, "2026-11-02"),
      { date: "2026-11-01", kind: "registration", vehicleId: "z", plate: "KW Z", overdue: false },
      { date: "2026-12-15", kind: "policyNotice", vehicleId: null, plate: null, label: "Allianz", overdue: false },
      { date: "2026-12-15", kind: "policyNotice", vehicleId: null, plate: null, label: "HDI", overdue: false },
    ];
    const { container } = strip(items);
    expect(screen.getByRole("button", { name: /HU\/TÜV · 01\.11 — машин: 2/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /HU\/TÜV · 02\.11 — машин: 2/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Zulassung · KW Z · 01.11" })).toBeInTheDocument();
    expect(container.querySelectorAll("circle")).toHaveLength(4);
    fireEvent.click(screen.getByRole("button", { name: /Kündigung · 15\.12/ }));
    expect(screen.getByText("Allianz").tagName).toBe("P");
    expect(screen.getByText("HDI").tagName).toBe("P");
  });
});

describe("BlockSkeleton", () => {
  // Заглушка — уже карточка: тот же заголовок сразу, мерцают только строки (05.10),
  // и размер блока, чтобы подмена не двигала соседей.
  it("список: заголовок сразу, типичная высота, тянется на ряд", () => {
    const { container } = render(<BlockSkeleton kind="list" title="Требует внимания" icon="warn" />);
    const card = container.firstElementChild!;
    expect(card).toHaveClass("h-full", "min-h-50");
    expect(card).not.toHaveClass("animate-pulse");
    expect(screen.getByRole("heading", { name: /Требует внимания/ })).toBeInTheDocument();
    expect(card.querySelectorAll(".animate-pulse").length).toBeGreaterThan(0);
  });
  it("график: заголовок сразу, поле с пропорцией viewBox графика", () => {
    const { container } = render(<BlockSkeleton kind="chart" title="Пробег, тыс. км" />);
    expect(screen.getByRole("heading", { name: "Пробег, тыс. км" })).toBeInTheDocument();
    expect(container.querySelector(".aspect-\\[460\\/182\\].animate-pulse")).not.toBeNull();
  });
});

describe("upTo", () => {
  it("ждёт обещание, пока оно успевает", async () => {
    let done = false;
    await upTo(new Promise((r) => setTimeout(() => r((done = true)), 5)), 1000);
    expect(done).toBe(true);
  });
  it("не ждёт дольше предела", async () => {
    const t0 = Date.now();
    await upTo(new Promise(() => {}), 20);
    expect(Date.now() - t0).toBeLessThan(500);
  });
});

describe("«Свободны сегодня» — пустой список", () => {
  // Пусто не значит «все в работе»: машины в ремонте и сломанные тоже не свободны
  // (QA 05.10). Текст нейтральный во всех шести языках.
  it("нейтральная подпись, без «все в работе»", async () => {
    const { t, LOCALES } = await import("@/lib/i18n/messages");
    expect(t("ru", "dashFreeEmpty")).toBe("Свободных машин нет");
    expect(t("de", "dashFreeEmpty")).toBe("Keine freien Fahrzeuge");
    for (const l of LOCALES) expect(t(l, "dashFreeEmpty")).not.toMatch(/в работе|im Einsatz|în lucru|in use|kullanımda|w użyciu/i);
  });
});

describe("FailedBlock", () => {
  it("называет блок: заголовок и строка об отказе", () => {
    render(<FailedBlock title="Сроки на 90 дней" text="Блок не загрузился — обнови страницу." />);
    const card = screen.getByTestId("dash-failed");
    expect(card).toHaveTextContent("Сроки на 90 дней");
    expect(screen.getByRole("heading", { name: "Сроки на 90 дней" })).toBeInTheDocument();
    expect(card).toHaveTextContent("Блок не загрузился — обнови страницу.");
  });
});
