import { describe, expect, it } from "vitest";
import { t } from "@/lib/i18n/messages";
import { localizedBriefingTitle, standardBriefingContent } from "./title-i18n";

describe("название ведомости на языке листа", () => {
  it("стандартное русское название темы на немецком листе — по-немецки", () => {
    const ru = t("ru", "briefingCatGesamtunterweisung");
    expect(localizedBriefingTitle(ru, "de")).toBe(t("de", "briefingCatGesamtunterweisung"));
    expect(localizedBriefingTitle(ru, "ro")).toBe(t("ro", "briefingCatGesamtunterweisung"));
  });
  it("название из библиотеки тоже переводится", () => {
    expect(localizedBriefingTitle(t("ru", "briefingLibFahrerJahr"), "pl")).toBe(t("pl", "briefingLibFahrerJahr"));
  });
  it("своё название, набранное руками, остаётся как есть", () => {
    expect(localizedBriefingTitle("Инструктаж по новому сканеру", "de")).toBe("Инструктаж по новому сканеру");
  });
  it("стандартное содержание темы переводится, изменённое руками — нет", () => {
    const ru = t("ru", "briefingPresetGesamtContent");
    expect(standardBriefingContent(ru, "de")).toBe(t("de", "briefingPresetGesamtContent"));
    expect(standardBriefingContent(ru + " и ещё пункт", "de")).toBeNull();
  });
  it("прежний текст темы «Ausweis» (до 18.10) — всё ещё стандартный и переводится", () => {
    const old = "Обязанность иметь при себе паспорт или удостоверение личности на работе и предъявлять его таможенному контролю (FKS); не путать с пропуском заказчика GLS или DPD.";
    expect(standardBriefingContent(old, "de")).toBe(t("de", "briefingPresetAusweisContent"));
    expect(t("de", "briefingPresetAusweisContent")).not.toMatch(/\bGLS\b/);
    const mid = "Duty to carry your ID card or passport at work and show it to customs control (FKS); not to be confused with the Auftraggeber's client pass.";
    expect(standardBriefingContent(mid, "pl")).toBe(t("pl", "briefingPresetAusweisContent"));
    expect(t("de", "briefingPresetAusweisContent")).toContain("KEP-Ausweis");
  });
});
