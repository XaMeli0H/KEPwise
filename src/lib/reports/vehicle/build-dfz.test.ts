import { describe, expect, it } from "vitest";
import { buildDfz } from "./build-dfz";
import { ctxFixture, dossierFixture } from "./fixtures";
import type { DfzEventRow } from "./data";
import type { DossierParams } from "./params";

const base: DossierParams = { vehicleId: "veh", period: { from: null, to: null }, locale: "de", format: "pdf", attachments: "none", showNames: false, sections: ["dfz"] };
const row = (o: Partial<DfzEventRow>): DfzEventRow => ({ kind: "qr_issued", employee_id: null, occurred_on: "2026-09-10", note: "", voided_at: null, ...o });
const table = (s: ReturnType<typeof buildDfz>) => {
  const b = s.blocks.find((x) => x.kind === "table");
  return b && b.kind === "table" ? b.rows : [];
};

describe("buildDfz", () => {
  it("пусто: нет записей — not_recorded, нет в периоде — none_in_period", () => {
    const none = buildDfz(dossierFixture(), base, ctxFixture());
    expect(none.blocks[0]).toMatchObject({ kind: "empty", reason: "not_recorded" });
    const out = buildDfz(dossierFixture({ dfzEvents: [row({})] }), { ...base, period: { from: "2026-10-01", to: "2026-10-31" } }, ctxFixture());
    expect(out.blocks[0]).toMatchObject({ kind: "empty", reason: "none_in_period" });
  });
  it("в таблице только события периода — по occurred_on", () => {
    const data = dossierFixture({ dfzEvents: [row({ occurred_on: "2026-08-31" }), row({ kind: "activated", occurred_on: "2026-09-01" }), row({ kind: "invalidated", occurred_on: "2026-10-01" })] });
    const rows = table(buildDfz(data, { ...base, period: { from: "2026-09-01", to: "2026-09-30" } }, ctxFixture()));
    expect(rows).toHaveLength(1);
    expect(rows[0][1]).toContain("histDfzActivated");
  });
  it("отменённая строка помечена empHistCardVoided, живая — прочерк", () => {
    const rows = table(buildDfz(dossierFixture({ dfzEvents: [row({ voided_at: "2026-09-11T10:00:00Z", note: "ошибка" }), row({})] }), base, ctxFixture()));
    expect(rows[0][2]).toBe("empHistCardVoided · ошибка");
    expect(rows[1][2]).toBe("—");
  });
  it("имя держателя идёт через people: без галочки псевдоним, с галочкой настоящее", () => {
    const data = dossierFixture({ dfzEvents: [row({ kind: "copy_issued", employee_id: "a" })] });
    expect(table(buildDfz(data, base, ctxFixture(false)))[0][1]).toBe("histDfzCopyIssued(name=Водитель 1)");
    expect(table(buildDfz(data, base, ctxFixture(true)))[0][1]).toBe("histDfzCopyIssued(name=Anna Nowak)");
  });
});
