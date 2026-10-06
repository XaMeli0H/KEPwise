import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { MIGRATION_151_HOLDER_NOTE, handoverNoteKey } from "./history";

describe("пометка миграции 151 в истории карты (B5)", () => {
  it("строка миграции — ключ подписи; заметка человека — как есть", () => {
    expect(handoverNoteKey(MIGRATION_151_HOLDER_NOTE)).toBe("fcEvMigratedHolder");
    expect(handoverNoteKey(` ${MIGRATION_151_HOLDER_NOTE} `)).toBe("fcEvMigratedHolder");
    expect(handoverNoteKey("Karte im Spind")).toBeNull();
    expect(handoverNoteKey(null)).toBeNull();
  });

  it("текст совпадает с тем, что записала миграция, — иначе подмена молча перестанет работать", () => {
    const sql = readFileSync("supabase/migrations/20260916110000_151_fuel_transactions.sql", "utf8");
    expect(sql).toContain(`'${MIGRATION_151_HOLDER_NOTE}'`);
  });

  it("лента карты и отчёт передач подписывают её, а не печатают сырую строку", () => {
    expect(readFileSync("src/components/cards/card-history-list.tsx", "utf8")).toContain("handoverNoteKey(e.note)");
    expect(readFileSync("src/lib/cards/handover-report.ts", "utf8")).toContain("handoverNoteKey(e.note)");
  });
});
