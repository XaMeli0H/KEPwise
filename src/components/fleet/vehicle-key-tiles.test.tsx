// Плитки ключевых цифр машины на ПК (спек 03.10, «Плотность»; задача 6b):
// значение никогда не режется и не переносится — «1 000 000 km» целиком;
// ряд — auto-fit, чтобы три плитки стояли в одну строку; ниже lg плиток нет.
import { cleanup, render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { VehicleKeyTiles } from "./vehicle-key-tiles";

afterEach(cleanup);

const three = [
  { label: "Пробег", value: "1 000 000 km" },
  { label: "до ТО", value: "1 500 km", tone: "warning" as const },
  { label: "Техосмотр (HU/TÜV)", value: "17.10.2026", sub: "Скоро истекает", tone: "danger" as const },
];

describe("VehicleKeyTiles", () => {
  it("три плитки: подписи, значения и подпись под значением на месте", () => {
    render(<VehicleKeyTiles tiles={three} />);
    for (const tile of three) {
      expect(screen.getByText(tile.label)).toBeInTheDocument();
      expect(screen.getByText(tile.value)).toBeInTheDocument();
    }
    expect(screen.getByText("Скоро истекает")).toBeInTheDocument();
  });

  it("ряд скрыт до lg и сетка auto-fit — три плитки в ряд, а не «2 + дыра»", () => {
    const { container } = render(<VehicleKeyTiles tiles={three} />);
    const row = container.firstElementChild!;
    expect(row).toHaveClass("hidden", "lg:grid", "gap-3");
    // 8rem — по замеру: на панели 470 px (1280 с колонкой) три по 8rem + два
    // зазора = 459 px; от 8.5rem ряд ломается в «2 + дыра».
    expect(row).toHaveClass("grid-cols-[repeat(auto-fit,minmax(8rem,1fr))]");
    expect(row.children).toHaveLength(3);
  });

  it("значение не переносится и не режется: nowrap, табличные цифры, размер clamp", () => {
    render(<VehicleKeyTiles tiles={three} />);
    const value = screen.getByText("1 000 000 km");
    expect(value).toHaveClass("whitespace-nowrap", "tabular-nums", "font-semibold");
    expect(value).toHaveStyle({ whiteSpace: "nowrap" });
    // jsdom (cssstyle) отбрасывает clamp() у font-size, поэтому размер сверяем
    // по серверной разметке — её и получает браузер.
    // Снизу ровно 1rem на 1280 (плитка 148 px, «1 000 000 km» = 119 px), выше —
    // рост по окну, потолок 1.375rem.
    expect(renderToStaticMarkup(<VehicleKeyTiles tiles={three} />)).toContain(
      "font-size:clamp(1rem, 2.5vw - 14px, 1.375rem)",
    );
    // Подпись — truncate (одна строка), значение — нет: резать можно подпись, не цифру.
    expect(screen.getByText("Пробег")).toHaveClass("truncate", "text-xs", "text-muted-foreground");
    expect(screen.getByText("Техосмотр (HU/TÜV)")).toHaveClass("truncate", "text-xs");
    expect(value).not.toHaveClass("truncate");
  });

  it("тон: warning/danger красят подпись и подпись под значением, плитка получает кольцо", () => {
    render(<VehicleKeyTiles tiles={three} />);
    const warn = screen.getByText("до ТО");
    expect(warn).toHaveClass("text-warning");
    expect(warn.closest("[data-tile]")).toHaveClass("ring-1", "ring-warning/50");
    const danger = screen.getByText("Техосмотр (HU/TÜV)");
    expect(danger).toHaveClass("text-danger");
    // Два цвета на одной подписи — кто победит, решал бы порядок в CSS.
    expect(danger).not.toHaveClass("text-muted-foreground");
    expect(screen.getByText("Скоро истекает")).toHaveClass("text-danger");
    expect(danger.closest("[data-tile]")).toHaveClass("ring-1", "ring-danger/50");
    // Без тона — ни цвета, ни кольца.
    const plain = screen.getByText("Пробег");
    expect(plain).not.toHaveClass("text-warning", "text-danger");
    expect(plain.closest("[data-tile]")).not.toHaveClass("ring-1");
  });

  it("пустой список → ничего не рендерится", () => {
    const { container } = render(<VehicleKeyTiles tiles={[]} />);
    expect(container.firstElementChild).toBeNull();
  });
});
