import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PhotoImg } from "./photo-img";

afterEach(cleanup);

describe("PhotoImg", () => {
  it("до загрузки прозрачна, после onLoad видна", () => {
    render(<PhotoImg src="/employees/e1/photo?v=1" alt="Ion" className="size-9 rounded-full" />);
    const img = screen.getByAltText("Ion");
    expect(img.className).toMatch(/opacity-0/);
    fireEvent.load(img);
    expect(img.className).toMatch(/opacity-100/);
    expect(img.getAttribute("src")).toBe("/employees/e1/photo?v=1");
  });
  it("ошибка загрузки — запасной вид вместо битой картинки", () => {
    render(<PhotoImg src="/x" alt="Ion" className="size-9" brokenView={<span>II</span>} />);
    fireEvent.error(screen.getByAltText("Ion"));
    expect(screen.queryByAltText("Ion")).toBeNull();
    expect(screen.getByText("II")).toBeTruthy();
  });
});
