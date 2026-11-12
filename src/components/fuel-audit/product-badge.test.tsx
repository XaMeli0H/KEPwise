// Плашка продукта у строки заправки (05.11): AdBlue в счёте Hoyer — отдельный блок, и без
// подписи его строку в списке принимали за пропавшую из счёта заправку дизеля.
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ProductBadge, productNeedsBadge } from "./product-badge";

afterEach(cleanup);

describe("ProductBadge", () => {
  it("дизель — обычная строка, без плашки", () => {
    expect(productNeedsBadge("diesel")).toBe(false);
    const { container } = render(<ProductBadge product="diesel" label="Diesel" />);
    expect(container.textContent).toBe("");
  });

  it("AdBlue — синяя плашка с названием", () => {
    const { container } = render(<ProductBadge product="adblue" label="AdBlue" />);
    const badge = container.querySelector("span")!;
    expect(badge.textContent).toBe("AdBlue");
    expect(badge.className).toContain("bg-accent");
  });

  it("AdBlue вне аудита — подсказка «не проверяется» всплывает только у него (12.11)", () => {
    const { container } = render(<ProductBadge product="adblue" label="AdBlue" notAudited="nicht geprüft" />);
    expect(container.querySelector("span")!.getAttribute("title")).toBe("nicht geprüft");
    cleanup();
    const other = render(<ProductBadge product="other" label="other" notAudited="nicht geprüft" />);
    expect(other.container.querySelector("span")!.hasAttribute("title")).toBe(false);
  });

  it("бензин, электро, прочее — тоже с плашкой, но нейтральной", () => {
    for (const p of ["petrol", "electric", "other"] as const) {
      expect(productNeedsBadge(p)).toBe(true);
      const { container } = render(<ProductBadge product={p} label={p} />);
      expect(container.querySelector("span")!.className).not.toContain("bg-accent");
      cleanup();
    }
  });
});
