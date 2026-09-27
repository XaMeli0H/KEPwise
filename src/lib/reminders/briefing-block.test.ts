import { describe, it, expect } from "vitest";
import { briefingReminders, type BriefingReminderInput } from "./briefing-block";
import type { Reminder } from "./query";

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

/**
 * Строки одной темы. Четыре обязательные темы годового цикла краснеют у любой
 * фирмы, которая их не проводила, поэтому рядом со строками проверяемой темы в
 * выдаче всегда стоят и они — проверки своей темы смотрят только на неё.
 * Правило самих обязательных проверяется отдельным блоком ниже.
 */
const own = (out: Reminder[], category: string) =>
  out.filter((r) => r.key.startsWith(`briefing-${category}-`));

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
    const rows = own(out, "arbeitsschutz");
    expect(rows).toHaveLength(1);
    expect(rows[0].key).toBe("briefing-arbeitsschutz-overdue");
    // Ровно один просроченный: будущего сотрудника здесь быть не должно ни как
    // просроченного, ни как «ни разу не инструктированного».
    expect(rows[0].detail).toBe("1");
    // И по обязательным темам он тоже не считается — работает только e1.
    expect(own(out, "gesamtunterweisung")[0].detail).toBe("1");
  });

  it("свои темы у фирмы без инструктажей молчат — краснеют только обязательные", () => {
    // Раньше молчало всё: иначе новая компания краснела в первый же день. Для
    // своих тем правило осталось, для обязательных — нет: § 12 ArbSchG требует
    // инструктаж до начала работы, и фирма должна узнать это сразу.
    const out = briefingReminders({
      staff: [employee(), employee({ id: "e2" })],
      briefings: [],
      coverage: [],
      today,
    });
    const red = out.filter((r) => r.severity === "red");
    expect(red.map((r) => r.key)).toEqual([
      "briefing-gesamtunterweisung-never",
      "briefing-datenschutz-never",
      "briefing-gleichbehandlung-never",
      "briefing-ausweispflicht-never",
    ]);
    // Оба работающих сотрудника, а не должность: тема касается каждого.
    expect(red.every((r) => r.detail === "2")).toBe(true);
    // Тема 8 у водителей до 31.12.2026 — жёлтая строка, не красная (28.09, п. 5).
    expect(own(out, "fahrer_jahresunterweisung").map((r) => [r.key, r.severity])).toEqual([
      ["briefing-fahrer_jahresunterweisung-due-soon", "yellow"],
    ]);
  });

  it("обязательная тема спрашивается и с должности, по которой ведомостей не было", () => {
    // Общий инструктаж, защита данных, равное обращение и документы при себе
    // обязательны всем, а не только водителям из прошлых ведомостей.
    const out = briefingReminders({
      staff: [employee({ id: "office-1", job_role: "office" })],
      briefings: [{ category: "gesamtunterweisung", job_roles: ["driver"], status: "closed" }],
      coverage: [],
      today,
    });
    expect(own(out, "gesamtunterweisung").map((r) => r.detail)).toEqual(["1"]);
  });

  it("разовая тема после подписи молчит навсегда — повтора закон не требует", () => {
    // Защита данных, равное обращение и документы при себе проводятся один раз
    // при приёме. Через три года человек с подписью не просрочен.
    const signedLongAgo = (category: "datenschutz" | "gleichbehandlung" | "ausweispflicht") => ({
      employee_id: "e1",
      category,
      briefing_date: "2023-04-01",
      cycle_months: 12 as const,
      participant_status: "signed" as const,
      briefing_status: "closed" as const,
    });
    const out = briefingReminders({
      staff: [employee()],
      briefings: [],
      coverage: [
        signedLongAgo("datenschutz"),
        signedLongAgo("gleichbehandlung"),
        signedLongAgo("ausweispflicht"),
      ],
      today,
    });
    expect(out.filter((r) => r.severity === "red").map((r) => r.key)).toEqual(["briefing-gesamtunterweisung-never"]);
  });

  it("общий инструктаж через год краснеет: он единственный из обязательных повторяется", () => {
    const out = briefingReminders({
      staff: [employee()],
      briefings: [],
      coverage: [
        {
          employee_id: "e1",
          category: "gesamtunterweisung",
          briefing_date: "2025-09-01",
          cycle_months: 12,
          participant_status: "signed",
          briefing_status: "closed",
        },
      ],
      today,
    });
    expect(own(out, "gesamtunterweisung").map((r) => r.key)).toEqual([
      "briefing-gesamtunterweisung-overdue",
    ]);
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
    const rows = own(out, "arbeitsschutz");
    expect(rows).toHaveLength(1);
    expect(rows[0].key).toBe("briefing-arbeitsschutz-overdue");
    expect(rows[0].severity).toBe("red");
    expect(rows[0].category).toBe("briefing");
    expect(rows[0].detail).toContain("3");
    expect(rows[0].href).toBe("/compliance-management/briefings");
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
    const rows = own(out, "arbeitsschutz");
    expect(rows.map((r) => r.key)).toEqual(["briefing-arbeitsschutz-never"]);
    expect(rows[0].detail).toContain("1");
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
    const rows = own(out, "arbeitsschutz");
    expect(rows).toHaveLength(1);
    expect(rows[0].key).toBe("briefing-arbeitsschutz-due-soon");
    expect(rows[0].severity).toBe("yellow");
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
    expect(own(out, "arbeitsschutz").map((r) => r.key)).toEqual(["briefing-arbeitsschutz-never"]);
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
    expect(own(out, "arbeitsschutz").map((r) => r.key)).toEqual(["briefing-arbeitsschutz-never"]);
  });

  it("своя должность, по которой инструктажей не было, в напоминания не попадает — о ней говорит экран", () => {
    const out = briefingReminders({
      staff: [employee({ id: "office-1", job_role: "office" })],
      briefings: [{ category: "arbeitsschutz", job_roles: ["driver"], status: "closed" }],
      coverage: [],
      today,
    });
    expect(own(out, "arbeitsschutz")).toEqual([]);
  });

  it("приёмная ведомость не делает свою тему общей для должности", () => {
    const staff = [employee(), employee({ id: "e2" })];
    const row = {
      category: "ladungssicherung" as const,
      job_roles: ["driver" as const],
      status: "closed" as const,
    };

    // Ролевая ведомость по теме: тема спрашивается со всех водителей.
    const asRole = briefingReminders({ staff, briefings: [row], coverage: [], today });
    expect(own(asRole, "ladungssicherung").map((r) => r.key)).toEqual([
      "briefing-ladungssicherung-never",
    ]);

    // Та же запись, заведённая на одного новичка, молчит: иначе инструктаж,
    // проведённый одному человеку при приёме, внезапно потребовался бы со всей
    // должности.
    const asHire = briefingReminders({
      staff,
      briefings: [{ ...row, hire_employee_id: "e2" }],
      coverage: [],
      today,
    });
    expect(own(asHire, "ladungssicherung")).toEqual([]);
  });

  it("за 30 дней до конца годового цикла — одна строка на фирму с ближайшей датой", () => {
    // § 3.6 спека: «Годовой инструктаж: N человек до <дата>». Красные строки
    // выше говорят СКОЛЬКО, эта — КОГДА: без даты менеджер не знает, есть у
    // него неделя или месяц, чтобы собрать людей.
    const annual = (employee_id: string, briefing_date: string) => ({
      employee_id,
      category: "gesamtunterweisung" as const,
      briefing_date,
      cycle_months: 12 as const,
      participant_status: "signed" as const,
      briefing_status: "closed" as const,
    });
    const out = briefingReminders({
      staff: [employee(), employee({ id: "e2" })],
      briefings: [],
      // e1 истекает 10.10.2026, e2 — 25.09.2026: оба в окне 30 дней.
      coverage: [annual("e1", "2025-10-10"), annual("e2", "2025-09-25")],
      today,
    });
    // Одна строка «скоро срок» на тему — и в ней ближайшая дата, а не вторая строка.
    const row = out.find((r) => r.key === "briefing-gesamtunterweisung-due-soon")!;
    expect(row).toBeDefined();
    expect(row.severity).toBe("yellow");
    expect(row.actionRequired).toBe(true);
    expect(row.titleParams?.count).toBe("2");
    expect(row.detailKey).toBe("remBriefingAnnualWindowDue");
    // Ближайшая дата, а не самая дальняя: раньше всех надо успеть к ней.
    expect(row.detailDate).toBe("2026-09-25");
    expect(out.some((r) => r.key === "briefing-annual-window")).toBe(false);
  });

  it("просроченным окно не обещает срока — строки «до даты» нет", () => {
    const out = briefingReminders({
      staff: [employee()],
      briefings: [],
      coverage: [
        {
          employee_id: "e1",
          category: "gesamtunterweisung",
          briefing_date: "2025-01-10",
          cycle_months: 12,
          participant_status: "signed",
          briefing_status: "closed",
        },
      ],
      today,
    });
    expect(out.some((r) => r.key === "briefing-gesamtunterweisung-due-soon" && r.detailDate)).toBe(false);
  });

  it("фирма без инструктажей вовсе: красные строки есть, даты срока нет — считать не от чего", () => {
    const out = briefingReminders({ staff: [employee()], briefings: [], coverage: [], today });
    expect(out.some((r) => r.detailKey === "remBriefingAnnualWindowDue")).toBe(false);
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
    expect(own(out, "fahrer_uvv").map((r) => r.key)).toEqual(["briefing-fahrer_uvv-overdue"]);
  });

  describe("тема 8 — ежегодный инструктаж водителя доставки", () => {
    it("красная строка после 31.12.2026 считает только водителей", () => {
      const out = briefingReminders({
        staff: [
          employee(),
          employee({ id: "e2" }),
          employee({ id: "office", job_role: "office" }),
          // Vorarbeiter — не водитель: тема 8 только водителям (28.09, п. 4).
          employee({ id: "foreman", job_role: "foreman" }),
        ],
        briefings: [],
        coverage: [],
        today: "2027-01-01",
      });
      const rows = own(out, "fahrer_jahresunterweisung");
      expect(rows.map((r) => r.key)).toEqual(["briefing-fahrer_jahresunterweisung-never"]);
      expect(rows[0].severity).toBe("red");
      expect(rows[0].detail).toBe("2");
    });

    it("до срока — жёлтая строка по тем же водителям", () => {
      const out = briefingReminders({
        staff: [employee(), employee({ id: "office", job_role: "office" })],
        briefings: [],
        coverage: [],
        today: "2026-12-31",
      });
      const rows = own(out, "fahrer_jahresunterweisung");
      expect(rows.map((r) => [r.key, r.severity, r.titleParams?.count])).toEqual([
        ["briefing-fahrer_jahresunterweisung-due-soon", "yellow", "1"],
      ]);
    });

    it("своя тема, проведённая поимённо, не расширяет область на должность", () => {
      const out = briefingReminders({
        staff: [employee(), employee({ id: "e2" })],
        briefings: [
          { category: "brandschutz", job_roles: ["driver"], status: "closed", participant_mode: "people" },
        ],
        coverage: [
          {
            employee_id: "e1",
            category: "brandschutz",
            briefing_date: "2026-09-01",
            cycle_months: 12,
            participant_status: "signed",
            briefing_status: "closed",
          },
        ],
        today,
      });
      expect(own(out, "brandschutz")).toEqual([]);
    });
  });
});
