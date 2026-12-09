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
  const fmt = { num: (v: number) => v.toLocaleString("ru"), date: (iso: string) => iso.split("-").reverse().join("."), label: (k: string) => k };
  const render = (details: Record<string, unknown>) =>
    renderToStaticMarkup(<KmSpan view={kmSpanView({ ...finding, details: { ...finding.details, ...details } }, fmt)!} locale="ru" date={fmt.date} />);

  it("три шага словами, календарь из 35 дней: цвет — что было в этот день (10.12)", () => {
    const html = render({});
    expect(html).toContain("Показания одометра: 28.10.2026");
    expect(html).toContain("— 35 дн.");
    expect(html).toContain("Рабочие дни без плана: 10.11.2026, 11.11.2026");
    expect(html).toContain("Проехала по показаниям:");
    expect(html.match(/title="/g)).toHaveLength(35);
    expect(html.match(/bg-accent font-semibold/g)).toHaveLength(2); // два дня показаний
    expect(html.match(/bg-warning\/60 font-semibold/g)).toHaveLength(2); // 10 и 11.11
    // Старая находка без поля выходных: суббота и воскресенье — 31.10, 01.11 и ещё 4 недели.
    expect(html.match(/bg-muted text-muted-foreground/g)).toHaveLength(10);
    expect(html.match(/bg-success\/40 text-foreground/g)).toHaveLength(35 - 2 - 2 - 10);
    expect(html).toContain("рабочий день с планом");
    expect(html).toContain("выходной, праздник, отпуск или больничный");
    expect(html).toContain("ноя");
    expect(html).not.toMatch(/\{\w+\}/);
  });

  it("выходные — из находки: у локации с рабочей субботой серым только воскресенье", () => {
    const html = render({ offDays: "2026-11-01,2026-11-08,2026-11-15,2026-11-22,2026-11-29" });
    expect(html.match(/bg-muted text-muted-foreground/g)).toHaveLength(5);
    expect(html.match(/bg-success\/40 text-foreground/g)).toHaveLength(35 - 2 - 2 - 5);
  });

  it("день ремонта — штриховкой, а не выходным", () => {
    const html = render({ repairDays: "2026-11-02" });
    expect(html).toContain("repeating-linear-gradient");
    expect(html).toContain("на ремонте / вне эксплуатации");
  });
});
