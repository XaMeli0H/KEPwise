import { describe, expect, it } from "vitest";
import {
  EMPTY_DRAFT,
  copyDraft,
  draftFrom,
  draftWithHours,
  previousEntry,
  readDraft,
  sameDay,
  shouldResync,
  type DayDraft,
} from "./day-input";
import type { DayRecord } from "./model";

const D = "2026-10-05";
const draft = (p: Partial<DayDraft>): DayDraft => ({ ...EMPTY_DRAFT, ...p });

const rec = (date: string, p: Partial<DayRecord> = {}): DayRecord => ({
  date,
  minutes: 480,
  code: null,
  absentMinutes: null,
  source: "manual",
  confirmed: true,
  edited: false,
  ...p,
});

describe("readDraft", () => {
  it("«8,3» спрашивает (8:18 или 8:30); выбранные 510 минут сохраняются", () => {
    const ask = readDraft(D, draft({ hours: "8,3" }), null);
    expect(ask.fields.hours).toEqual({ status: "ambiguous", options: [498, 510] });
    expect(ask.error).toBe("wtErrPickOption");
    const r = readDraft(D, draft({ hours: "8,3" }), null, { hours: 510 });
    expect(r.error).toBeNull();
    expect(r.entry).toEqual({ date: D, minutes: 510, code: null, absentMinutes: null });
  });

  it("«161,30» спрашивает и не сохраняется, пока не выбран вариант", () => {
    const r = readDraft(D, draft({ hours: "161,30" }), null);
    expect(r.fields.hours.status).toBe("ambiguous");
    expect(r.error).toBe("wtErrPickOption");
  });

  it("мусор — нечитаемо", () => {
    expect(readDraft(D, draft({ hours: "abc" }), null).error).toBe("wtErrUnreadable");
  });

  it("часы больше суток — duration_too_long на поле hours", () => {
    expect(readDraft(D, draft({ hours: "25" }), null).error).toBe("errWorktimeDurationTooLong");
    expect(readDraft(D, draft({ hours: "24:00" }), null).error).toBeNull();
  });

  it("«0» без кода — день с нулём часов", () => {
    expect(readDraft(D, draft({ hours: "0" }), null).entry?.minutes).toBe(0);
  });

  it("все поля пусты — стереть день", () => {
    const r = readDraft(D, EMPTY_DRAFT, null);
    expect(r.entry).toBeNull();
    expect(r.error).toBeNull();
  });

  it("часы в виртуальную K — код снимается, как у U (больничный без часов)", () => {
    const v = rec(D, { minutes: null, code: "K", source: "kepwise" });
    for (const d of [draft({ hours: "3", code: "K" }), draft({ hours: "3" })]) {
      const r = readDraft(D, d, v);
      expect(r.error).toBeNull();
      expect(r.entry).toMatchObject({ code: null, minutes: 180 });
    }
  });

  it("часы в виртуальный F — код сохраняется", () => {
    const v = rec(D, { minutes: null, code: "F", source: "kepwise" });
    expect(readDraft(D, draft({ hours: "4", code: "F" }), v).entry?.code).toBe("F");
  });

  it("часы в виртуальный X — код остаётся, строка не сохраняется", () => {
    const v = rec(D, { minutes: null, code: "X", source: "kepwise" });
    const r = readDraft(D, draft({ hours: "4", code: "X" }), v);
    expect(r.entry?.code).toBe("X");
    expect(r.error).toBe("errWorktimeCodeWithHours");
  });

  it("K с часами вручную — ошибка сочетания", () => {
    expect(readDraft(D, draft({ hours: "3", code: "K" }), null).error).toBe("errWorktimeCodeWithHours");
  });

  it("часы в виртуальную U/UU — код снимается", () => {
    for (const code of ["U", "UU"] as const) {
      const v = rec(D, { minutes: null, code, source: "kepwise" });
      const r = readDraft(D, draft({ hours: "8", code }), v);
      expect(r.error).toBeNull();
      expect(r.entry).toMatchObject({ code: null, minutes: 480 });
    }
  });

  it("U с часами вручную — ошибка сочетания", () => {
    expect(readDraft(D, draft({ hours: "8", code: "U" }), null).error).toBe("errWorktimeCodeWithHours");
  });

  it("часы отсутствия берутся только у SA/SU", () => {
    expect(readDraft(D, draft({ hours: "4", code: "SA", absent: "4" }), null).entry?.absentMinutes).toBe(240);
    const k = readDraft(D, draft({ code: "K", absent: "4" }), null);
    expect(k.entry?.absentMinutes).toBeNull();
    expect(k.error).toBeNull();
  });

  it("скрытый маской код X без часов проходит как есть, с часами — ошибка", () => {
    const r = readDraft(D, draft({ code: "X" }), null);
    expect(r.error).toBeNull();
    expect(r.entry?.code).toBe("X");
    expect(readDraft(D, draft({ hours: "3", code: "X" }), null).error).toBe("errWorktimeCodeWithHours");
  });
});

describe("черновик и сравнение", () => {
  it("черновик из дня читается в тот же день", () => {
    const d = rec(D, { minutes: 510, code: "SA", absentMinutes: 120 });
    const r = readDraft(D, draftFrom(d), null);
    expect(r.error).toBeNull();
    expect(sameDay(r.entry, d)).toBe(true);
  });

  it("sameDay: пусто и пусто — одно и то же", () => {
    expect(sameDay(null, undefined)).toBe(true);
    expect(sameDay(null, rec(D))).toBe(false);
    expect(sameDay({ date: D, minutes: 60, code: null, absentMinutes: null }, rec(D, { minutes: 90 }))).toBe(false);
  });
});

describe("«Как вчера»", () => {
  it("берёт ближайший день с часами раньше", () => {
    const days = { "2026-10-01": rec("2026-10-01"), "2026-10-02": rec("2026-10-02"), "2026-10-05": rec("2026-10-05") };
    expect(previousEntry(days, "2026-10-05")?.date).toBe("2026-10-02");
    expect(previousEntry(days, "2026-10-01")).toBeNull();
  });

  it("пропускает виртуальную U и день только с кодом", () => {
    const days = {
      "2026-10-01": rec("2026-10-01"),
      "2026-10-02": rec("2026-10-02", { minutes: null, code: "U", source: "kepwise" }),
      "2026-10-03": rec("2026-10-03", { minutes: null, code: "F" }),
    };
    expect(previousEntry(days, "2026-10-05")?.date).toBe("2026-10-01");
  });

  it("копирует часы и код, но не скрытый X", () => {
    expect(copyDraft(rec("2026-10-02", { minutes: 510 }))).toEqual({ hours: "8:30", code: "", absent: "" });
    expect(copyDraft(rec("2026-10-02", { code: "X" })).code).toBe("");
    expect(copyDraft(rec("2026-10-02", { code: "SA", absentMinutes: 120 }))).toEqual({ hours: "8:00", code: "SA", absent: "2:00" });
  });
});

describe("виртуальный день в строке", () => {
  const virt = (code: DayRecord["code"]) => rec(D, { minutes: null, code, source: "kepwise" });

  it("часы поверх виртуальной U/UU снимают код в черновике, пустые — возвращают его", () => {
    const base = draftFrom(virt("U"));
    expect(draftWithHours(base, "8", virt("U"))).toEqual(draft({ hours: "8" }));
    expect(draftWithHours(draftFrom(virt("UU")), "8,3", virt("UU"))).toEqual(draft({ hours: "8,3" }));
    expect(draftWithHours(draft({ hours: "8" }), "", virt("U"))).toEqual(draft({ code: "U" }));
    // «0» — не работа: код остаётся.
    expect(draftWithHours(base, "0", virt("U"))).toEqual(draft({ hours: "0", code: "U" }));
  });

  it("часы поверх виртуальной K снимают код, пустые — возвращают его", () => {
    expect(draftWithHours(draftFrom(virt("K")), "3", virt("K"))).toEqual(draft({ hours: "3" }));
    expect(draftWithHours(draft({ hours: "3" }), "", virt("K"))).toEqual(draft({ code: "K" }));
  });

  it("часы поверх F и обычного дня код не трогают", () => {
    expect(draftWithHours(draftFrom(virt("F")), "3", virt("F"))).toEqual(draft({ hours: "3", code: "F" }));
    expect(draftWithHours(draft({ code: "SA" }), "4", null)).toEqual(draft({ hours: "4", code: "SA" }));
  });

  it("сохранили часы поверх виртуальной U — строка принимает пришедший день", () => {
    const saved = rec(D, { minutes: 480, code: null });
    // Старый черновик: код U не сняли (например, вставили значение).
    expect(shouldResync(D, draft({ hours: "8", code: "U" }), {}, virt("U"), saved)).toBe(true);
    expect(shouldResync(D, draft({ hours: "8" }), {}, virt("U"), saved)).toBe(true);
  });

  it("стёрли сохранённый день поверх отпуска — виртуальный день возвращается", () => {
    const stored = rec(D, { minutes: 180, code: "K" });
    expect(shouldResync(D, EMPTY_DRAFT, {}, stored, virt("K"))).toBe(true);
  });

  it("часы поверх виртуальной U с явно выбранным SU — код и часы отсутствия сохраняются", () => {
    const r = readDraft(D, draft({ hours: "4", code: "SU", absent: "4" }), virt("U"));
    expect(r.error).toBeNull();
    expect(r.entry).toEqual({ date: D, minutes: 240, code: "SU", absentMinutes: 240 });
  });

  it("часы поверх виртуальной K с явно выбранным SA — SA остаётся", () => {
    const r = readDraft(D, draft({ hours: "4", code: "SA", absent: "4" }), virt("K"));
    expect(r.entry).toEqual({ date: D, minutes: 240, code: "SA", absentMinutes: 240 });
  });

  it("часы поверх виртуальной U без кода или с тем же U — код снимается; поверх F пустой код даёт F", () => {
    expect(readDraft(D, draft({ hours: "8" }), virt("U")).entry?.code).toBeNull();
    expect(readDraft(D, draft({ hours: "8", code: "U" }), virt("U")).entry?.code).toBeNull();
    expect(readDraft(D, draft({ hours: "3" }), virt("F")).entry?.code).toBe("F");
    expect(readDraft(D, draft({ hours: "3", code: "F" }), virt("F")).entry?.code).toBe("F");
  });

  it("несохранённое набранное не затирается", () => {
    const stored = rec(D, { minutes: 480 });
    const other = rec(D, { minutes: 300 });
    expect(shouldResync(D, draft({ hours: "6" }), {}, stored, other)).toBe(false);
  });
});
