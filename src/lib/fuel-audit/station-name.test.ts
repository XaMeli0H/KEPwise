import { describe, expect, it } from "vitest";
import { autoShortName, homeCityOf, stationLabel } from "./station-name";

// Названия — как напечатаны в настоящих счетах D926382 и D944824 и в выписке Excel.
describe("autoShortName", () => {
  it("счёт PDF: домашний город убираем, обрезанную скобку тоже", () => {
    expect(autoShortName("Berlin, Mecklenburgische Str. 76 (", "Berlin")).toBe("Mecklenburgische Str. 76");
    expect(autoShortName("Berlin, Barnackufer 25 (AP)", "Berlin")).toBe("Barnackufer 25");
    expect(autoShortName("Berlin, Hildburghauser Str. 27a (A", "Berlin")).toBe("Hildburghauser Str. 27a");
    expect(autoShortName("Berlin , Gosener Damm 15 (AP)", "Berlin")).toBe("Gosener Damm 15");
    expect(autoShortName("Berlin, Ruhlebener Str (AP)", "Berlin")).toBe("Ruhlebener Str");
  });

  it("счёт PDF: чужой город остаётся в имени", () => {
    expect(autoShortName("Eiche, Landsberger Chaussee 21 (", "Berlin")).toBe("Eiche, Landsberger Chaussee 21");
    expect(autoShortName("Blankenfelde, Alt Glasow 12 (AP)", "Berlin")).toBe("Blankenfelde, Alt Glasow 12");
  });

  it("счёт PDF без улицы: «Großbeeren», «Wildau (AP)»", () => {
    expect(autoShortName("Großbeeren", "Berlin")).toBe("Großbeeren");
    expect(autoShortName("Wildau (AP)", "Berlin")).toBe("Wildau");
  });

  it("выписка Excel: марка - улица, индекс город", () => {
    expect(autoShortName("Hoyer Automatenstation - Am Golfplatz, 14979 Großbeeren", "Berlin")).toBe("Großbeeren, Am Golfplatz");
    expect(autoShortName("Hoyer Automatenstation - Am Juliusturm 40, 13599 Berlin", "Berlin")).toBe("Am Juliusturm 40");
    expect(autoShortName("Sprint Tankstelle (AP) - Chausseestr. 1, 15745 Wildau", "")).toBe("Wildau, Chausseestr. 1");
  });

  it("без домашнего города город остаётся всегда", () => {
    expect(autoShortName("Berlin, Barnackufer 25 (AP)")).toBe("Berlin, Barnackufer 25");
  });

  it("не длиннее 40 знаков и никогда не пустое", () => {
    expect(autoShortName("Berlin, " + "Sehr lange Straße ".repeat(5), "Berlin").length).toBeLessThanOrEqual(40);
    expect(autoShortName("(AP)")).toBe("(AP)");
  });
});

describe("homeCityOf", () => {
  const berlinFile = [
    "Berlin, Mecklenburgische Str. 76 (", "Berlin, Barnackufer 25 (AP)", "Eiche, Landsberger Chaussee 21 (",
    "Berlin, Potsdamer Str. 11 (AP)", "Berlin, Ruhlebener Str (AP)",
  ];
  it("город большинства станций файла — даже если адрес фирмы в другом городе", () => {
    expect(homeCityOf(berlinFile, "")).toBe("Berlin");
    expect(homeCityOf(berlinFile, null)).toBe("Berlin");
    expect(homeCityOf(berlinFile, "Dortmund")).toBe("Berlin");
  });
  it("большинства нет — город из настроек фирмы, нет и его — пусто", () => {
    const mixed = ["Berlin, A 1", "Eiche, B 2", "Wildau, C 3", "Teltow, D 4"];
    expect(homeCityOf(mixed, "Teltow")).toBe("Teltow");
    expect(homeCityOf(mixed, "")).toBe("");
    expect(homeCityOf([], "")).toBe("");
  });
});

describe("stationLabel", () => {
  it("заданное имя важнее составленного", () => {
    expect(stationLabel({ short_name: "Tanke am Hof", name_raw: "Berlin, Barnackufer 25 (AP)" })).toBe("Tanke am Hof");
  });
  it("станция до 05.10 без имени — составленное, без обрывка скобки", () => {
    expect(stationLabel({ short_name: "", name_raw: "Berlin, Mecklenburgische Str. 76 (" })).toBe("Berlin, Mecklenburgische Str. 76");
  });
  it("станции нет — пусто", () => {
    expect(stationLabel(null)).toBe("");
  });
});
