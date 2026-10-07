import { describe, expect, it, vi } from "vitest";
import { encode } from "uqr";

vi.mock("@/lib/site", () => ({ siteUrl: "https://kepwise.de/" }));

import { QR_CODE_RE, itemShortUrl, itemUrl, normalizeQrCode, qrPath } from "./qr";
import { siteUrl } from "@/lib/site";

describe("qrPath", () => {
  it("делает матрицу не меньше версии 1 (21 модуль) без тихой зоны", () => {
    const { size, d } = qrPath("https://kepwise.de/i/x");
    expect(size).toBeGreaterThanOrEqual(21);
    expect(d.startsWith("M")).toBe(true);
  });

  it("путь целиком состоит из единичных строк внутри матрицы", () => {
    const { size, d } = qrPath("https://kepwise.de/i/00000000-0000-0000-0000-000000000001");
    // «M x y h<n> v1 h-<n> z» на каждый ряд тёмных модулей.
    const runs = [...d.matchAll(/M(\d+) (\d+)h(\d+)v1h-\3z/g)];
    expect(runs.length).toBeGreaterThan(0);
    // Всё, что в пути есть, — это такие серии, и ни одна не выходит за матрицу.
    expect(runs.map((m) => m[0]).join("")).toBe(d);
    for (const [, x, y, w] of runs) {
      expect(Number(x) + Number(w)).toBeLessThanOrEqual(size);
      expect(Number(y)).toBeLessThan(size);
    }
  });

  it("в левом верхнем углу стоит поисковый квадрат 7 модулей", () => {
    const { d } = qrPath("https://kepwise.de/i/x");
    // Верхний ряд начинается с тёмной серии длиной 7.
    expect(d.startsWith("M0 0h7v1h-7z")).toBe(true);
  });

  it("один текст — один и тот же путь, разный — разный", () => {
    expect(qrPath("a").d).toBe(qrPath("a").d);
    expect(qrPath("a").d).not.toBe(qrPath("b").d);
  });
});

describe("itemUrl", () => {
  it("ссылка на экран вещи через адрес сайта из окружения", () => {
    const id = "11111111-2222-3333-4444-555555555555";
    expect(itemUrl(id)).toBe(`${siteUrl.replace(/\/+$/, "")}/i/${id}`);
  });

  it("слэш на конце адреса сайта не удваивается", () => {
    expect(itemUrl("x")).not.toContain("//i/");
  });
});

describe("короткая ссылка", () => {
  it("normalizeQrCode приводит к заглавным и режет пробелы", () => {
    expect(normalizeQrCode(" 7km2qx9a ")).toBe("7KM2QX9A");
  });

  it("normalizeQrCode отвергает знаки вне алфавита и неверную длину", () => {
    expect(normalizeQrCode("7KM2QX9O")).toBeNull();
    expect(normalizeQrCode("7KM2QX9")).toBeNull();
    expect(normalizeQrCode("7KM2QX9AB")).toBeNull();
    expect(normalizeQrCode("7KM2QX91")).toBeNull();
  });

  it("QR_CODE_RE совпадает с проверкой в SQL", () => {
    expect(QR_CODE_RE.source).toBe("^[2-9A-HJ-NP-Z]{8}$");
    expect(QR_CODE_RE.test("23456789")).toBe(true);
    expect(QR_CODE_RE.test("7km2qx9a")).toBe(false);
  });

  it("itemShortUrl — всё заглавными, слэш адреса не удваивается", () => {
    expect(itemShortUrl("7KM2QX9A")).toBe("HTTPS://KEPWISE.DE/I/7KM2QX9A");
  });

  it("короткая ссылка даёт QR версии 2 (25 модулей)", () => {
    expect(encode(itemShortUrl("7KM2QX9A"), { ecc: "M", border: 0 }).version).toBe(2);
  });
});
