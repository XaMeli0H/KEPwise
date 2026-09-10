import { describe, expect, it } from "vitest";
import {
  contractBeforeInternship,
  contractSince,
  currentPeriod,
  internshipEndFor,
  isIntern,
  openPeriodBlocking,
  vacationBaseFor,
  type EmploymentPeriod,
} from "./employment-periods";

const period = (
  kind: EmploymentPeriod["kind"],
  starts_on: string,
  ends_on: string | null = null,
): EmploymentPeriod => ({ id: `${kind}-${starts_on}`, kind, starts_on, ends_on });

describe("contractSince — от какой даты считается отпуск", () => {
  it("без периодов даты нет: считаем по-старому, от даты приёма", () => {
    expect(contractSince([])).toBeNull();
  });

  it("одна стажировка контрактной даты не даёт", () => {
    // Главное правило задачи: стажировка в стаж отпуска НЕ идёт.
    expect(contractSince([period("internship", "2026-03-01", "2026-03-14")])).toBeNull();
  });

  it("после стажировки берём начало контракта, а не первый день в компании", () => {
    const periods = [
      period("internship", "2026-03-01", "2026-03-14"),
      period("contract", "2026-03-15"),
    ];
    expect(contractSince(periods)).toBe("2026-03-15");
  });

  it("при нескольких контрактах берём самый первый", () => {
    // Перерыв в работе отпуск не обнуляет: человек тот же, стаж считается от
    // первого рабочего контракта.
    const periods = [
      period("contract", "2026-06-01"),
      period("contract", "2024-01-15", "2025-12-31"),
    ];
    expect(contractSince(periods)).toBe("2024-01-15");
  });

  it("порядок на входе не важен", () => {
    const periods = [period("contract", "2026-03-15"), period("internship", "2026-03-01")];
    expect(contractSince(periods)).toBe("2026-03-15");
  });
});

describe("currentPeriod — что с человеком сейчас", () => {
  it("без периодов — ничего", () => {
    expect(currentPeriod([])).toBeNull();
  });

  it("открытый период (без даты конца) и есть текущий", () => {
    const open = period("internship", "2026-03-01");
    expect(currentPeriod([period("contract", "2020-01-01", "2025-12-31"), open])).toEqual(open);
  });

  it("все периоды закрыты — текущего нет", () => {
    // Стажировка кончилась, решения нет: это отдельное состояние, а не
    // «работает». Напоминание должно уметь его различать.
    expect(currentPeriod([period("internship", "2026-03-01", "2026-03-14")])).toBeNull();
  });

  it("из двух открытых берём начавшийся позже", () => {
    const later = period("contract", "2026-03-15");
    expect(currentPeriod([period("internship", "2026-03-01"), later])).toEqual(later);
  });
});

describe("isIntern — метка «стажёр»", () => {
  it("открытая стажировка — стажёр", () => {
    expect(isIntern([period("internship", "2026-03-01")])).toBe(true);
  });

  it("перешёл на контракт — уже не стажёр", () => {
    expect(
      isIntern([
        period("internship", "2026-03-01", "2026-03-14"),
        period("contract", "2026-03-15"),
      ]),
    ).toBe(false);
  });

  it("закончившаяся стажировка без решения меткой не считается", () => {
    // Человек не стажёр и не контрактник — состояние, которое надо решать, а не
    // маскировать меткой.
    expect(isIntern([period("internship", "2026-03-01", "2026-03-14")])).toBe(false);
  });

  it("без периодов метки нет", () => {
    expect(isIntern([])).toBe(false);
  });
});

describe("internshipEndFor — каким днём закрыть стажировку при переводе", () => {
  it("обычный случай: днём раньше начала контракта", () => {
    expect(internshipEndFor("2026-03-15", "2026-03-01")).toBe("2026-03-14");
  });

  it("перевод в день начала стажировки не уводит конец в прошлое", () => {
    // Так бывает чаще, чем кажется: человека завели утром (стажировка с
    // сегодня) и тут же оформили на контракт. День раньше дал бы конец
    // ВЧЕРА — то есть период, который кончился до того, как начался, и база
    // такую строку не принимает.
    expect(internshipEndFor("2026-09-10", "2026-09-10")).toBe("2026-09-10");
  });

  it("контракт задним числом тоже не ломает период", () => {
    expect(internshipEndFor("2026-03-01", "2026-03-05")).toBe("2026-03-05");
  });

  it("переход через начало месяца считается правильно", () => {
    expect(internshipEndFor("2026-04-01", "2026-03-18")).toBe("2026-03-31");
  });

  it("нечитаемая дата контракта закрывает стажировку её же началом", () => {
    expect(internshipEndFor("не дата", "2026-03-01")).toBe("2026-03-01");
  });
});

describe("contractBeforeInternship — когда переводить нельзя", () => {
  it("контракт раньше начала стажировки — так нельзя", () => {
    // Молча подвинуть даты нельзя: получится контракт, начавшийся до
    // стажировки, из которой человека переводят. Это не «починили», это
    // бессмыслица в кадровой истории.
    expect(contractBeforeInternship("2026-09-10", "2026-09-15")).toBe(true);
  });

  it("перевод в первый день стажировки разрешён", () => {
    expect(contractBeforeInternship("2026-09-10", "2026-09-10")).toBe(false);
  });

  it("обычный перевод разрешён", () => {
    expect(contractBeforeInternship("2026-09-20", "2026-09-01")).toBe(false);
  });
});

describe("openPeriodBlocking — можно ли завести ещё один открытый период", () => {
  it("свободно, когда открытых нет", () => {
    expect(openPeriodBlocking([period("contract", "2026-01-01", "2026-06-30")])).toBeNull();
  });

  it("открытый период мешает завести второй", () => {
    // Человек не может одновременно быть стажёром и контрактником: метка в
    // списке начнёт врать, а отпуск считаться от одного периода при метке от
    // другого.
    const open = period("contract", "2026-08-01");
    expect(openPeriodBlocking([open])?.id).toBe(open.id);
  });

  it("сам себя период не блокирует", () => {
    // Нужно при правке дат: снять дату конца у единственного открытого можно.
    const open = period("internship", "2026-08-01");
    expect(openPeriodBlocking([open], open.id)).toBeNull();
  });

  it("чужой открытый блокирует и при правке", () => {
    const other = period("contract", "2026-08-01");
    const mine = period("internship", "2026-09-01", "2026-09-10");
    expect(openPeriodBlocking([other, mine], mine.id)?.id).toBe(other.id);
  });
});

describe("vacationBaseFor — от какой даты считать отпуск по истории", () => {
  it("истории нет — считаем по-старому, от даты приёма", () => {
    // Обратная совместимость: у заведённых до появления периодов людей ничего
    // не должно поменяться.
    expect(vacationBaseFor([])).toBeUndefined();
  });

  it("идёт стажировка, контракта ещё нет — начислять нечего", () => {
    // Главное правило: «расчёт со дня рабочего контракта». Пока контракта нет,
    // отпуск не капает — иначе у стажёра к концу практики уже висят дни,
    // которые при увольнении придётся выплачивать деньгами.
    expect(vacationBaseFor([period("internship", "2026-09-05")])).toBeNull();
  });

  it("после перевода считаем от контракта", () => {
    expect(
      vacationBaseFor([
        period("internship", "2026-09-05", "2026-09-14"),
        period("contract", "2026-09-15"),
      ]),
    ).toBe("2026-09-15");
  });

  it("только контракт — от него же", () => {
    expect(vacationBaseFor([period("contract", "2026-03-01")])).toBe("2026-03-01");
  });
});
