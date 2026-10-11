// Месячный лист курьеров на экране (спек 2026-10-11-flex-courier-day-plan, § 6.3).
// Таблицу рисует сервер; клетка открывает форму назначения поверх листа (без перехода
// в «День») — это держит клиентская обёртка `CourierMonthHost`.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clickName } from "@/lib/activity/names";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import { interpolate } from "@/lib/i18n/interpolate";
import { buildCourierMonth, type CourierMonth } from "@/lib/tourenplanung/courier-month";
import { withoutNotes } from "@/lib/tourenplanung/courier-month";
import { courierDayRows } from "@/lib/tourenplanung/courier-rows";
import type { CourierDay, CourierState } from "@/lib/tourenplanung/courier";
import { capFirst } from "@/lib/tourenplanung/format";
import type { CourierDayEntry } from "@/types/database";
import type { CourierMonthForm } from "./courier-month-host";

vi.mock("@/lib/download/client", () => ({ downloadFile: vi.fn() }));
const router = { refresh: vi.fn(), push: vi.fn(), replace: vi.fn(), back: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
const setCourierDays = vi.fn<(input: unknown) => Promise<void>>(async () => undefined);
const removeCourierDays = vi.fn<(input: unknown) => Promise<void>>(async () => undefined);
const LEAVE_RESULT = { leaveIds: ["leave-1"], restore: [] };
const setCourierLeave = vi.fn<(input: unknown) => Promise<typeof LEAVE_RESULT>>(async () => LEAVE_RESULT);
const undoCourierLeave = vi.fn<(input: unknown) => Promise<void>>(async () => undefined);
vi.mock("@/lib/actions/courier-plan", () => ({
  setCourierDays: (input: unknown) => setCourierDays(input),
  removeCourierDays: (input: unknown) => removeCourierDays(input),
  setCourierLeave: (input: unknown) => setCourierLeave(input),
  undoCourierLeave: (input: unknown) => undoCourierLeave(input),
}));

const { CourierMonthSheet } = await import("./courier-month-sheet");
const ru = messagesFor("ru");
const ORG = "org";

// Октябрь 2026: 1-е — четверг, 3–4 — выходные.
const DATES = Array.from({ length: 31 }, (_, i) => `2026-10-${String(i + 1).padStart(2, "0")}`);
const TODAY = "2026-10-12";
const WORKDAYS = new Set(DATES.filter((d) => ![3, 4, 10, 11, 17, 18, 24, 25, 31].includes(Number(d.slice(8)))));

const day = (name: string, date: string, state: CourierState, over: Partial<CourierDay> = {}): CourierDay => ({
  employee_id: name.toLowerCase(), name, date, is_flex: true, state, entry: null, shadowed: false, note: "", ...over,
});
const entry = (kind: CourierDayEntry["kind"], over: Partial<CourierDayEntry> = {}): CourierDayEntry => ({
  id: "e", organization_id: ORG, origin_org_id: ORG, plan_date: "", employee_id: "", kind, tour_id: null, place_org_id: null,
  label: "", note: "", created_by: null, created_at: "2026-10-01T10:00:00Z", removed_by: null, removed_at: null, ...over,
});
/** Курьер на каждый день месяца: «не распределён», кроме дней из `on`. */
const monthOf = (name: string, on: Record<string, Partial<CourierDay> & { state: CourierState }> = {}): CourierDay[] =>
  DATES.map((d) => day(name, d, on[d]?.state ?? { kind: "unassigned" }, on[d]));

// Дни, из которых собран лист: по ним же страница строит строки формы (`courierDayRows`).
const DAYS_OF = new WeakMap<CourierMonth, CourierDay[]>();
function month(days: CourierDay[], over: { trackingFrom?: string | null } = {}): CourierMonth {
  const sheet = buildCourierMonth(days, {
    dates: DATES, workdays: WORKDAYS, today: TODAY,
    trackingFrom: over.trackingFrom === undefined ? "2026-10-01" : over.trackingFrom,
    external: false, where: (s) => s.kind,
  });
  DAYS_OF.set(sheet, days);
  return sheet;
}
/** Лист платформенного аккаунта — как его строит страница: без заметок и вписанных мест. */
function platformMonth(days: CourierDay[]): CourierMonth {
  const sheet = withoutNotes(month(days), ru.cdPlaceHidden);
  DAYS_OF.set(sheet, days);
  return sheet;
}

const TOURS: CourierMonthForm["tours"] = [
  { id: "t7", tour_number: "07", zone: "Nord", driversByDate: Object.fromEntries(DATES.map((d) => [d, ["Kaya"]])) },
];

type Props = Parameters<typeof CourierMonthSheet>[0];
function show(sheet: CourierMonth, over: Partial<Omit<Props, "form">> & { form?: Partial<CourierMonthForm> } = {}) {
  const { form, ...rest } = over;
  const providerBlocked = rest.providerBlocked ?? false;
  return render(
    <I18nProvider locale="ru" messages={ru}>
      <CourierMonthSheet
        month="2026-10"
        sheet={sheet}
        locale="ru"
        today={TODAY}
        hasState
        providerBlocked={false}
        hasCouriers
        canSetFlex
        canOpenDepots
        {...rest}
        form={{
          // Та же вычистка, что на «Дне»: платформенному аккаунту — без заметок и вписанных мест.
          rows: courierDayRows(DAYS_OF.get(sheet) ?? [], ORG, providerBlocked, ru.cdPlaceHidden),
          tours: TOURS,
          offTourDates: DATES.filter((d) => !WORKDAYS.has(d)),
          locations: [{ id: "loc2", name: "Depot Nord" }],
          suggestions: [],
          vacationLeft: {},
          canEdit: true,
          subscriptionReadOnly: false,
          moduleLabel: ru.scheduling,
          ...form,
        }}
      />
    </I18nProvider>,
  );
}

/** Клетка курьера за день: кнопка (если с днём есть что делать) или ничего. */
const cell = (name: string, date: string) =>
  within(screen.getByRole("row", { name: new RegExp(name) })).queryAllByRole("button").find((b) => b.getAttribute("aria-label")?.startsWith(`${name} · ${date.slice(8)}.10`)) ?? null;
const tap = (name: string, date: string) => {
  const button = cell(name, date);
  if (!button) throw new Error(`клетка ${name} ${date} — не кнопка`);
  fireEvent.click(button);
  return screen.getByRole("dialog");
};
const tdOf = (name: string, date: string) => {
  const index = DATES.indexOf(date);
  return within(screen.getByRole("row", { name: new RegExp(name) })).getAllByRole("cell")[index];
};
const chips = (dialog: HTMLElement) => within(within(dialog).getByRole("group", { name: ru.tpDaysHint })).getAllByRole("button");

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("пусто и баннеры", () => {
  it("без курьеров — cdNoCouriers, таблицы нет; без права на «Сотрудников» — просьба к тому, кто ведёт кадры", () => {
    show(month([]), { hasCouriers: false, canSetFlex: false });
    expect(screen.getByText(ru.cdNoCouriers)).toBeInTheDocument();
    expect(screen.getByText(ru.cdNoCouriersAsk)).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("курьеры есть, а строк в месяце нет — таблица со строкой «в этом месяце курьеров не было»", () => {
    show(month([]), { hasCouriers: true });
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getByText(ru.cmNoRowsThisMonth)).toBeInTheDocument();
    expect(screen.queryByText(ru.cdNoCouriers)).toBeNull();
  });

  it("строки есть — строки про пустой месяц нет", () => {
    show(month([day("Anna", "2026-10-05", { kind: "unassigned" })]));
    expect(screen.queryByText(ru.cmNoRowsThisMonth)).toBeNull();
  });

  it("с правом на «Сотрудников» вместо просьбы — ссылка в раздел", () => {
    show(month([]), { hasCouriers: false, canSetFlex: true });
    expect(screen.queryByText(ru.cdNoCouriersAsk)).toBeNull();
    expect(screen.getByRole("link", { name: new RegExp(ru.employees) })).toHaveAttribute("href", "/employees");
  });

  it("учёт не начат — cmTrackingNone, счётчика «не заполнено» нет", () => {
    show(month([day("Anna", "2026-10-05", { kind: "unassigned" })], { trackingFrom: null }));
    expect(screen.getByText(ru.cmTrackingNone)).toBeInTheDocument();
    expect(screen.queryByText(/Не заполнено:/)).toBeNull();
    expect(screen.queryByText(/Учёт ведётся с/)).toBeNull();
  });

  it("учёт не начат: «назначь первый день» — только тому, кто может назначить; остальным — что дней ещё не назначали", () => {
    const sheet = () => month([day("Anna", "2026-10-05", { kind: "unassigned" })], { trackingFrom: null });
    // Без права «изменять».
    const reader = show(sheet(), { form: { canEdit: false } });
    expect(screen.getByText(ru.cmTrackingNoneRead)).toBeInTheDocument();
    expect(screen.queryByText(ru.cmTrackingNone)).toBeNull();
    reader.unmount();
    // Платформенный аккаунт: право записи в сеансе поддержки есть, а назначать он не может.
    show(sheet(), { providerBlocked: true, form: { canEdit: true } });
    expect(screen.getByText(ru.cmTrackingNoneRead)).toBeInTheDocument();
    expect(screen.queryByText(ru.cmTrackingNone)).toBeNull();
  });

  it("учёт идёт — «Учёт ведётся с …» и число не заполненных дней", () => {
    const sheet = month([day("Anna", "2026-10-05", { kind: "unassigned" }), day("Anna", "2026-10-06", { kind: "unassigned" })]);
    show(sheet);
    expect(screen.getByText(/Учёт ведётся с 01\.10\.2026/)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(interpolate(ru.cmUnfilled, { n: 2 })))).toBeInTheDocument();
  });

  it("providerBlocked — баннер о закрытых больничных и, до первого нажатия, почему клетки только читаются", () => {
    show(month([day("Anna", "2026-10-05", { kind: "own_depot" })]), { providerBlocked: true });
    expect(screen.getByText(ru.sickProviderBlocked)).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText(ru.cdProviderReadOnly)).toBeInTheDocument();
  });

  it("без providerBlocked баннера нет", () => {
    show(month([day("Anna", "2026-10-05", { kind: "own_depot" })]));
    expect(screen.queryByText(ru.sickProviderBlocked)).toBeNull();
    expect(screen.queryByText(ru.cdProviderReadOnly)).toBeNull();
  });

  it("!hasState — cmNoState со ссылкой туда, где землю задают: в локации", () => {
    show(month([day("Anna", "2026-10-05", { kind: "own_depot" })]), { hasState: false });
    const link = screen.getByRole("link", { name: new RegExp(ru.cmNoState) });
    expect(link).toHaveAttribute("href", "/settings/depots");
  });

  it("!hasState без права открыть локации — тот же текст без ссылки", () => {
    show(month([day("Anna", "2026-10-05", { kind: "own_depot" })]), { hasState: false, canOpenDepots: false });
    expect(screen.getByText(new RegExp(ru.cmNoState))).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: new RegExp(ru.cmNoState) })).toBeNull();
  });

  it("с землёй строки про землю нет", () => {
    show(month([day("Anna", "2026-10-05", { kind: "own_depot" })]));
    expect(screen.queryByText(new RegExp(ru.cmNoState))).toBeNull();
  });
});

describe("таблица", () => {
  it("клетка unfilled подсвечена и читается знаком «—»", () => {
    show(month([day("Anna", "2026-10-05", { kind: "unassigned" })]));
    const button = cell("Anna", "2026-10-05")!;
    expect(button).toHaveTextContent("—");
    expect(button.closest("td")).toHaveClass("bg-warning/20");
  });

  it("пустая клетка и нерабочий день серые", () => {
    show(month(monthOf("Anna", { "2026-10-05": { state: { kind: "own_depot" } } })));
    expect(tdOf("Anna", "2026-10-04")).toHaveClass("bg-muted/40");
  });

  it("коды: тур, помощь, несколько туров, свое депо; в колонке 31 день", () => {
    const sheet = month([
      day("Anna", "2026-10-05", { kind: "drives", tours: [{ tour_id: "t7", tour_number: "07" }] }),
      day("Anna", "2026-10-06", { kind: "tour_help", tour_id: "t12", tour_number: "12", no_driver: false }),
      day("Anna", "2026-10-07", { kind: "drives", tours: [{ tour_id: "t7", tour_number: "07" }, { tour_id: "t8", tour_number: "08" }] }),
      day("Anna", "2026-10-08", { kind: "own_depot" }),
    ]);
    show(sheet);
    const text = (date: string) => tdOf("Anna", date).textContent;
    expect(text("2026-10-05")).toContain("07");
    expect(text("2026-10-06")).toContain("12+");
    expect(text("2026-10-07")).toContain("07*");
    expect(text("2026-10-08")).toContain("DEP");
    expect(screen.getAllByRole("columnheader")).toHaveLength(31 + 1);
  });

  it("закреплённая колонка имён глухая: фон — сама переменная карточки, а не полупрозрачный класс", () => {
    show(month([day("Anna", "2026-10-05", { kind: "own_depot" })]));
    const sticky = [
      screen.getAllByRole("columnheader")[0],
      screen.getByRole("rowheader", { name: "Anna" }),
    ];
    for (const head of sticky) {
      expect(head).toHaveClass("sticky");
      // В «стекле» .bg-card — color-mix с прозрачностью: клетки и числа дней просвечивали при прокрутке.
      expect(head.getAttribute("style")).toContain("var(--card)");
      expect(head).not.toHaveClass("bg-card");
    }
  });

  it("сегодня выделено кольцом, точка заметки — только у дня с заметкой", () => {
    const sheet = month([
      day("Anna", "2026-10-12", { kind: "own_depot" }, { note: "Zugang Hof" }),
      day("Anna", "2026-10-13", { kind: "own_depot" }),
    ]);
    show(sheet);
    const inner = (date: string) => tdOf("Anna", date).firstElementChild as HTMLElement;
    expect(inner("2026-10-12")).toHaveClass("ring-accent");
    expect(inner("2026-10-13")).not.toHaveClass("ring-accent");
    expect(inner("2026-10-12").querySelector("[data-note-dot]")).not.toBeNull();
    expect(inner("2026-10-13").querySelector("[data-note-dot]")).toBeNull();
  });
});

// Владелец (11.10): нажатие на клетку выбрасывало в «День», и вернуться стоило многих кнопок.
// Клетка открывает ту же форму, что «День», прямо поверх листа.
describe("клетка открывает форму поверх листа", () => {
  it("не распределён — диалог с именем курьера и датой; ссылок на «День» в таблице нет", () => {
    const { container } = show(month(monthOf("Anna")));
    expect(container.querySelector('table a[href*="view=day"]')).toBeNull();
    expect(container.querySelector("table a")).toBeNull();
    const dialog = tap("Anna", "2026-10-06");
    expect(dialog).toHaveAttribute("aria-label", expect.stringMatching(/^Anna · .*06\.10/));
    expect(within(dialog).getByRole("radio", { name: ru.cdOwnDepot })).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: ru.save })).toBeInTheDocument();
    // «убрать» нечего: записи у дня нет.
    expect(within(dialog).queryByRole("button", { name: ru.tpRemove })).toBeNull();
  });

  it("день с записью — форма открывается с тем, что стоит: место, заметка, «убрать»", async () => {
    const placed = entry("other_place", { label: "Depot Köln", note: "bis 14 Uhr" });
    show(month(monthOf("Anna", {
      "2026-10-06": { state: { kind: "other_place", label: "Depot Köln", custom: true }, entry: placed, note: "bis 14 Uhr" },
    })));
    const dialog = tap("Anna", "2026-10-06");
    expect(within(dialog).getByRole("radio", { name: ru.cdOtherPlace })).toHaveAttribute("aria-checked", "true");
    expect(within(dialog).getByPlaceholderText(ru.cdPlaceName)).toHaveValue("Depot Köln");
    expect(within(dialog).getByLabelText(ru.cdNote)).toHaveValue("bis 14 Uhr");
    fireEvent.click(within(dialog).getByRole("button", { name: ru.tpRemove }));
    await waitFor(() => expect(removeCourierDays).toHaveBeenCalledWith({ employeeId: "anna", dates: ["2026-10-06"] }));
  });

  it("ведёт тур — в форме только заметка и ссылка «Открыть в „Турах“» на неделю этого дня", () => {
    show(month(monthOf("Anna", { "2026-10-06": { state: { kind: "drives", tours: [{ tour_id: "t7", tour_number: "07" }] } } })));
    const dialog = tap("Anna", "2026-10-06");
    expect(within(dialog).queryByRole("radio")).toBeNull();
    expect(within(dialog).getByLabelText(ru.cdNote)).toBeInTheDocument();
    const link = within(dialog).getByRole("link", { name: new RegExp(ru.cdOpenInTours) });
    expect(link.getAttribute("href")).toContain("week=2026-10-05");
    expect(link.getAttribute("href")).toContain("date=2026-10-06");
  });

  it("в форме есть «открыть день ›» — единственный путь из листа в план дня", () => {
    show(month(monthOf("Anna")));
    const dialog = tap("Anna", "2026-10-06");
    expect(within(dialog).getByRole("link", { name: ru.cmOpenDay })).toHaveAttribute("href", "/tourenplanung?view=day&date=2026-10-06");
  });

  it("отсутствует, записи нет — клетка не кнопка: мёртвого элемента управления нет", () => {
    show(month(monthOf("Anna", { "2026-10-06": { state: { kind: "absent", absence: { reason: "vacation", starts_on: "2026-10-06", ends_on: "2026-10-06" } } } })));
    expect(cell("Anna", "2026-10-06")).toBeNull();
    expect(tdOf("Anna", "2026-10-06")).toHaveTextContent("U");
    expect(tdOf("Anna", "2026-10-06").querySelector("button, a")).toBeNull();
    // Соседний обычный день — кнопка.
    expect(cell("Anna", "2026-10-07")).not.toBeNull();
  });

  it("отсутствует, а запись дня осталась — лист с «Был назначен: …» и «убрать», формы нет", async () => {
    const placed = entry("other_place", { label: "Depot Köln" });
    show(month(monthOf("Anna", {
      "2026-10-06": { state: { kind: "absent", absence: { reason: "vacation", starts_on: "2026-10-06", ends_on: "2026-10-08" } }, entry: placed, shadowed: true },
    })));
    const dialog = tap("Anna", "2026-10-06");
    expect(within(dialog).queryByRole("radio")).toBeNull();
    expect(within(dialog).queryByRole("button", { name: ru.save })).toBeNull();
    expect(within(dialog).getByText(new RegExp(ru.tpAbsVacation))).toBeInTheDocument();
    expect(within(dialog).getByText(interpolate(ru.cdWasSet, { what: "Depot Köln" }))).toBeInTheDocument();
    // Отпуск убирают в «Отпусках» — ссылка ведёт сразу на этого человека.
    expect(within(dialog).getByRole("link", { name: new RegExp(ru.scheduling) })).toHaveAttribute("href", "/scheduling?emp=anna");
    fireEvent.click(within(dialog).getByRole("button", { name: ru.tpRemove }));
    await waitFor(() => expect(removeCourierDays).toHaveBeenCalledWith({ employeeId: "anna", dates: ["2026-10-06"] }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(router.refresh).toHaveBeenCalled();
  });

  it("уже ушёл: с записью — «уволен» и «убрать»; без записи клетка не кнопка", () => {
    show(month(monthOf("Anna", {
      "2026-10-06": { state: { kind: "outside" }, entry: entry("note", { note: "krank bis Fr" }), note: "krank bis Fr" },
      "2026-10-07": { state: { kind: "outside" } },
    })));
    expect(cell("Anna", "2026-10-07")).toBeNull();
    const dialog = tap("Anna", "2026-10-06");
    expect(within(dialog).getByText(ru.tpGone)).toBeInTheDocument();
    expect(within(dialog).getByText("krank bis Fr")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: ru.tpRemove })).toBeInTheDocument();
  });

  it("запись после ухода: клетка помечена знаком «×», подпись говорит, что это и что её можно убрать; обычная серая — без знака", () => {
    show(month(monthOf("Anna", {
      "2026-10-06": { state: { kind: "outside" }, entry: entry("own_depot", { place_org_id: ORG, label: "Depot" }) },
      "2026-10-07": { state: { kind: "outside" } },
    })));
    expect(tdOf("Anna", "2026-10-06").querySelector("[data-leftover]")).toHaveTextContent("×");
    expect(tdOf("Anna", "2026-10-06").className).toContain("bg-muted/40");
    expect(tdOf("Anna", "2026-10-07").querySelector("[data-leftover]")).toBeNull();
    expect(cell("Anna", "2026-10-06")).toHaveAttribute("aria-label", `Anna · 06.10: ${ru.cmLeftover}`);
    // Знак объяснён в легенде — только когда он на экране есть.
    expect(within(screen.getByTestId("cm-legend")).getByText(ru.cmLeftover)).toBeInTheDocument();
    const dialog = tap("Anna", "2026-10-06");
    expect(within(dialog).getByRole("button", { name: ru.tpRemove })).toBeInTheDocument();
  });

  it("знака «×» нет — и строки о нём в легенде нет", () => {
    show(month(monthOf("Anna")));
    expect(document.querySelector("[data-leftover]")).toBeNull();
    expect(within(screen.getByTestId("cm-legend")).queryByText(ru.cmLeftover)).toBeNull();
  });

  it("весь месяц вне фирмы: с живой записью строка есть, без записи — строки нет", () => {
    const gone = (name: string, on: Record<string, Partial<CourierDay>> = {}) => DATES.map((d) => day(name, d, { kind: "outside" }, on[d]));
    show(month([
      ...monthOf("Anna"),
      ...gone("Weg"),
      ...gone("Rest", { "2026-10-06": { entry: entry("frei") } }),
    ]));
    expect(screen.queryByRole("row", { name: /Weg/ })).toBeNull();
    expect(screen.getByRole("row", { name: /Rest/ })).toBeInTheDocument();
    expect(tdOf("Rest", "2026-10-06").querySelector("[data-leftover]")).not.toBeNull();
  });

  it("платформенный аккаунт: запись после ухода из одной заметки не выдаёт себя ни знаком, ни строкой", () => {
    const gone = DATES.map((d) => day("Rest", d, { kind: "outside" }, d === "2026-10-06" ? { entry: entry("note", { note: "krank bis Fr" }), note: "krank bis Fr" } : {}));
    show(platformMonth([...monthOf("Anna"), ...gone]), { providerBlocked: true });
    expect(screen.queryByRole("row", { name: /Rest/ })).toBeNull();
    expect(document.querySelector("[data-leftover]")).toBeNull();
  });

  it("больше не FLEX: день с записью снимается, день без записи — не кнопка", () => {
    const braun = DATES.map((d) => day("Braun", d, { kind: "unassigned" }, { is_flex: false }));
    braun[5] = day("Braun", "2026-10-06", { kind: "frei" }, { is_flex: false, entry: entry("frei") });
    show(month(braun));
    expect(cell("Braun", "2026-10-07")).toBeNull();
    const dialog = tap("Braun", "2026-10-06");
    expect(within(dialog).queryByRole("radio")).toBeNull();
    expect(within(dialog).getByRole("button", { name: ru.tpRemove })).toBeInTheDocument();
  });

  it("чипы дней — неделя нажатого дня, но только дни показанного месяца", () => {
    // 1 октября 2026 — четверг: пн–ср той же недели лежат в сентябре, их строк на экране нет.
    show(month(monthOf("Anna")));
    let dialog = tap("Anna", "2026-10-01");
    expect(chips(dialog).map((b) => b.textContent)).toEqual([
      expect.stringContaining("01.10"), expect.stringContaining("02.10"), expect.stringContaining("03.10"), expect.stringContaining("04.10"),
    ]);
    expect(chips(dialog)[0]).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(within(dialog).getByRole("button", { name: ru.cancel }));

    // Середина месяца — все семь дней недели.
    dialog = tap("Anna", "2026-10-14");
    expect(chips(dialog)).toHaveLength(7);
    fireEvent.click(within(dialog).getByRole("button", { name: ru.cancel }));

    // Конец месяца: 31-е — суббота, воскресенье уже ноябрь.
    dialog = tap("Anna", "2026-10-31");
    expect(chips(dialog)).toHaveLength(6);
    expect(chips(dialog).at(-1)).toHaveTextContent("31.10");
  });

  it("суббота в месячном листе: «Помогает на туре» объясняет, как записать день, — дни вне «Туров» дошли до формы", () => {
    const tours = [{ ...TOURS[0], driversByDate: { ...TOURS[0].driversByDate, "2026-10-10": [] } }];
    show(month(monthOf("Anna", { "2026-10-10": { state: { kind: "frei" }, entry: entry("frei") } })), { form: { tours } });
    const dialog = tap("Anna", "2026-10-10");
    fireEvent.click(within(dialog).getByRole("radio", { name: ru.cdKindHelp }));
    expect(within(dialog).getByText(ru.cdTourOffDay)).toBeInTheDocument();
    expect(within(dialog).queryByText(ru.cdTourNoDriverPick)).toBeNull();
  });

  it("правила чипов прежние: день отсутствия и день тура для назначения закрыты", () => {
    show(month(monthOf("Anna", {
      "2026-10-13": { state: { kind: "absent", absence: { reason: "sick", starts_on: "2026-10-13", ends_on: "2026-10-13" } } },
      "2026-10-15": { state: { kind: "drives", tours: [{ tour_id: "t7", tour_number: "07" }] } },
    })));
    const dialog = tap("Anna", "2026-10-14");
    const byDate = (d: string) => chips(dialog).find((b) => b.textContent?.includes(d))!;
    expect(byDate("13.10")).toBeDisabled();
    expect(byDate("15.10")).toBeDisabled();
    expect(byDate("16.10")).not.toBeDisabled();
  });

  it("сохранение: лист закрыт, экран перечитан, адрес не тронут — человек остаётся в месяце", async () => {
    show(month(monthOf("Anna")));
    const dialog = tap("Anna", "2026-10-06");
    fireEvent.click(within(dialog).getByRole("radio", { name: ru.cdOwnDepot }));
    fireEvent.click(within(dialog).getByRole("button", { name: ru.save }));
    await waitFor(() => expect(setCourierDays).toHaveBeenCalledWith({ employeeId: "anna", dates: ["2026-10-06"], kind: "own_depot", note: "" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(router.push).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
    expect(router.back).not.toHaveBeenCalled();
    // Таблица на месте — можно нажимать следующую клетку.
    expect(tap("Anna", "2026-10-07")).toBeInTheDocument();
  });

  it("отпуск из формы — плашка «✓ … · Отменить» над таблицей, отмена идёт тем же действием", async () => {
    show(month(monthOf("Anna")), { today: "2026-10-01" });
    const dialog = tap("Anna", "2026-10-06");
    fireEvent.click(within(dialog).getByRole("radio", { name: ru.cdFreeDay }));
    fireEvent.click(within(dialog).getByRole("radio", { name: capFirst(ru.tpAbsVacation, "ru") }));
    fireEvent.click(within(dialog).getByRole("button", { name: ru.save }));
    await waitFor(() => expect(setCourierLeave).toHaveBeenCalledWith({ employeeId: "anna", dates: ["2026-10-06"], leaveType: "vacation", note: "" }));
    const notice = await screen.findByRole("status");
    expect(notice).toHaveTextContent(interpolate(ru.cdLeaveDone, { name: "Anna", type: ru.tpAbsVacation, days: "06.10" }));
    // Плашка стоит выше таблицы.
    expect(notice.compareDocumentPosition(screen.getByRole("table")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(within(notice).getByRole("button", { name: ru.tpPairUndo }));
    await waitFor(() => expect(undoCourierLeave).toHaveBeenCalledWith({ employeeId: "anna", ...LEAVE_RESULT }));
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });

  it("без права «изменять» — форма только для чтения с причиной: ни «Сохранить», ни «убрать»", () => {
    show(
      month(monthOf("Anna", { "2026-10-06": { state: { kind: "own_depot" }, entry: entry("own_depot", { place_org_id: ORG, label: "Depot" }), note: "bis 14 Uhr" } })),
      { form: { canEdit: false } },
    );
    const dialog = tap("Anna", "2026-10-06");
    expect(within(dialog).queryByRole("button", { name: ru.save })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: ru.tpRemove })).toBeNull();
    expect(within(dialog).queryByRole("radio")).toBeNull();
    expect(within(dialog).getByText(interpolate(ru.cdReadOnly, { module: ru.scheduling }))).toBeInTheDocument();
    expect(within(dialog).getByText(ru.cdOwnDepot)).toBeInTheDocument();
    expect(within(dialog).getByText("bis 14 Uhr")).toBeInTheDocument();
  });

  it("без права и у дня, где форма не открывается: запись видна, «убрать» нет, причина названа", () => {
    show(
      month(monthOf("Anna", {
        "2026-10-06": { state: { kind: "absent", absence: { reason: "vacation", starts_on: "2026-10-06", ends_on: "2026-10-06" } }, entry: entry("frei"), shadowed: true },
      })),
      { form: { canEdit: false } },
    );
    const dialog = tap("Anna", "2026-10-06");
    expect(within(dialog).getByText(interpolate(ru.cdWasSet, { what: ru.cdFrei }))).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: ru.tpRemove })).toBeNull();
    expect(within(dialog).getByText(interpolate(ru.cdReadOnly, { module: ru.scheduling }))).toBeInTheDocument();
  });

  it("запись закрыта подпиской — лист говорит об этом сам, а про право модуля молчит", () => {
    show(month(monthOf("Anna")), { form: { canEdit: false, subscriptionReadOnly: true } });
    const dialog = tap("Anna", "2026-10-06");
    expect(within(dialog).queryByRole("button", { name: ru.save })).toBeNull();
    expect(within(dialog).queryByText(interpolate(ru.cdReadOnly, { module: ru.scheduling }))).toBeNull();
    expect(within(dialog).getByText(ru.billingReadOnlyBanner)).toBeInTheDocument();
  });
});

describe("платформенный аккаунт: заметок нет", () => {
  const days = () =>
    monthOf("Anna", {
      "2026-10-12": { state: { kind: "own_depot" }, entry: entry("own_depot", { place_org_id: ORG, label: "Depot", note: "krank bis Fr" }), note: "krank bis Fr" },
    });

  it("ни точки заметки, ни блока «Заметки»", () => {
    const { container } = show(platformMonth(days()), { providerBlocked: true });
    expect(container.querySelector("[data-note-dot]")).toBeNull();
    expect(container.querySelector("details")).toBeNull();
    expect(screen.queryByText(/Заметки/)).toBeNull();
    expect(container).not.toHaveTextContent("krank bis Fr");
  });

  it("форма из клетки — только для чтения, без текста и поля заметки, со своей причиной", () => {
    // В режиме поддержки право записи у аккаунта есть — форма всё равно закрыта.
    show(platformMonth(days()), { providerBlocked: true, form: { canEdit: true } });
    const dialog = tap("Anna", "2026-10-12");
    expect(document.body).not.toHaveTextContent("krank bis Fr");
    expect(within(dialog).queryByLabelText(ru.cdNote)).toBeNull();
    expect(within(dialog).queryByRole("button", { name: ru.save })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: ru.tpRemove })).toBeNull();
    expect(within(dialog).getByText(ru.cdProviderReadOnly)).toBeInTheDocument();
    expect(within(dialog).getByText(ru.cdOwnDepot)).toBeInTheDocument();
  });

  it("у обычного аккаунта та же заметка видна (контроль теста)", () => {
    const { container } = show(month(days()));
    expect(container.querySelector("[data-note-dot]")).not.toBeNull();
    expect(container.querySelector("details")).not.toBeNull();
  });
});

describe("платформенный аккаунт: место, вписанное руками", () => {
  const typed = () => [
    ...monthOf("Anna", {
      "2026-10-05": {
        state: { kind: "other_place", label: "Arzt / krank zu Hause", custom: true },
        entry: entry("other_place", { label: "Arzt / krank zu Hause" }),
      },
    }),
    day("Boris", "2026-10-06", { kind: "other_place", label: "Zahnarzt", custom: true }),
    day("Boris", "2026-10-07", { kind: "other_place", label: "Depot Nord", custom: false }),
  ];

  it("на экране — «другое место» одной строкой легенды; ни названия, ни сокращения из него", () => {
    const { container } = show(platformMonth(typed()), { providerBlocked: true });
    expect(container).not.toHaveTextContent(/Arzt|krank|Zahnarzt|ARZ|ZAH/);
    expect(container.innerHTML).not.toMatch(/Arzt|krank|Zahnarzt|ARZ|ZAH/);
    const items = within(screen.getByTestId("cm-legend")).getAllByRole("listitem").map((li) => li.textContent ?? "");
    expect(items.filter((x) => x.includes(ru.cdPlaceHidden))).toHaveLength(1);
    // Локация из списка фирмы осталась со своим именем.
    expect(items.some((x) => x.includes("Depot Nord"))).toBe(true);
  });

  it("и в форме, открытой из клетки, названия нет — стоит «другое место»", () => {
    show(platformMonth(typed()), { providerBlocked: true });
    const dialog = tap("Anna", "2026-10-05");
    expect(within(dialog).getByText(ru.cdPlaceHidden)).toBeInTheDocument();
    expect(document.body.innerHTML).not.toMatch(/Arzt|krank zu Hause/);
  });

  it("у фирмы те же названия видны (контроль теста)", () => {
    const { container } = show(month(typed()));
    expect(container).toHaveTextContent("Arzt / krank zu Hause");
    expect(container).toHaveTextContent("Zahnarzt");
  });
});

describe("журнал активности", () => {
  it("клетка — кнопка с постоянным именем события: ни имени курьера из aria-label, ни кода", () => {
    show(month(monthOf("Anna", { "2026-10-05": { state: { kind: "other_place", label: "Arzt", custom: true } } })));
    const button = cell("Anna", "2026-10-05")!;
    expect(clickName(button)).toBe("courier-month:cell");
    // Подпись для чтения с экрана при этом на месте.
    expect(button.getAttribute("aria-label")).toContain("Anna");
  });
});

describe("подписи клеток для экранного чтения", () => {
  it("незаполненная читается словами, пустая — без кода", () => {
    show(month(monthOf("Anna")));
    expect(screen.getByRole("button", { name: `Anna · 05.10: ${ru.cmLegendUnfilled}` })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Anna · 04.10" })).toBeInTheDocument();
  });
});

describe("легенда и заметки", () => {
  it("легенда содержит код места и его полное название", () => {
    const sheet = month([day("Anna", "2026-10-05", { kind: "other_place", label: "Köln Ehrenfeld", custom: false })]);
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

  it("два однофамильца с заметкой в один день — две строки списка, ключи не сталкиваются", () => {
    const sheet = month([
      { ...day("Ivanov", "2026-10-05", { kind: "own_depot" }, { note: "Zugang Hof" }), employee_id: "e1" },
      { ...day("Ivanov", "2026-10-05", { kind: "frei" }, { note: "Schlüssel" }), employee_id: "e2" },
    ]);
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const { container } = show(sheet);
      expect(container.querySelectorAll("details li")).toHaveLength(2);
      expect(container.querySelector("details")).toHaveTextContent("Zugang Hof");
      expect(container.querySelector("details")).toHaveTextContent("Schlüssel");
      // React ругается в console.error на повторяющийся key — его быть не должно.
      expect(errors.mock.calls.flat().join(" ")).not.toMatch(/same key/);
    } finally {
      errors.mockRestore();
    }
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
