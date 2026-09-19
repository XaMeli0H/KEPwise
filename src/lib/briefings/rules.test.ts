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
} from "./rules";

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

  it("сотрудник без единой подписи — never", () => {
    const res = coverageGaps([base], [], briefings, "2026-09-16");
    expect(res.never).toEqual(["e1"]);
    expect(res.overdue).toEqual([]);
    expect(res.dueSoon).toEqual([]);
    expect(res.uncoveredRoles).toEqual([]);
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
      category: "arbeitsschutz" | "gesamtunterweisung" | "datenschutz" | "gleichbehandlung" | "ausweispflicht",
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
