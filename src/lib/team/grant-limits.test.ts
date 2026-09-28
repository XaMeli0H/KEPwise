import { describe, it, expect } from "vitest";
import { checkGrant, checkTarget, grantRefusalKey, inviteInitialAccess } from "@/lib/team/grant-limits";
import type { ModuleAccess } from "@/types/database";

const manager: ModuleAccess = { fleet: "edit", hr: "view", team: "edit" };

describe("checkGrant", () => {
  it("владелец выдаёт что угодно", () => {
    const r = checkGrant({ access: {}, isOwner: true }, { admin: "edit", fleet: "edit" });
    expect(r.ok).toBe(true);
  });

  it("админ выдаёт что угодно, включая админ-область", () => {
    const r = checkGrant({ access: { admin: "edit" }, isOwner: false }, { admin: "edit" });
    expect(r.ok).toBe(true);
  });

  it("управляющий не может выдать больше, чем есть у него самого", () => {
    const r = checkGrant({ access: manager, isOwner: false }, { insurance: "view" });
    expect(r.ok).toBe(false);
    expect(r.tooMuch).toEqual(["insurance"]);
  });

  it("не может поднять уровень выше своего: у него просмотр — даёт просмотр", () => {
    expect(checkGrant({ access: manager, isOwner: false }, { hr: "view" }).ok).toBe(true);
    const r = checkGrant({ access: manager, isOwner: false }, { hr: "edit" });
    expect(r.ok).toBe(false);
    expect(r.tooMuch).toEqual(["hr"]);
  });

  it("поднять просмотр до изменения, имея только просмотр, нельзя", () => {
    const r = checkGrant({ access: manager, isOwner: false }, { hr: "edit" }, { hr: "view" });
    expect(r.ok).toBe(false);
  });

  it("админ-область себе и другим не выдаёт — это делает только владелец", () => {
    const r = checkGrant({ access: manager, isOwner: false }, { admin: "edit" });
    expect(r.ok).toBe(false);
    expect(r.adminEscalation).toBe(true);
  });

  it("отобрать право можно всегда: это не повышение", () => {
    const r = checkGrant(
      { access: manager, isOwner: false },
      {},
      { insurance: "edit", admin: "edit" },
    );
    expect(r.ok).toBe(true);
  });

  it("понизить чужое право ниже своего уровня можно, даже без своего", () => {
    const r = checkGrant({ access: manager, isOwner: false }, { insurance: "view" }, { insurance: "edit" });
    expect(r.ok).toBe(true);
  });

  it("оставить чужое право как было — не выдача, даже если своего такого нет", () => {
    const r = checkGrant(
      { access: manager, isOwner: false },
      { insurance: "edit" },
      { insurance: "edit" },
    );
    expect(r.ok).toBe(true);
  });

  it("выдать ровно то, что есть, — можно (кроме «Команды и прав»)", () => {
    const r = checkGrant({ access: manager, isOwner: false }, { fleet: "edit" });
    expect(r.ok).toBe(true);
  });

  describe("«Команда и права» выдаёт только админ (team_grant_admin_only)", () => {
    it("не-админ не выдаёт team, даже имея его сам", () => {
      const r = checkGrant({ access: manager, isOwner: false }, { fleet: "edit", team: "edit" });
      expect(r.ok).toBe(false);
      expect(r.teamAdminOnly).toBe(true);
      expect(grantRefusalKey(r)).toBe("errTeamGrantAdminOnly");
    });

    it("не-админ не поднимает team с просмотра до изменения", () => {
      const r = checkGrant({ access: manager, isOwner: false }, { team: "edit" }, { team: "view" });
      expect(r.teamAdminOnly).toBe(true);
    });

    it("не-админ может оставить team как было или снять его", () => {
      expect(checkGrant({ access: manager, isOwner: false }, { team: "edit" }, { team: "edit" }).ok).toBe(true);
      expect(checkGrant({ access: manager, isOwner: false }, {}, { team: "edit" }).ok).toBe(true);
    });

    it("владелец и админ выдают team", () => {
      expect(checkGrant({ access: {}, isOwner: true }, { team: "edit" }).ok).toBe(true);
      expect(checkGrant({ access: { admin: "edit" }, isOwner: false }, { team: "edit" }).ok).toBe(true);
    });

    it("цепочка через второго человека рвётся на первом шаге", () => {
      // petru (fleet, team) → ciprian (fleet, inspection) team:edit — отказ.
      const petru: ModuleAccess = { fleet: "edit", team: "edit" };
      const ciprian: ModuleAccess = { fleet: "edit", inspection: "edit" };
      const step1 = checkGrant({ access: petru, isOwner: false }, { ...ciprian, team: "edit" }, ciprian);
      expect(step1.ok).toBe(false);
      expect(grantRefusalKey(step1)).toBe("errTeamGrantAdminOnly");
      // Без первого шага у ciprian нет team, и поднять petru inspection он не
      // может; а будь у него team — лимит по inspection его бы уже не остановил.
      const step2 = checkGrant(
        { access: { ...ciprian, team: "edit" }, isOwner: false },
        { ...petru, inspection: "edit" },
        petru,
      );
      expect(step2.ok).toBe(true);
    });

    it("отказ по лимиту без team называется лимитом", () => {
      expect(grantRefusalKey(checkGrant({ access: manager, isOwner: false }, { insurance: "view" }))).toBe("errGrantTooMuch");
    });
  });

  describe("счётчик ИИ (ai_usage)", () => {
    it("без своего счётчика выдать его нельзя", () => {
      const r = checkGrant({ access: manager, isOwner: false }, { ai_usage: "view" });
      expect(r.ok).toBe(false);
      expect(r.tooMuch).toEqual(["ai_usage"]);
    });

    it("со своим счётчиком выдать можно", () => {
      const r = checkGrant({ access: { ...manager, ai_usage: "view" }, isOwner: false }, { ai_usage: "view" });
      expect(r.ok).toBe(true);
    });

    it("админ выдаёт счётчик, не имея ключа", () => {
      expect(checkGrant({ access: { admin: "edit" }, isOwner: false }, { ai_usage: "view" }).ok).toBe(true);
    });
  });

  describe("ИИ с обратной семантикой (ai)", () => {
    const noAi: ModuleAccess = { ...manager, ai: "none" };

    it("выдающий без ИИ не снимает «none» у того, у кого ИИ был выключен", () => {
      const r = checkGrant({ access: noAi, isOwner: false }, { fleet: "view" }, { fleet: "view", ai: "none" });
      expect(r.ok).toBe(false);
      expect(r.tooMuch).toEqual(["ai"]);
    });

    it("выдающий без ИИ не заводит нового человека без «none»", () => {
      const r = checkGrant({ access: noAi, isOwner: false }, { fleet: "view" }, {}, { targetIsNew: true });
      expect(r.ok).toBe(false);
      expect(r.tooMuch).toEqual(["ai"]);
    });

    it("выдающий без ИИ заводит нового с «none» — можно", () => {
      const r = checkGrant({ access: noAi, isOwner: false }, { fleet: "view", ai: "none" }, {}, { targetIsNew: true });
      expect(r.ok).toBe(true);
    });

    it("у существующего с включённым ИИ оставить как было — не выдача", () => {
      const r = checkGrant({ access: noAi, isOwner: false }, { fleet: "view" }, { fleet: "view" });
      expect(r.ok).toBe(true);
    });

    it("выключить ИИ может и тот, у кого он выключен", () => {
      const r = checkGrant({ access: noAi, isOwner: false }, { ai: "none" }, {});
      expect(r.ok).toBe(true);
    });

    it("выдающий с ИИ снимает «none» и заводит нового без «none»", () => {
      expect(checkGrant({ access: manager, isOwner: false }, {}, { ai: "none" }).ok).toBe(true);
      expect(checkGrant({ access: manager, isOwner: false }, {}, {}, { targetIsNew: true }).ok).toBe(true);
    });

    it("отказ по ИИ называет ИИ, а не общий лимит (QA 28.09, дефект 9)", () => {
      const r = checkGrant({ access: noAi, isOwner: false }, { fleet: "view" }, {}, { targetIsNew: true });
      expect(grantRefusalKey(r)).toBe("errGrantAiOff");
      // ИИ вместе с лишним разделом — тоже про ИИ: общий текст не подсказывает селект.
      const both = checkGrant({ access: noAi, isOwner: false }, { insurance: "view" }, {}, { targetIsNew: true });
      expect(both.tooMuch).toEqual(["insurance", "ai"]);
      expect(grantRefusalKey(both)).toBe("errGrantAiOff");
      // Без ИИ в причинах — прежний общий текст.
      expect(grantRefusalKey(checkGrant({ access: noAi, isOwner: false }, { insurance: "view", ai: "none" }, {}, { targetIsNew: true }))).toBe("errGrantTooMuch");
    });

    it("форма приглашения стартует с «ИИ выключен», если он выключен у выдающего", () => {
      expect(inviteInitialAccess(noAi)).toEqual({ ai: "none" });
      expect(inviteInitialAccess(manager)).toEqual({});
      expect(inviteInitialAccess(null)).toEqual({});
      // Стартовый набор проходит проверку выдачи — отказа «гарантированно» больше нет.
      expect(checkGrant({ access: noAi, isOwner: false }, inviteInitialAccess(noAi), {}, { targetIsNew: true }).ok).toBe(true);
    });

    it("владелец и админ ИИ выдают, даже если у них самих стоит «none»", () => {
      expect(checkGrant({ access: { ai: "none" }, isOwner: true }, {}, { ai: "none" }).ok).toBe(true);
      expect(checkGrant({ access: { admin: "edit", ai: "none" }, isOwner: false }, {}, {}, { targetIsNew: true }).ok).toBe(true);
    });
  });
});

describe("checkTarget", () => {
  const caller = { userId: "me", depotIds: ["d1"], full: false };
  const person = { userId: "p", isOwner: false, access: { fleet: "view" } as ModuleAccess, depotIds: ["d1"] };

  it("админу можно всё", () => {
    expect(checkTarget({ ...caller, full: true }, { ...person, userId: "me" })).toBeNull();
    expect(checkTarget({ ...caller, full: true }, { ...person, isOwner: true })).toBeNull();
  });

  it("свои права не меняет", () => {
    expect(checkTarget(caller, { ...person, userId: "me" })).toBe("errOwnAccess");
  });

  it("владельца и админа не трогает", () => {
    expect(checkTarget(caller, { ...person, isOwner: true })).toBe("errOwnerProtected");
    expect(checkTarget(caller, { ...person, access: { admin: "edit" } })).toBe("errAdminProtected");
  });

  it("человека только из чужих локаций не трогает", () => {
    expect(checkTarget(caller, { ...person, depotIds: ["d2"] })).toBe("errMemberOtherLocation");
  });

  it("человека, у которого есть хоть одна общая локация, — можно", () => {
    expect(checkTarget(caller, { ...person, depotIds: ["d2", "d1"] })).toBeNull();
  });

  describe("на весь аккаунт (отключить, удалить)", () => {
    it("человек только в моих локациях — можно", () => {
      expect(checkTarget({ ...caller, depotIds: ["d1", "d2"] }, { ...person, depotIds: ["d1", "d2"] }, { accountWide: true })).toBeNull();
    });

    it("есть хоть одна чужая локация — нельзя, хотя общая тоже есть", () => {
      expect(checkTarget(caller, { ...person, depotIds: ["d1", "d2"] }, { accountWide: true })).toBe("errMemberOtherLocation");
      // Для правки прав той же цели общей локации достаточно.
      expect(checkTarget(caller, { ...person, depotIds: ["d1", "d2"] })).toBeNull();
    });

    it("админу можно и на весь аккаунт", () => {
      expect(checkTarget({ ...caller, full: true }, { ...person, depotIds: ["d2"] }, { accountWide: true })).toBeNull();
    });
  });

  it("нового человека (без локаций) — можно", () => {
    expect(checkTarget(caller, { ...person, depotIds: [] })).toBeNull();
  });
});
