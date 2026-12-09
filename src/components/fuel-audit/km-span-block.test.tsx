import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { kmSpanView } from "@/lib/fuel-audit/km-span";
import { KmSpan } from "./finding-list";

const finding = {
  rule: "K",
  period_from: "2026-11-01",
  period_to: "2026-11-30",
  details: {
    fromDay: "2026-10-28", toDay: "2026-12-01", fromKm: 100000, toKm: 104000,
    fromSource: "handover", toSource: "manual", workdays: 25, days: 23, expectedKm: 3000, km: 4000, drivers: 2,
    gapDays: "2026-11-10,2026-11-11",
  },
};

describe("блок пробега за месяц по шагам (решение №627)", () => {
  it("три шага словами, календарь из 35 дней: два жёлтых, два показания, чужой месяц бледный", () => {
    const fmt = { num: (v: number) => v.toLocaleString("ru"), date: (iso: string) => iso.split("-").reverse().join("."), label: (k: string) => k };
    const html = renderToStaticMarkup(<KmSpan view={kmSpanView(finding, fmt)!} locale="ru" date={fmt.date} />);
    expect(html).toContain("Показания одометра: 28.10.2026");
    expect(html).toContain("— 35 дн.");
    expect(html).toContain("Рабочие дни без плана: 10.11.2026, 11.11.2026");
    expect(html).toContain("Проехала по показаниям:");
    expect(html.match(/title="/g)).toHaveLength(35);
    expect(html.match(/bg-warning\/30 font-semibold/g)).toHaveLength(2);
    expect(html.match(/ring-2 ring-accent/g)).toHaveLength(3); // два дня показаний + легенда
    expect(html.match(/opacity-45/g)).toHaveLength(6); // 28–31.10, 01.12 и легенда
    expect(html).toContain("другой месяц");
    expect(html).toContain("ноя");
    expect(html).not.toMatch(/\{\w+\}/);
  });
});
