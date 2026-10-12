// Дашборд по кнопке на телефоне (`?dash=1`, спек 2026-10-12): плитки уводят в список
// переходом с историей, графики прокручиваются внутри своей рамки, а не страницы.
import { cleanup, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

// replace и prefetch — пропсы Link, не атрибуты: подставной Link выносит их в data-*.
vi.mock("next/link", () => ({
  default: ({ href, children, replace, prefetch, ...rest }: { href: string; children: ReactNode; replace?: boolean; prefetch?: boolean }) => (
    <a href={href} data-replace={String(Boolean(replace))} data-prefetch={String(prefetch)} {...rest}>
      {children}
    </a>
  ),
}));

const { DashTiles } = await import("./tiles");
const { DailyChart } = await import("./daily-chart");
const { TrendChart } = await import("./trend-chart");
const { ONE_COL_2, ONE_COL_5 } = await import("./block-skeleton");
const { trendMonths } = await import("@/lib/dashboard/months");

afterEach(cleanup);

const tiles = [
  { label: "в отпуске", n: 12, href: "/employees?status=vacation", pressed: false },
  { label: "всего", n: 60, href: "/employees", pressed: false },
];

describe("DashTiles: история браузера", () => {
  it("на компьютере плитка-фильтр заменяет запись истории (replace)", () => {
    render(<DashTiles tiles={tiles} />);
    expect(screen.getByRole("link", { name: /12/ })).toHaveAttribute("data-replace", "true");
  });

  it("push — дашборд по кнопке: переход с историей, aria-pressed остаётся, без предзагрузки", () => {
    render(<DashTiles tiles={[{ ...tiles[0], pressed: true }, tiles[1]]} push />);
    const a = screen.getByRole("link", { name: /12/ });
    expect(a).toHaveAttribute("data-replace", "false");
    expect(a).toHaveAttribute("aria-pressed", "true");
    expect(a).toHaveAttribute("data-prefetch", "false");
    // Адрес плитки — список с фильтром, без dash: нажатие уводит с дашборда.
    expect(a).toHaveAttribute("href", "/employees?status=vacation");
  });
});

describe("графики: прокрутка внутри рамки", () => {
  it("DailyChart и TrendChart держат график в .dash-scroll — единственным ребёнком", () => {
    const daily = render(
      <DailyChart
        title="Отсутствуют по дням"
        days={[{ date: "2026-10-12", off: null }]}
        series={[{ key: "v", label: "Отпуск", values: [2], className: "fill-warning" }]}
        nowLabel="сейчас"
        totalTemplate="всего {count}"
        locale="ru"
      />,
    );
    const a = daily.container.querySelector(".dash-scroll");
    expect(a?.children).toHaveLength(1);
    expect(a?.querySelector("svg[role=img]")).not.toBeNull();
    cleanup();
    const trend = render(
      <TrendChart
        title="Количество"
        months={trendMonths("2026-10-12", 2)}
        series={[{ key: "h", label: "Количество", values: [10, 12], className: "fill-accent" }]}
        nowLabel="сейчас"
        locale="ru"
      />,
    );
    const b = trend.container.querySelector(".dash-scroll");
    expect(b?.children).toHaveLength(1);
    expect(b?.querySelector("svg[role=img]")).not.toBeNull();
  });

  it("правила прокрутки действуют только у дашборда по кнопке и только ниже xl", () => {
    const css = readFileSync(join(process.cwd(), "src/app/globals.css"), "utf8");
    const at = css.indexOf('[data-dash="always"] .dash-scroll {');
    expect(at).toBeGreaterThan(-1);
    // Каждое упоминание .dash-scroll привязано к [data-dash="always"]: компьютер не меняется.
    for (const m of css.matchAll(/^.*\.dash-scroll\b.*\{/gm)) expect(m[0]).toContain('[data-dash="always"]');
    const media = css.lastIndexOf("@media", at);
    expect(css.slice(media, at)).toContain("max-width: 1279.98px");
    // Порог — тот же xl, что у колонки списка.
    expect(css).toContain('[data-dash="always"] .dash-in > * { min-width: 0; }');
  });

  it("сетки дашборда по кнопке: одна колонка ниже xl, прежние колонки с xl", () => {
    expect(ONE_COL_5).toBe("grid-cols-[minmax(0,1fr)] xl:grid-cols-5");
    expect(ONE_COL_2).toBe("grid-cols-[minmax(0,1fr)] xl:grid-cols-2");
  });
});

describe("дашборды: на компьютере разметка прежняя", () => {
  for (const file of ["employees-dashboard.tsx", "fleet-dashboard.tsx"]) {
    it(`${file}: без always — hidden xl:block и сетки 5 / 2 колонки`, () => {
      const src = readFileSync(join(process.cwd(), "src/components/dashboard", file), "utf8");
      expect(src).toContain('always ? "space-y-4" : "hidden space-y-4 xl:block"');
      expect(src).toContain('always ? ONE_COL_5 : "grid-cols-5"');
      expect(src).toContain('always ? ONE_COL_2 : "grid-cols-2"');
      expect(src).toContain("<DashTiles tiles={tiles} push={always} />");
    });
  }
});
