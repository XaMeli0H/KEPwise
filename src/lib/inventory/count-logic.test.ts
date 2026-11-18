import { describe, expect, it } from "vitest";
import {
  canClose,
  counterSignaturesFresh,
  effectiveEntry,
  lineResult,
  placeProgress,
  restMissingCount,
  stickerWillBreak,
  type EntryLite,
  type LineLite,
  type SignatureLite,
} from "./count-logic";

let seq = 0;
function entry(over: Partial<EntryLite> = {}): EntryLite {
  seq += 1;
  return {
    id: `e${String(seq).padStart(4, "0")}`,
    line_id: "L1",
    counted_qty: 1,
    found_place_id: null,
    counted_by: "u1",
    counter_name: "Anna",
    is_recount: false,
    created_at: `2026-10-06T10:00:${String(seq % 60).padStart(2, "0")}.000Z`,
    ...over,
  };
}

function line(over: Partial<LineLite> = {}): LineLite {
  return {
    id: "L1",
    source: "snapshot",
    item_id: "I1",
    item_kind: "piece",
    place_id: "P1",
    expected_qty: null,
    expected_status: "active",
    difference_reason: null,
    withdrawn_at: null,
    same_as_line_id: null,
    ...over,
  };
}

function sig(over: Partial<SignatureLite> = {}): SignatureLite {
  return {
    role: "counter",
    status: "signed",
    signer_user_id: "u1",
    signer_name: "Anna",
    signed_at: "2026-10-06T12:00:00.000Z",
    ...over,
  };
}

describe("effectiveEntry", () => {
  it("пусто — null", () => {
    expect(effectiveEntry([])).toBeNull();
  });

  it("две отметки одного человека: действует поздняя, как бы ни лежал массив", () => {
    const a = entry({ counted_qty: 16, created_at: "2026-10-06T10:00:00.000Z" });
    const b = entry({ counted_qty: 14, created_at: "2026-10-06T10:05:00.000Z" });
    expect(effectiveEntry([b, a])?.counted_qty).toBe(14);
    expect(effectiveEntry([a, b])?.counted_qty).toBe(14);
  });

  it("одно и то же время — решает id", () => {
    const t = "2026-10-06T10:00:00.000Z";
    const a = entry({ id: "aaa", counted_qty: 1, created_at: t });
    const b = entry({ id: "bbb", counted_qty: 0, created_at: t });
    expect(effectiveEntry([a, b])?.id).toBe("bbb");
    expect(effectiveEntry([b, a])?.id).toBe("bbb");
  });
});

describe("lineResult", () => {
  it("без отметок — open", () => {
    expect(lineResult(line(), [])).toBe("open");
  });

  it("снятая строка — withdrawn, отметки не важны", () => {
    expect(lineResult(line({ withdrawn_at: "2026-10-06T09:00:00Z" }), [entry()])).toBe("withdrawn");
  });

  it("штучная: 1 — ok, 0 — missing, в другом месте — moved", () => {
    expect(lineResult(line(), [entry({ counted_qty: 1 })])).toBe("ok");
    expect(lineResult(line(), [entry({ counted_qty: 0 })])).toBe("missing");
    expect(lineResult(line(), [entry({ counted_qty: 1, found_place_id: "P2" })])).toBe("moved");
    expect(lineResult(line(), [entry({ counted_qty: 1, found_place_id: "P1" })])).toBe("ok");
  });

  it("по количеству: равно — ok, меньше — missing, больше — surplus", () => {
    const l = line({ item_kind: "stock", expected_qty: 15 });
    expect(lineResult(l, [entry({ counted_qty: 15 })])).toBe("ok");
    expect(lineResult(l, [entry({ counted_qty: 14 })])).toBe("missing");
    expect(lineResult(l, [entry({ counted_qty: 16 })])).toBe("surplus");
  });

  it("две отметки одного человека — действует поздняя", () => {
    const l = line({ item_kind: "stock", expected_qty: 15 });
    const early = entry({ counted_qty: 10, created_at: "2026-10-06T10:00:00.000Z" });
    const late = entry({ counted_qty: 15, created_at: "2026-10-06T10:10:00.000Z" });
    expect(lineResult(l, [early, late])).toBe("ok");
  });

  it("разные люди: последние 16 и 14 — conflict", () => {
    const l = line({ item_kind: "stock", expected_qty: 15 });
    const a = entry({ counted_by: "u1", counter_name: "Anna", counted_qty: 16, created_at: "2026-10-06T10:00:00.000Z" });
    const b = entry({ counted_by: "u2", counter_name: "Boris", counted_qty: 14, created_at: "2026-10-06T10:01:00.000Z" });
    expect(lineResult(l, [a, b])).toBe("conflict");
  });

  it("разные люди, но последние сошлись — не conflict", () => {
    const l = line({ item_kind: "stock", expected_qty: 15 });
    const a = entry({ counted_by: "u1", counted_qty: 16, created_at: "2026-10-06T10:00:00.000Z" });
    const a2 = entry({ counted_by: "u1", counted_qty: 14, created_at: "2026-10-06T10:02:00.000Z" });
    const b = entry({ counted_by: "u2", counter_name: "Boris", counted_qty: 14, created_at: "2026-10-06T10:01:00.000Z" });
    expect(lineResult(l, [a, a2, b])).toBe("missing");
  });

  it("пересчёт заново (is_recount) последним снимает конфликт", () => {
    const l = line({ item_kind: "stock", expected_qty: 15 });
    const a = entry({ counted_by: "u1", counted_qty: 16, created_at: "2026-10-06T10:00:00.000Z" });
    const b = entry({ counted_by: "u2", counter_name: "Boris", counted_qty: 14, created_at: "2026-10-06T10:01:00.000Z" });
    const r = entry({ counted_by: "u1", counted_qty: 15, is_recount: true, created_at: "2026-10-06T10:02:00.000Z" });
    expect(lineResult(l, [a, b, r])).toBe("ok");
  });

  it("строка обхода: без отметок — recorded, с отметкой — recorded, вещь уже была — found", () => {
    const added = line({ source: "added", item_id: null, place_id: null });
    expect(lineResult(added, [])).toBe("recorded");
    expect(lineResult(added, [entry({ counted_qty: 1 })])).toBe("recorded");
    const known = line({ source: "added", item_id: "I9", item_existed: true });
    expect(lineResult(known, [entry({ counted_qty: 1 })])).toBe("found");
  });

  it("снимок «Пропала»: отметка 0 — still_missing, больше нуля — found", () => {
    const l = line({ expected_status: "missing" });
    expect(lineResult(l, [entry({ counted_qty: 0 })])).toBe("still_missing");
    expect(lineResult(l, [entry({ counted_qty: 1 })])).toBe("found");
  });
});

describe("placeProgress", () => {
  it("считает по местам: сделано, всего, расхождения, конфликты", () => {
    const lines = [
      line({ id: "A", place_id: "P1" }),
      line({ id: "B", place_id: "P1" }),
      line({ id: "C", place_id: "P2", item_kind: "stock", expected_qty: 15 }),
      line({ id: "D", place_id: "P2", withdrawn_at: "2026-10-06T09:00:00Z", source: "added" }),
      line({ id: "E", place_id: "P2", expected_status: "missing" }),
    ];
    const by: Record<string, EntryLite[]> = {
      A: [entry({ line_id: "A", counted_qty: 1 })],
      B: [entry({ line_id: "B", counted_qty: 0 })],
      C: [
        entry({ line_id: "C", counted_by: "u1", counted_qty: 16, created_at: "2026-10-06T10:00:00.000Z" }),
        entry({ line_id: "C", counted_by: "u2", counter_name: "Boris", counted_qty: 14, created_at: "2026-10-06T10:01:00.000Z" }),
      ],
      E: [entry({ line_id: "E", counted_qty: 0 })],
    };
    expect(placeProgress(lines, by)).toEqual([
      { placeId: "P1", counted: 2, total: 2, differences: 1, conflicts: 0 },
      { placeId: "P2", counted: 2, total: 2, differences: 0, conflicts: 1 },
    ]);
  });

  it("строка с «та же вещь» не считается отдельно, её отметки идут в целевую строку", () => {
    const lines = [
      line({ id: "A", place_id: "P1" }),
      line({ id: "X", place_id: null, source: "added", item_id: null, same_as_line_id: "A" }),
    ];
    const by = { X: [entry({ line_id: "X", counted_qty: 1 })] };
    expect(placeProgress(lines, by)).toEqual([
      { placeId: "P1", counted: 1, total: 1, differences: 0, conflicts: 0 },
    ]);
  });

  it("строка без места — отдельная группа placeId: null", () => {
    const lines = [line({ id: "N", place_id: null, source: "added", item_id: null })];
    expect(placeProgress(lines, { N: [entry({ line_id: "N" })] })).toEqual([
      { placeId: null, counted: 1, total: 1, differences: 0, conflicts: 0 },
    ]);
  });
});

describe("counterSignaturesFresh", () => {
  const e1 = entry({ counted_by: "u1", created_at: "2026-10-06T11:00:00.000Z" });

  it("нет подписи — missing", () => {
    expect(counterSignaturesFresh([e1], [])).toEqual([{ userId: "u1", state: "missing" }]);
  });

  it("подпись позже последней отметки — signed", () => {
    expect(counterSignaturesFresh([e1], [sig({ signed_at: "2026-10-06T12:00:00.000Z" })])).toEqual([
      { userId: "u1", state: "signed" },
    ]);
  });

  it("подпись раньше последней отметки того же человека — stale", () => {
    expect(counterSignaturesFresh([e1], [sig({ signed_at: "2026-10-06T10:59:00.000Z" })])).toEqual([
      { userId: "u1", state: "stale" },
    ]);
  });

  it("погашенная подпись не считается", () => {
    expect(counterSignaturesFresh([e1], [sig({ status: "voided" })])).toEqual([
      { userId: "u1", state: "missing" },
    ]);
  });

  it("unable — свой статус и закрывает требование", () => {
    const s = sig({ status: "unable", signed_at: null });
    expect(counterSignaturesFresh([e1], [s])).toEqual([{ userId: "u1", state: "unable" }]);
  });

  it("считающие без аккаунта различаются по имени снимком", () => {
    const g = entry({ counted_by: null, counter_name: "Gone", created_at: "2026-10-06T11:00:00.000Z" });
    const s = sig({ signer_user_id: null, signer_name: "Gone" });
    expect(counterSignaturesFresh([g], [s])).toEqual([{ userId: "name:Gone", state: "signed" }]);
  });

  it("подпись руководителя закрывает его роль считающего", () => {
    const s = sig({ role: "leader" });
    expect(counterSignaturesFresh([e1], [s])).toEqual([{ userId: "u1", state: "signed" }]);
  });
});

describe("canClose", () => {
  const okLine = line({ id: "L1" });
  const okEntry = entry({ line_id: "L1", counted_qty: 1, counted_by: "u1", created_at: "2026-10-06T11:00:00.000Z" });
  const counterSig = sig({ role: "counter", signer_user_id: "u1", signed_at: "2026-10-06T12:00:00.000Z" });
  const leaderSig = sig({ role: "leader", signer_user_id: "u9", signer_name: "Leiter", signed_at: "2026-10-06T12:01:00.000Z" });

  it("всё в порядке — ok", () => {
    expect(
      canClose({ lines: [okLine], entries: [okEntry], signatures: [counterSig, leaderSig] }),
    ).toEqual({ ok: true });
  });

  it("строка без отметки — lines_open", () => {
    expect(
      canClose({ lines: [okLine, line({ id: "L2" })], entries: [okEntry], signatures: [counterSig, leaderSig] }),
    ).toEqual({ ok: false, code: "lines_open" });
  });

  it("снятая строка и строка «та же вещь» закрытию не мешают", () => {
    const lines = [
      okLine,
      line({ id: "W", source: "added", withdrawn_at: "2026-10-06T09:00:00Z" }),
      line({ id: "S", source: "added", same_as_line_id: "L1" }),
    ];
    expect(canClose({ lines, entries: [okEntry], signatures: [counterSig, leaderSig] })).toEqual({ ok: true });
  });

  it("отметка на строке «та же вещь» засчитывает целевую строку", () => {
    const lines = [okLine, line({ id: "S", source: "added", item_id: null, same_as_line_id: "L1" })];
    const e = entry({ line_id: "S", counted_qty: 1, counted_by: "u1", created_at: "2026-10-06T11:00:00.000Z" });
    expect(canClose({ lines, entries: [e], signatures: [counterSig, leaderSig] })).toEqual({ ok: true });
  });

  it("строка обхода с действующей отметкой 0 — added_line_zero (штучная и по количеству), раньше reason_missing", () => {
    const at = (s: number) => `2026-10-06T11:00:0${s}.000Z`;
    for (const kind of ["piece", "stock"] as const) {
      const added = line({ id: "A", source: "added", item_kind: kind, item_existed: true });
      const missing = line({ id: "L1" });
      const entries = [
        entry({ line_id: "A", counted_qty: kind === "piece" ? 1 : 5, counted_by: "u1", created_at: at(1) }),
        entry({ line_id: "A", counted_qty: 0, counted_by: "u1", created_at: at(2) }),
        entry({ line_id: "L1", counted_qty: 0, counted_by: "u1", created_at: at(3) }),
      ];
      expect(canClose({ lines: [missing, added], entries, signatures: [counterSig, leaderSig] })).toEqual({
        ok: false,
        code: "added_line_zero",
      });
    }
  });

  it("строка обхода по количеству, поправленная «Записать», закрывается", () => {
    const added = line({ id: "A", source: "added", item_kind: "stock" });
    const entries = [
      entry({ line_id: "A", counted_qty: 5, counted_by: "u1", created_at: "2026-10-06T11:00:00.000Z" }),
      entry({ line_id: "A", counted_qty: 7, counted_by: "u1", created_at: "2026-10-06T11:00:01.000Z" }),
    ];
    expect(canClose({ lines: [added], entries, signatures: [counterSig, leaderSig] })).toEqual({ ok: true });
  });

  it("штучная отметка 0 без причины — reason_missing", () => {
    const e = entry({ line_id: "L1", counted_qty: 0, counted_by: "u1", created_at: "2026-10-06T11:00:00.000Z" });
    expect(
      canClose({ lines: [okLine], entries: [e], signatures: [counterSig, leaderSig] }),
    ).toEqual({ ok: false, code: "reason_missing" });
  });

  it("штучная отметка 0 с причиной — можно", () => {
    const l = line({ id: "L1", difference_reason: "lost" });
    const e = entry({ line_id: "L1", counted_qty: 0, counted_by: "u1", created_at: "2026-10-06T11:00:00.000Z" });
    expect(canClose({ lines: [l], entries: [e], signatures: [counterSig, leaderSig] })).toEqual({ ok: true });
  });

  it("по количеству минус и плюс причины не требуют (consumption / found_unbooked по умолчанию)", () => {
    const l1 = line({ id: "S1", item_kind: "stock", expected_qty: 15 });
    const l2 = line({ id: "S2", item_kind: "stock", expected_qty: 15 });
    const e1 = entry({ line_id: "S1", counted_qty: 10, counted_by: "u1", created_at: "2026-10-06T11:00:00.000Z" });
    const e2 = entry({ line_id: "S2", counted_qty: 20, counted_by: "u1", created_at: "2026-10-06T11:00:01.000Z" });
    expect(canClose({ lines: [l1, l2], entries: [e1, e2], signatures: [counterSig, leaderSig] })).toEqual({ ok: true });
  });

  it("«Пропала» и снова не найдена — still_missing, причина не нужна", () => {
    const l = line({ id: "L1", expected_status: "missing" });
    const e = entry({ line_id: "L1", counted_qty: 0, counted_by: "u1", created_at: "2026-10-06T11:00:00.000Z" });
    expect(canClose({ lines: [l], entries: [e], signatures: [counterSig, leaderSig] })).toEqual({ ok: true });
  });

  it("считающий без подписи — counter_signature_missing", () => {
    expect(
      canClose({ lines: [okLine], entries: [okEntry], signatures: [leaderSig] }),
    ).toEqual({ ok: false, code: "counter_signature_missing" });
  });

  it("подпись раньше последней отметки — counter_signature_stale", () => {
    const stale = sig({ signer_user_id: "u1", signed_at: "2026-10-06T10:00:00.000Z" });
    expect(
      canClose({ lines: [okLine], entries: [okEntry], signatures: [stale, leaderSig] }),
    ).toEqual({ ok: false, code: "counter_signature_stale" });
  });

  it("unable закрывает требование подписи считающего", () => {
    const unable = sig({ status: "unable", signed_at: null, signer_user_id: "u1" });
    expect(
      canClose({ lines: [okLine], entries: [okEntry], signatures: [unable, leaderSig] }),
    ).toEqual({ ok: true });
  });

  it("погашенная подпись считающего не считается", () => {
    const voided = sig({ status: "voided", signer_user_id: "u1" });
    expect(
      canClose({ lines: [okLine], entries: [okEntry], signatures: [voided, leaderSig] }),
    ).toEqual({ ok: false, code: "counter_signature_missing" });
  });

  it("нет подписи руководителя — leader_signature_missing", () => {
    expect(
      canClose({ lines: [okLine], entries: [okEntry], signatures: [counterSig] }),
    ).toEqual({ ok: false, code: "leader_signature_missing" });
  });

  it("руководитель — единственный считающий: одной подписи leader достаточно", () => {
    const e = entry({ line_id: "L1", counted_qty: 1, counted_by: "u9", counter_name: "Leiter", created_at: "2026-10-06T11:00:00.000Z" });
    expect(canClose({ lines: [okLine], entries: [e], signatures: [leaderSig] })).toEqual({ ok: true });
  });

  it("подпись руководителя раньше его же последней отметки — stale", () => {
    const e = entry({ line_id: "L1", counted_qty: 1, counted_by: "u9", counter_name: "Leiter", created_at: "2026-10-06T13:00:00.000Z" });
    expect(canClose({ lines: [okLine], entries: [e], signatures: [leaderSig] })).toEqual({
      ok: false,
      code: "counter_signature_stale",
    });
  });

  it("порядок проверок: lines_open раньше reason_missing раньше подписей", () => {
    const e = entry({ line_id: "L1", counted_qty: 0, counted_by: "u1", created_at: "2026-10-06T11:00:00.000Z" });
    expect(canClose({ lines: [okLine, line({ id: "L2" })], entries: [e], signatures: [] })).toEqual({ ok: false, code: "lines_open" });
    expect(canClose({ lines: [okLine], entries: [e], signatures: [] })).toEqual({ ok: false, code: "reason_missing" });
    expect(canClose({ lines: [okLine], entries: [okEntry], signatures: [] })).toEqual({ ok: false, code: "counter_signature_missing" });
  });

  it("пустой пересчёт без отметок: нужна только подпись руководителя", () => {
    expect(canClose({ lines: [], entries: [], signatures: [] })).toEqual({ ok: false, code: "leader_signature_missing" });
    expect(canClose({ lines: [], entries: [], signatures: [leaderSig] })).toEqual({ ok: true });
  });
});

describe("stickerWillBreak", () => {
  const added = { source: "added", item_id: "I1", item_existed: false } as const;

  it("добавленная вещь с наклеенной лентой — true", () => {
    expect(stickerWillBreak(added, new Set(["I1"]))).toBe(true);
    expect(stickerWillBreak({ ...added, item_existed: undefined }, new Set(["I1"]))).toBe(true);
  });

  it("без отметки «наклеено» — false", () => {
    expect(stickerWillBreak(added, new Set(["I2"]))).toBe(false);
    expect(stickerWillBreak(added, new Set())).toBe(false);
  });

  it("вещь была в реестре раньше, строка снимка или вещи нет — false", () => {
    expect(stickerWillBreak({ ...added, item_existed: true }, new Set(["I1"]))).toBe(false);
    expect(stickerWillBreak({ ...added, source: "snapshot" }, new Set(["I1"]))).toBe(false);
    expect(stickerWillBreak({ ...added, item_id: null }, new Set(["I1"]))).toBe(false);
  });
});

describe("restMissingCount", () => {
  const r = (place_id: string | null, entryCount = 0, source: "snapshot" | "added" = "snapshot") => ({
    source,
    place_id,
    entryCount,
  });
  const rows = [r("P1"), r("P1"), r("P2"), r("P1", 2), r("P2", 1), r("P3", 0, "added")];

  it("все места — все строки без отметок", () => {
    expect(restMissingCount(rows, null)).toBe(3);
  });
  it("одно место — только его строки", () => {
    expect(restMissingCount(rows, "P1")).toBe(2);
    expect(restMissingCount(rows, "P2")).toBe(1);
  });
  it("место, где ничего не осталось (или нет такого), — ноль", () => {
    expect(restMissingCount(rows, "P3")).toBe(0);
    expect(restMissingCount(rows, "P9")).toBe(0);
  });
  it("уже отмеченные и строки обхода не считаются", () => {
    expect(restMissingCount([r("P1", 1), r("P1", 3)], null)).toBe(0);
    expect(restMissingCount([r("P1", 0, "added")], null)).toBe(0);
  });
});
