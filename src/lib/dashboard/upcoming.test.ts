import { describe, it, expect } from "vitest";
import { locationsOpenHref } from "@/lib/auth/scope";
import { t } from "@/lib/i18n/messages";
import { holidaysBetween, type HolidayKey } from "@/lib/scheduling/holidays";
import {
  birthdayInWindow,
  upcomingAcrossDepots,
  upcomingEvents,
  upcomingForState,
  upcomingLineHref,
  upcomingLineText,
  type UpcomingEvent,
} from "./upcoming";

const dates = (es: UpcomingEvent[]) => es.map((e) => e.date);

describe("upcomingEvents — окно «сегодня … +30»", () => {
  const today = "2026-10-05";

  it("сегодня и +30 включены, +31 и вчера — нет", () => {
    const hol = new Map<string, HolidayKey>([
      ["2026-10-04", "germanUnity"], // вчера
      ["2026-10-05", "germanUnity"], // сегодня
      ["2026-11-04", "allSaints"], // +30
      ["2026-11-05", "allSaints"], // +31
    ]);
    const bd = [
      { id: "a", name: "Abel", birth_date: "1990-10-05" },
      { id: "b", name: "Brandt", birth_date: "1985-11-04" },
      { id: "c", name: "Cole", birth_date: "1985-11-05" },
      { id: "d", name: "Dorn", birth_date: "1985-10-04" },
      { id: "e", name: "Eck", birth_date: null },
    ];
    const es = upcomingEvents(hol, bd, today);
    expect(dates(es)).toEqual(["2026-10-05", "2026-10-05", "2026-11-04", "2026-11-04"]);
    expect(es.filter((e) => e.kind === "birthday").map((e) => (e.kind === "birthday" ? e.name : ""))).toEqual(["Abel", "Brandt"]);
  });

  it("в один день праздник выше дней рождения, дни рождения по имени", () => {
    const { events } = upcomingForState(
      "NW",
      [
        { id: "z", name: "Zed", birth_date: "1990-10-03" },
        { id: "a", name: "Abel", birth_date: "1991-10-03" },
        { id: "k", name: "Kim", birth_date: "1992-10-02" },
      ],
      "2026-10-01",
    );
    expect(events.slice(0, 4).map((e) => (e.kind === "holiday" ? e.holiday : e.name))).toEqual([
      "Kim",
      "germanUnity",
      "Abel",
      "Zed",
    ]);
  });
});

describe("upcomingForState — земля депо", () => {
  it("через Новый год: 24.12 → Weihnachten, Neujahr и Heilige Drei Könige (BY)", () => {
    const { events, stateMissing } = upcomingForState(
      "BY",
      [{ id: "j", name: "Jan", birth_date: "1988-01-02" }],
      "2026-12-24",
    );
    expect(stateMissing).toBe(false);
    expect(events.map((e) => [e.date, e.kind === "holiday" ? e.holiday : e.name])).toEqual([
      ["2026-12-25", "christmas1"],
      ["2026-12-26", "christmas2"],
      ["2027-01-01", "newYear"],
      ["2027-01-02", "Jan"],
      ["2027-01-06", "epiphany"],
    ]);
  });

  it("без земли — только дни рождения и признак", () => {
    const r = upcomingForState(null, [{ id: "p", name: "Plesca", birth_date: "1990-10-08" }], "2026-10-01");
    expect(r.stateMissing).toBe(true);
    // 03.10 — праздник во всех землях, но без земли его не знаем.
    expect(r.events).toEqual([{ kind: "birthday", date: "2026-10-08", employeeId: "p", name: "Plesca" }]);
  });

  it("земля задана, а в окне ни праздников, ни дней рождения — пусто", () => {
    // NW: 01.11 — последний праздник до 25.12.
    expect(upcomingForState("NW", [], "2026-11-02").events).toEqual([]);
  });
});

describe("birthdayInWindow — 29 февраля", () => {
  it("в невисокосный год — 1 марта", () => {
    expect(birthdayInWindow("1996-02-29", "2027-02-15", "2027-03-17")).toBe("2027-03-01");
  });

  it("в високосный — 29 февраля", () => {
    expect(birthdayInWindow("1996-02-29", "2028-02-15", "2028-03-16")).toBe("2028-02-29");
  });

  it("через upcomingEvents — та же дата", () => {
    const es = upcomingEvents(new Map(), [{ id: "x", name: "Leap", birth_date: "2000-02-29" }], "2027-02-15");
    expect(dates(es)).toEqual(["2027-03-01"]);
  });
});

describe("upcomingLineText", () => {
  const holiday: UpcomingEvent = { kind: "holiday", date: "2026-10-03", holiday: "germanUnity" };
  const birthday: UpcomingEvent = { kind: "birthday", date: "2026-10-08", employeeId: "p", name: "Plesca" };

  it("русский: день недели с заглавной, число, месяц", () => {
    expect(upcomingLineText(holiday, "ru")).toBe("Сб 3 окт. · Tag der Deutschen Einheit");
    expect(upcomingLineText(birthday, "ru")).toBe("Чт 8 окт. · 🎂 Plesca");
  });

  it("немецкий: без точки после дня недели", () => {
    expect(upcomingLineText(holiday, "de")).toBe("Sa 3. Okt. · Tag der Deutschen Einheit");
    expect(upcomingLineText(birthday, "de")).toBe("Do 8. Okt. · 🎂 Plesca");
  });

  it("дата из ISO без сдвига пояса: 1 января остаётся 1 января", () => {
    const ny: UpcomingEvent = { kind: "holiday", date: "2027-01-01", holiday: "newYear" };
    expect(upcomingLineText(ny, "de")).toBe("Fr 1. Jan. · Neujahr");
  });
});

// «Все локации» (07.10): праздники — по земле каждого депо, дни рождения ведут в
// депо человека. Pfingstmontag 25.05.2026 — во всех землях; Fronleichnam 04.06 —
// в BY (депо S), не в NI (H).
describe("upcomingAcrossDepots — праздники по депо", () => {
  const today = "2026-05-25";
  const byOrg = new Map([
    ["H", holidaysBetween(2026, 2027, "NI")],
    ["S", holidaysBetween(2026, 2027, "BY")],
  ]);
  const bd = [
    { id: "a", name: "Abel", birth_date: "1990-05-30", orgId: "H" },
    { id: "b", name: "Brandt", birth_date: "1991-06-01", orgId: "S" },
  ];

  it("общий праздник — без перечня депо, частичный — с депо; дни рождения с депо", () => {
    const r = upcomingAcrossDepots(byOrg, ["H", "S"], [], bd, today, 10);
    expect(r).toEqual({
      stateMissing: false,
      missingOrgs: [],
      events: [
        { kind: "holiday", date: "2026-05-25", holiday: "whitMonday" },
        { kind: "birthday", date: "2026-05-30", employeeId: "a", name: "Abel", orgId: "H" },
        { kind: "birthday", date: "2026-06-01", employeeId: "b", name: "Brandt", orgId: "S" },
        { kind: "holiday", date: "2026-06-04", holiday: "corpusChristi", holidayOrgs: ["S"] },
      ],
    });
  });

  it("у одного депо нет земли — его называем, праздники остальных остаются", () => {
    const partial = new Map([["H", byOrg.get("H")!], ["S", new Map<string, HolidayKey>()]]);
    const r = upcomingAcrossDepots(partial, ["H", "S"], ["S"], [], today, 10);
    expect(r.stateMissing).toBe(false);
    expect(r.missingOrgs).toEqual(["S"]);
    // Pfingstmontag знаем только у H — значит, он назван с депо.
    expect(r.events).toEqual([{ kind: "holiday", date: "2026-05-25", holiday: "whitMonday", holidayOrgs: ["H"] }]);
  });

  it("земли нет ни у одного депо — прежний признак «праздники не показываются»", () => {
    const none = new Map([["H", new Map<string, HolidayKey>()], ["S", new Map<string, HolidayKey>()]]);
    const r = upcomingAcrossDepots(none, ["H", "S"], ["H", "S"], [], today, 10);
    expect(r).toEqual({ events: [], stateMissing: true, missingOrgs: [] });
  });
});

describe("upcomingLineHref / подпись депо", () => {
  const bday: UpcomingEvent = { kind: "birthday", date: "2026-10-08", employeeId: "p", name: "Plesca", orgId: "S" };
  const partial: UpcomingEvent = { kind: "holiday", date: "2026-06-04", holiday: "corpusChristi", holidayOrgs: ["S", "N"] };
  const names = (id: string) => ({ S: "Süd", N: "Nord" })[id] ?? "";

  it("обычный режим: день рождения — в карточку, праздник без ссылки", () => {
    expect(upcomingLineHref(bday, false)).toBe("/employees/p");
    expect(upcomingLineHref(partial, false)).toBeUndefined();
  });

  it("«Все локации»: день рождения — вход в депо человека через /locations/open", () => {
    expect(upcomingLineHref(bday, true)).toBe(locationsOpenHref("S", "/employees/p"));
  });

  it("«Все локации»: у дня рождения — депо, у частичного праздника — его депо", () => {
    expect(upcomingLineText(bday, "de", names)).toBe("Do 8. Okt. · 🎂 Plesca · Süd");
    expect(upcomingLineText(partial, "de", names)).toBe(`Do 4. Juni · ${t("de", "holidayCorpusChristi")} · Süd, Nord`);
  });
});
