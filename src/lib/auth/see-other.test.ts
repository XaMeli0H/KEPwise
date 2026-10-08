import { describe, expect, it } from "vitest";
import { seeOther } from "./see-other";

describe("seeOther — 303 на свой путь без хоста", () => {
  it("путь с запросом и якорем — как есть, без хоста сервера", () => {
    const r = seeOther("/fleet/v1?tab=docs#top");
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("/fleet/v1?tab=docs#top");
  });

  it("не-ASCII процент-кодируется: иначе заголовок Location не встанет", () => {
    expect(seeOther("/employees?q=Ștefan").headers.get("location")).toBe("/employees?q=%C8%98tefan");
  });

  it("второй слой: путь, который прочтётся как чужой хост, схлопывается в корень", () => {
    for (const to of ["//evil.com/x", "/\\evil.com", "/.//evil.com//attacker.example/x", "https://evil.com/x"]) {
      expect(seeOther(to).headers.get("location"), to).toBe("/");
    }
  });
});
