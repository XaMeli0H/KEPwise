import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CardLabel } from "./preview-parts";

afterEach(cleanup);

// Второе значение карты из документа (07.10): фирма, заведшая карты под «2642290», иначе
// не узнаёт свою карту в «482856».
describe("CardLabel", () => {
  it("номер, второе значение в скобках и число строк", () => {
    const { container } = render(<CardLabel card={{ cardNumber: "482856", label: "2642290", count: 4 }} />);
    expect(container.textContent).toBe("482856 (2642290) · 4");
  });

  it("второго значения нет или оно совпадает с номером — только номер", () => {
    for (const label of [undefined, "", "  ", "482856"]) {
      const { container } = render(<CardLabel card={{ cardNumber: "482856", label, count: 1 }} />);
      expect(container.textContent).toBe("482856 · 1");
      cleanup();
    }
  });
});
