// «Открыть» в меню раздела: заголовок просмотрщика на телефоне берёт имя из
// data-file-name, иначе показывает последний сегмент адреса («export»).
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/lib/download/client", () => ({ downloadFile: vi.fn() }));

import { SectionMenu } from "./section-menu";

afterEach(cleanup);

function open(items: Parameters<typeof SectionMenu>[0]["items"]) {
  render(<SectionMenu items={items} label="menu" />);
  fireEvent.click(screen.getByRole("button", { name: "menu" }));
}

describe("SectionMenu — data-file-name", () => {
  it("у пункта «Открыть» с fileName ссылка несёт data-file-name", () => {
    open([{ label: "Открыть", href: "/api/x/export?format=pdf&view=1", newTab: true, fileName: "Рекламации" }]);
    expect(screen.getByRole("link", { name: "Открыть" }).getAttribute("data-file-name")).toBe("Рекламации");
  });
  it("без fileName атрибута нет", () => {
    open([{ label: "Открыть", href: "/api/x/export?format=pdf&view=1", newTab: true }]);
    expect(screen.getByRole("link", { name: "Открыть" }).hasAttribute("data-file-name")).toBe(false);
  });
});
