import { describe, expect, it } from "vitest";
import { SICK_CERT_RULE_SINCE, addIsoDays, sickCertState, sickPeriodsOverlap } from "./sick-certificate";

const AFTER = "2026-09-27T08:00:00Z";
const base = {
  starts_on: "2026-09-27",
  ends_on: null as string | null,
  created_at: AFTER,
  createdDay: "2026-09-27",
  certificates: 0,
  no_certificate_at: null,
};

describe("состояние скана Krankenschein (186)", () => {
  it("до четвёртого календарного дня — серое «ждём», с четвёртого — «нет скана» (AU с 4-го дня)", () => {
    expect(sickCertState(base, "2026-09-27")).toBe("pending");
    expect(sickCertState(base, "2026-09-29")).toBe("pending");
    expect(sickCertState(base, "2026-09-30")).toBe("overdue");
  });

  it("закрытый больничный до трёх дней — скан не нужен, а не «fehlt» (ночной аудит 27.09, M2)", () => {
    // 27–29.09 — три календарных дня: AU не требуется.
    expect(sickCertState({ ...base, ends_on: "2026-09-29" }, "2026-10-10")).toBe("not_needed");
    expect(sickCertState({ ...base, ends_on: "2026-09-27" }, "2026-10-10")).toBe("not_needed");
    // Четвёртый день — уже нужен.
    expect(sickCertState({ ...base, ends_on: "2026-09-30" }, "2026-10-10")).toBe("overdue");
    // Открытый — ждём, как раньше.
    expect(sickCertState(base, "2026-10-10")).toBe("overdue");
    // Скан, приложенный к короткому, остаётся видно.
    expect(sickCertState({ ...base, ends_on: "2026-09-28", certificates: 1 }, "2026-10-10")).toBe("attached");
  });

  it("скан или отметка «Скана не будет» гасят напоминание", () => {
    expect(sickCertState({ ...base, certificates: 1 }, "2026-10-10")).toBe("attached");
    expect(sickCertState({ ...base, no_certificate_at: AFTER }, "2026-10-10")).toBe("marked");
  });

  it("запись до выпуска правила — старый текст, не напоминание", () => {
    expect(sickCertState({ ...base, created_at: "2026-09-26T09:14:59Z" }, "2026-10-10")).toBe("legacy");
    expect(sickCertState({ ...base, created_at: SICK_CERT_RULE_SINCE }, "2026-10-10")).toBe("overdue");
  });

  it("история задним числом больше недели — не напоминаем", () => {
    expect(sickCertState({ ...base, starts_on: "2026-09-19" }, "2026-10-10")).toBe("legacy");
    expect(sickCertState({ ...base, starts_on: "2026-09-20" }, "2026-10-10")).toBe("overdue");
  });

  it("дни считаются календарно, через смену времени и конец месяца", () => {
    expect(addIsoDays("2026-10-24", 3)).toBe("2026-10-27");
    expect(addIsoDays("2026-02-27", 3)).toBe("2026-03-02");
  });

  it("пересечение периодов, открытый больничный тянется бесконечно", () => {
    expect(sickPeriodsOverlap({ starts_on: "2026-09-20", ends_on: null }, { starts_on: "2026-10-01", ends_on: "2026-10-02" })).toBe(true);
    expect(sickPeriodsOverlap({ starts_on: "2026-09-20", ends_on: "2026-09-22" }, { starts_on: "2026-09-23", ends_on: null })).toBe(false);
  });
});
