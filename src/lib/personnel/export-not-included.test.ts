// Выгрузка по ст. 15: чего в файле нет — словами, а не ключами JSON.
import { describe, expect, it } from "vitest";
import { messagesFor } from "@/lib/i18n/messages";
import { interpolate } from "@/lib/i18n/interpolate";
import { notIncludedLabelKeys, notIncludedLine, notIncludedParts, notIncludedReasonOf } from "./export-not-included";

describe("notIncludedLabelKeys", () => {
  it("пять ключей рабочего времени — одна подпись раздела", () => {
    expect(notIncludedLabelKeys(["worktimeDays", "payTerms", "worktimeMonths", "worktimeSettings", "worktimeJournal"])).toEqual(["worktime"]);
  });
  it("дни курьера и Schwerbehinderung — свои подписи; порядок как в файле, без повторов", () => {
    expect(notIncludedLabelKeys(["worktimeDays", "payTerms", "courierDays", "severe_disability"])).toEqual([
      "worktime",
      "empExportPartCourierDays",
      "severeDisability",
    ]);
    expect(notIncludedLabelKeys(["courierDays"])).toEqual(["empExportPartCourierDays"]);
  });
  it("пусто и не-список — пусто", () => {
    expect(notIncludedLabelKeys([])).toEqual([]);
    expect(notIncludedLabelKeys(undefined)).toEqual([]);
    expect(notIncludedLabelKeys("courierDays")).toEqual([]);
  });
  it("незнакомый ключ не теряется молча: идёт как есть", () => {
    expect(notIncludedLabelKeys(["courierDays", "somethingNew"])).toEqual(["empExportPartCourierDays", "somethingNew"]);
  });
  it("у каждой подписи, у каждого модуля и у обеих строк есть текст во всех шести локалях", () => {
    for (const locale of ["de", "ru", "ro", "en", "tr", "pl"] as const) {
      const dict = messagesFor(locale);
      for (const part of notIncludedParts(["worktimeDays", "courierDays", "severe_disability"])) {
        expect(dict[part.label]).toBeTruthy();
        expect(dict[part.module as string]).toBeTruthy();
      }
      expect(dict.empExportNotIncluded).toContain("{list}");
      expect(dict.empExportNotIncludedProvider).toContain("{list}");
      expect(dict.empExportPartWithRight).toContain("{part}");
      expect(dict.empExportPartWithRight).toContain("{module}");
    }
  });
});

describe("notIncludedParts — раздел и право, которое его открывает", () => {
  it("дни курьера — «Отпуска» (scheduling), рабочее время — worktime, Schwerbehinderung — hr", () => {
    expect(notIncludedParts(["worktimeDays", "payTerms", "courierDays", "severe_disability"])).toEqual([
      { label: "worktime", module: "worktime" },
      { label: "empExportPartCourierDays", module: "scheduling" },
      { label: "severeDisability", module: "hr" },
    ]);
  });
  it("у незнакомого ключа права нет", () => {
    expect(notIncludedParts(["somethingNew"])).toEqual([{ label: "somethingNew", module: null }]);
  });
});

describe("notIncludedLine — что экран говорит под кнопкой выгрузки", () => {
  const line = (locale: "ru" | "de", notIncluded: unknown, reason: "right" | "provider") => {
    const dict = messagesFor(locale);
    return notIncludedLine(notIncluded, reason, (k) => dict[k] ?? k, (k, p) => interpolate(dict[k] ?? k, p));
  };

  it("нет права: каждый раздел назван вместе с правом, которое его открывает", () => {
    expect(line("ru", ["courierDays"], "right")).toBe("В файл не вошли: дни курьера (право «Отпуска»). Выгрузит тот, у кого это право есть.");
    expect(line("de", ["courierDays"], "right")).toBe("Nicht in der Datei: Kuriertage (Berechtigung „Urlaub“). Den Rest exportiert, wer die Berechtigung hat.");
    const ru = messagesFor("ru");
    expect(line("ru", ["worktimeDays", "payTerms", "courierDays", "severe_disability"], "right")).toBe(
      `В файл не вошли: ${ru.worktime} (право «${ru.worktime}»), дни курьера (право «${ru.scheduling}»), ${ru.severeDisability} (право «${ru.hr}»). Выгрузит тот, у кого это право есть.`,
    );
  });

  it("аккаунт провайдера: причина — тип аккаунта, права не названы", () => {
    const ru = messagesFor("ru");
    const text = line("ru", ["worktimeDays", "courierDays", "severe_disability"], "provider")!;
    expect(text).toBe(
      `В файл не вошли: ${ru.worktime}, дни курьера, ${ru.severeDisability}. Для аккаунта провайдера эти данные закрыты — выгрузку делает сотрудник компании.`,
    );
    expect(text).not.toMatch(/право «/);
    expect(line("de", ["courierDays"], "provider")).toBe(
      "Nicht in der Datei: Kuriertage. Für das Anbieter-Konto sind diese Daten gesperrt – den Export macht ein Mitarbeiter des Unternehmens.",
    );
  });

  it("вошло всё — строки нет", () => {
    expect(line("ru", [], "right")).toBeNull();
    expect(line("ru", undefined, "provider")).toBeNull();
  });

  it("причина из ответа: «provider» — она, всё остальное (старый файл без причины) — «нет права»", () => {
    expect(notIncludedReasonOf("provider")).toBe("provider");
    expect(notIncludedReasonOf("right")).toBe("right");
    expect(notIncludedReasonOf(undefined)).toBe("right");
    expect(notIncludedReasonOf(null)).toBe("right");
  });
});
