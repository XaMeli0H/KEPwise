import { describe, expect, it } from "vitest";
import {
  EMPTY_DRAFT,
  copyDraft,
  draftFrom,
  formatPause,
  previousEntry,
  readDraft,
  sameDay,
  type DayDraft,
} from "./day-input";
import type { DayRecord } from "./model";

const D = "2026-02-03";
const draft = (p: Partial<DayDraft>): DayDraft => ({ ...EMPTY_DRAFT, ...p });

const rec = (date: string, p: Partial<DayRecord> = {}): DayRecord => ({
  date,
  startsAt: "07:00",
  endsAt: "15:30",
  pauseMinutes: 30,
  code: null,
  absentMinutes: null,
  writtenMinutes: null,
  recordedOn: null,
  netMinutes: 480,
  source: "manual",
  confirmed: true,
  edited: false,
  ...p,
});

describe("readDraft", () => {
  it("5 / 1 / 14 → 05:00, 60 мин, 14:00 и 8:00 работы", () => {
    const r = readDraft(D, draft({ start: "5", pause: "1", end: "14" }));
    expect(r.error).toBeNull();
    expect(r.fields.start).toEqual({ status: "ok", value: "05:00" });
    expect(r.fields.pause).toEqual({ status: "ok", value: 60 });
    expect(r.fields.end).toEqual({ status: "ok", value: "14:00" });
    expect(r.netMinutes).toBe(480);
    expect(r.entry).toMatchObject({ date: D, startsAt: "05:00", endsAt: "14:00", pauseMinutes: 60, code: null });
  });

  it("«0,5» в паузе спрашивает и не сохраняется, пока не выбран вариант", () => {
    const r = readDraft(D, draft({ start: "6", pause: "0,5", end: "14" }));
    expect(r.fields.pause).toEqual({ status: "ambiguous", options: [30, 50] });
    expect(r.error).toBe("wtErrPickOption");
    // Часов не знаем, пока пауза не выбрана: не «8:00 без паузы».
    expect(r.netMinutes).toBeNull();
    const picked = readDraft(D, draft({ start: "6", pause: "0,5", end: "14" }), { pause: 50 });
    expect(picked.error).toBeNull();
    expect(picked.entry?.pauseMinutes).toBe(50);
  });

  it("выбор, которого нет среди вариантов, не принимается", () => {
    const r = readDraft(D, draft({ pause: "0,5" }), { pause: 45 });
    expect(r.error).toBe("wtErrPickOption");
  });

  it("24:00 — нечитаемо, с подсказкой «0:00»", () => {
    const r = readDraft(D, draft({ start: "16", end: "24:00" }));
    expect(r.fields.end).toEqual({ status: "invalid", hint: "24" });
    expect(r.error).toBe("wtErrUnreadable");
    expect(readDraft(D, draft({ end: "24" })).fields.end).toEqual({ status: "invalid", hint: "24" });
    expect(readDraft(D, draft({ end: "25" })).fields.end).toEqual({ status: "invalid" });
  });

  it("все поля пусты — стереть день", () => {
    const r = readDraft(D, EMPTY_DRAFT);
    expect(r.entry).toBeNull();
    expect(r.error).toBeNull();
  });

  it("U со временем — ошибка сочетания, как у сервера", () => {
    const r = readDraft(D, draft({ start: "7", end: "15", code: "U" }));
    expect(r.error).toBe("errWorktimeCodeWithTimes");
  });

  it("часы отсутствия берутся только у SA/SU", () => {
    const sa = readDraft(D, draft({ start: "7", end: "11", code: "SA", absent: "4" }));
    expect(sa.entry?.absentMinutes).toBe(240);
    const k = readDraft(D, draft({ code: "K", absent: "4" }));
    expect(k.entry?.absentMinutes).toBeNull();
    expect(k.error).toBeNull();
  });

  it("пауза больше смены — отрицательное время", () => {
    expect(readDraft(D, draft({ start: "8", end: "9", pause: "90" })).error).toBe("errWorktimeNegativeTime");
  });

  it("Dauer больше суток — своя ошибка, как у сервера (duration_too_long)", () => {
    expect(readDraft(D, draft({ dauer: "25" })).error).toBe("errWorktimeDurationTooLong");
    expect(readDraft(D, draft({ dauer: "24:00" })).error).toBeNull();
  });

  it("скрытый маской код X проходит как есть", () => {
    const r = readDraft(D, draft({ start: "7", end: "10", code: "X" }));
    expect(r.error).toBeNull();
    expect(r.entry?.code).toBe("X");
  });

  it("неверная дата записи — нечитаемо", () => {
    expect(readDraft(D, draft({ start: "7", end: "15", recorded: "03.02." })).error).toBe("wtErrUnreadable");
  });

  it("одна дата записи — не день: ошибка wtRecordedOnly, строка не уходит (решение 28)", () => {
    const r = readDraft(D, draft({ recorded: "2026-02-04" }));
    expect(r.error).toBe("wtRecordedOnly");
    // Не «стереть»: entry не null, иначе редактор отправил бы { clear: true }.
    expect(r.entry).not.toBeNull();
    expect(r.entry?.recordedOn).toBe("2026-02-04");
  });

  it("у существующего дня стёрли время, дата записи осталась — тоже wtRecordedOnly, а не стирание", () => {
    const saved = draftFrom(rec(D, { recordedOn: "2026-02-04" }));
    const r = readDraft(D, { ...saved, start: "", pause: "", end: "" });
    expect(r.error).toBe("wtRecordedOnly");
    expect(r.entry).not.toBeNull();
    // Стереть день — только всё целиком.
    const cleared = readDraft(D, EMPTY_DRAFT);
    expect(cleared.error).toBeNull();
    expect(cleared.entry).toBeNull();
  });

  it("дата записи вместе с временем, кодом или Dauer — обычный день", () => {
    expect(readDraft(D, draft({ start: "7", end: "15", recorded: "2026-02-04" })).error).toBeNull();
    expect(readDraft(D, draft({ code: "U", recorded: "2026-02-04" })).error).toBeNull();
    expect(readDraft(D, draft({ dauer: "8", recorded: "2026-02-04" })).error).toBeNull();
  });

  it("нечитаемая дата записи без времени — «нечитаемо», а не wtRecordedOnly", () => {
    expect(readDraft(D, draft({ recorded: "03.02." })).error).toBe("wtErrUnreadable");
  });

  it("Dauer «161,30» спрашивает", () => {
    const r = readDraft(D, draft({ dauer: "161,30" }));
    expect(r.fields.dauer.status).toBe("ambiguous");
  });
});

describe("черновик и сравнение", () => {
  it("пауза сохраняется так, чтобы снова читаться тем же числом", () => {
    expect(formatPause(60)).toBe("60");
    expect(formatPause(5)).toBe("0:05");
    expect(formatPause(240)).toBe("4:00");
    for (const p of [5, 30, 45, 60, 180, 240]) {
      const r = readDraft(D, draftFrom(rec(D, { pauseMinutes: p })));
      expect(r.entry?.pauseMinutes).toBe(p);
    }
  });

  it("черновик из дня читается в тот же день", () => {
    const d = rec(D, { writtenMinutes: 480, recordedOn: "2026-02-04" });
    const r = readDraft(D, draftFrom(d));
    expect(r.error).toBeNull();
    expect(sameDay(r.entry, d)).toBe(true);
  });

  it("sameDay: пусто и пусто — одно и то же", () => {
    expect(sameDay(null, undefined)).toBe(true);
    expect(sameDay(null, rec(D))).toBe(false);
  });
});

describe("«Как вчера»", () => {
  it("берёт ближайший заполненный день раньше", () => {
    const days = { "2026-02-02": rec("2026-02-02"), "2026-02-06": rec("2026-02-06"), "2026-02-09": rec("2026-02-09") };
    expect(previousEntry(days, "2026-02-09")?.date).toBe("2026-02-06");
    expect(previousEntry(days, "2026-02-02")).toBeNull();
  });

  it("копирует время, код и Dauer, но не дату записи и не скрытый X (владелец 08.10)", () => {
    const c = copyDraft(rec("2026-02-02", { writtenMinutes: 480, recordedOn: "2026-02-02" }));
    expect(c).toEqual({ ...EMPTY_DRAFT, start: "07:00", pause: "30", end: "15:30", dauer: "8:00" });
    expect(copyDraft(rec("2026-02-02", { code: "X" })).code).toBe("");
  });

  it("пустой Dauer вчера — пустой и сегодня", () => {
    expect(copyDraft(rec("2026-02-02", { writtenMinutes: null })).dauer).toBe("");
  });
});
