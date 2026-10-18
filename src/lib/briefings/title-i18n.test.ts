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
  it("подписанное под старой версией показывается словами той версии, на языке читателя", () => {
    const gls = "Обязанность иметь при себе паспорт или удостоверение личности на работе и предъявлять его таможенному контролю (FKS); не путать с пропуском заказчика GLS или DPD.";
    const glsPl = "Obowiązek posiadania przy sobie dowodu lub paszportu w pracy i okazania go kontroli celnej (FKS); nie mylić z przepustką klienta GLS czy DPD.";
    expect(standardBriefingContent(gls, "ru")).toBe(gls);
    expect(standardBriefingContent(gls, "pl")).toBe(glsPl);
    expect(standardBriefingContent(glsPl, "ru")).toBe(gls);
    const midEn = "Duty to carry your ID card or passport at work and show it to customs control (FKS); not to be confused with the Auftraggeber's client pass.";
    const midRu = "Обязанность иметь при себе паспорт или удостоверение личности на работе и предъявлять его таможенному контролю (FKS); не путать с пропуском от Auftraggeber.";
    expect(standardBriefingContent(midEn, "ru")).toBe(midRu);
    expect(standardBriefingContent(midRu, "ru")).toBe(midRu);
    // текущий текст — по ключу, как раньше
    const cur = t("ru", "briefingPresetAusweisContent");
    expect(standardBriefingContent(cur, "pl")).toBe(t("pl", "briefingPresetAusweisContent"));
  });
});
