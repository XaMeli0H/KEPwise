// Стажёр в Tourenplanung (владелец 30.09): «не могу найти, как добавить стажёра».
// Ссылка «Стажёр едет с этим водителем ›» жила внизу листа тура и молча
// пропадала, если стажёров нет или на туре нет водителя. Теперь:
//  - кнопка «＋ Стажёр» видна редактору всегда, сразу под днями;
//  - не может сработать — говорит почему (нет водителя / нет стажёров и кто это);
//  - выбор стажёра называет водителя, с кем он едет;
//  - бейдж «S» на доске читается как «Стажёр: имя»;
//  - в панели стажёра список водителей подписан своим заголовком.
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import { interpolate } from "@/lib/i18n/interpolate";
import { buildBoard, type BoardEmployee, type BoardInput } from "@/lib/tourenplanung/board";
import { weekDays } from "@/lib/tourenplanung/week";
import { daysLabel } from "@/lib/tourenplanung/format";
import type { TourPlanEntry } from "@/types/database";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
const setPlanEntries = vi.fn(async () => undefined);
const removePlanEntries = vi.fn(async () => undefined);
vi.mock("@/lib/actions/tourenplanung", () => ({
  setPlanEntries: (...a: unknown[]) => setPlanEntries(...(a as [])),
  removePlanEntries: (...a: unknown[]) => removePlanEntries(...(a as [])),
  clearPlanEntries: vi.fn(async () => undefined),
}));

const { BoardView } = await import("./board-view");
const { zoneText } = await import("@/lib/tourenplanung/format");
const ru = messagesFor("ru");

const MON = "2026-09-14";
const DAYS = weekDays(MON, "mon_fri");

const emp = (id: string, full_name: string, over: Partial<BoardEmployee> = {}): BoardEmployee => ({
  id, full_name, is_driver: true, is_flex: false, employed_since: "2024-01-01", internship_started_on: null,
  employed_until: null, archived_at: null, ...over,
});
const anna = emp("a", "Anna Albers");
const boris = emp("b", "Boris Brandt");
const ivan = emp("i", "Ivan Iliev", { employed_since: null, internship_started_on: "2026-09-01" });

function board(over: Partial<BoardInput> = {}) {
  return buildBoard({
    days: DAYS,
    today: MON,
    tours: [
      { id: "t1", tour_number: "101", zone: null, is_active: true, assigned_employee_id: "a" },
      { id: "t2", tour_number: "102", zone: null, is_active: true, assigned_employee_id: "b" },
    ],
    employees: [anna, boris, ivan],
    vehicles: [],
    // Boris в отпуске всю неделю — у тура 102 нет водителя.
    absences: [{ employee_id: "b", starts_on: MON, ends_on: "2026-09-18", reason: "vacation" }],
    entries: [],
    ...over,
  });
}

function show(p: { input?: Partial<BoardInput>; canEdit?: boolean; view?: "tours" | "people"; today?: string; earlier?: TourPlanEntry[]; highlightDate?: string } = {}) {
  return render(
    <I18nProvider locale="ru" messages={ru}>
      <BoardView
        board={board({ ...(p.today ? { today: p.today } : {}), ...p.input })}
        earlier={p.earlier ?? []}
        view={p.view ?? "tours"}
        highlightDate={p.highlightDate ?? null}
        today={p.today ?? MON}
        locale="ru"
        canEdit={p.canEdit ?? true}
        subscriptionReadOnly={false}
        moduleLabel={ru.scheduling}
        totalHoles={0}
        week={MON}
      />
    </I18nProvider>,
  );
}

/** Открыть лист тура: первая клетка строки с этим номером. */
function openTour(num: string) {
  const row = screen.getByText(num).closest("div.grid") as HTMLElement;
  fireEvent.click(within(row).getAllByRole("button")[0]);
}

const addBtn = () => screen.getByRole("button", { name: ru.tpAddInternBtn });

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("кнопка «＋ Стажёр» в листе тура", () => {
  it("видна редактору; выбор называет водителя и ставит стажёра к нему", async () => {
    show();
    openTour("101");
    expect(addBtn()).toBeEnabled();
    expect(screen.queryByText(ru.tpInternNeedsDriver)).toBeNull();
    fireEvent.click(addBtn());
    expect(screen.getByText(interpolate(ru.tpInternRidesWith, { name: "Anna Albers" }))).toBeInTheDocument();
    const pick = screen.getByRole("button", { name: new RegExp(interpolate(ru.tpInternWith, { name: "Albers" })) });
    fireEvent.click(pick);
    await waitFor(() => expect(setPlanEntries).toHaveBeenCalledTimes(1));
    expect(setPlanEntries).toHaveBeenCalledWith(expect.objectContaining({ kind: "intern", employeeId: "i", withEmployeeId: "a", dates: [MON] }));
  });

  it("на туре нет водителя — кнопка на месте, причина словами", () => {
    show();
    openTour("102");
    expect(addBtn()).toBeDisabled();
    expect(screen.getByText(ru.tpInternNeedsDriver)).toBeInTheDocument();
  });

  it("стажёров нет — кнопка на месте, объяснение, кто считается стажёром", () => {
    show({ input: { employees: [anna, boris] } });
    openTour("101");
    expect(addBtn()).toBeDisabled();
    expect(screen.getByText(ru.tpNoInternsWhy)).toBeInTheDocument();
  });

  it("FLEX с датой практики — не стажёр: та же причина", () => {
    show({ input: { employees: [anna, boris, { ...ivan, is_flex: true }] } });
    openTour("101");
    expect(screen.getByText(ru.tpNoInternsWhy)).toBeInTheDocument();
  });

  it("без права «изменять» кнопки нет, лист говорит про право", () => {
    show({ canEdit: false });
    openTour("101");
    expect(screen.queryByRole("button", { name: ru.tpAddInternBtn })).toBeNull();
    expect(screen.getByText(interpolate(ru.tpReadOnly, { module: ru.scheduling }))).toBeInTheDocument();
  });
});

describe("стажёр на доске", () => {
  const withIntern: TourPlanEntry = {
    id: "e1", organization_id: "org", tour_id: null, employee_id: "i", with_employee_id: "a", kind: "intern",
    plan_date: MON, created_by: null, created_at: "2026-09-13T10:00:00Z", removed_by: null, removed_at: null,
  };

  it("бейдж «S» читается как «Стажёр: имя», а в листе тура стажёр виден с водителем", () => {
    show({ input: { entries: [withIntern] } });
    const label = interpolate(ru.tpInternBadge, { name: "Ivan Iliev" });
    expect(screen.getByText(label)).toHaveClass("sr-only");
    openTour("101");
    expect(screen.getAllByText(label).length).toBeGreaterThan(1);
    expect(screen.getByText(interpolate(ru.tpInternWith, { name: "Anna Albers" }))).toBeInTheDocument();
  });

  it("панель стажёра: список водителей под своим заголовком, не под текстом кнопки", () => {
    show({ view: "people" });
    const row = screen.getByText("Ivan Iliev").closest("div.grid") as HTMLElement;
    fireEvent.click(within(row).getAllByRole("button")[0]);
    expect(screen.getByText(ru.tpInternDriversHeader)).toBeInTheDocument();
    expect(screen.getByText("Anna Albers", { selector: "span" })).toBeInTheDocument();
  });
});

describe("карточка «Стажёр без пары» над «Турами» (вариант C)", () => {
  const rideMon: TourPlanEntry = {
    id: "e1", organization_id: "org", tour_id: null, employee_id: "i", with_employee_id: "a", kind: "intern",
    plan_date: MON, created_by: null, created_at: "2026-09-13T10:00:00Z", removed_by: null, removed_at: null,
  };
  const title = interpolate(ru.tpPairTitle, { n: 1 });

  it("редактор видит стажёра без пары; одно нажатие ставит его к подсказанному водителю, «Отменить» снимает те же дни", async () => {
    show();
    expect(screen.getByText(title)).toBeInTheDocument();
    expect(screen.getByText("Ivan Iliev", { selector: "p" })).toBeInTheDocument();
    const days = daysLabel(DAYS, "ru");
    const go = screen.getByRole("button", { name: new RegExp(interpolate(ru.tpPairWith, { name: "Albers 101", days })) });
    fireEvent.click(go);
    await waitFor(() => expect(setPlanEntries).toHaveBeenCalledTimes(1));
    expect(setPlanEntries).toHaveBeenCalledWith({ kind: "intern", tourId: null, employeeId: "i", withEmployeeId: "a", dates: DAYS });
    const done = await screen.findByText(interpolate(ru.tpPairDone, { intern: "Iliev", driver: "Albers", days }));
    expect(done.closest("[role=status]")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: ru.tpPairUndo }));
    await waitFor(() => expect(removePlanEntries).toHaveBeenCalledTimes(1));
    expect(removePlanEntries).toHaveBeenCalledWith({ kind: "intern", tourId: null, employeeId: "i", dates: DAYS });
  });

  it("прежний водитель — «Дальше с …» и подпись «ездил с …»; «другой…» открывает панель стажёра", () => {
    show({ input: { today: "2026-09-15", entries: [rideMon] } });
    const days = daysLabel(DAYS.slice(1), "ru");
    expect(screen.getByText(new RegExp(interpolate(ru.tpPairRodeWith, { days: daysLabel([MON], "ru"), name: "Albers \\(101\\)" })))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: new RegExp(interpolate(ru.tpPairGo, { name: "Albers 101", days })) })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: ru.tpPairOther }));
    expect(screen.getByText(ru.tpInternDriversHeader)).toBeInTheDocument();
  });

  it("зритель без права «изменять» карточки не видит", () => {
    show({ canEdit: false });
    expect(screen.queryByText(title)).toBeNull();
    expect(screen.queryByText(ru.tpPairAllOk, { exact: false })).toBeNull();
  });

  it("все стажёры с парой — зелёная строка вместо карточки", () => {
    const all = DAYS.map((d, n) => ({ ...rideMon, id: `e${n}`, plan_date: d }));
    show({ input: { entries: all } });
    expect(screen.queryByText(title)).toBeNull();
    expect(screen.getByText(ru.tpPairAllOk, { exact: false })).toBeInTheDocument();
  });

  it("клетка тура показывает стажёра второй строкой; в клетке в один день — только фамилия", () => {
    show({ input: { entries: [rideMon] } });
    const row = screen.getByText("101").closest("div.grid") as HTMLElement;
    const first = within(row).getAllByRole("button")[0];
    expect(within(first).getByText("+ Iliev")).toHaveClass("truncate");
  });
});

/* ───────────── QA 30.09: F4, F5, F6, F12 ───────────── */

const kaya = emp("k", "Kerem Kaya");
const TUE = DAYS[1];
const ride = (id: string, plan_date: string, withId: string, who = "i"): TourPlanEntry => ({
  id, organization_id: "org", tour_id: null, employee_id: who, with_employee_id: withId, kind: "intern",
  plan_date, created_by: null, created_at: "2026-09-13T10:00:00Z", removed_by: null, removed_at: null,
});
const threeTours = {
  tours: [
    { id: "t1", tour_number: "101", zone: null, is_active: true, assigned_employee_id: "a" },
    { id: "t2", tour_number: "102", zone: null, is_active: true, assigned_employee_id: "b" },
    { id: "t3", tour_number: "103", zone: null, is_active: true, assigned_employee_id: "k" },
  ],
  employees: [anna, boris, kaya, ivan],
};

describe("F4: «убрать · дни» в листе тура снимает только дни с водителем этого тура", () => {
  it("пн с Albers (101), вт с Kaya (103): в листе 101 на всю неделю уходит только пн", async () => {
    show({ input: { ...threeTours, entries: [ride("e1", MON, "a"), ride("e2", TUE, "k")] } });
    openTour("101");
    fireEvent.click(screen.getByRole("button", { name: ru.tpRangeWeek }));
    const btn = screen.getByRole("button", { name: `${ru.tpRemove} · ${daysLabel([MON], "ru")}` });
    fireEvent.click(btn);
    await waitFor(() => expect(removePlanEntries).toHaveBeenCalledTimes(1));
    expect(removePlanEntries).toHaveBeenCalledWith({ kind: "intern", tourId: null, employeeId: "i", dates: [MON] });
  });
});

describe("F5: «＋ Стажёр» говорит, что пересаживает, и «Отменить» возвращает прежнюю пару", () => {
  it("стажёр уже едет с Kaya: подпись, кнопка «Пересадить от …», подтверждение, плашка с точной отменой", async () => {
    show({ input: { ...threeTours, entries: [ride("e1", MON, "k")] } });
    openTour("101");
    fireEvent.click(addBtn());
    expect(screen.getByText(interpolate(ru.tpInternNowWith, { name: "Kaya", days: daysLabel([MON], "ru") }))).toBeInTheDocument();
    const move = screen.getByRole("button", { name: interpolate(ru.tpInternMoveFrom, { name: "Kaya", days: daysLabel([MON], "ru") }) });
    fireEvent.click(move);
    // Первое нажатие ничего не пишет — только спрашивает.
    expect(setPlanEntries).not.toHaveBeenCalled();
    expect(screen.getByText(interpolate(ru.tpInternMoveConfirm, { name: "Kaya", days: daysLabel([MON], "ru"), driver: "Albers" }))).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: ru.tpInternMoveYes }));
    await waitFor(() => expect(setPlanEntries).toHaveBeenCalledTimes(1));
    expect(setPlanEntries).toHaveBeenCalledWith({ kind: "intern", tourId: null, employeeId: "i", withEmployeeId: "a", dates: [MON] });
    await screen.findByText(interpolate(ru.tpPairDone, { intern: "Iliev", driver: "Albers", days: daysLabel([MON], "ru") }));
    fireEvent.click(screen.getByRole("button", { name: ru.tpPairUndo }));
    await waitFor(() => expect(setPlanEntries).toHaveBeenCalledTimes(2));
    expect(removePlanEntries).toHaveBeenCalledWith({ kind: "intern", tourId: null, employeeId: "i", dates: [MON] });
    expect(setPlanEntries).toHaveBeenLastCalledWith({ kind: "intern", tourId: null, employeeId: "i", withEmployeeId: "k", dates: [MON] });
  });

  it("стажёр свободен: обычная кнопка без подтверждения, «Отменить» только снимает", async () => {
    show();
    openTour("101");
    fireEvent.click(addBtn());
    expect(screen.queryByRole("button", { name: new RegExp(ru.tpInternMoveFrom.split(" ")[0]) })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: new RegExp(interpolate(ru.tpInternWith, { name: "Albers" })) }));
    await waitFor(() => expect(setPlanEntries).toHaveBeenCalledTimes(1));
    await screen.findByRole("button", { name: ru.tpPairUndo });
    fireEvent.click(screen.getByRole("button", { name: ru.tpPairUndo }));
    await waitFor(() => expect(removePlanEntries).toHaveBeenCalledTimes(1));
    expect(setPlanEntries).toHaveBeenCalledTimes(1);
  });
});

describe("F6: зелёная строка не спорит со счётчиком", () => {
  const WED = DAYS[2];
  const title = interpolate(ru.tpPairTitle, { n: 1 });

  it("без пары только прошедший пн — нет зелёного, есть «Прошедшие дни без водителя: 1» со ссылкой в «Люди»", () => {
    const rest = DAYS.slice(1).map((d, n) => ride(`r${n}`, d, "a"));
    show({ today: WED, input: { entries: rest } });
    expect(screen.queryByText(ru.tpPairAllOk, { exact: false })).toBeNull();
    expect(screen.queryByText(title)).toBeNull();
    expect(screen.getByText(interpolate(ru.tpPairPastOnly, { n: 1 }))).toBeInTheDocument();
    expect(screen.getByRole("link", { name: ru.tpPairAllLink })).toHaveAttribute("href", `/tourenplanung?week=${MON}&view=people`);
  });

  it("прошлая неделя — ни подсказок, ни зелёного", () => {
    show({ today: "2026-09-28" });
    expect(screen.queryByText(title)).toBeNull();
    expect(screen.queryByText(ru.tpPairAllOk, { exact: false })).toBeNull();
    expect(screen.queryByText(interpolate(ru.tpPairPastOnly, { n: 5 }))).toBeNull();
  });
});

describe("F12: почему подсказать некого", () => {
  it("в эти дни на турах никого — «сначала поставь водителей»", () => {
    show({ input: { absences: ["a", "b"].map((id) => ({ employee_id: id, starts_on: MON, ends_on: "2026-09-18", reason: "vacation" as const })) } });
    expect(screen.getByText(ru.tpPairNoneNobody)).toBeInTheDocument();
    expect(screen.queryByText(ru.tpPairNoneBusy)).toBeNull();
  });

  it("водитель на туре есть, но везёт своего стажёра — «все уже со своими стажёрами»", () => {
    const petra = emp("p", "Petra Popa", { employed_since: null, internship_started_on: "2026-09-01" });
    show({ input: { employees: [anna, boris, ivan, petra], entries: DAYS.map((d, n) => ride(`p${n}`, d, "a", "p")) } });
    expect(screen.getByText(ru.tpPairNoneBusy)).toBeInTheDocument();
    expect(screen.queryByText(ru.tpPairNoneNobody)).toBeNull();
  });
});

describe("колонка дня, на которую вёл счётчик (11.10)", () => {
  it("с date= подсвечена ровно одна колонка; без — ни одной, кроме привычной «сегодня»", () => {
    const { container, unmount } = show({ highlightDate: DAYS[2] });
    const ringed = container.querySelectorAll(".ring-1.ring-accent");
    expect(ringed).toHaveLength(1);
    expect(ringed[0].textContent).toContain("16");
    unmount();
    expect(show().container.querySelectorAll(".ring-1.ring-accent")).toHaveLength(0);
  });
});

describe("«вчера ездил …» переехало в лист тура (11.10)", () => {
  const flexTour = { id: "t3", tour_number: "103", zone: null, is_active: true, assigned_employee_id: null };
  const tours = [
    { id: "t1", tour_number: "101", zone: null, is_active: true, assigned_employee_id: "a" },
    flexTour,
  ];
  const rode = { id: "e0", organization_id: "o", plan_date: "2026-09-12", tour_id: "t3", employee_id: "a", kind: "flex" as const, with_employee_id: null, created_by: null, created_at: "", removed_by: null, removed_at: null };

  it("у flex-тура строка с именем того, кто ездил до недели", () => {
    show({ input: { tours, absences: [] }, earlier: [rode] });
    openTour("103");
    expect(screen.getByText(interpolate(ru.tpYesterday, { name: "Anna Albers" }))).toBeInTheDocument();
  });

  it("у обычного тура и у flex-тура без истории строки нет", () => {
    show({ input: { tours, absences: [] }, earlier: [rode] });
    openTour("101");
    expect(screen.queryByText(interpolate(ru.tpYesterday, { name: "Anna Albers" }))).toBeNull();
    cleanup();
    show({ input: { tours, absences: [] } });
    openTour("103");
    expect(screen.queryByText(interpolate(ru.tpYesterday, { name: "Anna Albers" }))).toBeNull();
  });
});

describe("zoneText — индексы тура переносятся", () => {
  it("после запятой появляется пробел, лишние пробелы схлопываются", () => {
    expect(zoneText("99310,99330,99338")).toBe("99310, 99330, 99338");
    expect(zoneText("99310 ,  99334 Amt Wachsenburg")).toBe("99310, 99334 Amt Wachsenburg");
    expect(zoneText("Erfurt")).toBe("Erfurt");
  });
});
