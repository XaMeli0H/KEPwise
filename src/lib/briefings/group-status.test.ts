// Цифры на кнопках групп и карточках тем — из той же карты покрытия, что и
// долги (спек 28.09, § 4.1): два ответа на один вопрос недопустимы.
import { describe, expect, it } from "vitest";
import { coverageMap } from "./coverage";
import { groupCounters, topicLine } from "./group-status";
import { topicFor } from "./template-library";
import type { BriefingEmployee, CoverageCandidate } from "./rules";
import type { BriefingCategory } from "@/types/database";

const today = "2026-09-20";
const person = (id: string, job_role: BriefingEmployee["job_role"]): BriefingEmployee => ({
  id,
  job_role,
  is_active: true,
  birth_date: null,
  employed_since: "2020-01-01",
  internship_started_on: null,
  employed_until: null,
  archived_at: null,
});
const signed = (employee_id: string, category: BriefingCategory, date: string): CoverageCandidate => ({
  employee_id,
  category,
  briefing_date: date,
  cycle_months: 12,
  participant_status: "signed",
  briefing_status: "closed",
});

describe("groupCounters / topicLine", () => {
  const staff = [person("d1", "driver"), person("d2", "driver"), person("o1", "office")];
  const rows = [
    signed("d1", "datenschutz", "2026-01-10"),
    signed("d1", "gleichbehandlung", "2026-01-10"),
    signed("d1", "ausweispflicht", "2026-01-10"),
    signed("d1", "gesamtunterweisung", "2025-10-10"), // истекает 10.10 — «скоро»
    signed("o1", "gesamtunterweisung", "2024-01-10"), // просрочен
  ];
  const map = coverageMap(staff, rows, today);

  it("счётчики в людях: Einarbeitung — без подписи по темам приёма", () => {
    const c = groupCounters(map);
    expect(c.einarbeitungWithout).toBe(2); // d2 и o1
    // DT10: теми же словами, что карточки — просрочено o1 (Gesamt просрочен),
    // никогда d2 (Gesamt нет), скоро d1.
    expect(c.jaehrlichOverdue).toBe(1);
    expect(c.jaehrlichNever).toBe(1);
    expect(c.jaehrlichSoon).toBe(1);
  });

  it("QA-7: итоги в людях — кого касается группа (для «Сотрудников пока нет»)", () => {
    const c = groupCounters(map);
    expect(c.einarbeitungTotal).toBe(3);
    expect(c.jaehrlichTotal).toBe(3);
    // Все подписаны у пустой фирмы — неправда: итог 0, а не «без подписи 0».
    const empty = groupCounters(coverageMap([], [], today));
    expect(empty.einarbeitungTotal).toBe(0);
    expect(empty.jaehrlichTotal).toBe(0);
    // Уволенный не входит в итог.
    const gone = groupCounters(coverageMap([{ ...person("g1", "driver"), is_active: false, employed_until: "2025-01-01" }], [], today));
    expect(gone.einarbeitungTotal).toBe(0);
  });

  it("строка темы считает только её аудиторию", () => {
    const dsgvo = topicLine(map, topicFor("datenschutz", "")!);
    expect(dsgvo).toMatchObject({ total: 3, done: 1 });
    expect(dsgvo.withoutIds.sort()).toEqual(["d2", "o1"]);

    const gDriver = topicLine(map, topicFor("gesamtunterweisung", "driver")!);
    expect(gDriver).toMatchObject({ total: 2, soon: 1, never: 1, nearest: "2026-10-10" });

    // Тема 8: только водители, оба без подписи — жёлтые до 31.12.2026.
    const t8 = topicLine(map, topicFor("fahrer_jahresunterweisung", "driver")!);
    expect(t8).toMatchObject({ total: 2, done: 0, soon: 2, never: 0, nearest: "2026-12-31" });
  });

  it("пустая фирма — нули, а не выдуманные люди", () => {
    const empty = coverageMap([], [], today);
    expect(groupCounters(empty)).toEqual({
      einarbeitungTotal: 0,
      jaehrlichTotal: 0,
      einarbeitungWithout: 0,
      jaehrlichOverdue: 0,
      jaehrlichNever: 0,
      jaehrlichSoon: 0,
    });
    expect(topicLine(empty, topicFor("datenschutz", "")!).total).toBe(0);
  });

  it("DT10: должность «другое» — в карточке Gesamt Büro, и кнопка с карточками сходятся", () => {
    const staff2 = [person("x1", "other")];
    const m = coverageMap(staff2, [], today);
    const buero = topicLine(m, topicFor("gesamtunterweisung", "office")!);
    expect(buero).toMatchObject({ total: 1, never: 1 });
    const c = groupCounters(m);
    // Кнопка считает того же человека, что и карточка: без подписи в
    // Einarbeitung, «никогда» в Jährliche — и ни одного «потерянного».
    expect(c.einarbeitungWithout).toBe(1);
    expect(c.jaehrlichNever).toBe(1);
  });

  it("DT3: подписавший бланк другой должности — в Einarbeitung не новичок, в Jährliche просрочен", () => {
    const m = coverageMap(
      [person("m1", "driver")],
      [
        { ...signed("m1", "gesamtunterweisung", "2026-06-01"), variant: "office" as const },
        signed("m1", "datenschutz", "2026-06-01"),
        signed("m1", "gleichbehandlung", "2026-06-01"),
        signed("m1", "ausweispflicht", "2026-06-01"),
      ],
      today,
    );
    const c = groupCounters(m);
    expect(c.einarbeitungWithout).toBe(0);
    expect(c.jaehrlichOverdue).toBe(1);
  });
});
