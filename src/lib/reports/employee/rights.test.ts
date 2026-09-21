// Состав досье сотрудника считается по правам в ЕГО локации, а не в активной.
//
// Почему это сторож, а не формальность: данные досье читаются СЕРВИСНЫМ ключом,
// то есть в обход RLS. Если состав посчитать по чужому членству, база не
// вмешается — файл просто соберётся шире, чем человеку положено видеть, и
// больничные (ст. 9 DSGVO) уедут к тому, кто на экране их не видит.
import { describe, expect, it } from "vitest";
import { dossierRightsOfMembership } from "./rights";

const NOT_PLATFORM = { isPlatformAdmin: false };

function member(access: Record<string, unknown>, over: { is_owner?: boolean; is_active?: boolean } = {}) {
  return { is_owner: false, is_active: true, module_access: access, ...over };
}

describe("dossierRightsOfMembership", () => {
  it("нет членства в этой локации — нет и состава: ни одного раздела", () => {
    expect(dossierRightsOfMembership(null, NOT_PLATFORM)).toEqual({
      incidents: false,
      sickLeave: false,
      personal: false,
    });
  });

  it("выключенное членство не открывает ничего", () => {
    const rights = dossierRightsOfMembership(member({ hr: "edit" }, { is_active: false }), NOT_PLATFORM);
    expect(rights.personal).toBe(false);
    expect(rights.sickLeave).toBe(false);
  });

  it("одни «Отчёты» открывают маршрут, но не личное дело", () => {
    // Право «Отчёты» — гард маршрута; папку человека оно не открывает
    // (решение 15.09: досье машины — да, личное дело — нет).
    const rights = dossierRightsOfMembership(member({ reports: "edit" }), NOT_PLATFORM);
    expect(rights).toEqual({ incidents: false, sickLeave: false, personal: false });
  });

  it("кадровик видит личное дело и больничные, но не штрафы с ДТП", () => {
    const rights = dossierRightsOfMembership(member({ hr: "edit", reports: "view" }), NOT_PLATFORM);
    expect(rights).toEqual({ incidents: false, sickLeave: true, personal: true });
  });

  it("право «ДТП и штрафы» само по себе личного дела не открывает", () => {
    const rights = dossierRightsOfMembership(member({ incidents: "view" }), NOT_PLATFORM);
    expect(rights).toEqual({ incidents: true, sickLeave: false, personal: false });
  });

  it("compliance открывает папку, но не больничные", () => {
    const rights = dossierRightsOfMembership(member({ compliance: "view" }), NOT_PLATFORM);
    expect(rights).toEqual({ incidents: false, sickLeave: false, personal: true });
  });

  it("владелец и админ-область видят всё", () => {
    expect(dossierRightsOfMembership(member({}, { is_owner: true }), NOT_PLATFORM)).toEqual({
      incidents: true,
      sickLeave: true,
      personal: true,
    });
    expect(dossierRightsOfMembership(member({ admin: "edit" }), NOT_PLATFORM)).toEqual({
      incidents: true,
      sickLeave: true,
      personal: true,
    });
  });

  it("провайдеру открыто всё, кроме больничных (ст. 9 DSGVO, политика 038)", () => {
    expect(dossierRightsOfMembership(null, { isPlatformAdmin: true })).toEqual({
      incidents: true,
      sickLeave: false,
      personal: true,
    });
  });
});
