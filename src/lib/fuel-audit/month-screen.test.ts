import { describe, expect, it } from "vitest";
import { accessNoteKey, closeHint, listWindow, markNoteKey, monthProgress, kmNoteKey } from "./month-screen";
import { t } from "@/lib/i18n/messages";

describe("listWindow — какие месяцы показывает список", () => {
  const base = { first: "2025-01", start: "2025-03", before: null, currentMonth: "2026-10", findingMonths: [] };

  it("первая страница: двенадцать месяцев от текущего, ссылка «Раньше» на последний из них", () => {
    const w = listWindow(base);
    expect(w.window).toHaveLength(12);
    expect(w.window[0]).toBe("2026-10");
    expect(w.window[11]).toBe("2025-11");
    expect(w.more).toBe("2025-11");
    expect(w.preStart).toEqual([]);
  });

  it("последняя страница: до начала аудита, под ней — месяцы до начала", () => {
    const w = listWindow({ ...base, before: "2025-11" });
    expect(w.window).toEqual(["2025-10", "2025-09", "2025-08", "2025-07", "2025-06", "2025-05", "2025-04", "2025-03"]);
    expect(w.more).toBeNull();
    expect(w.preStart).toEqual(["2025-02", "2025-01"]);
  });

  it("before раньше начала аудита или на нём — не пустой экран, а обычный список", () => {
    for (const before of ["2025-03", "2025-01", "2019-06"]) {
      const w = listWindow({ ...base, before });
      expect(w.window[0], before).toBe("2026-10");
      expect(w.window, before).toHaveLength(12);
    }
  });

  it("before из будущего — обычный список", () => {
    expect(listWindow({ ...base, before: "2027-01" }).window[0]).toBe("2026-10");
  });

  it("настройки начала нет — от первой заправки, списка «до начала» нет", () => {
    const w = listWindow({ ...base, start: null, first: "2026-08" });
    expect(w.window).toEqual(["2026-10", "2026-09", "2026-08"]);
    expect(w.preStart).toEqual([]);
  });

  it("начало аудита позже текущего месяца — окно пусто, месяцы до начала видны", () => {
    const w = listWindow({ ...base, start: "2026-12", first: "2026-09" });
    expect(w.window).toEqual([]);
    expect(w.preStart).toEqual(["2026-11", "2026-10", "2026-09"]);
  });

  it("выписок нет — только месяцы с находками, новые выше, без повторов", () => {
    const w = listWindow({ ...base, first: null, start: null, findingMonths: ["2026-08", "2026-09", "2026-08"] });
    expect(w).toEqual({ window: ["2026-09", "2026-08"], more: null, preStart: [] });
  });
});

describe("accessNoteKey — почему кнопок нет вовсе", () => {
  const p = { canEdit: false, beforeStart: false, hasEditRight: true, allScope: false, canWrite: true };
  it("право есть и месяц в аудите — строки нет; до начала аудита — своя", () => {
    expect(accessNoteKey({ ...p, canEdit: true })).toBeNull();
    expect(accessNoteKey({ ...p, canEdit: true, beforeStart: true })).toBe("fuelMonthNoteBeforeStart");
  });
  it("только просмотр — раньше, чем «Все локации» и подписка", () => {
    expect(accessNoteKey({ ...p, hasEditRight: false, allScope: true, canWrite: false })).toBe("fuelMonthNoteViewOnly");
  });
  it("право есть: «Все локации», затем подписка", () => {
    expect(accessNoteKey({ ...p, allScope: true, canWrite: false })).toBe("fuelMonthNoteAllLoc");
    expect(accessNoteKey({ ...p, canWrite: false })).toBe("fuelMonthNoteBilling");
    expect(accessNoteKey(p)).toBe("fuelMonthNoteViewOnly");
  });
  it("каждый ключ переведён", () => {
    for (const key of ["fuelMonthNoteBeforeStart", "fuelMonthNoteViewOnly", "fuelMonthNoteAllLoc", "fuelMonthNoteBilling", "fuelMonthNoteRunning", "fuelMonthNoteClosed"]) {
      expect(t("ru", key), key).not.toBe(key);
    }
  });
});

describe("markNoteKey — почему нет пометок в шагах 1 и 3", () => {
  it("идущий и закрытый месяц — причина; остальные — кнопки есть", () => {
    expect(markNoteKey({ canEdit: true, beforeStart: false, status: "running" })).toBe("fuelMonthNoteRunning");
    expect(markNoteKey({ canEdit: true, beforeStart: false, status: "closed" })).toBe("fuelMonthNoteClosed");
    expect(markNoteKey({ canEdit: true, beforeStart: false, status: "reopened" })).toBeNull();
    expect(markNoteKey({ canEdit: true, beforeStart: false, status: "in_work" })).toBeNull();
  });
  it("без права и до начала аудита строку даёт accessNoteKey, не эта", () => {
    expect(markNoteKey({ canEdit: false, beforeStart: false, status: "closed" })).toBeNull();
    expect(markNoteKey({ canEdit: true, beforeStart: true, status: "before_start" })).toBeNull();
  });
});

describe("monthProgress — «сделано N из M»", () => {
  it("решённое и оставшееся вместе; сверка счетов — две единицы", () => {
    const r = monthProgress({ reconcile: true, summary: { step2: 1, step3: 1, step4: 2, left: 5 }, binding: 3, vehicles: 4, findings: 6 });
    expect(r).toEqual({ total: 15, done: 10, percent: 67 });
  });
  it("без сверки счетов шаг 1 в счёт не идёт", () => {
    expect(monthProgress({ reconcile: false, summary: { step2: 0, step3: 0, step4: 0, left: 0 }, binding: 0, vehicles: 2, findings: 0 }))
      .toEqual({ total: 2, done: 2, percent: 100 });
  });
  it("пустой месяц: осталось 0 — сто процентов; сделанное не уходит в минус", () => {
    expect(monthProgress({ reconcile: false, summary: { step2: 0, step3: 0, step4: 0, left: 0 }, binding: 0, vehicles: 0, findings: 0 }).percent).toBe(100);
    expect(monthProgress({ reconcile: false, summary: { step2: 0, step3: 0, step4: 0, left: 3 }, binding: 0, vehicles: 0, findings: 0 }))
      .toEqual({ total: 0, done: 0, percent: 0 });
  });
  it("счётчик больше строк на экране — берётся счётчик", () => {
    expect(monthProgress({ reconcile: false, summary: { step2: 2, step3: 0, step4: 0, left: 2 }, binding: 1, vehicles: 0, findings: 0 }).total).toBe(2);
  });
});

describe("closeHint — подпись у «Закрыть месяц»", () => {
  it("готов", () => expect(closeHint({ left: 0, waitingInvoice: false })).toEqual({ closable: true, key: "fuelMonthCloseReady", withCount: false }));
  it("осталось N — с числом; если ещё и счёта нет — свой текст", () => {
    expect(closeHint({ left: 2, waitingInvoice: false })).toEqual({ closable: false, key: "fuelMonthCloseLeft", withCount: true });
    expect(closeHint({ left: 2, waitingInvoice: true })).toEqual({ closable: false, key: "fuelMonthCloseLeftInvoice", withCount: true });
  });
  it("осталось 0, но ждём счёт", () => {
    expect(closeHint({ left: 0, waitingInvoice: true })).toEqual({ closable: false, key: "fuelMonthCloseInvoice", withCount: false });
  });
});

describe("kmNoteKey — строка шага 4 про пробег к норме", () => {
  it("текущий и предыдущий месяц, пока не закрыт, — как считается", () => {
    expect(kmNoteKey({ month: "2026-09", today: "2026-10-12", status: "in_work" })).toBe("fuelMonthKmNote");
    expect(kmNoteKey({ month: "2026-10", today: "2026-10-12", status: "running" })).toBe("fuelMonthKmNote");
    expect(kmNoteKey({ month: "2026-09", today: "2026-10-12", status: "reopened" })).toBe("fuelMonthKmNote");
  });
  it("месяц закрыт или старше окна — «больше не пересчитывается»", () => {
    expect(kmNoteKey({ month: "2026-09", today: "2026-10-12", status: "closed" })).toBe("fuelMonthKmFrozen");
    expect(kmNoteKey({ month: "2026-09", today: "2026-11-02", status: "in_work" })).toBe("fuelMonthKmFrozen");
    expect(kmNoteKey({ month: "2025-12", today: "2026-01-03", status: "ready" })).toBe("fuelMonthKmNote");
  });
  it("до начала аудита — без строки", () => {
    expect(kmNoteKey({ month: "2026-08", today: "2026-10-12", status: "before_start" })).toBeNull();
  });
});
