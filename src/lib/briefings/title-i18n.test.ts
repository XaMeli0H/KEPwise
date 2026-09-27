import { describe, expect, it } from "vitest";
import { t } from "@/lib/i18n/messages";
import { localizedBriefingTitle } from "./title-i18n";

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
});
