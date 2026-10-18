// Сторож единой ленты карточки сотрудника.
//
// Лента заменила три списка сразу, и ошибка в ней тиха: перепутанный порядок
// или потерянный источник выглядят как «у человека ничего не было». Поэтому
// проверяем не вёрстку, а сборку: что каждый источник доехал, что свежее
// сверху, что ошибочный штраф помечен, и что в строку не попало ничего, чего
// в самой строке не было (орган, обстоятельства, имена третьих лиц).
import { describe, expect, it } from "vitest";
import { employeeHistory, type EmployeeHistoryInput } from "./employee-history";
import { absenceHistory } from "./absence-history";
import { formatNumber } from "@/lib/i18n/datetime";

const TODAY = "2026-09-20";

const EMPTY_EMPLOYEE = {
  internship_started_on: null,
  employed_since: null,
  employed_until: null,
  termination_type: null,
  archived_at: null,
};

function input(over: Partial<EmployeeHistoryInput> = {}): EmployeeHistoryInput {
  return {
    absences: [],
    fines: [],
    accidents: [],
    handovers: [],
    cardHandovers: [],
    briefings: [],
    documents: [],
    employee: EMPTY_EMPLOYEE,
    ...over,
  };
}

describe("employeeHistory", () => {
  it("пустой вход — пустая лента, без служебных строк", () => {
    expect(employeeHistory(input(), "ru", TODAY)).toEqual([]);
  });

  it("сводит все источники в одну ленту, свежее сверху", () => {
    const events = employeeHistory(
      input({
        absences: absenceHistory([{ id: "l1", leave_type: "vacation", starts_on: "2026-03-02", ends_on: "2026-03-06" }], []),
        fines: [
          {
            id: "f1",
            occurred_at: "2026-07-14T08:30:00Z",
            kind: "speed",
            amount: 55,
            case_number: "AZ-77",
            voided_at: null,
          },
        ],
        handovers: [
          {
            id: "h1",
            date: "2026-05-04",
            direction: "issued",
            vehicleId: "v1",
            vehicleLabel: "№ 12 · B-KE 1234",
            employeeName: "George Radu",
            odometerKm: 120500,
            odometerFix: null,
            odometerCorrectable: true,
            responsibleName: null,
            reportUrl: "/fleet/v1/handover-report/h1",
          },
        ],
        briefings: [
          { category: "datenschutz", lastDate: "2026-02-10" },
          // Тема без подписи — долг, а не событие прошлого: в ленте её нет.
          { category: "brandschutz", lastDate: null },
        ],
        documents: [
          { id: "d1", doc_type: "contract", created_at: "2026-01-15T10:00:00Z", issued_on: null, expires_on: null },
        ],
        employee: { ...EMPTY_EMPLOYEE, employed_since: "2026-01-12" },
      }),
      "ru",
      TODAY,
    );

    expect(events.map((e) => e.date)).toEqual([
      "2026-07-14", // штраф
      "2026-05-04", // передача машины
      "2026-03-02", // отпуск
      "2026-02-10", // инструктаж
      "2026-01-15", // документ
      "2026-01-12", // начало контракта
    ]);
  });

  it("отсутствие несёт период и число дней, незакрытый больничный — «продолжается»", () => {
    const [sick, vacation] = employeeHistory(
      input({
        absences: absenceHistory(
          [{ id: "l1", leave_type: "vacation", starts_on: "2026-03-02", ends_on: "2026-03-06" }],
          [{ id: "s1", starts_on: "2026-09-14", ends_on: null }],
        ),
      }),
      "ru",
      TODAY,
    );
    expect(sick.title).toBe("Больничный");
    expect(sick.detail).toBe("14.09.2026 · продолжается");
    expect(vacation.title).toBe("Отпуск");
    // Пн–пт с 02.03 по 06.03 — пять рабочих дней.
    expect(vacation.detail).toBe("02.03.2026 – 06.03.2026 · 5 дн.");
  });

  it("ошибочный штраф остаётся в ленте, но помечен", () => {
    const [ev] = employeeHistory(
      input({
        fines: [
          {
            id: "f1",
            occurred_at: "2026-07-14T08:30:00Z",
            kind: "parking",
            amount: 25,
            case_number: "AZ-9",
            voided_at: "2026-07-20T09:00:00Z",
          },
        ],
      }),
      "ru",
      TODAY,
    );
    expect(ev.voided).toBe(true);
    expect(ev.detail).toContain("Ошибочный");
    expect(ev.link?.url).toBe("/incidents/fines/f1");
  });

  it("штраф без суммы не превращается в «0,00 €»", () => {
    const [ev] = employeeHistory(
      input({
        fines: [
          {
            id: "f2",
            occurred_at: "2026-08-01T07:00:00Z",
            kind: "red_light",
            amount: null,
            case_number: null,
            voided_at: null,
          },
        ],
      }),
      "ru",
      TODAY,
    );
    expect(ev.detail).toBe("");
    expect(ev.title).toBe("Штраф: Проезд на красный");
  });

  it("в строку штрафа не утекает ничего, кроме того, что в ней есть", () => {
    // Орган, обстоятельства, адрес и имена третьих лиц в ленту не попадают:
    // карточка сотрудника — не досье на посторонних (ст. 5 DSGVO, минимизация).
    const [ev] = employeeHistory(
      input({
        fines: [
          {
            id: "f3",
            occurred_at: "2026-06-02T12:00:00Z",
            kind: "speed",
            amount: 80,
            case_number: "AZ-42",
            voided_at: null,
          },
        ],
      }),
      "ru",
      TODAY,
    );
    const line = `${ev.title} ${ev.detail}`;
    expect(line).toBe("Штраф: Превышение скорости 80,00 € · AZ-42");
  });

  it("без права «ДТП и штрафы» строк о штрафах нет вовсе, а не ноль", () => {
    const events = employeeHistory(
      input({ fines: [], employee: { ...EMPTY_EMPLOYEE, employed_since: "2026-01-12" } }),
      "ru",
      TODAY,
    );
    expect(events).toHaveLength(1);
    expect(events.some((e) => e.icon === "euro")).toBe(false);
    // Ни строки, ни суммы: «0,00 €» на месте невидимого читалось бы как факт.
    expect(events.map((e) => `${e.title} ${e.detail}`).join(" ")).not.toContain("€");
  });

  it("ДТП попадает в ленту рядом со штрафом: вина в заголовке, статус в строке", () => {
    const [ev] = employeeHistory(
      input({
        accidents: [
          {
            id: "a1",
            occurred_at: "2026-07-02T06:40:00Z",
            fault: "ours",
            insurer_reported_on: "2026-07-03",
            settled_on: null,
            report_path: null,
            voided_at: null,
            vehicleLabel: "B-KE 1234",
          },
        ],
      }),
      "ru",
      TODAY,
    );
    expect(ev.icon).toBe("crash");
    expect(ev.title).toBe("ДТП: Наш водитель");
    expect(ev.detail).toBe("B-KE 1234 · Сообщено страховой");
    expect(ev.link).toEqual({
      url: "/incidents/accidents/a1",
      newTab: false,
      ariaLabel: "Открыть ДТП",
    });
    expect(ev.voided).toBe(false);
  });

  it("ошибочное ДТП остаётся в ленте, но помечено", () => {
    const [ev] = employeeHistory(
      input({
        accidents: [
          {
            id: "a2",
            occurred_at: "2026-07-02T06:40:00Z",
            fault: "third_party",
            insurer_reported_on: "2026-07-03",
            settled_on: "2026-08-01",
            report_path: null,
            voided_at: "2026-08-02T10:00:00Z",
            vehicleLabel: "B-KE 1234",
          },
        ],
      }),
      "ru",
      TODAY,
    );
    expect(ev.voided).toBe(true);
    // Слово «Ошибочное» стоит один раз — это и есть статус помеченной записи.
    expect(ev.detail).toBe("B-KE 1234 · Ошибочное");
  });

  it("без права «ДТП и штрафы» строк о ДТП нет вовсе, а не ноль", () => {
    const events = employeeHistory(
      input({ accidents: [], employee: { ...EMPTY_EMPLOYEE, employed_since: "2026-01-12" } }),
      "ru",
      TODAY,
    );
    expect(events.some((e) => e.icon === "crash")).toBe(false);
  });

  it("дата ухода в будущем — «назначено», в прошлом — увольнение", () => {
    const planned = employeeHistory(
      input({ employee: { ...EMPTY_EMPLOYEE, employed_until: "2026-10-31", termination_type: "employee" } }),
      "ru",
      TODAY,
    );
    expect(planned[0].title).toBe("Увольнение назначено");
    const done = employeeHistory(
      input({ employee: { ...EMPTY_EMPLOYEE, employed_until: "2026-08-31", termination_type: "employee" } }),
      "ru",
      TODAY,
    );
    expect(done[0].title).toBe("Увольнение");
    expect(done[0].detail).toContain("Увольнение по собственному желанию");
  });

  it("в САМ день ухода человек ещё работает — «назначено», не «уволен»", () => {
    // Граница дня (находка 20.09): дата ухода — последний рабочий день, и в этот
    // день водитель едет в рейс. То же правило, что в `isLeaving`.
    const lastDay = employeeHistory(
      input({ employee: { ...EMPTY_EMPLOYEE, employed_until: TODAY, termination_type: "employee" } }),
      "ru",
      TODAY,
    );
    expect(lastDay[0].title).toBe("Увольнение назначено");
    const nextDay = employeeHistory(
      input({ employee: { ...EMPTY_EMPLOYEE, employed_until: "2026-09-19", termination_type: "employee" } }),
      "ru",
      TODAY,
    );
    expect(nextDay[0].title).toBe("Увольнение");
  });

  it("передача машины ведёт в акт и открывается отдельной вкладкой", () => {
    const [ev] = employeeHistory(
      input({
        handovers: [
          {
            id: "h1",
            date: "2026-05-04",
            direction: "returned",
            vehicleId: "v1",
            vehicleLabel: "№ 12 · B-KE 1234",
            employeeName: null,
            odometerKm: 120500,
            odometerFix: null,
            odometerCorrectable: true,
            responsibleName: null,
            reportUrl: "/fleet/v1/handover-report/h1",
          },
        ],
      }),
      "ru",
      TODAY,
    );
    expect(ev.title).toBe("Возвращена");
    // Разделитель тысяч ставит Intl (в ru это узкий неразрывный пробел) —
    // сверяем тем же форматом, а не литералом с обычным пробелом.
    expect(ev.detail).toBe(`№ 12 · B-KE 1234 · ${formatNumber(120500, "ru")} км`);
    expect(ev.link).toEqual({
      url: "/fleet/v1/handover-report/h1",
      newTab: true,
      ariaLabel: "Открыть акт передачи",
    });
  });

  it("исправленный пробег акта: подписанное → верное и пометка (221)", () => {
    const [ev] = employeeHistory(
      input({
        handovers: [
          {
            id: "h1",
            date: "2026-10-05",
            direction: "issued",
            vehicleId: "v1",
            vehicleLabel: "№ 36 · KW-BL 421",
            employeeName: "Vlad Dodica",
            odometerKm: 1_111_395,
            odometerFix: { correctKm: 111_395, reason: "лишняя единица" },
            odometerCorrectable: false,
            responsibleName: null,
            reportUrl: "/fleet/v1/handover-report/h1",
          },
        ],
      }),
      "ru",
      TODAY,
    );
    expect(ev.detail).toBe(
      `№ 36 · KW-BL 421 · ${formatNumber(1_111_395, "ru")} → ${formatNumber(111_395, "ru")} км · Пробег исправлен`,
    );
  });

  it("передачи топливной карты — в ленте, отменённая приглушена, ссылка только у своей карты", () => {
    const events = employeeHistory(
      input({
        cardHandovers: [
          {
            id: "c1",
            action: "issued",
            occurred_on: "2026-04-01",
            created_at: "2026-04-01T09:00:00.000+00:00",
            voided_at: null,
            cardLabel: "•••• 1234",
            cardUrl: "/cards/registry/card-1",
          },
          {
            id: "c2",
            action: "returned",
            occurred_on: "2026-04-01",
            created_at: "2026-04-01T15:00:00.000+00:00",
            voided_at: "2026-04-02T08:00:00Z",
            cardLabel: null,
            cardUrl: null,
          },
        ],
      }),
      "ru",
      TODAY,
    );
    // Один день: возврат записан позже выдачи — и встаёт выше.
    expect(events.map((e) => e.title)).toEqual(["Топливная карта возвращена", "Топливная карта выдана"]);
    expect(events.every((e) => e.icon === "card" && e.date === "2026-04-01")).toBe(true);
    expect(events[1].detail).toBe("•••• 1234");
    expect(events[1].link).toEqual({ url: "/cards/registry/card-1", newTab: false, ariaLabel: "Открыть топливную карту" });
    expect(events[1].voided).toBe(false);
    expect(events[0].voided).toBe(true);
    expect(events[0].detail).toBe("Отменена");
    expect(events[0].link).toBeUndefined();
  });
});
