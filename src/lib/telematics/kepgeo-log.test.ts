// Журнал команд KEPgeo: закрытие строки не молчит, «вечное läuft» не показываем
// (/qa 26.09, T5). Плюс сторож по исходникам: исход строки журнала пишется
// только через `finishCommandLog` — четвёртая копия «update без проверки»
// (их было три: карточка, зоны, трекеры) упадёт здесь, а не у клиента.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { finishCommandLog, journalOutcome, PENDING_STALE_MS } from "./kepgeo-log";

function client(answer: { data: { id: string }[] | null; error: { message: string } | null }) {
  const seen: unknown[] = [];
  return {
    seen,
    from: (table: string) => ({
      update: (values: unknown) => {
        seen.push({ table, values });
        return { eq: (_c: string, id: string) => ({ select: async () => (seen.push(id), answer) }) };
      },
    }),
  };
}

afterEach(() => vi.restoreAllMocks());

describe("finishCommandLog", () => {
  it("закрыл строку — true, текст обрезан до 300", async () => {
    const c = client({ data: [{ id: "l1" }], error: null });
    expect(await finishCommandLog(c, "l1", "ok", "x".repeat(400), new Date("2026-09-26T10:00:00Z"))).toBe(true);
    expect(c.seen[0]).toEqual({ table: "kepgeo_command_log", values: { outcome: "ok", message: "x".repeat(300), finished_at: "2026-09-26T10:00:00.000Z" } });
  });

  it("ошибка базы — не бросает, но пишет в лог сервера", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await finishCommandLog(client({ data: null, error: { message: "trigger 183" } }), "l1", "error", "boom")).toBe(false);
    expect(log).toHaveBeenCalled();
  });

  it("ноль обновлённых строк (уже закрыта или отказ) — тоже не молча", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await finishCommandLog(client({ data: [], error: null }), "l1", "ok", "")).toBe(false);
    expect(log).toHaveBeenCalled();
  });
});

describe("journalOutcome", () => {
  const now = new Date("2026-09-26T10:00:00Z");
  it("свежий pending — «выполняется»", () => {
    expect(journalOutcome("pending", "2026-09-26T09:59:00Z", now)).toBe("pending");
  });
  it("pending старше пяти минут — «исход неизвестен» (функцию убил лимит времени)", () => {
    expect(journalOutcome("pending", new Date(now.getTime() - PENDING_STALE_MS - 1).toISOString(), now)).toBe("unknown");
  });
  it("закрытые исходы не трогает", () => {
    expect(journalOutcome("ok", "2020-01-01T00:00:00Z", now)).toBe("ok");
  });
});

describe("сторож: исход журнала команд пишется только через finishCommandLog", () => {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) files.push(p);
    }
  };
  walk(join(process.cwd(), "src"));

  it("нет `.from(\"kepgeo_command_log\")…update(` вне kepgeo-log.ts", () => {
    const offenders = files.filter((f) => {
      if (f.endsWith(join("telematics", "kepgeo-log.ts"))) return false;
      const src = readFileSync(f, "utf8");
      return /from\(\s*["']kepgeo_command_log["']\s*\)\s*\.update\(/.test(src);
    });
    expect(offenders).toEqual([]);
  });
});
