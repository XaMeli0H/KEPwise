import { describe, expect, it } from "vitest";
import {
  ASSUMED_OUTPUT_SHARE,
  COST_REFERENCE_MODEL,
  MODEL_PRICE_USD_PER_MTOK,
  USD_PER_EUR,
  tokenCostEur,
  tokenCostUsd,
  totalTokenCostEur,
} from "./cost";
import { AI_MODEL_VERSIONS } from "@/lib/assistant/model";

describe("tokenCostUsd", () => {
  it("считает вход и выход по прайсу модели (за 1M токенов)", () => {
    // Sonnet 5: $2 вход / $10 выход. 1M вход + 1M выход = 2 + 10 = $12.
    expect(tokenCostUsd(1_000_000, 1_000_000, "claude-sonnet-5")).toBeCloseTo(12, 6);
  });

  it("выход дороже входа (Opus 4.8: $5/$25)", () => {
    expect(tokenCostUsd(1_000_000, 0, "claude-opus-4-8")).toBeCloseTo(5, 6);
    expect(tokenCostUsd(0, 1_000_000, "claude-opus-4-8")).toBeCloseTo(25, 6);
  });

  it("у каждой версии из списка «Версия ИИ» есть своя цена", () => {
    for (const { value } of AI_MODEL_VERSIONS) {
      expect(MODEL_PRICE_USD_PER_MTOK[value], value).toBeDefined();
    }
  });

  it("в списке нет моделей, отвечающих 400 на обязательный инструмент", () => {
    const banned = /opus-5-5|sonnet-5-5|fable|mythos/;
    expect(AI_MODEL_VERSIONS.filter((m) => banned.test(m.value))).toEqual([]);
  });

  it("ноль токенов — ноль стоимости", () => {
    expect(tokenCostUsd(0, 0)).toBe(0);
  });

  it("отрицательные значения не уходят в минус", () => {
    expect(tokenCostUsd(-100, -100)).toBe(0);
  });

  it("неизвестная модель падает на референс-модель", () => {
    expect(tokenCostUsd(1_000_000, 1_000_000, "no-such-model")).toBeCloseTo(
      tokenCostUsd(1_000_000, 1_000_000, COST_REFERENCE_MODEL),
      6,
    );
  });

  it("по умолчанию использует референс-модель", () => {
    const p = MODEL_PRICE_USD_PER_MTOK[COST_REFERENCE_MODEL];
    expect(tokenCostUsd(2_000_000, 1_000_000)).toBeCloseTo(2 * p.input + 1 * p.output, 6);
  });
});

describe("tokenCostEur", () => {
  it("делит USD на курс", () => {
    expect(tokenCostEur(1_000_000, 1_000_000, "claude-sonnet-5")).toBeCloseTo(12 / USD_PER_EUR, 6);
  });
});

describe("totalTokenCostEur", () => {
  it("бьёт общий объём на вход/выход по доле выхода", () => {
    // 4M токенов, доля выхода 0.25 → 1M выход, 3M вход.
    const expected = tokenCostEur(3_000_000, 1_000_000, "claude-sonnet-5");
    expect(totalTokenCostEur(4_000_000, "claude-sonnet-5", 0.25)).toBeCloseTo(expected, 6);
  });

  it("доля выхода по умолчанию = ASSUMED_OUTPUT_SHARE", () => {
    const total = 5_000_000;
    const out = total * ASSUMED_OUTPUT_SHARE;
    const expected = tokenCostEur(total - out, out, COST_REFERENCE_MODEL);
    expect(totalTokenCostEur(total)).toBeCloseTo(expected, 6);
  });

  it("доля выхода зажимается в [0, 1]", () => {
    // share > 1 → трактуется как весь выход
    const allOutput = tokenCostEur(0, 1_000_000, COST_REFERENCE_MODEL);
    expect(totalTokenCostEur(1_000_000, COST_REFERENCE_MODEL, 5)).toBeCloseTo(allOutput, 6);
    // share < 0 → весь вход
    const allInput = tokenCostEur(1_000_000, 0, COST_REFERENCE_MODEL);
    expect(totalTokenCostEur(1_000_000, COST_REFERENCE_MODEL, -1)).toBeCloseTo(allInput, 6);
  });

  it("больше токенов — дороже (монотонность)", () => {
    expect(totalTokenCostEur(10_000_000)).toBeGreaterThan(totalTokenCostEur(5_000_000));
  });
});
