// Имена «Внимания» на странице «Сотрудники»: в «Все локации» — вход в депо и
// плашка депо после имени; в обычном режиме — прежняя ссылка без плашки.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AttentionNames } from "./attention-names";

afterEach(cleanup);

describe("AttentionNames", () => {
  it("общий режим: плашка депо после имени, ссылка — /locations/open", () => {
    const { container } = render(
      <AttentionNames
        all
        list={[
          { id: "e1", full_name: "Anna", orgId: "H", location: "Основная" },
          { id: "e2", full_name: "Anna", orgId: "S", location: "Süd" },
        ]}
      />,
    );
    expect(screen.getByText("Süd")).toBeInTheDocument();
    expect(screen.getByText("Основная")).toBeInTheDocument();
    const links = container.querySelectorAll("a");
    expect(links[1].getAttribute("href")).toBe("/locations/open?org=S&to=%2Femployees%2Fe2");
  });

  it("обычный режим: без плашки, ссылка на карточку", () => {
    const { container } = render(<AttentionNames all={false} list={[{ id: "e1", full_name: "Anna", orgId: "H" }]} />);
    expect(container.innerHTML).toBe(
      '<span><a class="underline-offset-2 hover:underline" href="/employees/e1">Anna</a></span>',
    );
  });

  it("больше четырёх — «+N»", () => {
    const list = Array.from({ length: 6 }, (_, i) => ({ id: `e${i}`, full_name: `P${i}`, orgId: "H" }));
    const { container } = render(<AttentionNames all={false} list={list} />);
    expect(container.textContent).toBe("P0, P1, P2, P3 +2");
  });
});
