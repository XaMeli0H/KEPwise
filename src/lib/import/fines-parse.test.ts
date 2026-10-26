import { describe, expect, it } from "vitest";
import { LOCALES, t } from "@/lib/i18n/messages";
import {
  driverNameKeys,
  employeeNameKeys,
  parseFineAmount,
  parseFineDate,
  parseFineStatus,
  parseOccurredTime,
  parseViolation,
  plateKey,
  stripLegalForm,
} from "./fines-parse";

describe("parseViolation", () => {
  it("скорость: число перед km/h в скобках и без", () => {
    expect(parseViolation("Geschwindigkeitsüberschreitung (17 km/h)")).toEqual({
      kind: "speed",
      secondaryKind: null,
      speedExcessKmh: 17,
      fullyRecognized: true,
    });
    expect(parseViolation("Geschwindigkeitsüberschreitung 29 km/h)").speedExcessKmh).toBe(29);
  });
  it("два признака: первый по тексту — kind, второй — secondaryKind", () => {
    expect(parseViolation("Geschwindigkeitsüberschreitung (21 km/h) u elektronischer Geraet")).toMatchObject({
      kind: "speed",
      secondaryKind: "phone",
      speedExcessKmh: 21,
      fullyRecognized: false,
    });
  });
  it("остальные виды", () => {
    expect(parseViolation("Parkverstoss/Abschleppung").kind).toBe("parking");
    expect(parseViolation("Nutzung des Handys während der Fahrt").kind).toBe("phone");
    expect(parseViolation("Rotlicht misachtet").kind).toBe("red_light");
    expect(parseViolation("Abstand 40m").kind).toBe("distance");
  });
  it("нераспознанное и пустое — other", () => {
    expect(parseViolation("TUV uberschritten")).toMatchObject({ kind: "other", fullyRecognized: false });
    expect(parseViolation("")).toMatchObject({ kind: "other", fullyRecognized: false });
  });
});

describe("parseFineStatus", () => {
  it("пересылка", () => {
    expect(parseFineStatus("Versandt")).toEqual({ outcome: "forwarded", dateFromText: null, recognized: true });
    expect(parseFineStatus("Umschriebung versandt").outcome).toBe("forwarded");
    expect(parseFineStatus("E-mail").outcome).toBe("forwarded");
    expect(parseFineStatus("AV").outcome).toBe("forwarded");
  });
  it("оплата", () => {
    expect(parseFineStatus("Bezhlt").outcome).toBe("paid");
    expect(parseFineStatus("Ubernommen").outcome).toBe("paid");
    expect(parseFineStatus("Erledigt").outcome).toBe("paid");
  });
  it("оплатил сам водитель и дата из текста", () => {
    expect(parseFineStatus("Bezahlt Privat").outcome).toBe("paid_by_driver");
    expect(parseFineStatus("Privat Bezahlt am 08.02.22")).toEqual({
      outcome: "paid_by_driver",
      dateFromText: "2022-02-08",
      recognized: true,
    });
    expect(parseFineStatus("Bezahlt am 11.07.2022").dateFromText).toBe("2022-07-11");
  });
  it("обжалование", () => {
    expect(parseFineStatus("Anwalt").outcome).toBe("appealed");
    expect(parseFineStatus("Einspruch").outcome).toBe("appealed");
  });
  it("пусто и ожидание — received", () => {
    expect(parseFineStatus("?")).toEqual({ outcome: "received", dateFromText: null, recognized: true });
    expect(parseFineStatus("Warten").outcome).toBe("received");
    expect(parseFineStatus("")).toMatchObject({ outcome: "received", recognized: true });
  });
  it("незнакомое — received, не распознано", () => {
    expect(parseFineStatus("Keine Ahnung")).toMatchObject({ outcome: "received", recognized: false });
  });
  it("подписи нашего шаблона во всех локалях", () => {
    for (const locale of LOCALES) {
      expect(parseFineStatus(t(locale, "finePaid")).outcome).toBe("paid");
      expect(parseFineStatus(t(locale, "fineForwarded")).outcome).toBe("forwarded");
      expect(parseFineStatus(t(locale, "fineAppealed")).outcome).toBe("appealed");
      expect(parseFineStatus(t(locale, "fineStReceived")).outcome).toBe("received");
      expect(parseFineStatus(t(locale, "fineTplPaidByDriver")).outcome).toBe("paid_by_driver");
    }
  });
});

describe("parseOccurredTime", () => {
  it("время из Excel, диапазона, без нуля", () => {
    expect(parseOccurredTime(new Date(Date.UTC(1899, 11, 30, 13, 48)))).toEqual({ time: "13:48", note: null });
    expect(parseOccurredTime("13:22-13:30")).toEqual({ time: "13:22", note: null });
    expect(parseOccurredTime("9:37").time).toBe("09:37");
  });
  it("доля суток Excel", () => {
    expect(parseOccurredTime(0.575)).toEqual({ time: "13:48", note: null });
  });
  it("непонятный текст — в заметку, пустое — полночь", () => {
    expect(parseOccurredTime("9 Tag")).toEqual({ time: "00:00", note: "9 Tag" });
    expect(parseOccurredTime("")).toEqual({ time: "00:00", note: null });
  });
});

describe("parseFineDate", () => {
  it("снимает мусор по краям и повторные точки", () => {
    expect(parseFineDate("08..11.2021")).toBe("2021-11-08");
    expect(parseFineDate(" 29.11.2021 ")).toBe("2021-11-29");
    expect(parseFineDate("15.02.2022`")).toBe("2022-02-15");
  });
  it("Date и пусто", () => {
    expect(parseFineDate(new Date(Date.UTC(2024, 1, 27)))).toBe("2024-02-27");
    expect(parseFineDate("")).toBeNull();
  });
});

describe("parseFineAmount", () => {
  it("число в разных видах", () => {
    expect(parseFineAmount("40,00  €")).toEqual({ amount: 40, note: null });
    expect(parseFineAmount("25,00 Eur").amount).toBe(25);
    expect(parseFineAmount("23.5").amount).toBe(23.5);
    expect(parseFineAmount(15).amount).toBe(15);
  });
  it("маркеры «суммы нет» и посторонний текст", () => {
    expect(parseFineAmount("Fragebogen")).toEqual({ amount: null, note: null });
    expect(parseFineAmount("?")).toEqual({ amount: null, note: null });
    expect(parseFineAmount("Ungultige Kennzeichen")).toEqual({ amount: null, note: "Ungultige Kennzeichen" });
  });
});

describe("plateKey", () => {
  it("одно правило нормализации номера", () => {
    expect(plateKey("kW BL  420")).toBe("KWBL420");
    expect(plateKey("KW-BL 53e")).toBe("KWBL53E");
    expect(plateKey("LDS BL 15E")).toBe(plateKey("LDS-BL 15 E"));
  });
});

describe("ключи имён", () => {
  it("водитель из файла", () => {
    expect(driverNameKeys("Deutzer R.")).toContain("DEUTZER|R");
    expect(driverNameKeys("Coban Ionel")).toEqual(expect.arrayContaining(driverNameKeys("Ionel Coban")));
    expect(driverNameKeys("Dinu-Razvan G.")).toContain("RAZVAN|G");
    expect(driverNameKeys("Müller A.")).toContain("MULLER|A");
  });
  it("сотрудник", () => {
    expect(employeeNameKeys("Rudolf", "Deutzer", "Rudolf Deutzer")).toContain("DEUTZER|R");
    expect(employeeNameKeys("Georgian", "Dinu-Razvan", "Georgian Dinu-Razvan")).toContain("RAZVAN|G");
  });
});

describe("stripLegalForm", () => {
  it("убирает форму собственности", () => {
    expect(stripLegalForm("BRO LOGISTIK GmbH")).toBe("BRO LOGISTIK");
    expect(stripLegalForm("Sigma Logistik UG (haftungsbeschränkt)")).toBe("Sigma Logistik");
  });
});

describe("исправления после ревью", () => {
  it("отрицание оплаты не даёт paid", () => {
    for (const text of ["unbezahlt", "Nicht bezahlt", "noch nicht bezahlt", "offen"]) {
      expect(parseFineStatus(text)).toMatchObject({ outcome: "received", recognized: false });
    }
  });
  it("одно «Privat» — оплатил водитель", () => {
    expect(parseFineStatus("Privat")).toMatchObject({ outcome: "paid_by_driver", recognized: true });
    expect(parseFineStatus("Privat bezahlt").outcome).toBe("paid_by_driver");
  });
  it("мелкие написания статуса", () => {
    expect(parseFineStatus("Bezahlt  ").outcome).toBe("paid");
    expect(parseFineStatus("email").outcome).toBe("forwarded");
  });
  it("«Überschreitung» без скорости — не скорость", () => {
    expect(parseViolation("Überschreitung der Höchstparkdauer").kind).toBe("parking");
    expect(parseViolation("Geschwindigkeitsüberschreitung(14 km/h)")).toMatchObject({ kind: "speed", speedExcessKmh: 14 });
  });
  it("дата: точка в конце, пробелы у точек, серийное число", () => {
    expect(parseFineDate("15.02.2022.")).toBe("2022-02-15");
    expect(parseFineDate("15. 02. 2022")).toBe("2022-02-15");
    expect(parseFineDate(44501)).toBe("2021-11-01");
  });
  it("время и суммы", () => {
    expect(parseOccurredTime("2:10").time).toBe("02:10");
    expect(parseOccurredTime("13:22 Uhr")).toEqual({ time: "13:22", note: null });
    expect(parseFineAmount("43,5 €").amount).toBe(43.5);
    expect(parseFineAmount("128,50 €").amount).toBe(128.5);
    expect(plateKey("KWBL 40")).toBe("KWBL40");
  });
});
