import { describe, it, expect } from "vitest";
import type { BriefingParticipantStatus, BriefingStatus } from "@/types/database";
import {
  worksOn,
  participantsFor,
  cycleMonths,
  nextDueOn,
  lastCoverage,
  isCountedCoverage,
  briefingStatus,
  canClose,
  coverageGaps,
  coversRoles,
  eligibleFor,
  startsAfter,
  topicStatus,
  lastCoverageFor,
  FAHRER_JAHR_DEFERRAL_UNTIL, firstYearStart, isStaleDraft, STALE_DRAFT_DAYS } from "./rules";
import { todayIn } from "@/lib/i18n/datetime";

const base = {
  id: "e1", job_role: "driver" as const, is_active: true, birth_date: null,
  employed_since: null, internship_started_on: null, employed_until: null, archived_at: null,
};

describe("worksOn", () => {
  it("человек без дат считается работающим: у импорта дата контракта часто пуста", () => {
    expect(worksOn(base, "2026-09-16")).toBe(true);
  });
  it("стажёр без контракта работает от даты стажировки", () => {
    expect(worksOn({ ...base, internship_started_on: "2026-09-01" }, "2026-09-16")).toBe(true);
    expect(worksOn({ ...base, internship_started_on: "2026-10-01" }, "2026-09-16")).toBe(false);
  });
  it("принятый в день инструктажа попадает, уволенный в день инструктажа тоже", () => {
    expect(worksOn({ ...base, employed_since: "2026-09-16" }, "2026-09-16")).toBe(true);
    expect(worksOn({ ...base, employed_until: "2026-09-16" }, "2026-09-16")).toBe(true);
  });
  it("архивированный и неактивный не попадают", () => {
    expect(worksOn({ ...base, archived_at: "2026-09-01T10:00:00Z" }, "2026-09-16")).toBe(false);
    expect(worksOn({ ...base, is_active: false }, "2026-09-16")).toBe(false);
  });
});

describe("participantsFor", () => {
  it("называет причину, по которой человек не попал", () => {
    const res = participantsFor(
      [base, { ...base, id: "e2", job_role: "office" }, { ...base, id: "e3", is_active: false }],
      ["driver"], "2026-09-16");
    expect(res.included.map((r) => r.employee_id)).toEqual(["e1"]);
    expect(res.excluded).toEqual([
      { employee_id: "e2", reason: "other_role" },
      { employee_id: "e3", reason: "not_working" },
    ]);
  });
});

describe("cycleMonths", () => {
  it("до 18 — полгода (§ 29 Abs. 2 JArbSchG), возраст на дату инструктажа", () => {
    expect(cycleMonths({ ...base, birth_date: "2009-10-01" }, "2026-09-16")).toBe(6);
    expect(cycleMonths({ ...base, birth_date: "2008-09-16" }, "2026-09-16")).toBe(12);
  });
  it("без даты рождения — годовой цикл", () => {
    expect(cycleMonths(base, "2026-09-16")).toBe(12);
  });
});

describe("nextDueOn", () => {
  it("держит конец месяца: 31 августа + 6 месяцев = 28 февраля", () => {
    expect(nextDueOn("2025-08-31", 6)).toBe("2026-02-28");
  });
  it("29 февраля + 12 месяцев = 28 февраля", () => {
    expect(nextDueOn("2024-02-29", 12)).toBe("2025-02-28");
  });
});

describe("isCountedCoverage", () => {
  const participantStatuses: BriefingParticipantStatus[] = ["pending", "signed", "paper", "absent", "voided"];
  const briefingStatuses: BriefingStatus[] = ["draft", "closed", "annulled"];

  for (const p of participantStatuses) {
    for (const s of briefingStatuses) {
      const expected = (p === "signed" || p === "paper") && s === "closed";
      it(`${p} × ${s} → ${expected}`, () => {
        expect(isCountedCoverage(p, s)).toBe(expected);
      });
    }
  }
});

describe("lastCoverage", () => {
  const row = (
    date: string,
    months: 6 | 12,
    category: "arbeitsschutz" | "datenschutz" = "arbeitsschutz",
    participant_status: BriefingParticipantStatus = "signed",
    briefing_status: BriefingStatus = "closed",
  ) => ({ employee_id: "e1", briefing_date: date, cycle_months: months, category, participant_status, briefing_status });

  it("нет строк — null", () => {
    expect(lastCoverage([], "arbeitsschutz")).toBeNull();
  });
  it("берёт самую позднюю по briefing_date нужной категории", () => {
    const rows = [row("2024-01-10", 12), row("2025-06-01", 12), row("2025-01-01", 6)];
    expect(lastCoverage(rows, "arbeitsschutz")).toEqual(row("2025-06-01", 12));
  });
  it("другую категорию не берёт", () => {
    const rows = [row("2025-06-01", 12, "datenschutz")];
    expect(lastCoverage(rows, "arbeitsschutz")).toBeNull();
  });
  it("pending, absent и voided не считаются охватом", () => {
    const rows = [row("2026-01-01", 12, "arbeitsschutz", "pending"), row("2026-01-02", 12, "arbeitsschutz", "absent"), row("2026-01-03", 12, "arbeitsschutz", "voided")];
    expect(lastCoverage(rows, "arbeitsschutz")).toBeNull();
  });
  it("подпись из незакрытого или аннулированного инструктажа не считается", () => {
    const rows = [row("2026-01-01", 12, "arbeitsschutz", "signed", "draft"), row("2026-01-02", 12, "arbeitsschutz", "paper", "annulled")];
    expect(lastCoverage(rows, "arbeitsschutz")).toBeNull();
  });
  it("более поздняя, но не считающаяся строка не перекрывает валидную", () => {
    const rows = [row("2026-06-01", 12, "arbeitsschutz", "signed", "closed"), row("2026-08-01", 12, "arbeitsschutz", "pending")];
    expect(lastCoverage(rows, "arbeitsschutz")).toEqual(row("2026-06-01", 12));
  });
});

describe("briefingStatus", () => {
  const row = (date: string, months: 6 | 12) => ({ briefing_date: date, cycle_months: months, category: "arbeitsschutz" as const });
  it("нет подписи — never", () => expect(briefingStatus(null, "2026-09-16")).toBe("never"));
  it("за 30 дней до срока — due_soon", () =>
    expect(briefingStatus(row("2025-10-10", 12), "2026-09-16")).toBe("due_soon"));
  it("после срока — overdue", () =>
    expect(briefingStatus(row("2025-09-01", 12), "2026-09-16")).toBe("overdue"));
  it("задолго до срока — ok", () =>
    expect(briefingStatus(row("2026-06-01", 12), "2026-09-16")).toBe("ok"));
  it("today === due — due_soon, не overdue", () =>
    expect(briefingStatus(row("2025-09-16", 12), "2026-09-16")).toBe("due_soon"));
  it("разовая тема с подписью — ok навсегда, срока у неё нет", () => {
    // Защита данных, равное обращение и документы при себе проводятся один раз
    // при приёме на работу. Через три года человек с подписью не просрочен —
    // повтора закон не требует, и требовать его от фирмы программа не вправе.
    const signed = {
      briefing_date: "2023-04-01",
      cycle_months: 12 as const,
      category: "datenschutz" as const,
    };
    expect(briefingStatus(signed, "2026-09-16")).toBe("ok");
  });
});

describe("canClose", () => {
  const b = { category: "arbeitsschutz" as const, delivery_mode: "praesenz" as const,
    comprehension_checked: false, questions_logged: false };
  it("не закрывает, пока кто-то не отмечен", () => {
    expect(canClose(b, [{ status: "signed" }, { status: "pending" }]))
      .toEqual({ ok: false, code: "briefingParticipantsPending" });
  });
  it("дистанционный формат требует понимания и вопросов", () => {
    expect(canClose({ ...b, delivery_mode: "material_plus_gespraech" }, [{ status: "signed" }]))
      .toEqual({ ok: false, code: "briefingProofIncomplete" });
  });
  it("опасные вещества — только очно (§ 14 Abs. 2 GefStoffV)", () => {
    expect(canClose({ ...b, category: "gefahrstoffe", delivery_mode: "video_live" }, [{ status: "signed" }]))
      .toEqual({ ok: false, code: "briefingOralRequired" });
  });
  it("очный формат с отмеченными участниками закрывается", () => {
    expect(canClose(b, [{ status: "signed" }, { status: "absent" }])).toEqual({ ok: true });
  });
  it("отменённые подписи не считаются участниками", () => {
    expect(canClose(b, [{ status: "voided" }])).toEqual({ ok: false, code: "briefingNoParticipants" });
  });
  it("без выбранного формата закрыть нельзя", () => {
    expect(canClose({ ...b, delivery_mode: null }, [{ status: "signed" }]))
      .toEqual({ ok: false, code: "briefingProofIncomplete" });
  });
});

describe("coverageGaps", () => {
  const briefings = [
    { category: "arbeitsschutz" as const, job_roles: ["driver" as const], status: "closed" as const },
  ];

  it("сотрудник без единой подписи — never (и тема 8 у водителя в отсрочке — «скоро»)", () => {
    const res = coverageGaps([base], [], briefings, "2026-09-16");
    expect(res.never).toEqual(["e1"]);
    expect(res.overdue).toEqual([]);
    // Тема 8 без подписи до 31.12.2026 — жёлтая (ответ владельца 28.09, п. 5).
    expect(res.dueSoon).toEqual(["e1"]);
    expect(res.uncoveredRoles).toEqual([]);
  });

  it("тему 8 с офиса не спрашивают: у офисного без подписей нет «скоро» по ней", () => {
    const office = { ...base, job_role: "office" as const };
    const res = coverageGaps([office], [], [], "2026-09-16");
    expect(res.never).toEqual(["e1"]);
    expect(res.dueSoon).toEqual([]);
  });

  it("поимённая ведомость не гасит «должность без инструктажа» и не расширяет свою тему на должность", () => {
    const people = {
      category: "arbeitsschutz" as const,
      job_roles: ["driver" as const],
      status: "closed" as const,
      participant_mode: "people" as const,
    };
    const colleague = { ...base, id: "e2" };
    const rows = [
      { employee_id: "e1", category: "arbeitsschutz" as const, briefing_date: "2026-09-01", cycle_months: 12 as const, participant_status: "signed" as const, briefing_status: "closed" as const },
    ];
    const res = coverageGaps([base, colleague], rows, [people], "2026-09-16");
    expect(res.uncoveredRoles).toEqual(["driver"]);
    // Коллега без «arbeitsschutz» не становится должником по чужой поимённой теме:
    // он в never только из-за обязательных тем, как и e1.
    expect(coversRoles(people)).toBe(false);
    expect(coversRoles({ participant_mode: "roles" })).toBe(true);
    expect(coversRoles({ hire_employee_id: "e1" })).toBe(false);
  });

  it("должность без единого закрытого инструктажа — uncoveredRoles", () => {
    const office = { ...base, id: "e2", job_role: "office" as const };
    const res = coverageGaps([base, office], [], briefings, "2026-09-16");
    expect(res.uncoveredRoles).toEqual(["office"]);
    // По СВОЕЙ теме (арбайтсшутц) office пропуском не считается: по его
    // должности её ни разу не проводили, и это отдельная проблема
    // (uncoveredRoles), а не «просрочен». Но четыре обязательные темы
    // обязательны каждому, поэтому в never он всё равно попадает — из-за них.
    expect(res.never).toEqual(["e1", "e2"]);
  });

  it("все подписи на месте — человек вне списков", () => {
    // Чист тот, у кого есть и своя тема, и четыре обязательные. Раньше хватало
    // одной подписи: обязательные темы не спрашивались вовсе, пока фирма их не
    // проводила, и человек без единого годового инструктажа выглядел чистым.
    const signed = (
      category:
        | "arbeitsschutz"
        | "gesamtunterweisung"
        | "datenschutz"
        | "gleichbehandlung"
        | "ausweispflicht"
        | "fahrer_jahresunterweisung",
      date: string,
    ) => ({
      employee_id: "e1", category, briefing_date: date, cycle_months: 12 as const,
      participant_status: "signed" as const, briefing_status: "closed" as const,
    });
    const rows = [
      signed("arbeitsschutz", "2026-06-01"),
      signed("gesamtunterweisung", "2026-06-01"),
      // Разовые — при приёме, два года назад, и это по-прежнему в порядке.
      signed("datenschutz", "2024-01-15"),
      signed("gleichbehandlung", "2024-01-15"),
      signed("ausweispflicht", "2024-01-15"),
      // Водителю — ещё тема 8.
      signed("fahrer_jahresunterweisung", "2026-06-01"),
    ];
    const res = coverageGaps([base], rows, briefings, "2026-09-16");
    expect(res.never).toEqual([]);
    expect(res.overdue).toEqual([]);
    expect(res.dueSoon).toEqual([]);
  });

  it("обязательные темы спрашиваются с фирмы, которая не проводила ничего", () => {
    // Ни одной ведомости и ни одной подписи: человек — пропуск по всем четырём
    // обязательным темам, а не «нечего считать».
    const res = coverageGaps([base], [], [], "2026-09-16");
    expect(res.never).toEqual(["e1"]);
    expect(res.uncoveredRoles).toEqual(["driver"]);
  });

  it("приёмная ведомость не закрывает должность: она заведена на одного человека", () => {
    // Должность попала в приёмную ведомость только потому, что колонка
    // обязательна. Считать её ролевой — значит погасить для всей фирмы строку
    // «по этой должности не было ни одного инструктажа» после первого же
    // инструктажа одному новичку.
    const hire = {
      category: "arbeitsschutz" as const,
      job_roles: ["driver" as const],
      status: "closed" as const,
      hire_employee_id: "e1",
    };
    const res = coverageGaps([base], [], [hire], "2026-09-16");
    expect(res.uncoveredRoles).toEqual(["driver"]);
  });

  it("неотфильтрованная строка (pending/voided/из аннулированного) не маскирует пропуск как охват", () => {
    const rows = [
      { employee_id: "e1", category: "arbeitsschutz" as const, briefing_date: "2026-09-01", cycle_months: 12 as const, participant_status: "pending" as const, briefing_status: "closed" as const },
      { employee_id: "e1", category: "arbeitsschutz" as const, briefing_date: "2026-09-02", cycle_months: 12 as const, participant_status: "voided" as const, briefing_status: "closed" as const },
      { employee_id: "e1", category: "arbeitsschutz" as const, briefing_date: "2026-09-03", cycle_months: 12 as const, participant_status: "signed" as const, briefing_status: "annulled" as const },
    ];
    const res = coverageGaps([base], rows, briefings, "2026-09-16");
    expect(res.never).toEqual(["e1"]);
  });

  it("архивированный сотрудник не создаёт разрыва", () => {
    const gone = { ...base, id: "e9", archived_at: "2026-01-01T00:00:00Z" };
    const res = coverageGaps([gone], [], briefings, "2026-09-16");
    expect(res.never).toEqual([]);
    expect(res.uncoveredRoles).toEqual([]);
  });
});

describe("eligibleFor — кого можно выбрать поимённо", () => {
  it("будущий старт — можно: § 12 ArbSchG велит инструктировать ДО начала работы", () => {
    const future = { ...base, employed_since: "2026-10-01" };
    expect(eligibleFor(future, "2026-09-16")).toBe(true);
    expect(worksOn(future, "2026-09-16")).toBe(false);
    expect(startsAfter(future, "2026-09-16")).toBe("2026-10-01");
    expect(startsAfter(base, "2026-09-16")).toBeNull();
  });
  it("уволен до даты ведомости — нельзя; уволен в тот же день или позже — можно", () => {
    expect(eligibleFor({ ...base, employed_until: "2026-09-15" }, "2026-09-16")).toBe(false);
    expect(eligibleFor({ ...base, employed_until: "2026-09-16" }, "2026-09-16")).toBe(true);
    expect(eligibleFor({ ...base, employed_until: "2026-09-30" }, "2026-09-16")).toBe(true);
  });
  it("архив и неактивный исключены так же, как в worksOn", () => {
    for (const e of [{ ...base, archived_at: "2026-01-01T00:00:00Z" }, { ...base, is_active: false }]) {
      expect(eligibleFor(e, "2026-09-16")).toBe(false);
      expect(worksOn(e, "2026-09-16")).toBe(false);
    }
  });
});

describe("topicStatus — тема 8: отсрочка и первый год", () => {
  const t8 = "fahrer_jahresunterweisung" as const;
  const hired2020 = { ...base, employed_since: "2020-01-01" };

  it("срок отсрочки записан одной константой", () => {
    expect(FAHRER_JAHR_DEFERRAL_UNTIL).toBe("2026-12-31");
  });

  it("31.12.2026 включительно — жёлтая, 01.01.2027 — красная", () => {
    expect(topicStatus(hired2020, [], t8, "2026-12-31")).toMatchObject({ status: "due_soon", dueOn: "2026-12-31" });
    expect(topicStatus(hired2020, [], t8, "2027-01-01")).toMatchObject({ status: "never", dueOn: "2026-12-31" });
  });

  it("граница — по дню в поясе организации, а не по UTC", () => {
    // 31.12.2026 23:30 UTC — в Берлине уже 1 января 2027: тема краснеет.
    const instant = new Date("2026-12-31T23:30:00Z");
    const berlin = todayIn("Europe/Berlin", instant);
    expect(berlin).toBe("2027-01-01");
    expect(topicStatus(hired2020, [], t8, berlin).status).toBe("never");
    // А в Лиссабоне (UTC+0 зимой) ещё 31 декабря — жёлтая.
    const lisbon = todayIn("Europe/Lisbon", instant);
    expect(lisbon).toBe("2026-12-31");
    expect(topicStatus(hired2020, [], t8, lisbon).status).toBe("due_soon");
  });

  it("новый водитель: первый раз — в течение года от начала работы (ответ владельца 28.09, п. 3)", () => {
    const newDriver = { ...base, employed_since: "2027-03-01" };
    // DT5: до последних 30 дней первого года — спокойное «провести до …».
    expect(topicStatus(newDriver, [], t8, "2027-06-01")).toMatchObject({
      status: "ok",
      dueOn: "2028-03-01",
      firstDue: true,
      last: null,
    });
    // За 30 дней до конца года — жёлтое, после — красное.
    expect(topicStatus(newDriver, [], t8, "2028-01-31")).toMatchObject({ status: "due_soon", dueOn: "2028-03-01" });
    expect(topicStatus(newDriver, [], t8, "2028-01-30").status).toBe("ok");
    expect(topicStatus(newDriver, [], t8, "2028-03-02").status).toBe("never");
  });

  it("DT5: переведённый в водители — первый год от смены должности, а не от начала работы", () => {
    const moved = { ...base, employed_since: "2020-01-01", job_role_since: "2027-02-10" };
    expect(topicStatus(moved, [], t8, "2027-05-01")).toMatchObject({ status: "ok", dueOn: "2028-02-10", firstDue: true });
    // Без даты смены (перевели до 28.09.2026) — от начала работы, то есть в отсрочке.
    expect(topicStatus({ ...base, employed_since: "2020-01-01" }, [], t8, "2026-10-01")).toMatchObject({
      status: "due_soon",
      dueOn: "2026-12-31",
    });
    expect(firstYearStart({ ...base, employed_since: "2027-06-01", job_role_since: "2027-02-10" })).toBe("2027-06-01");
  });

  it("DT5: первый год кончается раньше отсрочки — жёлтое до 31.12.2026 (ответ владельца 5)", () => {
    const early = { ...base, employed_since: "2025-11-01" };
    expect(topicStatus(early, [], t8, "2026-10-01")).toMatchObject({ status: "due_soon", dueOn: "2026-12-31" });
  });

  it("с подписью — обычный годовой цикл", () => {
    const rows = [
      { employee_id: "e1", category: t8, briefing_date: "2026-10-01", cycle_months: 12 as const, participant_status: "signed" as const, briefing_status: "closed" as const },
    ];
    expect(topicStatus(hired2020, rows, t8, "2027-01-15")).toMatchObject({ status: "ok", dueOn: "2027-10-01" });
    expect(topicStatus(hired2020, rows, t8, "2027-10-02").status).toBe("overdue");
  });

  it("прочие темы без подписи — красные сразу, без отсрочки", () => {
    expect(topicStatus(hired2020, [], "gesamtunterweisung", "2026-09-16")).toMatchObject({ status: "never", dueOn: null });
  });
});

describe("lastCoverageFor — бланк по должности", () => {
  const row = (variant: "" | "driver" | "office" | "workshop" | undefined, date: string) => ({
    employee_id: "e1", category: "gesamtunterweisung" as const, briefing_date: date, cycle_months: 12 as const,
    participant_status: "signed" as const, briefing_status: "closed" as const, variant,
  });
  it("подпись под бланком другой должности не засчитывается, неизвестный бланк — засчитывается", () => {
    expect(lastCoverageFor([row("office", "2026-06-01")], "gesamtunterweisung", "driver")).toBeNull();
    expect(lastCoverageFor([row("driver", "2026-06-01")], "gesamtunterweisung", "foreman")?.briefing_date).toBe("2026-06-01");
    expect(lastCoverageFor([row("", "2026-06-01")], "gesamtunterweisung", "driver")?.briefing_date).toBe("2026-06-01");
    expect(lastCoverageFor([row(undefined, "2026-06-01")], "gesamtunterweisung", "mechanic")?.briefing_date).toBe("2026-06-01");
  });
  it("должность «другое» бланка не задаёт — засчитывается любой", () => {
    expect(lastCoverageFor([row("office", "2026-06-01")], "gesamtunterweisung", "other")?.briefing_date).toBe("2026-06-01");
  });
  it("после смены должности — самая свежая подпись ПОД НУЖНЫМ бланком", () => {
    const rows = [row("driver", "2025-06-01"), row("office", "2026-06-01")];
    expect(lastCoverageFor(rows, "gesamtunterweisung", "driver")?.briefing_date).toBe("2025-06-01");
  });
});

describe("DT3: подпись под бланком другой должности", () => {
  const driver = {
    id: "e1", job_role: "driver" as const, is_active: true, birth_date: null, employed_since: "2020-01-01",
    internship_started_on: null, employed_until: null, archived_at: null,
  };
  const office = [
    { employee_id: "e1", category: "gesamtunterweisung" as const, briefing_date: "2026-06-01", cycle_months: 12 as const,
      participant_status: "signed" as const, briefing_status: "closed" as const, variant: "office" as const },
  ];
  it("не «никогда» и не новичок: годовой долг с пометкой otherForm и датой той подписи", () => {
    expect(topicStatus(driver, office, "gesamtunterweisung", "2026-09-28")).toMatchObject({
      status: "overdue",
      otherForm: true,
      dueOn: null,
      last: { briefing_date: "2026-06-01" },
    });
  });
  it("разовая тема вариантов не знает — пометки нет", () => {
    expect(topicStatus(driver, [], "datenschutz", "2026-09-28").otherForm).toBeUndefined();
  });
});

describe("DT1: забытый черновик", () => {
  it(`старше ${STALE_DRAFT_DAYS} дней по дате ведомости — забытый, ровно ${STALE_DRAFT_DAYS} — ещё нет`, () => {
    expect(isStaleDraft("2026-07-29", "2026-09-28")).toBe(true);
    expect(isStaleDraft("2026-07-30", "2026-09-28")).toBe(false);
    expect(isStaleDraft("2026-09-28", "2026-09-28")).toBe(false);
  });
});
