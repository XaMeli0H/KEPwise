import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { journalDateFloor } from "./journal-date";
import { explainDbError } from "@/lib/actions/explain-error";

/**
 * Стык ночных волн 27.09: правило «передача не раньше последней записи журнала карты» стояло
 * только в мастере (189), а увольнение, импорт, откат импорта, переезд и смена статуса писали
 * строку датой «сегодня». Теперь — общий помощник и триггер 195 на любую вставку.
 */
describe("journalDateFloor", () => {
  it("сегодня, если журнал пуст или последняя запись не позже", () => {
    expect(journalDateFloor("2026-09-27", null)).toBe("2026-09-27");
    expect(journalDateFloor("2026-09-27", "2026-09-20")).toBe("2026-09-27");
    expect(journalDateFloor("2026-09-27", "2026-09-27")).toBe("2026-09-27");
  });
  it("дата последней записи, если та позже (выдача «завтра» по поясу телефона)", () => {
    expect(journalDateFloor("2026-09-27", "2026-09-28")).toBe("2026-09-28");
  });
});

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(p);
  }
  return out;
}

describe("каждый писатель журнала передач соблюдает порядок дат", () => {
  it("файл, вставляющий в fuel_card_handovers, берёт дату через systemHandoverDate или проверяет handoverBeforeLast", () => {
    const writers = walk("src").filter((f) => {
      const src = readFileSync(f, "utf8");
      return /from\("fuel_card_handovers"\)[\s\S]{0,80}\.insert\(/.test(src);
    });
    expect(writers.length).toBeGreaterThan(0);
    const offenders = writers.filter((f) => {
      const src = readFileSync(f, "utf8");
      return !src.includes("systemHandoverDate(") && !src.includes("handoverBeforeLast(");
    });
    expect(
      offenders,
      "Пишешь строку журнала передач карты — дата не раньше последней записи: systemHandoverDate из @/lib/cards/journal-date (иначе триггер 195 откажет)",
    ).toEqual([]);
  });

  it("известные системные пути используют помощник", () => {
    for (const f of [
      "src/lib/personnel/release-server.ts",
      "src/lib/actions/import.ts",
      "src/lib/actions/import-archive.ts",
      "src/lib/actions/depots.ts",
      "src/lib/actions/cards.ts",
    ]) {
      expect(readFileSync(f, "utf8"), f).toContain("systemHandoverDate(");
    }
  });

  it("триггер 195 отвергает запись раньше последней и отказ переводится словами", () => {
    const dir = "supabase/migrations";
    const f = readdirSync(dir).find((n) => /_195_/.test(n));
    expect(f).toBeTruthy();
    const sql = readFileSync(`${dir}/${f}`, "utf8");
    expect(sql).toMatch(/before insert on public\.fuel_card_handovers/);
    expect(sql).toContain("raise exception 'handover_before_last'");
    expect(explainDbError({ code: "P0001", message: "handover_before_last" })).toBe("errHandoverBeforeLast");
  });
});
