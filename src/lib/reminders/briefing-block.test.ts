import { describe, it, expect } from "vitest";
import { briefingReminders, type BriefingReminderInput } from "./briefing-block";

const employee = (over: Partial<BriefingReminderInput["staff"][number]> = {}) => ({
  id: "e1",
  job_role: "driver" as const,
  is_active: true,
  birth_date: null,
  employed_since: "2020-01-01",
  internship_started_on: null,
  employed_until: null,
  archived_at: null,
  ...over,
});

describe("briefingReminders", () => {
  const today = "2026-09-17";

  it("принятый со следующего месяца в счёт не идёт — как и в составе ведомости", () => {
    // Правило «работает на эту дату» одно (worksOn) и для состава, и для
    // напоминаний. Пока блок фильтровал людей своим кодом, он не проверял, начал
    // ли человек работать: будущий сотрудник попадал в красную строку «без
    // инструктажа», хотя ни в ведомость, ни в блок долгов на экране не входит —
    // и цифры на двух экранах спорили друг с другом.
    const out = briefingReminders({
      staff: [employee(), employee({ id: "e2", employed_since: "2026-10-01" })],
      briefings: [{ category: "arbeitsschutz", job_roles: ["driver"], status: "closed" }],
      coverage: [
        {
          employee_id: "e1",
          category: "arbeitsschutz",
          briefing_date: "2025-09-01",
          cycle_months: 12,
          participant_status: "signed",
          briefing_status: "closed",
        },
      ],
      today,
    });
    expect(out).toHaveLength(1);
    expect(out[0].key).toBe("briefing-arbeitsschutz-overdue");
    // Ровно один просроченный: будущего сотрудника здесь быть не должно ни как
    // просроченного, ни как «ни разу не инструктированного».
    expect(out[0].detail).toBe("1");
  });

  it("организация без инструктажей не получает ни одного напоминания", () => {
    // Иначе новая компания краснеет в первый же день, а сроки ТО и страховок
    // тонут в строках про то, чего она ещё не начинала.
    expect(
      briefingReminders({ staff: [employee(), employee({ id: "e2" })], briefings: [], coverage: [], today }),
    ).toEqual([]);
  });

  it("после закрытого инструктажа годовой давности — ОДНА красная строка на группу", () => {
    const out = briefingReminders({
      staff: [employee(), employee({ id: "e2" }), employee({ id: "e3" })],
      briefings: [{ category: "arbeitsschutz", job_roles: ["driver"], status: "closed" }],
      coverage: [
        {
          employee_id: "e1",
          category: "arbeitsschutz",
          briefing_date: "2025-09-01",
          cycle_months: 12,
          participant_status: "signed",
          briefing_status: "closed",
        },
        {
          employee_id: "e2",
          category: "arbeitsschutz",
          briefing_date: "2025-09-01",
          cycle_months: 12,
          participant_status: "signed",
          briefing_status: "closed",
        },
        {
          employee_id: "e3",
          category: "arbeitsschutz",
          briefing_date: "2025-09-01",
          cycle_months: 12,
          participant_status: "paper",
          briefing_status: "closed",
        },
      ],
      today,
    });
    // Строка на человека утопила бы ленту: через год после первого инструктажа
    // краснеют разом все водители компании.
    expect(out).toHaveLength(1);
    expect(out[0].key).toBe("briefing-arbeitsschutz-overdue");
    expect(out[0].severity).toBe("red");
    expect(out[0].category).toBe("briefing");
    expect(out[0].detail).toContain("3");
    expect(out[0].href).toBe("/compliance-management/briefings");
  });

  it("неохваченный вовсе — своя красная строка: § 12 ArbSchG требует инструктаж до начала работы", () => {
    const out = briefingReminders({
      staff: [employee(), employee({ id: "e2" })],
      briefings: [{ category: "arbeitsschutz", job_roles: ["driver"], status: "closed" }],
      coverage: [
        {
          employee_id: "e1",
          category: "arbeitsschutz",
          briefing_date: today,
          cycle_months: 12,
          participant_status: "signed",
          briefing_status: "closed",
        },
      ],
      today,
    });
    expect(out.map((r) => r.key)).toEqual(["briefing-arbeitsschutz-never"]);
    expect(out[0].detail).toContain("1");
  });

  it("за месяц до срока — жёлтая строка, не красная", () => {
    const out = briefingReminders({
      staff: [employee()],
      briefings: [{ category: "arbeitsschutz", job_roles: ["driver"], status: "closed" }],
      coverage: [
        {
          employee_id: "e1",
          category: "arbeitsschutz",
          briefing_date: "2025-10-10",
          cycle_months: 12,
          participant_status: "signed",
          briefing_status: "closed",
        },
      ],
      today,
    });
    expect(out).toHaveLength(1);
    expect(out[0].key).toBe("briefing-arbeitsschutz-due-soon");
    expect(out[0].severity).toBe("yellow");
  });

  it("отсутствовавший не считается охваченным: подпись — единственное доказательство", () => {
    const out = briefingReminders({
      staff: [employee()],
      briefings: [{ category: "arbeitsschutz", job_roles: ["driver"], status: "closed" }],
      coverage: [
        {
          employee_id: "e1",
          category: "arbeitsschutz",
          briefing_date: today,
          cycle_months: 12,
          participant_status: "absent",
          briefing_status: "closed",
        },
      ],
      today,
    });
    expect(out.map((r) => r.key)).toEqual(["briefing-arbeitsschutz-never"]);
  });

  it("черновик не даёт охвата: пока ведомость не закрыта, доказательства нет", () => {
    const out = briefingReminders({
      staff: [employee()],
      briefings: [
        { category: "arbeitsschutz", job_roles: ["driver"], status: "closed" },
        { category: "arbeitsschutz", job_roles: ["driver"], status: "draft" },
      ],
      coverage: [
        {
          employee_id: "e1",
          category: "arbeitsschutz",
          briefing_date: today,
          cycle_months: 12,
          participant_status: "signed",
          briefing_status: "draft",
        },
      ],
      today,
    });
    expect(out.map((r) => r.key)).toEqual(["briefing-arbeitsschutz-never"]);
  });

  it("должность, по которой инструктажей не было, в напоминания не попадает — о ней говорит экран", () => {
    const out = briefingReminders({
      staff: [employee({ id: "office-1", job_role: "office" })],
      briefings: [{ category: "arbeitsschutz", job_roles: ["driver"], status: "closed" }],
      coverage: [],
      today,
    });
    expect(out).toEqual([]);
  });

  it("несовершеннолетний просрочен через полгода, а не через год", () => {
    const out = briefingReminders({
      staff: [employee({ birth_date: "2009-10-01" })],
      briefings: [{ category: "fahrer_uvv", job_roles: ["driver"], status: "closed" }],
      coverage: [
        {
          employee_id: "e1",
          category: "fahrer_uvv",
          briefing_date: "2026-01-10",
          cycle_months: 6,
          participant_status: "signed",
          briefing_status: "closed",
        },
      ],
      today,
    });
    expect(out.map((r) => r.key)).toEqual(["briefing-fahrer_uvv-overdue"]);
  });
});
