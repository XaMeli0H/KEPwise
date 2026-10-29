// 29.10 (заказ фирмы): несколько полисов одного вида различаются уточнением в названии,
// а Hauptfälligkeit — годовая дата, которую не надо переписывать после продления.
import { describe, expect, it } from "vitest";
import { policyTitle } from "./kinds";
import { nextMainDue, noticeDeadline, policyDeadlines } from "./deadlines";

describe("policyTitle — уточнение в названии", () => {
  it("вид + уточнение через тире; без уточнения — вид как раньше", () => {
    expect(policyTitle("betriebshaftpflicht", "Büro", "Betriebshaftpflicht")).toBe("Betriebshaftpflicht – Büro");
    expect(policyTitle("betriebshaftpflicht", "  ", "Betriebshaftpflicht")).toBe("Betriebshaftpflicht");
    expect(policyTitle("betriebshaftpflicht", null, "Betriebshaftpflicht")).toBe("Betriebshaftpflicht");
  });
  it("у «Прочего» уточнение и есть название", () => {
    expect(policyTitle("other", "Elektronik", "Sonstiges")).toBe("Elektronik");
  });
});

describe("nextMainDue — ближайшая годовщина", () => {
  it("дата в будущем — как есть", () => {
    expect(nextMainDue("2027-03-01", "2026-10-29")).toBe("2027-03-01");
  });
  it("прошлая — переезжает на этот год или следующий", () => {
    expect(nextMainDue("2024-12-01", "2026-10-29")).toBe("2026-12-01");
    expect(nextMainDue("2024-01-01", "2026-10-29")).toBe("2027-01-01");
    expect(nextMainDue("2025-10-29", "2026-10-29")).toBe("2026-10-29");
  });
  it("29 февраля в невисокосный год — 28-е", () => {
    expect(nextMainDue("2024-02-29", "2026-10-29")).toBe("2027-02-28");
  });
});

describe("срок расторжения после продления не теряется", () => {
  const base = { expires_on: null, main_due_on: "2025-01-01", notice_months: 3, status: "active" as const };
  it("годовщина прошла — считаем от следующей: 01.01.2027 − 3 мес. = 01.10.2026", () => {
    expect(noticeDeadline(base, "2026-09-15")).toBe("2026-10-01");
    expect(policyDeadlines(base, "2026-09-15").map((d) => d.kind)).toEqual(["notice"]);
  });
  it("без «сегодня» — прежний расчёт от вписанной даты", () => {
    expect(noticeDeadline(base)).toBe("2024-10-01");
  });
  it("«Gültig bis» перед годовщиной срок расторжения не гасит: это конец периода перед продлением", () => {
    expect(noticeDeadline({ ...base, expires_on: "2026-12-31" }, "2026-09-15")).toBe("2026-10-01");
  });
});
