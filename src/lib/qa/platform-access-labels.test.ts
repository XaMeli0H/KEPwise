// Журнал доступа провайдера (/platform) показывает действие словами по карте
// ACCESS_ACTION_KEY. Код без записи в карте выводится как есть — «two_fa_reset»,
// «reset_fuel_failed» на экране (стыки 28.09, п. 8). Сторож: каждый литеральный
// код, который код пишет в `platform_access_log`, есть в карте, а ключ карты —
// в словаре.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { messages } from "@/lib/i18n/messages";

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}

function loggedActions(): Map<string, string> {
  const found = new Map<string, string>();
  for (const path of walk("src")) {
    const src = readFileSync(path, "utf8");
    // Прямая вставка: `action: "код"` в ближайших строках после insert.
    let at = src.indexOf('from("platform_access_log").insert(');
    while (at !== -1) {
      const window = src.slice(at, at + 600);
      const m = window.match(/action:\s*"([a-z0-9_]+)"/);
      if (m) found.set(m[1], path);
      at = src.indexOf('from("platform_access_log").insert(', at + 1);
    }
    // Обёртка KEPgeo: logAction(admin, session, org, "код", …).
    if (src.includes("async function logAction(")) {
      for (const m of src.matchAll(/await logAction\(\s*[^"]*?"([a-z0-9_]+)"/g)) found.set(m[1], path);
    }
  }
  return found;
}

describe("журнал доступа провайдера называет каждое действие словами", () => {
  const page = readFileSync("src/app/(app)/platform/page.tsx", "utf8");
  const map = page.slice(page.indexOf("const ACCESS_ACTION_KEY"), page.indexOf("};", page.indexOf("const ACCESS_ACTION_KEY")));
  const labels = new Map([...map.matchAll(/^\s*([a-z0-9_]+):\s*"([A-Za-z0-9]+)"/gm)].map((m) => [m[1], m[2]]));

  it("каждый записываемый код есть в ACCESS_ACTION_KEY", () => {
    const missing = [...loggedActions()].filter(([code]) => !labels.has(code)).map(([c, p]) => `${c} (${p})`);
    expect(missing, `Добавь в ACCESS_ACTION_KEY (src/app/(app)/platform/page.tsx) и в словарь:\n${missing.join("\n")}`).toEqual([]);
  });

  it("ключи карты есть в словаре всех локалей", () => {
    const de = messages.de as Record<string, string>;
    const absent = [...labels.values()].filter((k) => !(k in de));
    expect(absent).toEqual([]);
    expect(labels.get("two_fa_reset")).toBe("accessTwoFaReset");
    expect(labels.get("reset_fuel_failed")).toBe("accessResetFuelFailed");
  });
});
