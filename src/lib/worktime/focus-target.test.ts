import { afterEach, describe, expect, it } from "vitest";
import { blurReturnFocus } from "./focus-target";

afterEach(() => {
  document.body.innerHTML = "";
});

function rows() {
  document.body.innerHTML = `
    <div id="r1"><input id="a" /><input id="b" /></div>
    <div id="r2"><input id="c" /></div>`;
  return { r1: document.getElementById("r1"), c: document.getElementById("c") };
}

describe("blurReturnFocus", () => {
  it("поле, куда ушёл человек (Tab, Enter → следующая строка)", () => {
    const { r1, c } = rows();
    expect(blurReturnFocus(c, r1)).toBe(c);
  });

  it("ушёл в никуда — первое поле своей строки", () => {
    const { r1 } = rows();
    expect(blurReturnFocus(null, r1)?.id).toBe("a");
    expect(blurReturnFocus(document.body, r1)?.id).toBe("a");
  });

  it("поле уже убрано из страницы — тоже своя строка", () => {
    const { r1, c } = rows();
    c?.remove();
    expect(blurReturnFocus(c, r1)?.id).toBe("a");
  });

  it("строки нет и уйти некуда — null", () => {
    expect(blurReturnFocus(null, null)).toBeNull();
  });
});
