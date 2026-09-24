import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CRONS_USED, PLANS, formatBytes, navLevel, usageLevel } from "./limits";

describe("лимиты тарифов", () => {
  it("уровни: 75 % жёлтый, 90 % красный, без нормы — ок", () => {
    expect(usageLevel(10, 100)).toBe("ok");
    expect(usageLevel(74, 100)).toBe("ok");
    expect(usageLevel(75, 100)).toBe("warn");
    expect(usageLevel(90, 100)).toBe("crit");
    expect(usageLevel(5, 0)).toBe("ok");
  });

  it("p95 перехода против нормы 1500 мс", () => {
    expect(navLevel(400)).toBe("ok");
    expect(navLevel(1200)).toBe("warn");
    expect(navLevel(1400)).toBe("crit");
    expect(navLevel(null)).toBe("ok");
  });

  it("число кронов в константе совпадает с vercel.json", () => {
    const cfg = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "..", "vercel.json"), "utf8"));
    expect(cfg.crons.length).toBe(CRONS_USED);
    const vercel = PLANS.find((p) => p.key === "vercel")!;
    expect(CRONS_USED).toBeLessThanOrEqual(vercel.limits.find((l) => l.key === "crons")!.value);
  });

  it("байты — в понятных единицах", () => {
    expect(formatBytes(19 * 1024 ** 2, "en")).toBe("19 MB");
    expect(formatBytes(1.5 * 1024 ** 3, "en")).toBe("1.5 GB");
    // Иначе трафик Vercel на Pro читался бы как «1024 GB».
    expect(formatBytes(1024 ** 4, "en")).toBe("1 TB");
  });

  it("тарифы платные: в цифрах нет потолков бесплатных", () => {
    // Сторож против самой частой ошибки этого файла — забыть его при смене
    // тарифа. Потолки Free (500 МБ базы, 2 крона) на платном означали бы
    // красную полосу или, хуже, ложное «ещё есть запас».
    const supabase = PLANS.find((p) => p.key === "supabase")!;
    const vercel = PLANS.find((p) => p.key === "vercel")!;
    expect(supabase.name).toContain("Pro");
    expect(vercel.name).toContain("Pro");
    expect(supabase.limits.find((l) => l.key === "db_bytes")!.value).toBeGreaterThan(500 * 1024 ** 2);
    expect(vercel.limits.find((l) => l.key === "crons")!.value).toBeGreaterThan(2);
  });
});
