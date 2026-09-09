import { describe, expect, it } from "vitest";
import {
  INSURANCE_KINDS,
  insuranceKindInfo,
  isInsuranceKind,
  kindFitsScope,
  kindsForScope,
} from "./kinds";
import { messages } from "@/lib/i18n/messages";

describe("виды страховок", () => {
  it("у каждого вида есть название и пояснение во всех шести языках", () => {
    for (const info of INSURANCE_KINDS) {
      for (const key of [info.labelKey, info.hintKey]) {
        for (const locale of Object.keys(messages) as (keyof typeof messages)[]) {
          expect(messages[locale][key], `${info.kind}: ${key} / ${locale}`).toBeTruthy();
        }
      }
    }
  });

  it("для машины предлагаются только автомобильные полисы", () => {
    const kinds = kindsForScope("vehicle").map((k) => k.kind);
    expect(kinds).toContain("kfz_vollkasko");
    // Ответственность фирмы к отдельной машине не привязывается.
    expect(kinds).not.toContain("betriebshaftpflicht");
    expect(kinds).not.toContain("verkehrshaftung");
  });

  it("для компании предлагаются только не-автомобильные", () => {
    const kinds = kindsForScope("company").map((k) => k.kind);
    expect(kinds).toContain("verkehrshaftung");
    expect(kinds).not.toContain("kfz_vollkasko");
  });

  it("флотский полис — автомобильный, но не привязан к номеру", () => {
    const kinds = kindsForScope("fleet").map((k) => k.kind);
    expect(kinds).toContain("kfz_haftpflicht");
    expect(kinds).not.toContain("cyber");
  });

  it("«прочее» доступно везде — жизнь шире списка", () => {
    for (const scope of ["company", "fleet", "vehicle"] as const) {
      expect(kindsForScope(scope).map((k) => k.kind)).toContain("other");
    }
  });

  it("узнаёт свои виды и отвергает чужие", () => {
    expect(isInsuranceKind("verkehrshaftung")).toBe(true);
    expect(isInsuranceKind("osago")).toBe(false);
    expect(insuranceKindInfo("cyber")?.scopes).toEqual(["company"]);
    expect(insuranceKindInfo("нет такого")).toBeUndefined();
  });

  it("обязательная по закону стоит первой", () => {
    // Verkehrshaftung обязательна по § 7a GüKG — с неё и начинают.
    expect(INSURANCE_KINDS[0].kind).toBe("verkehrshaftung");
  });
});

describe("kindFitsScope", () => {
  it("страхование фирмы нельзя повесить на одну машину", () => {
    expect(kindFitsScope("do_versicherung", "company")).toBe(true);
    expect(kindFitsScope("do_versicherung", "vehicle")).toBe(false);
  });

  it("Kfz-виды уместны и у машины, и у парка", () => {
    expect(kindFitsScope("kfz_haftpflicht", "vehicle")).toBe(true);
    expect(kindFitsScope("kfz_haftpflicht", "fleet")).toBe(true);
  });

  it("незнакомый вид не подходит никуда", () => {
    expect(kindFitsScope("выдуманное", "company")).toBe(false);
  });
});
