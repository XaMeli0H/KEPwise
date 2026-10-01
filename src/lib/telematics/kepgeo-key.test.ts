import { describe, expect, it } from "vitest";
import { hasKepgeoKey } from "./kepgeo-key";

describe("ключ KEPgeo в общем секрете телематики", () => {
  it("есть только когда в JSON непустой apiKey", () => {
    expect(hasKepgeoKey('{"apiKey":"abc"}')).toBe(true);
  });
  it("старый логин и пароль (Reveal до 01.10) — не ключ KEPgeo", () => {
    expect(hasKepgeoKey('{"username":"u","password":"p"}')).toBe(false);
  });
  it("пустой ключ, мусор и отсутствие секрета — нет ключа", () => {
    expect(hasKepgeoKey('{"apiKey":"  "}')).toBe(false);
    expect(hasKepgeoKey("not json")).toBe(false);
    expect(hasKepgeoKey(null)).toBe(false);
  });
});
