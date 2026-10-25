// Сторож (25.10): логотипы марок, значки PWA и эскиз повреждений кэшируются на год.
// Без правила Next отдаёт public/ с max-age=0, и каждый показ списка парка на
// телефоне переспрашивал сервер по каждому логотипу — значки «вплывали».
import { describe, expect, it } from "vitest";
import nextConfig from "../../../next.config";

describe("кэш статики из public/", () => {
  it("brand, icons и damage-sketch — год, immutable", async () => {
    const rules = await nextConfig.headers!();
    const longLived = rules.filter((r) => r.headers.some((h) => h.key === "Cache-Control" && /max-age=31536000, immutable/.test(h.value)));
    const sources = longLived.map((r) => r.source);
    expect(sources).toContain("/:prefix(brand|icons)/:path*");
    expect(sources).toContain("/damage-sketch.:ext(svg|png)");
  });
  it("sw.js остаётся без кэша — иначе обновление воркера задержится", async () => {
    const rules = await nextConfig.headers!();
    const sw = rules.find((r) => r.source === "/sw.js")!;
    expect(sw.headers.find((h) => h.key === "Cache-Control")?.value).toMatch(/no-store/);
  });
});
