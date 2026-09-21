import { describe, expect, it } from "vitest";
import { fineReminders } from "./fines-block";

const fine = (p: Partial<Parameters<typeof fineReminders>[0]["fines"][number]>) => ({
  id: "f1",
  plate: "B-DT 2002",
  hearing_due_on: null,
  payment_due_on: null,
  forwarded_on: null,
  paid_on: null,
  appealed_on: null,
  voided_at: null,
  ...p,
});

describe("напоминания о штрафах", () => {
  it("нет штрафов — нет строк", () => {
    expect(fineReminders({ fines: [], today: "2026-09-20" })).toEqual([]);
  });

  it("Anhörungsbogen через два дня — жёлтая строка с daysUntil", () => {
    const [r] = fineReminders({
      fines: [fine({ hearing_due_on: "2026-09-22" })],
      today: "2026-09-20",
    });
    expect(r).toMatchObject({
      key: "fine-hearing-f1",
      category: "incident",
      severity: "yellow",
      daysUntil: 2,
      href: "/incidents/fines/f1",
      actionRequired: true,
    });
  });

  it("просроченный Anhörungsbogen — красная строка, и она не исчезает", () => {
    const [r] = fineReminders({
      fines: [fine({ hearing_due_on: "2026-07-01" })],
      today: "2026-09-20",
    });
    expect(r.severity).toBe("red");
  });

  it("оплаченный парковочный штраф молчит — иначе человек ставит ложную «передачу в орган»", () => {
    expect(
      fineReminders({
        fines: [fine({ hearing_due_on: "2026-07-01", paid_on: "2026-07-05" })],
        today: "2026-09-20",
      }),
    ).toEqual([]);
  });

  it("ошибочный штраф из напоминаний исключён", () => {
    expect(
      fineReminders({
        fines: [fine({ hearing_due_on: "2026-07-01", voided_at: "2026-07-02T00:00:00Z" })],
        today: "2026-09-20",
      }),
    ).toEqual([]);
  });

  it("оба срока живы — две строки с разными ключами", () => {
    const rows = fineReminders({
      fines: [fine({ hearing_due_on: "2026-09-21", payment_due_on: "2026-09-22" })],
      today: "2026-09-20",
    });
    expect(rows.map((r) => r.key)).toEqual(["fine-hearing-f1", "fine-payment-f1"]);
  });

  // Ниже — то, чего в плане не было, но без чего блок молча врёт живому человеку.

  it("отправленный ответ гасит срок Anhörungsbogen, но не срок оплаты", () => {
    const rows = fineReminders({
      fines: [
        fine({
          hearing_due_on: "2026-09-21",
          payment_due_on: "2026-09-22",
          forwarded_on: "2026-09-19",
        }),
      ],
      today: "2026-09-20",
    });
    // Орган ответит, и платить всё равно придётся — срок оплаты живёт дальше.
    expect(rows.map((r) => r.key)).toEqual(["fine-payment-f1"]);
  });

  it("обжалованный штраф молчит по обоим срокам", () => {
    expect(
      fineReminders({
        fines: [fine({ hearing_due_on: "2026-09-21", payment_due_on: "2026-09-22", appealed_on: "2026-09-19" })],
        today: "2026-09-20",
      }),
    ).toEqual([]);
  });

  it("срок дальше трёх дней ещё не тревожит: лента не должна кричать заранее", () => {
    expect(
      fineReminders({
        fines: [fine({ hearing_due_on: "2026-10-01", payment_due_on: "2026-10-05" })],
        today: "2026-09-20",
      }),
    ).toEqual([]);
  });

  it("парковочный штраф без Anhörungsbogen не светится: ответа органу там не бывает", () => {
    expect(
      fineReminders({
        fines: [fine({ hearing_due_on: null, payment_due_on: null })],
        today: "2026-09-20",
      }),
    ).toEqual([]);
  });

  it("заголовок — госномер, а не внутренний идентификатор", () => {
    const [r] = fineReminders({
      fines: [fine({ hearing_due_on: "2026-09-21" })],
      today: "2026-09-20",
    });
    expect(r.title).toBe("B-DT 2002");
    // В детали — что за срок и какое число: «Anhörungsbogen» и «оплатить» —
    // разные по тяжести вещи, и без подписи строка читается как «что-то горит».
    // Части, а не готовая строка: локаль зрителя движку неизвестна.
    expect(r.detailDate).toBe("2026-09-21");
    expect(r.detailKey).toBe("fineHearingDue");
  });

  it("ключи разных штрафов не сталкиваются — иначе лента схлопнет их в одну строку", () => {
    const rows = fineReminders({
      fines: [
        fine({ id: "f1", hearing_due_on: "2026-09-21" }),
        fine({ id: "f2", plate: "B-DT 2003", hearing_due_on: "2026-09-21" }),
      ],
      today: "2026-09-20",
    });
    expect(rows.map((r) => r.key)).toEqual(["fine-hearing-f1", "fine-hearing-f2"]);
  });
});
