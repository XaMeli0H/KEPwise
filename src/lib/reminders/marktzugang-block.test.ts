import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/marktzugang/query", () => ({ getMaState: async () => null }));
import { buildMaReminders } from "./marktzugang-block";
import { registrationView, type Tracker, type TrackerRow } from "@/lib/marktzugang/trackers";
import type { MaList } from "@/types/database";

const list = (code: string): MaList => ({
  code,
  name_de: code,
  name_key: "",
  version: "",
  source_url: "",
  is_statutory: code === "BNETZA",
  client_code: code === "AUFTRAGGEBER" ? "AUFTRAGGEBER" : null,
  sort_order: 1,
  valid_from: "2024-01-01",
  valid_to: null,
});

const row = (docType: string, state: TrackerRow["state"], daysLeft: number | null, instanceKey: string | null = null): TrackerRow => ({
  instanceKey,
  state,
  doc: null,
  docType,
  expiresOn: null,
  daysLeft,
  refreshForCheck: false,
  mark: null,
  undeterminedReason: null,
});

function tracker(code: string, items: { docType: string; rows: TrackerRow[]; mandatory?: boolean }[]): Tracker {
  return {
    list: list(code),
    items: items.map((i, n) => ({
      key: `${code}${n}`,
      listCode: code,
      docTypes: [i.docType],
      instanceKind: "none",
      mandatory: i.mandatory ?? true,
      warnDays: 30,
      rows: i.rows,
    })),
    counts: { green: 0, yellow: 0, red: 0, gray: 0, missing: 0, unconfirmed: 0, undetermined: 0, marked: 0, problem: 0 },
    refreshForCheck: 0,
  };
}

const label = (t: string, i: string | null) => (i ? `${t} · ${i}` : t);
const reg = (status: "unknown" | "registered" | "not_submitted") =>
  registrationView({ bnetza_status: status, bnetza_applied_on: null, bnetza_provisional_until: null }, "2026-09-28");

describe("колокольчик Marktzugang", () => {
  it("незагруженное — одной строкой, не по одной (B1)", () => {
    const out = buildMaReminders(
      [tracker("PQKEP", [{ docType: "HRA", rows: [row("HRA", "missing", null)] }, { docType: "IHK", rows: [row("IHK", "missing", null)] }])],
      reg("registered"),
      label,
    );
    expect(out.map((r) => r.key)).toEqual(["ma-missing"]);
    expect(out[0].titleParams).toEqual({ count: 2 });
    expect(out[0].actionRequired).toBe(false);
  });

  it("один документ в двух списках — одна строка с худшим состоянием и ближайшим сроком", () => {
    const out = buildMaReminders(
      [
        tracker("PQKEP", [{ docType: "UB_KK", rows: [row("UB_KK", "expired", -3, "TK")] }]),
        tracker("AUFTRAGGEBER", [{ docType: "UB_KK", rows: [row("UB_KK", "ok", 80, "TK")] }]),
      ],
      reg("registered"),
      label,
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ key: "ma-doc-UB_KK-TK", severity: "red", title: "UB_KK · TK" });
  });

  it("справки разных касс — разные строки и ключи скрытия", () => {
    const out = buildMaReminders(
      [tracker("PQKEP", [{ docType: "UB_KK", rows: [row("UB_KK", "expiring", 5, "TK"), row("UB_KK", "expiring", 9, "BARMER")] }])],
      reg("registered"),
      label,
    );
    expect(out.map((r) => r.key)).toEqual(["ma-doc-UB_KK-TK", "ma-doc-UB_KK-BARMER"]);
  });

  it("необязательный пункт не попадает в «не загружено»", () => {
    const out = buildMaReminders(
      [tracker("BNETZA", [{ docType: "BNETZA_AV", rows: [row("BNETZA_AV", "missing", null)], mandatory: false }])],
      reg("registered"),
      label,
    );
    expect(out).toEqual([]);
  });

  it("документы после распознавания — строкой «ждут подтверждения»", () => {
    const out = buildMaReminders([], reg("registered"), label, 3);
    expect(out[0]).toMatchObject({ key: "ma-unconfirmed", titleParams: { count: 3 } });
  });

  it("регистрация: «не указано» — спокойная строка, «не подавал» — красная", () => {
    expect(buildMaReminders([], reg("unknown"), label)[0]).toMatchObject({ key: "ma-reg-unknown", actionRequired: false });
    expect(buildMaReminders([], reg("not_submitted"), label)[0]).toMatchObject({ key: "ma-reg-not-submitted", severity: "red" });
  });
});
