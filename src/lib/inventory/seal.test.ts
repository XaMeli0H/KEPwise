// Печать протокола пересчёта (спек 5.1, 6.3 п. 5): один и тот же протокол —
// одна строка; любая правка отметки, имени, количества или подписи — другая.
// uuid пользователей в печать не входят: удаление аккаунта считающего обнуляет
// их каскадом, и протокол не должен от этого стать «verändert» (Review Focus 3).
import { describe, expect, it } from "vitest";
import {
  sealFilePaths,
  sealPayload,
  type SealCount,
  type SealEntry,
  type SealLine,
  type SealSignature,
} from "./seal";

const count: SealCount = {
  id: "c1",
  organization_id: "o1",
  count_no: 3,
  title: "Inventur 2026",
  method: "stichtag",
  reference_date: "2026-12-31",
  place_ids: ["p2", "p1"],
  blind_stock: true,
  instruction: "Alles zählen",
  snapshot_on: "2026-12-30",
  started_at: "2026-12-30T08:00:00.123456+00:00",
  started_by_name: "Anna",
  leader_name: "Anna",
  closed_at: "2026-12-31T10:00:00Z",
  // Не входят:
  status: "closed",
  started_by: "u1",
  closed_by: "u1",
  annulled_at: null,
  annulled_by: null,
  annul_reason: null,
};

const l1: SealLine = {
  id: "l1", line_no: 1, item_id: "i1", source: "snapshot", item_kind: "piece", inventory_number: "INV-00001",
  item_name: "Laptop", serial_number: "SN1", unit: "pcs", place_id: "p1", place_name: "Büro", place_detail: null,
  expected_qty: 1, expected_status: "active", difference_reason: null, resolution_note: null, apply_move: false,
  withdrawn_at: null, withdrawn_by: null, withdrawn_reason: null, same_as_line_id: null,
  counted_qty: 1, difference: 0, result: "ok",
};
const l2: SealLine = {
  ...l1, id: "l2", line_no: 2, item_id: "i2", item_kind: "stock", inventory_number: "INV-00002", item_name: "Papier",
  serial_number: null, unit: "ream", expected_qty: 10, counted_qty: 8, difference: -2, result: "missing",
  difference_reason: "consumption",
};

const e1: SealEntry = {
  id: "e1", line_id: "l1", counted_qty: 1, found_place_id: null, found_place_name: null, condition: "good",
  note: null, is_recount: false, correction_reason: null, counted_by: "u2", counter_name: "Ivan",
  device_recorded_at: "2026-12-30T09:00:00Z", created_at: "2026-12-30T09:00:01Z",
};
// Заменённая отметка — тоже в печати (в протоколе она зачёркнута).
const e2: SealEntry = { ...e1, id: "e2", line_id: "l2", counted_qty: 9, created_at: "2026-12-30T09:01:00Z" };
const e3: SealEntry = { ...e2, id: "e3", counted_qty: 8, is_recount: true, created_at: "2026-12-30T09:05:00Z" };

const sLeader: SealSignature = {
  id: "s1", role: "leader", signer_user_id: "u1", captured_by: "u1", signer_name: "Anna",
  signature_path: "o1/inventur/c1/leader-1.png", signed_at: "2026-12-31T09:59:00Z", status: "signed",
  unable_reason: null, voided_at: null, voided_by: null, void_reason: null, created_at: "2026-12-31T09:59:00Z",
};
const sOld: SealSignature = {
  ...sLeader, id: "s0", role: "counter", signer_user_id: "u2", signer_name: "Ivan",
  signature_path: "o1/inventur/c1/counter-0.png", status: "voided", voided_at: "2026-12-30T09:04:00Z",
  voided_by: "u1", void_reason: "superseded",
};
const sUnable: SealSignature = {
  ...sLeader, id: "s2", role: "counter", signer_user_id: "u2", signer_name: "Ivan", signature_path: null,
  signed_at: null, status: "unable", unable_reason: "krank",
};

const files = {
  "o1/inventur/c1/leader-1.png": "a".repeat(64),
  "o1/inventur/c1/counter-0.png": "b".repeat(64),
};

const base = () => sealPayload(count, [l1, l2], [e1, e2, e3], [sLeader, sOld, sUnable], files);

describe("sealPayload", () => {
  it("детерминирован: порядок строк, отметок, подписей и мест, формат времени не влияют", () => {
    const y = sealPayload(
      { ...count, place_ids: ["p1", "p2"], started_at: "2026-12-30T08:00:00.123Z" },
      [l2, l1],
      [e3, e1, e2],
      [sUnable, sOld, sLeader],
      files,
    );
    expect(y).toBe(base());
  });

  it("uuid пользователей не входят: другие counted_by / signer_user_id / captured_by — тот же отпечаток", () => {
    const x = sealPayload(
      { ...count, started_by: null, closed_by: "u9" },
      [{ ...l1, withdrawn_by: "u7" }, l2],
      [{ ...e1, counted_by: null }, { ...e2, counted_by: "u8" }, e3],
      [{ ...sLeader, signer_user_id: null, captured_by: "u5" }, { ...sOld, voided_by: null, signer_user_id: "u6" }, sUnable],
      files,
    );
    expect(x).toBe(base());
    for (const uid of ["u1", "u2"]) expect(base()).not.toContain(`"${uid}"`);
  });

  it("статус и аннулирование пересчёта отпечаток не меняют", () => {
    const x = sealPayload(
      { ...count, status: "annulled", annulled_at: "2027-01-01T00:00:00Z", annulled_by: "u1", annul_reason: "x" },
      [l1, l2], [e1, e2, e3], [sLeader, sOld, sUnable], files,
    );
    expect(x).toBe(base());
  });

  it("изменённая отметка, имя или количество — другой отпечаток", () => {
    const b = base();
    const sig = [sLeader, sOld, sUnable];
    expect(sealPayload(count, [l1, l2], [e1, { ...e2, counted_qty: 7 }, e3], sig, files)).not.toBe(b);
    expect(sealPayload(count, [l1, l2], [{ ...e1, counter_name: "Iwan" }, e2, e3], sig, files)).not.toBe(b);
    expect(sealPayload(count, [l1, l2], [{ ...e1, note: "hinter dem Schrank" }, e2, e3], sig, files)).not.toBe(b);
    expect(sealPayload(count, [l1, l2], [e1, e3], sig, files)).not.toBe(b); // заменённая отметка пропала
    expect(sealPayload(count, [l1, { ...l2, item_name: "Papier A4" }], [e1, e2, e3], sig, files)).not.toBe(b);
    expect(sealPayload(count, [l1, { ...l2, expected_qty: 11 }], [e1, e2, e3], sig, files)).not.toBe(b);
    expect(sealPayload(count, [l1, { ...l2, counted_qty: 9 }], [e1, e2, e3], sig, files)).not.toBe(b);
    expect(sealPayload(count, [l1, { ...l2, difference_reason: "stolen" }], [e1, e2, e3], sig, files)).not.toBe(b);
    expect(sealPayload(count, [l1], [e1, e2, e3], sig, files)).not.toBe(b);
    expect(sealPayload({ ...count, leader_name: "Berta" }, [l1, l2], [e1, e2, e3], sig, files)).not.toBe(b);
    expect(sealPayload({ ...count, title: "Inventur 2027" }, [l1, l2], [e1, e2, e3], sig, files)).not.toBe(b);
  });

  it("подписи: имя, причина, отменённая подпись и файл входят в отпечаток", () => {
    const b = base();
    expect(sealPayload(count, [l1, l2], [e1, e2, e3], [{ ...sLeader, signer_name: "Berta" }, sOld, sUnable], files)).not.toBe(b);
    expect(sealPayload(count, [l1, l2], [e1, e2, e3], [sLeader, sOld, { ...sUnable, unable_reason: "Urlaub" }], files)).not.toBe(b);
    expect(sealPayload(count, [l1, l2], [e1, e2, e3], [sLeader, sUnable], files)).not.toBe(b);
    expect(
      sealPayload(count, [l1, l2], [e1, e2, e3], [sLeader, sOld, sUnable], { ...files, "o1/inventur/c1/leader-1.png": "c".repeat(64) }),
    ).not.toBe(b);
    // Файла нет — тоже изменение.
    expect(
      sealPayload(count, [l1, l2], [e1, e2, e3], [sLeader, sOld, sUnable], { "o1/inventur/c1/counter-0.png": "b".repeat(64) }),
    ).not.toBe(b);
  });

  it("число как строка и как число — одно и то же", () => {
    const x = sealPayload(
      count,
      [l1, { ...l2, expected_qty: "10.00" as unknown as number, difference: "-2.00" as unknown as number }],
      [e1, e2, { ...e3, counted_qty: "8.0" as unknown as number }],
      [sLeader, sOld, sUnable],
      files,
    );
    expect(x).toBe(base());
  });
});

describe("sealFilePaths", () => {
  it("файлы всех подписей, включая отменённые, без повторов и без пустых", () => {
    const dup = { ...sOld, id: "s9", signature_path: sLeader.signature_path };
    expect(sealFilePaths([sUnable, sLeader, sOld, dup])).toEqual([
      "o1/inventur/c1/counter-0.png",
      "o1/inventur/c1/leader-1.png",
    ]);
  });
});
