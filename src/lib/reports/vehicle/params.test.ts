import { describe, expect, it } from "vitest";
import { parseDossierParams, VEHICLE_SECTIONS } from "./params";

const q = (s: string) => new URLSearchParams(s);
const V = "3f1c2a8e-7b1d-4c2e-9a10-000000000001";

describe("parseDossierParams", () => {
  it("минимум — машина: вся история, PDF, без вложений, без имён, язык по умолчанию, ни одного раздела", () => {
    expect(parseDossierParams(q(`vehicle=${V}`), "ru")).toEqual({
      vehicleId: V, period: { from: null, to: null }, locale: "de", format: "pdf",
      attachments: "none", showNames: false, sections: [],
    });
  });
  it("разделы в порядке реестра, неизвестные отбрасываются", () => {
    const p = parseDossierParams(q(`vehicle=${V}&sections=fuel,timeline,bogus,drivers`), "de");
    expect("error" in p ? null : p.sections).toEqual(["timeline", "drivers", "fuel"]);
  });
  it("Excel сбрасывает вложения в none", () => {
    const p = parseDossierParams(q(`vehicle=${V}&format=xlsx&attachments=all`), "de");
    expect("error" in p ? null : p.attachments).toBe("none");
  });
  it("кривой id машины, дата или «с» позже «по» — ошибка", () => {
    expect(parseDossierParams(q("vehicle=abc"), "de")).toEqual({ error: "vehicle" });
    expect(parseDossierParams(q(`vehicle=${V}&from=2026-13-01`), "de")).toEqual({ error: "period" });
    expect(parseDossierParams(q(`vehicle=${V}&from=2026-09-02&to=2026-09-01`), "de")).toEqual({ error: "period" });
  });
  it("несуществующий день календаря — ошибка периода", () => {
    expect(parseDossierParams(q(`vehicle=${V}&from=2026-02-31`), "de")).toEqual({ error: "period" });
    expect(parseDossierParams(q(`vehicle=${V}&to=2026-04-31`), "de")).toEqual({ error: "period" });
    const leap = parseDossierParams(q(`vehicle=${V}&from=2028-02-29`), "de");
    expect("error" in leap ? leap : leap.period.from).toBe("2028-02-29");
  });
  it("неизвестный формат — ошибка", () => {
    expect(parseDossierParams(q(`vehicle=${V}&format=docx`), "de")).toEqual({ error: "format" });
  });
  it("язык только из шести", () => {
    const p = parseDossierParams(q(`vehicle=${V}&locale=fr`), "pl");
    // Досье всегда по-немецки (23.10): ни язык из адреса, ни язык человека его не меняют.
    expect("error" in p ? null : p.locale).toBe("de");
  });
  it("реестр разделов: внутренние — ДТП, штрафы, ремонты, топливо и Digitaler Fahrzeugschein; личные — водители, повреждения, ДТП и штрафы", () => {
    expect(VEHICLE_SECTIONS.filter((s) => s.internal).map((s) => s.id)).toEqual(["accidents", "fines", "repairs", "fuel", "dfz"]);
    expect(VEHICLE_SECTIONS.filter((s) => s.personal).map((s) => s.id)).toEqual(["drivers", "damage", "accidents", "fines"]);
  });
});
