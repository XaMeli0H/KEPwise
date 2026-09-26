import { describe, expect, it } from "vitest";
import { validGeotabServer, validKepgeoBaseUrl, validRevealBaseUrl } from "./hosts";

describe("адреса телематики", () => {
  it("пустое значение — адрес по умолчанию", () => {
    expect(validKepgeoBaseUrl("")).toBe(true);
    expect(validRevealBaseUrl("")).toBe(true);
    expect(validGeotabServer("")).toBe(true);
  });

  it("KEPgeo: только https на kepgeo.de — чужой сервер не получит ключ", () => {
    expect(validKepgeoBaseUrl("https://api.kepgeo.de")).toBe(true);
    expect(validKepgeoBaseUrl("https://kepgeo.de/v1")).toBe(true);
    expect(validKepgeoBaseUrl("https://attacker.example")).toBe(false);
    expect(validKepgeoBaseUrl("https://kepgeo.de.attacker.example")).toBe(false);
    expect(validKepgeoBaseUrl("https://evilkepgeo.de")).toBe(false);
    expect(validKepgeoBaseUrl("http://api.kepgeo.de")).toBe(false);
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

  it("Reveal: только https на доменах Verizon Connect", () => {
    expect(validRevealBaseUrl("https://fim.api.us.fleetmatics.com")).toBe(true);
    expect(validRevealBaseUrl("https://x.verizonconnect.com")).toBe(true);
    expect(validRevealBaseUrl("https://fleetmatics.com.attacker.example")).toBe(false);
    expect(validRevealBaseUrl("http://fim.api.us.fleetmatics.com")).toBe(false);
  });

  it("Geotab: только хост *.geotab.com", () => {
    expect(validGeotabServer("my.geotab.com")).toBe(true);
    expect(validGeotabServer("https://my.geotab.com/apiv1")).toBe(true);
    expect(validGeotabServer("geotab.com.attacker.example")).toBe(false);
    expect(validGeotabServer("attacker.example/.geotab.com")).toBe(false);
  });
});
