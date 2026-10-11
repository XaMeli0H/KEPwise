// Месячный лист курьеров на экране (спек 2026-10-11-flex-courier-day-plan, § 6.3).
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { messagesFor } from "@/lib/i18n/messages";
import { interpolate } from "@/lib/i18n/interpolate";
import { buildCourierMonth, type CourierMonth } from "@/lib/tourenplanung/courier-month";
import { withoutNotes } from "@/lib/tourenplanung/courier-month";
import type { CourierDay, CourierState } from "@/lib/tourenplanung/courier";

vi.mock("@/lib/download/client", () => ({ downloadFile: vi.fn() }));

const { CourierMonthSheet } = await import("./courier-month-sheet");
const ru = messagesFor("ru");

// Октябрь 2026: 1-е — четверг, 3–4 — выходные.
const DATES = Array.from({ length: 31 }, (_, i) => `2026-10-${String(i + 1).padStart(2, "0")}`);
const TODAY = "2026-10-12";
const WORKDAYS = new Set(DATES.filter((d) => ![3, 4, 10, 11, 17, 18, 24, 25, 31].includes(Number(d.slice(8)))));

const day = (name: string, date: string, state: CourierState, over: Partial<CourierDay> = {}): CourierDay => ({
  employee_id: name.toLowerCase(), name, date, is_flex: true, state, entry: null, shadowed: false, note: "", ...over,
});

function month(days: CourierDay[], over: { trackingFrom?: string | null } = {}): CourierMonth {
  return buildCourierMonth(days, {
    dates: DATES, workdays: WORKDAYS, today: TODAY,
    trackingFrom: over.trackingFrom === undefined ? "2026-10-01" : over.trackingFrom,
    external: false, where: (s) => s.kind,
  });
}

function show(sheet: CourierMonth, over: Partial<Parameters<typeof CourierMonthSheet>[0]> = {}) {
  return render(
    <CourierMonthSheet
      month="2026-10"
      sheet={sheet}
      locale="ru"
      today={TODAY}
      hasState
      providerBlocked={false}
      hasCouriers
      canOpenEmployees
      {...over}
    />,
  );
}

afterEach(cleanup);

describe("пусто и баннеры", () => {
  it("без курьеров — cdNoCouriers, таблицы нет; без права на «Сотрудников» — просьба к тому, кто ведёт кадры", () => {
    show(month([]), { hasCouriers: false, canOpenEmployees: false });
    expect(screen.getByText(ru.cdNoCouriers)).toBeInTheDocument();
    expect(screen.getByText(ru.cdNoCouriersAsk)).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("с правом на «Сотрудников» вместо просьбы — ссылка в раздел", () => {
    show(month([]), { hasCouriers: false, canOpenEmployees: true });
    expect(screen.queryByText(ru.cdNoCouriersAsk)).toBeNull();
    expect(screen.getByRole("link", { name: new RegExp(ru.employees) })).toHaveAttribute("href", "/employees");
  });

  it("учёт не начат — cmTrackingNone, счётчика «не заполнено» нет", () => {
    show(month([day("Anna", "2026-10-05", { kind: "unassigned" })], { trackingFrom: null }));
    expect(screen.getByText(ru.cmTrackingNone)).toBeInTheDocument();
    expect(screen.queryByText(/Не заполнено:/)).toBeNull();
    expect(screen.queryByText(/Учёт ведётся с/)).toBeNull();
  });

  it("учёт идёт — «Учёт ведётся с …» и число не заполненных дней", () => {
    const sheet = month([day("Anna", "2026-10-05", { kind: "unassigned" }), day("Anna", "2026-10-06", { kind: "unassigned" })]);
    show(sheet);
    expect(screen.getByText(/Учёт ведётся с 01\.10\.2026/)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(interpolate(ru.cmUnfilled, { n: 2 })))).toBeInTheDocument();
  });

  it("providerBlocked — баннер о закрытых больничных", () => {
    show(month([day("Anna", "2026-10-05", { kind: "own_depot" })]), { providerBlocked: true });
    expect(screen.getByText(ru.sickProviderBlocked)).toBeInTheDocument();
  });

  it("без providerBlocked баннера нет", () => {
    show(month([day("Anna", "2026-10-05", { kind: "own_depot" })]));
    expect(screen.queryByText(ru.sickProviderBlocked)).toBeNull();
  });

  it("!hasState — cmNoState со ссылкой в настройки", () => {
    show(month([day("Anna", "2026-10-05", { kind: "own_depot" })]), { hasState: false });
    const link = screen.getByRole("link", { name: new RegExp(ru.cmNoState) });
    expect(link).toHaveAttribute("href", "/settings");
  });

  it("с землёй строки про землю нет", () => {
    show(month([day("Anna", "2026-10-05", { kind: "own_depot" })]));
    expect(screen.queryByText(new RegExp(ru.cmNoState))).toBeNull();
  });
});

describe("таблица", () => {
  it("клетка unfilled — ссылка на «День» этой даты и подсвечена", () => {
    show(month([day("Anna", "2026-10-05", { kind: "unassigned" })]));
    const row = screen.getByRole("row", { name: /Anna/ });
    const link = within(row).getAllByRole("link").find((a) => a.getAttribute("href") === "/tourenplanung?view=day&date=2026-10-05");
    expect(link).toBeDefined();
    expect(link).toHaveTextContent("—");
    expect(link!.closest("td")).toHaveClass("bg-warning/20");
  });

  it("пустая клетка и нерабочий день серые, но тоже ведут в «День»", () => {
    show(month([day("Anna", "2026-10-05", { kind: "own_depot" })]));
    const row = screen.getByRole("row", { name: /Anna/ });
    const sunday = within(row).getAllByRole("link").find((a) => a.getAttribute("href") === "/tourenplanung?view=day&date=2026-10-04");
    expect(sunday!.closest("td")).toHaveClass("bg-muted/40");
  });

  it("коды: тур, помощь, несколько туров, свое депо; в колонке 31 день", () => {
    const sheet = month([
      day("Anna", "2026-10-05", { kind: "drives", tours: [{ tour_id: "t7", tour_number: "07" }] }),
      day("Anna", "2026-10-06", { kind: "tour_help", tour_id: "t12", tour_number: "12", no_driver: false }),
      day("Anna", "2026-10-07", { kind: "drives", tours: [{ tour_id: "t7", tour_number: "07" }, { tour_id: "t8", tour_number: "08" }] }),
      day("Anna", "2026-10-08", { kind: "own_depot" }),
    ]);
    show(sheet);
    const row = screen.getByRole("row", { name: /Anna/ });
    const text = (date: string) =>
      within(row).getAllByRole("link").find((a) => a.getAttribute("href")?.endsWith(`date=${date}`))!.textContent;
    expect(text("2026-10-05")).toContain("07");
    expect(text("2026-10-06")).toContain("12+");
    expect(text("2026-10-07")).toContain("07*");
    expect(text("2026-10-08")).toContain("DEP");
    expect(screen.getAllByRole("columnheader")).toHaveLength(31 + 1);
  });

  it("сегодня выделено кольцом, точка заметки — только у дня с заметкой", () => {
    const sheet = month([
      day("Anna", "2026-10-12", { kind: "own_depot" }, { note: "Zugang Hof" }),
      day("Anna", "2026-10-13", { kind: "own_depot" }),
    ]);
    show(sheet);
    const row = screen.getByRole("row", { name: /Anna/ });
    const link = (date: string) => within(row).getAllByRole("link").find((a) => a.getAttribute("href")?.endsWith(`date=${date}`))!;
    expect(link("2026-10-12")).toHaveClass("ring-accent");
    expect(link("2026-10-13")).not.toHaveClass("ring-accent");
    expect(link("2026-10-12").querySelector("[data-note-dot]")).not.toBeNull();
    expect(link("2026-10-13").querySelector("[data-note-dot]")).toBeNull();
  });
});

describe("платформенный аккаунт: заметок нет", () => {
  // Лист платформы строит страница: withoutNotes после buildCourierMonth (больничный день там — обычный, с заметкой).
  const platformSheet = () =>
    withoutNotes(month([day("Anna", "2026-10-12", { kind: "own_depot" }, { note: "krank bis Fr" })]));

  it("ни точки заметки, ни блока «Заметки»", () => {
    const { container } = show(platformSheet(), { providerBlocked: true });
    expect(container.querySelector("[data-note-dot]")).toBeNull();
    expect(container.querySelector("details")).toBeNull();
    expect(screen.queryByText(/Заметки/)).toBeNull();
    expect(container).not.toHaveTextContent("krank bis Fr");
  });

  it("у обычного аккаунта та же заметка видна (контроль теста)", () => {
    const { container } = show(month([day("Anna", "2026-10-12", { kind: "own_depot" }, { note: "krank bis Fr" })]));
    expect(container.querySelector("[data-note-dot]")).not.toBeNull();
    expect(container.querySelector("details")).not.toBeNull();
  });
});

describe("подписи клеток для экранного чтения", () => {
  it("незаполненная читается словами, пустая — без кода", () => {
    show(month([day("Anna", "2026-10-05", { kind: "unassigned" })]));
    expect(screen.getByRole("link", { name: `Anna · 05.10: ${ru.cmLegendUnfilled}` })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Anna · 04.10" })).toBeInTheDocument();
  });
});

describe("легенда и заметки", () => {
  it("легенда содержит код места и его полное название", () => {
    const sheet = month([day("Anna", "2026-10-05", { kind: "other_place", label: "Köln Ehrenfeld" })]);
    show(sheet);
    const legend = screen.getByTestId("cm-legend");
    expect(legend).toHaveTextContent("KÖL");
    expect(legend).toHaveTextContent("Köln Ehrenfeld");
  });

  it("в легенде постоянные коды с подписями", () => {
    show(month([day("Anna", "2026-10-05", { kind: "own_depot" })]));
    const legend = screen.getByTestId("cm-legend");
    for (const k of ["cmLegendDrives", "cmLegendHelp", "cmLegendMulti", "cmLegendOwn", "cmLegendUnfilled", "cmLegendNote", "tpAbsVacation", "tpAbsUnpaid", "tpAbsSick", "tpAbsOther", "cdFrei"]) {
      expect(legend).toHaveTextContent(ru[k]);
    }
    const codes = within(legend).getAllByRole("listitem").map((li) => li.firstElementChild?.textContent);
    for (const code of ["DEP", "U", "UU", "FR", "K", "A", "—"]) expect(codes).toContain(code);
  });

  it("у платформенного аккаунта в легенде нет кода больничного: в таблице его не бывает", () => {
    show(month([day("Anna", "2026-10-05", { kind: "own_depot" })]), { providerBlocked: true });
    const codes = within(screen.getByTestId("cm-legend")).getAllByRole("listitem").map((li) => li.firstElementChild?.textContent);
    expect(codes).not.toContain("K");
    expect(codes).toContain("A");
  });

  it("«Заметки · N» считает только непустые заметки и раскрывает дату, имя и текст", () => {
    const sheet = month([
      day("Anna", "2026-10-05", { kind: "own_depot" }, { note: "Zugang Hof" }),
      day("Boris", "2026-10-06", { kind: "own_depot" }),
    ]);
    const { container } = show(sheet);
    const details = container.querySelector("details")!;
    expect(details.querySelector("summary")).toHaveTextContent(interpolate(ru.cmNotes, { n: 1 }));
    expect(details).toHaveTextContent("Anna");
    expect(details).toHaveTextContent("Zugang Hof");
    expect(details).not.toHaveTextContent("Boris");
  });

  it("заметок нет — блока нет", () => {
    const { container } = show(month([day("Anna", "2026-10-05", { kind: "own_depot" })]));
    expect(container.querySelector("details")).toBeNull();
  });

  it("кнопки PDF и Excel ведут на выгрузку месяца", () => {
    show(month([day("Anna", "2026-10-05", { kind: "own_depot" })]));
    expect(screen.getByRole("link", { name: /PDF/ })).toHaveAttribute("href", "/api/tourenplanung/courier-month?month=2026-10&format=pdf");
    expect(screen.getByRole("link", { name: /Excel/ })).toHaveAttribute("href", "/api/tourenplanung/courier-month?month=2026-10&format=xlsx");
  });
});
