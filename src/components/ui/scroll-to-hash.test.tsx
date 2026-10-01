// Битый хеш в адресе не должен ронять страницу в границу ошибок.
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ScrollToHash, hashTargetId } from "./scroll-to-hash";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
  document.body.innerHTML = "";
});

describe("hashTargetId", () => {
  it("декодирует нормальный хеш", () => {
    expect(hashTargetId("#steuer%20id")).toBe("steuer id");
    expect(hashTargetId("#tax_id")).toBe("tax_id");
    expect(hashTargetId("")).toBe("");
  });

  it("битая последовательность — хеш как есть, без исключения", () => {
    expect(hashTargetId("#%E0")).toBe("%E0");
  });
});

describe("ScrollToHash", () => {
  it("битый хеш не бросает при монтировании", () => {
    window.history.replaceState(null, "", "/#%E0");
    expect(() => render(<ScrollToHash />)).not.toThrow();
  });

  it("находит поле по хешу и ставит фокус", () => {
    const input = document.createElement("input");
    input.id = "tax_id";
    input.scrollIntoView = vi.fn();
    document.body.appendChild(input);
    window.history.replaceState(null, "", "/#tax_id");
    render(<ScrollToHash />);
    expect(input.scrollIntoView).toHaveBeenCalled();
    expect(document.activeElement).toBe(input);
  });
});
