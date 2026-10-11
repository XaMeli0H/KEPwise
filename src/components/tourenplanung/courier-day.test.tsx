// «День» курьеров FLEX и форма назначения (спек 2026-10-11-flex-courier-day-plan, § 3–4).
// Экран получает готовые дни недели с сервера; здесь — что человек видит в
// каждом из блоков, что форма прячет или закрывает и что уходит в действие.
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ActionError } from "@/lib/actions/action-error";
import { clickName } from "@/lib/activity/names";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import { interpolate } from "@/lib/i18n/interpolate";
import type { CourierState } from "@/lib/tourenplanung/courier";
import { capFirst } from "@/lib/tourenplanung/format";
import { calendarWeek } from "@/lib/tourenplanung/week";
import type { CourierDayRow } from "@/lib/tourenplanung/courier-rows";
import type { CourierDayProps } from "./courier-day";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
const setCourierDays = vi.fn<(input: unknown) => Promise<void>>(async () => undefined);
const removeCourierDays = vi.fn<(input: unknown) => Promise<void>>(async () => undefined);
const LEAVE_RESULT = {
  leaveIds: ["leave-1"],
  restore: [{ date: "2026-10-15", kind: "other_place", tourId: null, placeOrgId: null, label: "Depot Köln", note: "bis 14 Uhr" }],
};
const setCourierLeave = vi.fn<(input: unknown) => Promise<typeof LEAVE_RESULT>>(async () => LEAVE_RESULT);
const undoCourierLeave = vi.fn<(input: unknown) => Promise<void>>(async () => undefined);
vi.mock("@/lib/actions/courier-plan", () => ({
  setCourierDays: (input: unknown) => setCourierDays(input),
  removeCourierDays: (input: unknown) => removeCourierDays(input),
  setCourierLeave: (input: unknown) => setCourierLeave(input),
  undoCourierLeave: (input: unknown) => undoCourierLeave(input),
}));

const { CourierDayView } = await import("./courier-day");
const ru = messagesFor("ru");
// Пункты свободного дня в форме — с заглавной буквы; в плашке и в списке те же слова строчные.
const VACATION = capFirst(ru.tpAbsVacation, "ru");
const UNPAID = capFirst(ru.tpAbsUnpaid, "ru");

// Неделя 12–18 октября 2026; выбран четверг, он же «сегодня».
const MON = "2026-10-12";
const WEEK = calendarWeek(MON);
const [, TUE, WED, THU, FRI, SAT, SUN] = WEEK;
const WORKDAYS = WEEK.slice(0, 5);

const row = (name: string, state: CourierState, over: Partial<CourierDayRow> = {}): CourierDayRow => ({
  employee_id: name.toLowerCase(), name, date: THU, is_flex: true, state, entry: null, shadowed: false, note: "", ...over,
});
/** Неделя одного курьера: выбранный день — как задан, остальные «не распределён», если не сказано иное. */
const weekOf = (r: CourierDayRow, other: Record<string, Partial<CourierDayRow>> = {}): CourierDayRow[] =>
  WEEK.map((d) => (d === r.date ? r : { ...r, date: d, state: { kind: "unassigned" }, entry: null, shadowed: false, note: "", ...other[d] }));

const unassigned = (name: string) => row(name, { kind: "unassigned" });
const place = (label: string, note = ""): CourierDayRow["entry"] => ({ kind: "other_place", tour_id: null, place_org_id: null, label, note });
/** Три строки, у которых в списке есть «убрать»: перекрытая туром запись, запись отсутствующего, запись бывшего FLEX. */
const removableRows = (): CourierDayRow[] => [
  row("Kaya", { kind: "drives", tours: [{ tour_id: "t7", tour_number: "07" }] }, { shadowed: true, entry: place("Depot Köln") }),
  row("Meyer", { kind: "absent", absence: { reason: "vacation", starts_on: MON, ends_on: FRI } }, { shadowed: true, entry: place("Depot Bonn") }),
  row("Braun", { kind: "frei" }, { is_flex: false, entry: { kind: "frei", tour_id: null, place_org_id: null, label: "", note: "" } }),
];
/** Все три строки на экране (блок «Отсутствуют» раскрыт) — без этого «кнопки нет» ничего не доказывает. */
function expectRemovableRowsShown() {
  fireEvent.click(screen.getByRole("button", { name: new RegExp(ru.cdAbsent) }));
  expect(screen.getByText(new RegExp(interpolate(ru.cdStillSet, { what: "Depot Köln" })))).toBeInTheDocument();
  expect(screen.getByText(interpolate(ru.cdWasSet, { what: "Depot Bonn" }))).toBeInTheDocument();
  expect(screen.getByText("Braun")).toBeInTheDocument();
}
const everyDay = (names: string[]) => Object.fromEntries(WEEK.map((d) => [d, names]));
const TOURS: CourierDayProps["tours"] = [
  { id: "t7", tour_number: "07", zone: "Nord", driversByDate: everyDay(["Kaya"]) },
  { id: "t9", tour_number: "09", zone: null, driversByDate: everyDay(["Stan"]) },
];

function show(over: Partial<CourierDayProps> = {}) {
  return render(
    <I18nProvider locale="ru" messages={ru}>
      <CourierDayView
        days={[]}
        date={THU}
        weekDates={WEEK}
        workdays={WORKDAYS}
        offTourDates={[SAT, SUN]}
        today={THU}
        holes={0}
        tours={TOURS}
        locations={[{ id: "loc2", name: "Depot Nord" }]}
        suggestions={["Depot Köln"]}
        vacationLeft={{}}
        locale="ru"
        canEdit
        subscriptionReadOnly={false}
        moduleLabel={ru.scheduling}
        canSetFlex
        hasState
        canOpenDepots
        providerBlocked={false}
        hasCouriers
        {...over}
      />
    </I18nProvider>,
  );
}

/** Открыть форму: нажать на строку курьера в списке. */
function open(name: string) {
  fireEvent.click(screen.getByRole("button", { name: new RegExp(name) }));
  return screen.getByRole("dialog");
}
const pick = (dialog: HTMLElement, label: string) => fireEvent.click(within(dialog).getByRole("radio", { name: label }));
const chip = (dialog: HTMLElement, date: string) =>
  within(within(dialog).getByRole("group", { name: ru.tpDaysHint })).getByRole("button", { name: new RegExp(`${date.slice(8)}\\.10`) });
const saveBtn = (dialog: HTMLElement) => within(dialog).getByRole("button", { name: ru.save });

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("списки дня", () => {
  it("нет курьеров — текст cdNoCouriers; со ссылкой при canSetFlex, с cdNoCouriersAsk без неё", () => {
    const first = show({ hasCouriers: false, canSetFlex: true });
    expect(screen.getByText(ru.cdNoCouriers)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: new RegExp(ru.employees) })).toHaveAttribute("href", "/employees");
    expect(screen.queryByText(ru.cdNoCouriersAsk)).toBeNull();
    first.unmount();

    show({ hasCouriers: false, canSetFlex: false });
    expect(screen.getByText(ru.cdNoCouriers)).toBeInTheDocument();
    expect(screen.getByText(ru.cdNoCouriersAsk)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: new RegExp(ru.employees) })).toBeNull();
  });

  it("подсказка называет место, где FLEX выбирают на самом деле: блок и пункт карточки — словами её же кнопок", () => {
    // «Галочки FLEX» в карточке нет с 04.10: FLEX — пункт списка «Закрепить тур» в блоке «Закреплённые туры».
    for (const locale of ["de", "ru", "ro", "en", "tr", "pl"] as const) {
      const dict = messagesFor(locale);
      expect(dict.cdNoCouriers).toContain(dict.assignedTours);
      expect(dict.cdNoCouriers).toContain(dict.addTourAssignment);
      expect(dict.cdNoCouriers).not.toMatch(/Häkchen|Галочка|Bifa|tick|işaret|Ptaszek/i);
    }
  });

  it("нет курьеров у платформенного аккаунта — баннер о больничных всё равно стоит", () => {
    show({ hasCouriers: false, providerBlocked: true });
    expect(screen.getByText(ru.cdNoCouriers)).toBeInTheDocument();
    expect(screen.getByText(ru.sickProviderBlocked)).toBeInTheDocument();
  });

  it("платформенный аккаунт: почему дни не назначить и что сделать — в баннере, до первого нажатия", () => {
    show({ providerBlocked: true, canEdit: true, days: [unassigned("Ivanov")] });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByText(ru.cdProviderReadOnly)).toBeInTheDocument();
    // Текст называет тип аккаунта и выход — войти аккаунтом фирмы.
    expect(ru.cdProviderReadOnly).toMatch(/аккаунт провайдера KEPwise/);
    expect(ru.cdProviderReadOnly).toMatch(/войди обычным аккаунтом фирмы/);
  });

  it("у обычного аккаунта этой строки нет", () => {
    show({ days: [unassigned("Ivanov")] });
    expect(screen.queryByText(ru.cdProviderReadOnly)).toBeNull();
  });

  it("земля не задана — строка об этом и в «FLEX»; со ссылкой в «Локации» тому, кто их откроет", () => {
    const first = show({ hasState: false, canOpenDepots: true, days: [unassigned("Ivanov")] });
    expect(screen.getByRole("link", { name: new RegExp(ru.cmNoState) })).toHaveAttribute("href", "/settings/depots");
    first.unmount();
    const second = show({ hasState: false, canOpenDepots: false, days: [unassigned("Ivanov")] });
    expect(screen.getByText(ru.cmNoState)).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: new RegExp(ru.cmNoState) })).toBeNull();
    second.unmount();
    show({ days: [unassigned("Ivanov")] });
    expect(screen.queryByText(new RegExp(ru.cmNoState))).toBeNull();
  });

  it("два unassigned, один assigned — счётчики блоков 2 и 1", () => {
    show({ days: [unassigned("Ivanov"), unassigned("Meyer"), row("Popescu", { kind: "own_depot" })] });
    expect(screen.getByText(`${ru.cdUnassigned} · 2`)).toBeInTheDocument();
    expect(screen.getByText(`${ru.cdAssigned} · 1`)).toBeInTheDocument();
    expect(screen.getAllByText(ru.cdAssignBtn)).toHaveLength(2);
    expect(screen.getByText(ru.cdOwnDepot)).toBeInTheDocument();
  });

  it("все распределены — cdAllAssigned", () => {
    show({ days: [row("Popescu", { kind: "frei" })] });
    expect(screen.getByText(ru.cdAllAssigned)).toBeInTheDocument();
    expect(screen.getByText(`${ru.cdUnassigned} · 0`)).toBeInTheDocument();
  });

  it("все курьеры отсутствуют — «Все курьеры распределены» было бы неправдой: под «Не распределены · 0» фразы нет", () => {
    const away = (name: string) => row(name, { kind: "absent", absence: { reason: "vacation", starts_on: MON, ends_on: FRI } });
    show({ days: [away("Ivanov"), away("Meyer"), row("Popescu", { kind: "absent", absence: { reason: "sick", starts_on: MON, ends_on: null } })] });
    expect(screen.getByText(`${ru.cdUnassigned} · 0`)).toBeInTheDocument();
    expect(screen.queryByText(ru.cdAllAssigned)).toBeNull();
    expect(screen.queryByText(ru.cdNobodyThisDay)).toBeNull();
    expect(screen.getByText(`${ru.cdAbsent} · 3`)).toBeInTheDocument();
  });

  it("остались одни бывшие FLEX с записями — фразы тоже нет", () => {
    show({ days: [row("Braun", { kind: "frei" }, { is_flex: false, entry: { kind: "frei", tour_id: null, place_org_id: null, label: "", note: "" } })] });
    expect(screen.getByText(`${ru.cdUnassigned} · 0`)).toBeInTheDocument();
    expect(screen.queryByText(ru.cdAllAssigned)).toBeNull();
    expect(screen.queryByText(ru.cdNobodyThisDay)).toBeNull();
    expect(screen.getByText(`${ru.cdExFlex} · 1`)).toBeInTheDocument();
  });

  it("один распределён, остальные отсутствуют — «Все курьеры распределены» верно", () => {
    show({ days: [row("Popescu", { kind: "own_depot" }), row("Meyer", { kind: "absent", absence: { reason: "vacation", starts_on: MON, ends_on: FRI } })] });
    expect(screen.getByText(ru.cdAllAssigned)).toBeInTheDocument();
  });

  it("в этот день в фирме нет ни одного курьера — так и сказано, а не «все распределены»", () => {
    show({ days: [row("Ivanov", { kind: "outside" })] });
    expect(screen.getByText(ru.cdNobodyThisDay)).toBeInTheDocument();
    expect(screen.queryByText(ru.cdAllAssigned)).toBeNull();
    expect(screen.queryByText("Ivanov")).toBeNull();
  });

  it("holes 0 — строки «Не закрыто туров» нет; holes 2 — ссылка на view=tours", () => {
    const first = show({ holes: 0 });
    expect(screen.queryByText(new RegExp(ru.cdHolesLink.replace(" · {n}", "")))).toBeNull();
    first.unmount();

    show({ holes: 2 });
    const link = screen.getByRole("link", { name: new RegExp(interpolate(ru.cdHolesLink, { n: 2 })) });
    expect(link.getAttribute("href")).toContain("view=tours");
    // Неделя и день в адресе — иначе «Туры» откроют текущую неделю, а не ту, где дыры.
    expect(link.getAttribute("href")).toContain(`week=${MON}`);
    expect(link.getAttribute("href")).toContain(`date=${THU}`);
  });

  it("отсутствующие свёрнуты: имени нет в видимом тексте до раскрытия", () => {
    show({
      days: [
        unassigned("Ivanov"),
        row("Meyer", { kind: "absent", absence: { reason: "vacation", starts_on: MON, ends_on: FRI } }),
      ],
    });
    const toggle = screen.getByRole("button", { name: new RegExp(`${ru.cdAbsent} · 1`) });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("Meyer")).toBeNull();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Meyer")).toBeInTheDocument();
    expect(screen.getByText(new RegExp(ru.tpAbsVacation))).toBeInTheDocument();
    // Сразу на этого человека: отпуск убирают в «Отпусках», искать его в общем списке незачем.
    expect(screen.getByRole("link", { name: new RegExp(ru.scheduling) })).toHaveAttribute("href", "/scheduling?emp=meyer");
  });

  it("отсутствует и есть запись дня — в раскрытой строке «был назначен … · убрать»", async () => {
    show({
      days: [
        row("Meyer", { kind: "absent", absence: { reason: "vacation", starts_on: MON, ends_on: FRI } }, {
          shadowed: true,
          entry: { kind: "other_place", tour_id: null, place_org_id: null, label: "Depot Köln", note: "" },
        }),
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: new RegExp(ru.cdAbsent) }));
    expect(screen.getByText(interpolate(ru.cdWasSet, { what: "Depot Köln" }))).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: ru.tpRemove }));
    await waitFor(() => expect(removeCourierDays).toHaveBeenCalledWith({ employeeId: "meyer", dates: [THU] }));
  });

  it("shadowed — видна строка cdStillSet с кнопкой убрать", async () => {
    show({
      days: [
        row("Kaya", { kind: "drives", tours: [{ tour_id: "t7", tour_number: "07" }] }, {
          shadowed: true,
          entry: { kind: "other_place", tour_id: null, place_org_id: null, label: "Depot Köln", note: "" },
        }),
      ],
    });
    expect(screen.getByText(interpolate(ru.cdDrives, { n: "07" }))).toBeInTheDocument();
    expect(screen.getByText(ru.cdFromTours)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(interpolate(ru.cdStillSet, { what: "Depot Köln" })))).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: ru.tpRemove }));
    await waitFor(() => expect(removeCourierDays).toHaveBeenCalledWith({ employeeId: "kaya", dates: [THU] }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it("отказ при «убрать» из списка виден на экране, а не проглочен", async () => {
    removeCourierDays.mockRejectedValueOnce(new ActionError("errNoRightsHere"));
    show({
      days: [
        row("Kaya", { kind: "drives", tours: [{ tour_id: "t7", tour_number: "07" }] }, {
          shadowed: true,
          entry: { kind: "frei", tour_id: null, place_org_id: null, label: "", note: "" },
        }),
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: ru.tpRemove }));
    expect(await screen.findByText(ru.errNoRightsHere)).toBeInTheDocument();
  });

  it("помогает на туре без водителя — предупреждение с номером тура", () => {
    show({ days: [row("Rusu", { kind: "tour_help", tour_id: "t9", tour_number: "09", no_driver: true })] });
    expect(screen.getByText(interpolate(ru.cdHelps, { n: "09" }))).toBeInTheDocument();
    expect(screen.getByText(new RegExp(interpolate(ru.cdTourNoDriver, { n: "09" })))).toBeInTheDocument();
  });

  it("два тура в день — «тур 07 + 09»; едет с водителем — с именем и туром", () => {
    show({
      days: [
        row("Kaya", { kind: "drives", tours: [{ tour_id: "t7", tour_number: "07" }, { tour_id: "t9", tour_number: "09" }] }),
        row("Stan", { kind: "rides_with", driver_name: "Kaya", tours: [{ tour_id: "t7", tour_number: "07" }] }),
      ],
    });
    expect(screen.getByText(interpolate(ru.cdDrives, { n: "07 + 09" }))).toBeInTheDocument();
    expect(screen.getByText(interpolate(ru.cdRidesWith, { name: "Kaya", n: "07" }))).toBeInTheDocument();
  });

  it("едет с водителем, у которого в этот день тура нет, — «едет с Kaya», без «тур —»", () => {
    show({ days: [row("Stan", { kind: "rides_with", driver_name: "Kaya", tours: [] })] });
    expect(screen.getByText(interpolate(ru.tpInternWith, { name: "Kaya" }))).toBeInTheDocument();
    expect(screen.queryByText(/—/)).toBeNull();
  });

  it("заметка: под именем её первая строка и значок ✎", () => {
    show({ days: [row("Popescu", { kind: "own_depot" }, { note: "bis 14 Uhr\nzweite Zeile" })] });
    expect(screen.getByText("bis 14 Uhr")).toBeInTheDocument();
    expect(screen.queryByText(/zweite Zeile/)).toBeNull();
    expect(screen.getByText("✎")).toBeInTheDocument();
  });

  it("«Больше не FLEX» — отдельный блок с кнопкой «убрать»", async () => {
    show({
      days: [
        unassigned("Ivanov"),
        row("Braun", { kind: "frei" }, { is_flex: false, entry: { kind: "frei", tour_id: null, place_org_id: null, label: "", note: "" } }),
      ],
    });
    const block = screen.getByText(`${ru.cdExFlex} · 1`).closest("section") as HTMLElement;
    expect(within(block).getByText("Braun")).toBeInTheDocument();
    fireEvent.click(within(block).getByRole("button", { name: ru.tpRemove }));
    await waitFor(() => expect(removeCourierDays).toHaveBeenCalledWith({ employeeId: "braun", dates: [THU] }));
    // Блока нет, пока снимать нечего.
    cleanup();
    show({ days: [unassigned("Ivanov")] });
    expect(screen.queryByText(new RegExp(ru.cdExFlex))).toBeNull();
  });

  it("человек уже ушёл, а запись дня осталась — строка в «Больше не FLEX» с «уволен» и «убрать»", async () => {
    show({
      days: [
        unassigned("Ivanov"),
        // FLEX с него не снимали: в блок он попал, потому что в этот день в фирме уже не работает.
        row("Weber", { kind: "outside" }, { entry: place("Depot Köln", "krank bis Fr"), note: "krank bis Fr" }),
        // Ушедший без записи не показывается нигде.
        row("Lang", { kind: "outside" }),
      ],
    });
    const block = screen.getByText(`${ru.cdExFlex} · 1`).closest("section") as HTMLElement;
    expect(within(block).getByText("Weber")).toBeInTheDocument();
    expect(within(block).getByText(ru.tpGone)).toBeInTheDocument();
    expect(within(block).getByText(interpolate(ru.cdWasSet, { what: "Depot Köln" }))).toBeInTheDocument();
    expect(screen.queryByText("Lang")).toBeNull();
    // Форма у такой строки не открывается — только «убрать».
    expect(screen.queryByRole("button", { name: /Weber/ })).toBeNull();
    fireEvent.click(within(block).getByRole("button", { name: ru.tpRemove }));
    await waitFor(() => expect(removeCourierDays).toHaveBeenCalledWith({ employeeId: "weber", dates: [THU] }));
  });

  it("ушедший с записью «только заметка» — «уволен» и текст заметки, без «был назначен»", () => {
    show({
      days: [row("Weber", { kind: "outside" }, { entry: { kind: "note", tour_id: null, place_org_id: null, label: "", note: "krank bis Fr" }, note: "krank bis Fr" })],
    });
    const block = screen.getByText(`${ru.cdExFlex} · 1`).closest("section") as HTMLElement;
    expect(within(block).getByText(ru.tpGone)).toBeInTheDocument();
    expect(within(block).getByText("krank bis Fr")).toBeInTheDocument();
    expect(within(block).queryByText(new RegExp(ru.cdWasSet.replace("{what}", "")))).toBeNull();
    // В «никого нет» такой день не превращается: строка на экране есть.
    expect(screen.queryByText(ru.cdNobodyThisDay)).toBeNull();
  });

  it("шапка дня: стрелки на вчера и завтра по календарю, нерабочий день подписан", () => {
    const first = show({ date: SAT });
    expect(screen.getByText(ru.cdNonWorkday)).toBeInTheDocument();
    const links = screen.getAllByRole("link").map((a) => a.getAttribute("href"));
    expect(links).toContain(`/tourenplanung?view=day&date=${FRI}`);
    expect(links).toContain(`/tourenplanung?view=day&date=${SUN}`);
    first.unmount();

    show({ date: THU });
    expect(screen.queryByText(ru.cdNonWorkday)).toBeNull();
  });

  it("платформенный аккаунт: баннер о больничных; заметок, ✎ и поля заметки нет", () => {
    show({
      providerBlocked: true,
      // В режиме поддержки право записи у аккаунта есть — форма всё равно только для чтения:
      // без поля заметки сохранение стёрло бы заметку дня.
      canEdit: true,
      // Сервер заметку уже вычистил; экран не рисует её, даже если она дошла бы.
      days: [
        row("Popescu", { kind: "own_depot" }, { note: "krank bis Fr", entry: { kind: "own_depot", tour_id: null, place_org_id: "own", label: "Depot", note: "krank bis Fr" } }),
        ...removableRows(),
      ],
    });
    expect(screen.getByText(ru.sickProviderBlocked)).toBeInTheDocument();
    expect(screen.queryByText(/krank bis Fr/)).toBeNull();
    expect(screen.queryByText("✎")).toBeNull();
    // Строки, у которых правящий видит «убрать», на экране есть — а кнопки нет ни у одной.
    expectRemovableRowsShown();
    expect(screen.queryByRole("button", { name: ru.tpRemove })).toBeNull();
    const dialog = open("Popescu");
    expect(within(dialog).queryByText(/krank bis Fr/)).toBeNull();
    expect(within(dialog).queryByLabelText(ru.cdNote)).toBeNull();
    // Причина — своя: право модуля тут ни при чём.
    expect(within(dialog).getByText(ru.cdProviderReadOnly)).toBeInTheDocument();
    expect(within(dialog).queryByText(interpolate(ru.cdReadOnly, { module: ru.scheduling }))).toBeNull();
    expect(within(dialog).queryByRole("button", { name: ru.save })).toBeNull();
  });
});

describe("форма назначения", () => {
  it("canEdit false — в форме нет кнопки «Сохранить», есть причина", () => {
    show({
      canEdit: false,
      days: [...weekOf(unassigned("Ivanov")), ...weekOf(row("Popescu", { kind: "own_depot" }, { note: "bis 14 Uhr" })), ...removableRows()],
    });
    // Кнопка «Назначить» не обещает того, чего право не даст.
    expect(screen.queryByText(ru.cdAssignBtn)).toBeNull();
    // И «убрать» в списке: строки с записью на экране есть, кнопки нет ни у одной.
    expectRemovableRowsShown();
    expect(screen.queryByRole("button", { name: ru.tpRemove })).toBeNull();
    const dialog = open("Popescu");
    expect(within(dialog).queryByRole("button", { name: ru.save })).toBeNull();
    expect(within(dialog).queryByRole("button", { name: ru.tpRemove })).toBeNull();
    expect(within(dialog).queryByRole("radio")).toBeNull();
    expect(within(dialog).getByText(interpolate(ru.cdReadOnly, { module: ru.scheduling }))).toBeInTheDocument();
    // Что стоит и заметка видны и без права.
    expect(within(dialog).getByText(ru.cdOwnDepot)).toBeInTheDocument();
    expect(within(dialog).getByText("bis 14 Uhr")).toBeInTheDocument();
  });

  it("с правом на тех же строках «убрать» есть у каждой из трёх", () => {
    show({ days: removableRows() });
    expectRemovableRowsShown();
    expect(screen.getAllByRole("button", { name: ru.tpRemove })).toHaveLength(3);
  });

  it("запись закрыта подпиской — лист говорит об этом сам, а про право модуля молчит", () => {
    show({ canEdit: false, subscriptionReadOnly: true, days: weekOf(unassigned("Ivanov")) });
    const dialog = open("Ivanov");
    expect(within(dialog).queryByRole("button", { name: ru.save })).toBeNull();
    expect(within(dialog).queryByText(interpolate(ru.cdReadOnly, { module: ru.scheduling }))).toBeNull();
    // Курьер без записи: без этой строки в листе были бы только заголовок и крестик.
    expect(within(dialog).getByText(ru.billingReadOnlyBanner)).toBeInTheDocument();
  });

  it("tours пуст — пункта cdKindHelp нет, есть cdNoToursHint", () => {
    show({ tours: [], days: weekOf(unassigned("Ivanov")) });
    const dialog = open("Ivanov");
    expect(within(dialog).queryByRole("radio", { name: ru.cdKindHelp })).toBeNull();
    expect(within(dialog).getByText(ru.cdNoToursHint)).toBeInTheDocument();
    expect(within(dialog).getByRole("radio", { name: ru.cdOwnDepot })).toBeInTheDocument();
  });

  it("тур без водителя в выбранный день отключён", () => {
    const tours: CourierDayProps["tours"] = [TOURS[0], { ...TOURS[1], driversByDate: { ...everyDay(["Stan"]), [THU]: [] } }];
    show({ tours, days: weekOf(unassigned("Ivanov")) });
    const dialog = open("Ivanov");
    pick(dialog, ru.cdKindHelp);
    const select = within(dialog).getByLabelText(ru.tpPickTour);
    expect(within(select).getByRole("option", { name: /^07/ })).not.toBeDisabled();
    // Рядом с туром — кто его ведёт в выбранный день.
    expect(within(select).getByRole("option", { name: /^07/ })).toHaveTextContent("Kaya");
    expect(within(select).getByRole("option", { name: /^09/ })).toBeDisabled();
    // Причина — в самой строке списка (11.10: отдельной подсказки больше нет).
    expect(within(select).getByRole("option", { name: /^09/ })).toHaveTextContent(ru.cdTourNoDriverMark);
  });

  it("тур без водителя в ЛЮБОЙ из выбранных дней отключён; выбранный раньше тур не сохраняется", () => {
    const tours: CourierDayProps["tours"] = [{ ...TOURS[0], driversByDate: { ...everyDay(["Kaya"]), [FRI]: [] } }];
    show({ tours, days: weekOf(unassigned("Ivanov")) });
    const dialog = open("Ivanov");
    pick(dialog, ru.cdKindHelp);
    const select = within(dialog).getByLabelText(ru.tpPickTour) as HTMLSelectElement;
    fireEvent.change(select, { target: { value: "t7" } });
    expect(saveBtn(dialog)).not.toBeDisabled();
    fireEvent.click(chip(dialog, FRI));
    expect(within(select).getByRole("option", { name: /^07/ })).toBeDisabled();
    expect(saveBtn(dialog)).toBeDisabled();
  });

  it("прошедший день — Urlaub и unbezahlt отключены, Frei доступен", () => {
    show({ today: FRI, days: weekOf(unassigned("Ivanov")) });
    const dialog = open("Ivanov");
    pick(dialog, ru.cdFreeDay);
    expect(within(dialog).getByRole("radio", { name: VACATION })).toBeDisabled();
    expect(within(dialog).getByRole("radio", { name: UNPAID })).toBeDisabled();
    expect(within(dialog).getByRole("radio", { name: ru.cdFrei })).not.toBeDisabled();
    expect(within(dialog).getByText(ru.cdLeavePast)).toBeInTheDocument();
    expect(within(dialog).getByRole("link", { name: new RegExp(ru.scheduling) })).toHaveAttribute("href", "/scheduling?emp=ivanov");
  });

  it("пункты свободного дня — с заглавной буквы: «Отпуск», «За свой счёт», «Frei»", () => {
    show({ days: weekOf(unassigned("Ivanov")) });
    const dialog = open("Ivanov");
    pick(dialog, ru.cdFreeDay);
    const group = within(dialog).getByRole("radiogroup", { name: ru.cdFreeDay });
    expect(within(group).getAllByRole("radio").map((r) => r.textContent)).toEqual(["Отпуск", "За свой счёт", "Frei"]);
  });

  it("сегодня и вперёд — Urlaub и unbezahlt доступны, подсказки про прошедший день нет", () => {
    show({ days: weekOf(unassigned("Ivanov")) });
    const dialog = open("Ivanov");
    pick(dialog, ru.cdFreeDay);
    expect(within(dialog).getByRole("radio", { name: VACATION })).not.toBeDisabled();
    expect(within(dialog).getByRole("radio", { name: UNPAID })).not.toBeDisabled();
    expect(within(dialog).queryByText(ru.cdLeavePast)).toBeNull();
  });

  it("locations пуст — списка локаций нет, поле названия есть", () => {
    show({ locations: [], days: weekOf(unassigned("Ivanov")) });
    const dialog = open("Ivanov");
    pick(dialog, ru.cdOtherPlace);
    expect(within(dialog).queryByLabelText(ru.cdOtherPlace, { selector: "select" })).toBeNull();
    expect(within(dialog).getByPlaceholderText(ru.cdPlaceName)).toBeInTheDocument();
  });

  it("локации есть — список; головная без названия подписана «основная»; своё название — пунктом списка", () => {
    show({ locations: [{ id: "head", name: "" }, { id: "loc2", name: "Depot Nord" }], days: weekOf(unassigned("Ivanov")) });
    const dialog = open("Ivanov");
    pick(dialog, ru.cdOtherPlace);
    const select = within(dialog).getByLabelText(ru.cdOtherPlace, { selector: "select" });
    expect(within(select).getByRole("option", { name: ru.depotHead })).toBeInTheDocument();
    expect(within(select).getByRole("option", { name: "Depot Nord" })).toBeInTheDocument();
    // Пока локация не выбрана — поле своего названия на месте; выбрана — его нет.
    expect(within(dialog).getByPlaceholderText(ru.cdPlaceName)).toBeInTheDocument();
    fireEvent.change(select, { target: { value: "loc2" } });
    expect(within(dialog).queryByPlaceholderText(ru.cdPlaceName)).toBeNull();
  });

  it("дни: отсутствие, «не работает в фирме» и день тура для назначения закрыты", () => {
    show({
      days: weekOf(unassigned("Ivanov"), {
        [TUE]: { state: { kind: "absent", absence: { reason: "vacation", starts_on: TUE, ends_on: TUE } } },
        [WED]: { state: { kind: "drives", tours: [{ tour_id: "t7", tour_number: "07" }] } },
        [SAT]: { state: { kind: "rides_with", driver_name: "Kaya", tours: [] } },
        [SUN]: { state: { kind: "outside" } },
      }),
    });
    const dialog = open("Ivanov");
    expect(chip(dialog, THU)).toHaveAttribute("aria-pressed", "true");
    for (const d of [TUE, WED, SAT, SUN]) expect(chip(dialog, d)).toBeDisabled();
    expect(chip(dialog, MON)).not.toBeDisabled();
    expect(chip(dialog, FRI)).not.toBeDisabled();
  });

  describe("сохранение на несколько дней показывает, что заменит", () => {
    const depot: CourierDayRow["entry"] = { kind: "own_depot", tour_id: null, place_org_id: "org", label: "Köln", note: "" };
    // Четверг пуст (с него открыта форма); в среду «депо Köln», в пятницу — одна заметка.
    const days = () =>
      weekOf(unassigned("Ivanov"), {
        [WED]: { state: { kind: "other_place", label: "депо Köln", custom: true }, entry: place("депо Köln") },
        [FRI]: { note: "позвонить", entry: { kind: "note", tour_id: null, place_org_id: null, label: "", note: "позвонить" } },
      });
    const lines = (dialog: HTMLElement) => within(dialog).queryByTestId("cd-replaces");

    it("чип дня, где уже есть запись, помечен точкой и словами для чтения с экрана; пустой — нет", () => {
      show({ days: days() });
      const dialog = open("Ivanov");
      for (const d of [WED, FRI]) {
        expect(chip(dialog, d).querySelector("[data-entry-dot]")).not.toBeNull();
        expect(chip(dialog, d)).toHaveAccessibleName(new RegExp(ru.cdChipHasEntry));
      }
      for (const d of [MON, TUE, THU]) {
        expect(chip(dialog, d).querySelector("[data-entry-dot]")).toBeNull();
        expect(chip(dialog, d)).not.toHaveAccessibleName(new RegExp(ru.cdChipHasEntry));
      }
    });

    it("выбран вид и день с назначением — строка «Ср …: уже стоит депо Köln — сохранение заменит» над «Сохранить»", () => {
      show({ days: days() });
      const dialog = open("Ivanov");
      fireEvent.click(chip(dialog, WED));
      // Вид ещё не выбран — сохранится одна заметка, а она назначения не заменяет: строки нет.
      expect(lines(dialog)).toBeNull();
      pick(dialog, ru.cdOwnDepot);
      const list = lines(dialog)!;
      expect(within(list).getAllByRole("listitem")).toHaveLength(1);
      expect(list).toHaveTextContent(interpolate(ru.cdReplacesDay, { day: "ср 14.10", what: "депо Köln" }));
      // Строка стоит выше кнопки «Сохранить».
      expect(list.compareDocumentPosition(saveBtn(dialog)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      // Сняли день — строки нет.
      fireEvent.click(chip(dialog, WED));
      expect(lines(dialog)).toBeNull();
    });

    it("по строке на каждый такой день; заметка-одиночка тоже названа — её текст сохранение заменит", () => {
      show({ days: days() });
      const dialog = open("Ivanov");
      fireEvent.click(chip(dialog, WED));
      fireEvent.click(chip(dialog, FRI));
      pick(dialog, ru.cdFreeDay);
      // Вид свободного дня ещё не выбран.
      expect(lines(dialog)).toBeNull();
      pick(dialog, capFirst(ru.cdFrei, "ru"));
      expect(within(lines(dialog)!).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
        interpolate(ru.cdReplacesDay, { day: "ср 14.10", what: "депо Köln" }),
        interpolate(ru.cdReplacesDay, { day: "пт 16.10", what: ru.cdNote }),
      ]);
    });

    it("день, с которого форму открыли, в строки не идёт; отпуск назначений не заменяет — строк нет", () => {
      const popescu = row("Popescu", { kind: "own_depot" }, { entry: depot });
      show({ days: weekOf(popescu, { [FRI]: { state: { kind: "own_depot" }, entry: depot } }) });
      const dialog = open("Popescu");
      pick(dialog, ru.cdOtherPlace);
      expect(lines(dialog)).toBeNull();
      fireEvent.click(chip(dialog, FRI));
      expect(lines(dialog)).toHaveTextContent(interpolate(ru.cdReplacesDay, { day: "пт 16.10", what: ru.cdOwnDepot }));
      pick(dialog, ru.cdFreeDay);
      pick(dialog, VACATION);
      expect(lines(dialog)).toBeNull();
    });
  });

  describe("«Помогает на туре» в день, которого нет во вкладке «Туры»", () => {
    // В субботу (пятидневка) туры никто не ведёт: Stammfahrer «ведёт» только в рабочий день.
    const tours: CourierDayProps["tours"] = TOURS.map((x) => ({ ...x, driversByDate: { ...x.driversByDate, [SAT]: [], [SUN]: [] } }));

    it("выбрана суббота — вместо «поставь его в „Турах“» сказано, как записать такой день", () => {
      show({ tours, date: SAT, days: weekOf(row("Ivanov", { kind: "unassigned" }, { date: SAT })) });
      const dialog = open("Ivanov");
      pick(dialog, ru.cdKindHelp);
      expect(within(dialog).getByText(ru.cdTourOffDay)).toBeInTheDocument();
      for (const o of within(within(dialog).getByLabelText(ru.tpPickTour)).getAllByRole("option").slice(1)) expect(o).toBeDisabled();
    });

    it("будний день с туром без водителя — причина в строке списка; добавили воскресенье — подсказка про день", () => {
      const holey: CourierDayProps["tours"] = [tours[0], { ...tours[1], driversByDate: { ...tours[1].driversByDate, [THU]: [] } }];
      show({ tours: holey, days: weekOf(unassigned("Ivanov")) });
      const dialog = open("Ivanov");
      pick(dialog, ru.cdKindHelp);
      expect(within(within(dialog).getByLabelText(ru.tpPickTour)).getAllByRole("option").some((o) => o.textContent?.includes(ru.cdTourNoDriverMark))).toBe(true);
      expect(within(dialog).queryByText(ru.cdTourOffDay)).toBeNull();
      fireEvent.click(chip(dialog, SUN));
      expect(within(dialog).getByText(ru.cdTourOffDay)).toBeInTheDocument();
    });

    it("шестидневка: суббота — колонка «Туров», подсказки про день нет", () => {
      const holey: CourierDayProps["tours"] = [{ ...TOURS[0], driversByDate: { ...everyDay(["Kaya"]), [SAT]: [] } }];
      show({ tours: holey, date: SAT, workdays: WEEK.slice(0, 6), offTourDates: [SUN], days: weekOf(row("Ivanov", { kind: "unassigned" }, { date: SAT })) });
      const dialog = open("Ivanov");
      pick(dialog, ru.cdKindHelp);
      expect(within(within(dialog).getByLabelText(ru.tpPickTour)).getAllByRole("option").some((o) => o.textContent?.includes(ru.cdTourNoDriverMark))).toBe(true);
      expect(within(dialog).queryByText(ru.cdTourOffDay)).toBeNull();
    });
  });

  it("несколько дней одним сохранением: своё депо с заметкой", async () => {
    show({ days: weekOf(unassigned("Ivanov")) });
    const dialog = open("Ivanov");
    fireEvent.click(chip(dialog, FRI));
    fireEvent.click(chip(dialog, MON));
    pick(dialog, ru.cdOwnDepot);
    fireEvent.change(within(dialog).getByLabelText(ru.cdNote), { target: { value: " ab 10 Uhr " } });
    expect(within(dialog).getByText(ru.cdNoteHint)).toBeInTheDocument();
    fireEvent.click(saveBtn(dialog));
    await waitFor(() =>
      expect(setCourierDays).toHaveBeenCalledWith({ employeeId: "ivanov", dates: [MON, THU, FRI], kind: "own_depot", note: "ab 10 Uhr" }),
    );
    // Лист закрылся, экран перечитан.
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(refresh).toHaveBeenCalled();
  });

  it("помогает на туре — в действие уходит id тура", async () => {
    show({ days: weekOf(unassigned("Ivanov")) });
    const dialog = open("Ivanov");
    pick(dialog, ru.cdKindHelp);
    // Тур ещё не выбран — сохранять нечего.
    expect(saveBtn(dialog)).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText(ru.tpPickTour), { target: { value: "t9" } });
    fireEvent.click(saveBtn(dialog));
    await waitFor(() => expect(setCourierDays).toHaveBeenCalledWith({ employeeId: "ivanov", dates: [THU], kind: "tour_help", tourId: "t9", note: "" }));
  });

  it("другое место: локация из списка уходит идентификатором, своё название — текстом", async () => {
    show({ days: weekOf(unassigned("Ivanov")) });
    let dialog = open("Ivanov");
    pick(dialog, ru.cdOtherPlace);
    fireEvent.change(within(dialog).getByLabelText(ru.cdOtherPlace, { selector: "select" }), { target: { value: "loc2" } });
    fireEvent.click(saveBtn(dialog));
    await waitFor(() => expect(setCourierDays).toHaveBeenCalledWith({ employeeId: "ivanov", dates: [THU], kind: "other_place", placeOrgId: "loc2", note: "" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    dialog = open("Ivanov");
    pick(dialog, ru.cdOtherPlace);
    const name = within(dialog).getByPlaceholderText(ru.cdPlaceName);
    // Подсказки — из прежних названий локации.
    expect(document.getElementById(name.getAttribute("list") ?? "")?.querySelector('option[value="Depot Köln"]')).not.toBeNull();
    fireEvent.change(name, { target: { value: " Depot Köln " } });
    fireEvent.click(saveBtn(dialog));
    await waitFor(() => expect(setCourierDays).toHaveBeenLastCalledWith({ employeeId: "ivanov", dates: [THU], kind: "other_place", placeLabel: "Depot Köln", note: "" }));
  });

  it("под полем своего названия — подсказка: название уйдёт в месячный лист; у локации из списка её нет", () => {
    show({ days: weekOf(unassigned("Ivanov")) });
    const dialog = open("Ivanov");
    expect(within(dialog).queryByText(ru.cdPlaceHint)).toBeNull();
    pick(dialog, ru.cdOtherPlace);
    expect(within(dialog).getByText(ru.cdPlaceHint)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(ru.cdOtherPlace, { selector: "select" }), { target: { value: "loc2" } });
    expect(within(dialog).queryByText(ru.cdPlaceHint)).toBeNull();
  });

  it("другое место без названия — ошибка в форме, действие не зовётся", () => {
    show({ locations: [], days: weekOf(unassigned("Ivanov")) });
    const dialog = open("Ivanov");
    pick(dialog, ru.cdOtherPlace);
    fireEvent.click(saveBtn(dialog));
    expect(within(dialog).getByText(ru.errPlaceEmpty)).toBeInTheDocument();
    expect(setCourierDays).not.toHaveBeenCalled();
  });

  it("Frei — запись дня курьера, на прошедший день тоже", async () => {
    show({ today: FRI, days: weekOf(unassigned("Ivanov")) });
    const dialog = open("Ivanov");
    pick(dialog, ru.cdFreeDay);
    // Вид свободного дня не выбран — сохранять нечего: Urlaub пишет в «Отпуска», по умолчанию его не ставим.
    expect(saveBtn(dialog)).toBeDisabled();
    pick(dialog, ru.cdFrei);
    fireEvent.click(saveBtn(dialog));
    await waitFor(() => expect(setCourierDays).toHaveBeenCalledWith({ employeeId: "ivanov", dates: [THU], kind: "frei", note: "" }));
    expect(setCourierLeave).not.toHaveBeenCalled();
  });

  it("только заметка, без назначения — запись «только заметка»", async () => {
    show({ days: weekOf(unassigned("Ivanov")) });
    const dialog = open("Ivanov");
    expect(saveBtn(dialog)).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText(ru.cdNote), { target: { value: "ruft morgens an" } });
    fireEvent.click(saveBtn(dialog));
    await waitFor(() => expect(setCourierDays).toHaveBeenCalledWith({ employeeId: "ivanov", dates: [THU], kind: "note", note: "ruft morgens an" }));
  });

  it("правка поверх: форма открывается с тем, что стоит; «убрать» снимает выбранные дни", async () => {
    const popescu = row("Popescu", { kind: "other_place", label: "Depot Köln", custom: true }, {
      note: "bis 14 Uhr",
      entry: { kind: "other_place", tour_id: null, place_org_id: null, label: "Depot Köln", note: "bis 14 Uhr" },
    });
    show({ days: weekOf(popescu) });
    const dialog = open("Popescu");
    expect(within(dialog).getByRole("radio", { name: ru.cdOtherPlace })).toHaveAttribute("aria-checked", "true");
    expect(within(dialog).getByPlaceholderText(ru.cdPlaceName)).toHaveValue("Depot Köln");
    expect(within(dialog).getByLabelText(ru.cdNote)).toHaveValue("bis 14 Uhr");
    fireEvent.click(within(dialog).getByRole("button", { name: ru.tpRemove }));
    await waitFor(() => expect(removeCourierDays).toHaveBeenCalledWith({ employeeId: "popescu", dates: [THU] }));
  });

  it("помогал на туре, который убрали в архив: пункт не выбран, строка с номером тура объясняет, «убрать» на месте", () => {
    const rusu = row("Rusu", { kind: "tour_help", tour_id: "t-old", tour_number: "6405", no_driver: false }, {
      entry: { kind: "tour_help", tour_id: "t-old", place_org_id: null, label: "6405", note: "" },
    });
    show({ days: weekOf(rusu) });
    const dialog = open("Rusu");
    expect(within(dialog).getByText(`${interpolate(ru.cdTourArchived, { n: "6405" })} ${ru.cdTourArchivedNote}`)).toBeInTheDocument();
    // Раньше: «Помогает на туре» выбран, список пуст, «Сохранить» закрыта — и ни слова почему.
    expect(within(dialog).getByRole("radio", { name: ru.cdKindHelp })).toHaveAttribute("aria-checked", "false");
    expect(within(dialog).queryByLabelText(ru.tpPickTour)).toBeNull();
    expect(within(dialog).getByRole("button", { name: ru.tpRemove })).toBeInTheDocument();
    // Другой тур выбирается как обычно.
    pick(dialog, ru.cdKindHelp);
    fireEvent.change(within(dialog).getByLabelText(ru.tpPickTour), { target: { value: "t9" } });
    expect(saveBtn(dialog)).not.toBeDisabled();
  });

  it("тур записи в архиве, пункт не выбран: «Сохранить» правит одну заметку — запись на туре остаётся за сервером", async () => {
    const rusu = row("Rusu", { kind: "tour_help", tour_id: "t-old", tour_number: "6405", no_driver: false }, {
      entry: { kind: "tour_help", tour_id: "t-old", place_org_id: null, label: "6405", note: "" },
    });
    show({ days: weekOf(rusu) });
    const dialog = open("Rusu");
    // Заметки не было и не вписано — сохранять нечего.
    expect(saveBtn(dialog)).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText(ru.cdNote), { target: { value: "Paket lag im Büro" } });
    expect(saveBtn(dialog)).not.toBeDisabled();
    fireEvent.click(saveBtn(dialog));
    await waitFor(() => expect(setCourierDays).toHaveBeenCalledWith({ employeeId: "rusu", dates: [THU], kind: "note", note: "Paket lag im Büro" }));
  });

  it("тур записи в архиве: стереть заметку можно тем же «Сохранить», не снимая запись", async () => {
    const rusu = row("Rusu", { kind: "tour_help", tour_id: "t-old", tour_number: "6405", no_driver: false }, {
      note: "alt",
      entry: { kind: "tour_help", tour_id: "t-old", place_org_id: null, label: "6405", note: "alt" },
    });
    show({ days: weekOf(rusu) });
    const dialog = open("Rusu");
    fireEvent.change(within(dialog).getByLabelText(ru.cdNote), { target: { value: "" } });
    expect(saveBtn(dialog)).not.toBeDisabled();
    fireEvent.click(saveBtn(dialog));
    await waitFor(() => expect(setCourierDays).toHaveBeenCalledWith({ employeeId: "rusu", dates: [THU], kind: "note", note: "" }));
  });

  it("тур на месте — «Помогает на туре» выбран, строки про архив нет", () => {
    const rusu = row("Rusu", { kind: "tour_help", tour_id: "t9", tour_number: "09", no_driver: false }, {
      entry: { kind: "tour_help", tour_id: "t9", place_org_id: null, label: "09", note: "" },
    });
    show({ days: weekOf(rusu) });
    const dialog = open("Rusu");
    expect(within(dialog).getByRole("radio", { name: ru.cdKindHelp })).toHaveAttribute("aria-checked", "true");
    expect(within(dialog).getByLabelText(ru.tpPickTour)).toHaveValue("t9");
    expect(within(dialog).queryByText(/в архиве/)).toBeNull();
  });

  it("у дня без записи кнопки «убрать» в форме нет", () => {
    show({ days: weekOf(unassigned("Ivanov")) });
    const dialog = open("Ivanov");
    expect(within(dialog).queryByRole("button", { name: ru.tpRemove })).toBeNull();
  });

  it("ведёт тур — в форме только заметка и ссылка «Открыть в „Турах“»", async () => {
    const kaya = row("Kaya", { kind: "drives", tours: [{ tour_id: "t7", tour_number: "07" }] });
    show({ days: weekOf(kaya) });
    const dialog = open("Kaya");
    expect(within(dialog).queryByRole("radio")).toBeNull();
    const link = within(dialog).getByRole("link", { name: new RegExp(ru.cdOpenInTours) });
    expect(link.getAttribute("href")).toContain("view=tours");
    expect(link.getAttribute("href")).toContain(`date=${THU}`);
    // Другие дни из этой формы не назначаются.
    expect(chip(dialog, FRI)).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText(ru.cdNote), { target: { value: "Schlüssel im Büro" } });
    fireEvent.click(saveBtn(dialog));
    await waitFor(() => expect(setCourierDays).toHaveBeenCalledWith({ employeeId: "kaya", dates: [THU], kind: "note", note: "Schlüssel im Büro" }));
  });

  it("пока действие идёт, лист не закрыть ни фоном, ни крестиком — отказ потом виден в нём", async () => {
    let fail: (e: Error) => void = () => {};
    setCourierDays.mockImplementationOnce(() => new Promise<void>((_, reject) => { fail = reject; }));
    show({ days: weekOf(unassigned("Ivanov")) });
    const dialog = open("Ivanov");
    pick(dialog, ru.cdOwnDepot);
    fireEvent.click(saveBtn(dialog));
    await waitFor(() => expect(saveBtn(dialog)).toBeDisabled());
    // Нажатие мимо листа на медленной связи — обычный жест.
    fireEvent.click(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: ru.cancel }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();

    fail(new ActionError("errNotWorkingThen"));
    expect(await within(dialog).findByText(ru.errNotWorkingThen)).toBeInTheDocument();
    // Действие закончилось (кнопка снова живая) — лист снова закрывается.
    await waitFor(() => expect(saveBtn(dialog)).not.toBeDisabled());
    fireEvent.click(dialog);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("ошибка действия показана в листе, лист остаётся открытым", async () => {
    setCourierDays.mockRejectedValueOnce(new ActionError("errNotWorkingThen"));
    show({ days: weekOf(unassigned("Ivanov")) });
    const dialog = open("Ivanov");
    pick(dialog, ru.cdOwnDepot);
    fireEvent.click(saveBtn(dialog));
    expect(await within(dialog).findByText(ru.errNotWorkingThen)).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(refresh).not.toHaveBeenCalled();
  });
});

describe("отпуск из формы", () => {
  it("Urlaub — setCourierLeave; плашка «✓ … · Отменить» возвращает ровно то, что вернуло действие", async () => {
    show({ days: weekOf(unassigned("Ivanov")), vacationLeft: { ivanov: 12 } });
    const dialog = open("Ivanov");
    fireEvent.click(chip(dialog, FRI));
    pick(dialog, ru.cdFreeDay);
    pick(dialog, VACATION);
    fireEvent.change(within(dialog).getByLabelText(ru.cdNote), { target: { value: "Umzug" } });
    fireEvent.click(saveBtn(dialog));
    await waitFor(() => expect(setCourierLeave).toHaveBeenCalledWith({ employeeId: "ivanov", dates: [THU, FRI], leaveType: "vacation", note: "Umzug" }));
    expect(setCourierDays).not.toHaveBeenCalled();

    const notice = await screen.findByRole("status");
    expect(notice).toHaveTextContent(interpolate(ru.cdLeaveDone, { name: "Ivanov", type: ru.tpAbsVacation, days: "15.10–16.10" }));
    // Крестик — «Закрыть», а не «Отмена»: рядом «Отменить» с обратным смыслом.
    expect(within(notice).getByRole("button", { name: ru.dlClose })).toBeInTheDocument();
    expect(within(notice).queryByRole("button", { name: ru.cancel })).toBeNull();
    fireEvent.click(within(notice).getByRole("button", { name: ru.tpPairUndo }));
    await waitFor(() => expect(undoCourierLeave).toHaveBeenCalledWith({ employeeId: "ivanov", ...LEAVE_RESULT }));
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });

  it("unbezahlt — тот же путь с видом unpaid", async () => {
    show({ days: weekOf(unassigned("Ivanov")) });
    const dialog = open("Ivanov");
    pick(dialog, ru.cdFreeDay);
    pick(dialog, UNPAID);
    fireEvent.click(saveBtn(dialog));
    await waitFor(() => expect(setCourierLeave).toHaveBeenCalledWith({ employeeId: "ivanov", dates: [THU], leaveType: "unpaid", note: "" }));
    expect(await screen.findByRole("status")).toHaveTextContent(interpolate(ru.cdLeaveDone, { name: "Ivanov", type: ru.tpAbsUnpaid, days: "15.10" }));
  });

  it("отмена не удалась — причина в плашке, а не тишина", async () => {
    undoCourierLeave.mockRejectedValueOnce(new ActionError("errRecordGone"));
    show({ days: weekOf(unassigned("Ivanov")) });
    const dialog = open("Ivanov");
    pick(dialog, ru.cdFreeDay);
    pick(dialog, VACATION);
    fireEvent.click(saveBtn(dialog));
    const notice = await screen.findByRole("status");
    fireEvent.click(within(notice).getByRole("button", { name: ru.tpPairUndo }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(ru.errRecordGone));
    // Отпуска уже нет — повторять нечем: кнопки нет, остаётся закрыть.
    expect(within(screen.getByRole("status")).queryByRole("button", { name: ru.tpPairUndo })).toBeNull();
  });

  it("отмена не прошла (нет сети, сбой записи) — кнопка «Отменить» остаётся, второе нажатие зовёт действие снова", async () => {
    undoCourierLeave.mockRejectedValueOnce(new ActionError("errSaveFailed"));
    show({ days: weekOf(unassigned("Ivanov")) });
    const dialog = open("Ivanov");
    pick(dialog, ru.cdFreeDay);
    pick(dialog, VACATION);
    fireEvent.click(saveBtn(dialog));
    const notice = await screen.findByRole("status");
    fireEvent.click(within(notice).getByRole("button", { name: ru.tpPairUndo }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(ru.errSaveFailed));
    // Отпуск стоит, данные для возврата — только в этой плашке: кнопка обязана остаться.
    const again = within(screen.getByRole("status")).getByRole("button", { name: ru.tpPairUndo });
    await waitFor(() => expect(again).not.toBeDisabled());
    fireEvent.click(again);
    await waitFor(() => expect(undoCourierLeave).toHaveBeenCalledTimes(2));
    expect(undoCourierLeave).toHaveBeenLastCalledWith({ employeeId: "ivanov", ...LEAVE_RESULT });
    // Вторая попытка прошла — плашка закрылась, прошлый отказ над ней не висит.
    await waitFor(() => expect(screen.queryByRole("status")).toBeNull());
  });

  it("журнал не принял отмену — отпуска уже нет, кнопки «Отменить» нет", async () => {
    undoCourierLeave.mockRejectedValueOnce(new ActionError("errLeaveUndoNotLogged"));
    show({ days: weekOf(unassigned("Ivanov")) });
    const dialog = open("Ivanov");
    pick(dialog, ru.cdFreeDay);
    pick(dialog, VACATION);
    fireEvent.click(saveBtn(dialog));
    fireEvent.click(within(await screen.findByRole("status")).getByRole("button", { name: ru.tpPairUndo }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(ru.errLeaveUndoNotLogged));
    expect(within(screen.getByRole("status")).queryByRole("button", { name: ru.tpPairUndo })).toBeNull();
  });

  it("остаток: число, ноль, «лимит не задан», следующий год; без ключа — ничего", () => {
    const balance = (vacationLeft: CourierDayProps["vacationLeft"], over: Partial<CourierDayProps> = {}) => {
      cleanup();
      show({ days: weekOf(unassigned("Ivanov")), vacationLeft, ...over });
      const dialog = open("Ivanov");
      pick(dialog, ru.cdFreeDay);
      return dialog;
    };
    expect(within(balance({ ivanov: 12.5 })).getByText(interpolate(ru.cdVacationLeft, { n: "12,5" }))).toBeInTheDocument();
    expect(within(balance({ ivanov: 0 })).getByText(ru.cdVacationZero)).toBeInTheDocument();
    expect(within(balance({ ivanov: -2 })).getByText(ru.cdVacationZero)).toBeInTheDocument();
    expect(within(balance({ ivanov: null })).getByText(ru.cdVacationNoLimit)).toBeInTheDocument();

    const none = balance({});
    for (const text of [ru.cdVacationZero, ru.cdVacationNoLimit, ru.cdVacationNextYear]) expect(within(none).queryByText(text)).toBeNull();

    // «Сегодня» — прошлый год относительно выбранного дня: число за этот год было бы не про тот отпуск.
    const next = balance({ ivanov: 12 }, { today: "2025-12-30" });
    expect(within(next).getByText(ru.cdVacationNextYear)).toBeInTheDocument();
    expect(within(next).queryByText(interpolate(ru.cdVacationLeft, { n: "12" }))).toBeNull();
  });
});

// Трекер активности пишет у кнопки data-track, иначе aria-label, иначе её текст до 40 знаков
// (`names.ts`). Текст строки курьера — имя и первая строка заметки, а журнал читает платформенный
// кабинет: у каждой кнопки экрана и формы поэтому своё постоянное имя.
describe("журнал активности: имена событий без курьеров, заметок и мест", () => {
  const SECRET = /Ivanov|Popescu|Kaya|Meyer|Braun|Weber|krank|Arzt|Köln|Bonn/;
  const NEUTRAL = /^courier-(day|form):[a-z-]+$/;
  const trackedButtons = () => {
    const buttons = [...document.body.querySelectorAll("button")];
    expect(buttons.length).toBeGreaterThan(0);
    return buttons.map((b) => ({ el: b, name: clickName(b) }));
  };

  it("строки дня, «Назначить», «убрать» и раскрытие «Отсутствуют»", () => {
    show({
      days: [
        row("Ivanov", { kind: "unassigned" }, { note: "krank bis Fr", entry: { kind: "note", tour_id: null, place_org_id: null, label: "", note: "krank bis Fr" } }),
        row("Popescu", { kind: "other_place", label: "Arzt", custom: true }, { note: "krank zu Hause", entry: place("Arzt", "krank zu Hause") }),
        row("Weber", { kind: "outside" }, { entry: place("Depot Köln") }),
        ...removableRows(),
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: new RegExp(ru.cdAbsent) }));
    const tracked = trackedButtons();
    for (const { name } of tracked) {
      expect(name).toMatch(NEUTRAL);
      expect(name).not.toMatch(SECRET);
    }
    expect(new Set(tracked.map((x) => x.name))).toEqual(
      new Set(["courier-day:assign", "courier-day:open", "courier-day:remove", "courier-day:absent-toggle"]),
    );
    // Нажимают обычно на имя или заметку внутри кнопки — имя события то же.
    expect(clickName(screen.getByText("Ivanov"))).toBe("courier-day:assign");
    expect(clickName(screen.getByText("krank zu Hause"))).toBe("courier-day:open");
  });

  it("форма: дни, все пункты выбора, «Сохранить», «убрать», крестик", () => {
    const popescu = row("Popescu", { kind: "other_place", label: "Arzt", custom: true }, { note: "krank zu Hause", entry: place("Arzt", "krank zu Hause") });
    show({ days: weekOf(popescu) });
    const dialog = open("Popescu");
    pick(dialog, ru.cdFreeDay);
    const inForm = [...dialog.querySelectorAll("button")].map((b) => clickName(b));
    expect(inForm.length).toBeGreaterThan(10);
    for (const name of inForm) {
      expect(name).toMatch(/^courier-form:[a-z-]+$/);
      expect(name).not.toMatch(SECRET);
    }
    expect(new Set(inForm)).toEqual(
      new Set([
        "courier-form:close", "courier-form:day", "courier-form:kind-help", "courier-form:kind-own-depot", "courier-form:kind-other-place",
        "courier-form:kind-free", "courier-form:free-vacation", "courier-form:free-unpaid", "courier-form:free-frei", "courier-form:save", "courier-form:remove",
      ]),
    );
  });

  it("плашка после отпуска: «Отменить» и «Закрыть»", async () => {
    show({ days: weekOf(unassigned("Ivanov")) });
    const dialog = open("Ivanov");
    pick(dialog, ru.cdFreeDay);
    pick(dialog, VACATION);
    fireEvent.click(saveBtn(dialog));
    const notice = await screen.findByRole("status");
    expect([...notice.querySelectorAll("button")].map((b) => clickName(b)).sort()).toEqual(["courier-day:leave-undo", "courier-day:notice-close"]);
  });
});

// Страницу целиком тест не рендерит; здесь — что она подаёт экрану то, на чём стоят его правила
// (образец — employee-card-wiring.test.ts).
describe("проводка страницы", () => {
  const page = readFileSync("src/app/(app)/tourenplanung/page.tsx", "utf8");

  it("ссылка «Сотрудники ›» в пустом «FLEX» — тому, кто и раздел откроет, и блок «Закреплённые туры» увидит", () => {
    expect(page).toContain("const canSetFlex = canOpenEmployees && canManageTours;");
    expect(page.match(/canSetFlex=\{canSetFlex\}/g)).toHaveLength(2);
    // То же право, что показывает блок в карточке сотрудника.
    const card = readFileSync("src/app/(app)/employees/[id]/page.tsx", "utf8");
    expect(card).toContain('const showToursBlock = canEditModule(session, "scheduling") || canEditModule(session, "hr");');
    expect(page).toContain('const canManageTours = canEditModule(session, "scheduling") || canEditModule(session, "hr");');
  });

  it("земля локации доходит и до «Дня»: строка «земля не задана» стоит там же, где на месячном листе", () => {
    expect(page.match(/hasState=\{state !== null\}/g)).toHaveLength(2);
    expect(page.match(/canOpenDepots=\{canOpenDepots\}/g)).toHaveLength(2);
  });

  it("один флаг платформенного аккаунта подан во все три места; что именно вычищается — courier-rows.test.ts", () => {
    expect(page).toContain("const platform = session.isPlatformAdmin;");
    expect(page).toContain("hideSick: platform");
    // Тот же флаг прячет и вписанные руками названия мест — подпись вместо них даёт страница.
    expect(page).toContain('courierDayRows(period.days, org.id, platform, t(locale, "cdPlaceHidden"))');
    expect(page).toContain('builtMonth && platform ? withoutNotes(builtMonth, t(locale, "cdPlaceHidden")) : builtMonth');
    expect(page).toContain("providerBlocked={platform}");
    // Баннер «Дня» — в самом экране, второй над ним не нужен.
    expect(page).toMatch(/platform && !monthMode && view !== "day"/);
  });

  it("подсказка «у N туров нет ответственного» в «Дне» не стоит: там от туров только «Не закрыто туров»", () => {
    expect(page).toMatch(/board\.no_owner_tours > 0 && view !== "sheet" && view !== "day"/);
  });

  it("локации фирмы, подсказки и остаток отпуска — только тому, кто правит; условие одно на «День» и на месячный лист", () => {
    expect(page).toContain('const formEdit = (view === "day" || monthMode) && canEdit && !platform;');
    expect(page).toMatch(/formEdit \? firmLocations\(/);
    expect(page).toMatch(/formEdit \? placeSuggestions\(/);
    expect(page).toMatch(/formPeriod && formEdit\s*\? formPeriod/);
    // Условие не размножено: право и платформенный аккаунт сверяются в одном месте.
    expect(page.match(/canEdit && !platform/g)).toHaveLength(1);
    expect(page.match(/session\.isPlatformAdmin/g)).toHaveLength(1);
  });

  it("месячный лист получает ту же форму, что «День»: одни строки с одной вычисткой, одна волна загрузки", () => {
    // Строки формы считаются один раз — второго пути мимо вычистки платформенного аккаунта нет.
    expect(page.match(/courierDayRows\(/g)).toHaveLength(1);
    expect(page).toMatch(/rows: courierForm\.rows,\s*tours: courierForm\.tours,\s*offTourDates: courierForm\.offTourDates,\s*locations: firmPlaces,\s*suggestions: placeNames,\s*vacationLeft,/);
    expect(page.match(/await Promise\.all\(/g)).toHaveLength(1);
    expect(page.match(/loadCourierPeriod\(supabase, org, monthDays/g)).toHaveLength(1);
  });

  it("дни вне колонок «Туров» считаются один раз и уходят в обе формы — «День» и месячный лист", () => {
    expect(page.match(/offTourDays\(/g)).toHaveLength(1);
    expect(page).toContain('offTourDays(view === "day" ? calendarWeek(week) : monthDays, vacationWeek)');
    expect(page).toContain("offTourDates={courierDay.offTourDates}");
    expect(page).toContain("offTourDates: courierForm.offTourDates,");
  });

  it("дыры дня — клетки этого дня, в нерабочий день их нет; туры формы — только активные", () => {
    expect(page).toMatch(/holes: period\.workdays\.has\(date\)/);
    expect(page).toMatch(/c\.date === date && c\.kind === "hole"/);
    expect(page).toMatch(/\.filter\(\(r\) => r\.tour\.is_active\)/);
    expect(page).toContain("tourDriversByDate(period.board, period.workdays)");
  });
});
