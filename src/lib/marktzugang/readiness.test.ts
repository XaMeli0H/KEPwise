import { describe, expect, it } from "vitest";
import { buildReadinessInput, computeReadiness, registrationReminder } from "./readiness";
import type { ReadinessInput } from "./readiness";
import { MA_DOCUMENT_TYPES } from "@/types/database";
import type { NachweisStatus } from "./nachweise";

const TODAY = "2026-08-30";

function allDocs(status: NachweisStatus): ReadinessInput["nachweise"] {
  return Object.fromEntries(MA_DOCUMENT_TYPES.map((t) => [t, status])) as ReadinessInput["nachweise"];
}

function input(patch: Partial<ReadinessInput> = {}): ReadinessInput {
  return {
    nachweise: allDocs("ok"),
    registration: { status: "registered", provisionalUntil: null },
    unknownEmployees: 0,
    profileComplete: true,
    today: TODAY,
    ...patch,
  };
}

describe("computeReadiness", () => {
  it("всё в порядке — 100 %, задач нет", () => {
    const r = computeReadiness(input());
    expect(r.percent).toBe(100);
    expect(r.tasks).toEqual([]);
  });

  it("не поданное заявление — красная задача", () => {
    const r = computeReadiness(input({ registration: { status: "not_submitted", provisionalUntil: null } }));
    const task = r.tasks.find((t) => t.key === "registration");
    expect(task?.severity).toBe("red");
    expect(task?.labelKey).toBe("maTaskNotSubmitted");
    expect(r.percent).toBeLessThan(100);
  });

  it("отказ — тоже красная задача", () => {
    const r = computeReadiness(input({ registration: { status: "rejected", provisionalUntil: null } }));
    expect(r.tasks.find((t) => t.key === "registration")?.labelKey).toBe("maTaskRejected");
  });

  it("истекающее временное разрешение — жёлтая задача", () => {
    const r = computeReadiness(
      input({ registration: { status: "provisional", provisionalUntil: "2026-10-01" } }),
    );
    const task = r.tasks.find((t) => t.key === "registration");
    expect(task?.severity).toBe("yellow");
    expect(task?.labelKey).toBe("maTaskProvisional");
  });

  it("истёкшее временное разрешение — красная задача", () => {
    const r = computeReadiness(
      input({ registration: { status: "provisional", provisionalUntil: "2026-08-01" } }),
    );
    expect(r.tasks.find((t) => t.key === "registration")?.severity).toBe("red");
  });

  it("временное разрешение с запасом больше 90 дней задачи не создаёт", () => {
    const r = computeReadiness(
      input({ registration: { status: "provisional", provisionalUntil: "2027-03-31" } }),
    );
    expect(r.tasks.find((t) => t.key === "registration")).toBeUndefined();
  });

  it("registered с непустым provisionalUntil (устаревший хвост даты) — задачи нет, кольцо 100 %", () => {
    // Реальный сценарий: был provisional до даты X, внесли в реестр, форма не
    // очистила дату. Ветвление обязано смотреть на СТАТУС, а не на дату.
    const r = computeReadiness(
      input({ registration: { status: "registered", provisionalUntil: "2026-12-31" } }),
    );
    expect(r.tasks.find((t) => t.key === "registration")).toBeUndefined();
    expect(r.percent).toBe(100);
  });

  it("submitted (подано, ещё не принято) — жёлтая задача, не проходит молча", () => {
    const r = computeReadiness(input({ registration: { status: "submitted", provisionalUntil: null } }));
    const task = r.tasks.find((t) => t.key === "registration");
    expect(task?.severity).toBe("yellow");
    expect(task?.labelKey).toBe("maTaskSubmitted");
  });

  it("provisional, ровно 90 дней до истечения — граница, задача есть (жёлтая)", () => {
    const r = computeReadiness(
      input({ registration: { status: "provisional", provisionalUntil: "2026-11-28" } }),
    );
    const task = r.tasks.find((t) => t.key === "registration");
    expect(task?.severity).toBe("yellow");
    expect(task?.labelKey).toBe("maTaskProvisional");
  });

  it("provisional без даты (provisionalUntil === null) — задачи нет по ветке provisional (данные неполны — минор, поведение сохранено)", () => {
    const r = computeReadiness(input({ registration: { status: "provisional", provisionalUntil: null } }));
    expect(r.tasks.find((t) => t.key === "registration")).toBeUndefined();
  });

  it("not_required засчитывается как пройденный пункт", () => {
    const r = computeReadiness(input({ nachweise: allDocs("not_required") }));
    expect(r.percent).toBe(100);
  });

  it("красные задачи идут первыми", () => {
    const r = computeReadiness(
      input({
        nachweise: { ...allDocs("ok"), finanzamt_unbedenklichkeit: "expired" },
        unknownEmployees: 2,
      }),
    );
    expect(r.tasks[0].severity).toBe("red");
  });

});

describe("buildReadinessInput", () => {
  const profile = {
    legal_form: "GmbH",
    street: "Hauptstr. 1",
    postal_code: "50667",
    city: "Köln",
    contact_name: "M. Ivanov",
    clients: ["GLS"],
    bnetza_status: "registered" as const,
    bnetza_provisional_until: null,
  };

  it("лицензии GüKG/EU и контроль BALM нужны только при авто >3,5 т; остальное — всегда", () => {
    const result = buildReadinessInput({
      unknownCount: 0,
      nachweiseData: { documents: [], gueterkraftRequired: false },
      profile,
      today: TODAY,
    });
    expect(result.nachweise.guekg_erlaubnis).toBe("not_required");
    expect(result.nachweise.eu_lizenz).toBe("not_required");
    expect(result.nachweise.balm_kontrolle).toBe("not_required");
    expect(result.nachweise.gewerbeanmeldung).toBe("missing");
    expect(result.nachweise.gefahrgut_beauftragter).toBe("missing");
  });

  it("с тяжёлым парком лицензия обязательна и считается по своему сроку", () => {
    const result = buildReadinessInput({
      unknownCount: 0,
      nachweiseData: {
        documents: [{ doc_type: "guekg_erlaubnis", issued_on: "2024-01-01", valid_until: "2029-01-01", created_at: "2024-01-01T00:00:00+00:00" }],
        gueterkraftRequired: true,
      },
      profile,
      today: TODAY,
    });
    expect(result.nachweise.guekg_erlaubnis).toBe("ok");
    expect(result.nachweise.eu_lizenz).toBe("missing");
  });

  it("«gibts nicht» закрывает позицию без файла — not_required", () => {
    const result = buildReadinessInput({
      unknownCount: 0,
      nachweiseData: {
        documents: [{ doc_type: "gefahrgut_beauftragter", issued_on: TODAY, valid_until: null, state: "not_applicable", created_at: `${TODAY}T00:00:00+00:00` }],
        gueterkraftRequired: false,
      },
      profile,
      today: TODAY,
    });
    expect(result.nachweise.gefahrgut_beauftragter).toBe("not_required");
  });

  it("без профиля считает его незаполненным, заявление неподанным, BNetzA-позиции не требует", () => {
    const result = buildReadinessInput(
      {
        unknownCount: 0,
        nachweiseData: { documents: [], gueterkraftRequired: false },
        profile: null,
        today: TODAY,
      },
    );
    expect(result.profileComplete).toBe(false);
    expect(result.registration.status).toBe("not_submitted");
    expect(result.nachweise.bnetza).toBe("not_required");
    expect(result.nachweise.bnetza_kontrolle).toBe("not_required");
  });
});

describe("registrationReminder", () => {
  it("не поданное заявление — красное напоминание maTaskNotSubmitted", () => {
    const r = registrationReminder(
      { bnetza_status: "not_submitted", bnetza_provisional_until: null },
      TODAY,
    );
    expect(r).toEqual({
      key: "ma-registration-not-submitted",
      severity: "red",
      labelKey: "maTaskNotSubmitted",
      daysUntil: null,
    });
  });

  it("нет профиля — трактуется как неподанное заявление", () => {
    const r = registrationReminder(null, TODAY);
    expect(r?.labelKey).toBe("maTaskNotSubmitted");
    expect(r?.severity).toBe("red");
  });

  it("provisional, до истечения ≤90 дней — жёлтое maTaskProvisional", () => {
    const r = registrationReminder(
      { bnetza_status: "provisional", bnetza_provisional_until: "2026-10-01" },
      TODAY,
    );
    expect(r).toEqual({
      key: "ma-registration-provisional",
      severity: "yellow",
      labelKey: "maTaskProvisional",
      daysUntil: 32,
    });
  });

  it("provisional, срок уже прошёл — красное maTaskProvisional", () => {
    const r = registrationReminder(
      { bnetza_status: "provisional", bnetza_provisional_until: "2026-08-01" },
      TODAY,
    );
    expect(r?.severity).toBe("red");
    expect(r?.labelKey).toBe("maTaskProvisional");
    expect(r?.daysUntil).toBeLessThan(0);
  });

  it("provisional, запас больше 90 дней — напоминания нет", () => {
    const r = registrationReminder(
      { bnetza_status: "provisional", bnetza_provisional_until: "2027-03-31" },
      TODAY,
    );
    expect(r).toBeNull();
  });

  it("registered — напоминания нет", () => {
    const r = registrationReminder({ bnetza_status: "registered", bnetza_provisional_until: null }, TODAY);
    expect(r).toBeNull();
  });

  it("registered с непустым provisionalUntil (устаревший хвост даты) — напоминания всё равно нет", () => {
    const r = registrationReminder(
      { bnetza_status: "registered", bnetza_provisional_until: "2026-12-31" },
      TODAY,
    );
    expect(r).toBeNull();
  });

  it("submitted — жёлтое напоминание maTaskSubmitted", () => {
    const r = registrationReminder({ bnetza_status: "submitted", bnetza_provisional_until: null }, TODAY);
    expect(r).toEqual({
      key: "ma-registration-submitted",
      severity: "yellow",
      labelKey: "maTaskSubmitted",
      daysUntil: null,
    });
  });

  it("provisional, ровно 90 дней до истечения — граница, жёлтое (входит)", () => {
    const r = registrationReminder(
      { bnetza_status: "provisional", bnetza_provisional_until: "2026-11-28" },
      TODAY,
    );
    expect(r?.daysUntil).toBe(90);
    expect(r?.severity).toBe("yellow");
  });

  it("отказ — красное напоминание maTaskRejected (услуги под запретом, молчать нельзя)", () => {
    const r = registrationReminder({ bnetza_status: "rejected", bnetza_provisional_until: null }, TODAY);
    expect(r).toEqual({
      key: "ma-registration-rejected",
      severity: "red",
      labelKey: "maTaskRejected",
      daysUntil: null,
    });
  });
});
