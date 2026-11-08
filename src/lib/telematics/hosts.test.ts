import { describe, expect, it } from "vitest";
import { validKepgeoBaseUrl } from "./hosts";

describe("адреса телематики", () => {
  it("пустое значение — адрес по умолчанию", () => {
    expect(validKepgeoBaseUrl("")).toBe(true);
  });

  it("KEPgeo: только https на kepwise.de или kepgeo.de — чужой сервер не получит ключ", () => {
    expect(validKepgeoBaseUrl("https://api.kepgeo.de")).toBe(true);
    expect(validKepgeoBaseUrl("https://kepgeo.de/v1")).toBe(true);
    expect(validKepgeoBaseUrl("https://attacker.example")).toBe(false);
    expect(validKepgeoBaseUrl("https://kepgeo.de.attacker.example")).toBe(false);
    expect(validKepgeoBaseUrl("https://evilkepgeo.de")).toBe(false);
    expect(validKepgeoBaseUrl("http://api.kepgeo.de")).toBe(false);
    expect(validKepgeoBaseUrl("https://geo-api.kepwise.de")).toBe(true);
    expect(validKepgeoBaseUrl("https://kepwise.de/v1")).toBe(true);
    expect(validKepgeoBaseUrl("https://api.kepgeo.de")).toBe(true); // переходный период
    expect(validKepgeoBaseUrl("https://kepwise.de.evil.com")).toBe(false);
    expect(validKepgeoBaseUrl("https://notkepwise.de")).toBe(false);
    expect(validKepgeoBaseUrl("http://geo-api.kepwise.de")).toBe(false);
  });

  it("KEPgeo: localhost — только вне прода, для локального стека Telematic", () => {
    expect(validKepgeoBaseUrl("https://localhost", "development")).toBe(true);
    expect(validKepgeoBaseUrl("https://127.0.0.1", "test")).toBe(true);
    expect(validKepgeoBaseUrl("https://localhost", "production")).toBe(false);
    // Прослойка слушает без TLS; в проде и это закрыто.
    expect(validKepgeoBaseUrl("http://127.0.0.1:8090", "development")).toBe(true);
    expect(validKepgeoBaseUrl("http://127.0.0.1:8090", "production")).toBe(false);
    expect(validKepgeoBaseUrl("http://evil.example", "development")).toBe(false);
    expect(validKepgeoBaseUrl("not a url")).toBe(false);
  });
});
