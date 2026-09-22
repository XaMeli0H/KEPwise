// Разбор расхождения со счётом. Цена ошибки несимметрична: ложная версия
// отправляет человека искать не там и подрывает доверие ко всей сверке, а
// молчание всего лишь оставляет его наедине с числом — как сейчас.
import { describe, it, expect } from "vitest";
import { DIFF_CAUSE_KEY, explainDiff } from "./explain-diff";
import { messages } from "../i18n/messages";

const totals = (over: Partial<Parameters<typeof explainDiff>[0]["totals"]> = {}) => ({
  count: 100,
  netAmount: 1000,
  grossPump: 1190,
  unpriced: 0,
  voided: 0,
  docRows: 0,
  ...over,
});

describe("DIFF_CAUSE_KEY", () => {
  it("каждая версия причины названа ключом, который есть в словаре", () => {
    // Сторож литеральных ключей (`keys-exist.test.ts`) динамические карты не
    // читает — и три версии доехали до живого экрана кодами: человек видел
    // «fuelDiffUnpriced» вместо фразы при зелёных тестах. Полноту самой карты
    // держит тип `Record<DiffCauseCode, string>`, а существование ключей —
    // проверять некому, кроме этого теста.
    const known = new Set(Object.keys(messages.de));
    const missing = Object.values(DIFF_CAUSE_KEY).filter((k) => !known.has(k));
    expect(missing, `ключей нет в messages.ts: ${missing.join(", ")}`).toEqual([]);
  });
});

describe("explainDiff", () => {
  it("счёт не введён — версий нет, а не «всё сошлось»", () => {
    const out = explainDiff({
      totals: totals(),
      rec: { netDiff: null, grossDiff: null, unpricedCount: 0 },
      invoiceGross: null,
    });
    expect(out).toEqual([]);
  });

  it("разница в пределах округления — это округление, а не расхождение", () => {
    // Каждая строка округляется до цента; на сотне заправок полцента набегают
    // законно, и красить это красным — пугать там, где всё в порядке.
    const out = explainDiff({
      totals: totals({ count: 100 }),
      rec: { netDiff: 0.4, grossDiff: 0, unpricedCount: 0 },
      invoiceGross: 1190,
    });
    expect(out.map((c) => c.code)).toEqual(["rounding"]);
    // Деньги — число: запятую или точку ставит экран по локали.
    expect(out[0].values.tolerance).toBe(0.5);
  });

  it("строки без цены названы первыми: на них сумма заведомо занижена", () => {
    const out = explainDiff({
      totals: totals({ unpriced: 3 }),
      rec: { netDiff: -120.5, grossDiff: 0, unpricedCount: 3 },
      invoiceGross: 1190,
    });
    expect(out[0].code).toBe("unpriced");
    expect(out[0].values.n).toBe("3");
  });

  it("брутто сошлось, нетто нет — виноваты наши цены, а не набор строк", () => {
    // Брутто в выписке считает провайдер, наши договорные цены на него не
    // влияют: сошлось — значит строки те же.
    const out = explainDiff({
      totals: totals(),
      rec: { netDiff: -45.3, grossDiff: 0, unpricedCount: 0 },
      invoiceGross: 1190,
    });
    expect(out.map((c) => c.code)).toEqual(["prices"]);
  });

  it("брутто меньше счёта — у нас не хватает строк", () => {
    const out = explainDiff({
      totals: totals(),
      rec: { netDiff: -80, grossDiff: -95.2, unpricedCount: 0 },
      invoiceGross: 1285,
    });
    expect(out.map((c) => c.code)).toContain("missing_rows");
  });

  it("брутто больше счёта — у нас лишние строки", () => {
    const out = explainDiff({
      totals: totals(),
      rec: { netDiff: 80, grossDiff: 95.2, unpricedCount: 0 },
      invoiceGross: 1095,
    });
    expect(out.map((c) => c.code)).toContain("extra_rows");
  });

  it("аннулированные называются только когда у нас МЕНЬШЕ, чем в счёте", () => {
    // Аннулированные не вошли в наши суммы, а провайдер их выставил — это
    // объясняет недостачу. При избытке версия была бы ложной.
    const less = explainDiff({
      totals: totals({ voided: 2 }),
      rec: { netDiff: -60, grossDiff: -70, unpricedCount: 0 },
      invoiceGross: 1260,
    });
    expect(less.map((c) => c.code)).toContain("voided");

    const more = explainDiff({
      totals: totals({ voided: 2 }),
      rec: { netDiff: 60, grossDiff: 70, unpricedCount: 0 },
      invoiceGross: 1120,
    });
    expect(more.map((c) => c.code)).not.toContain("voided");
  });

  it("под проверенным счётом не пишем «не хватает строк»", () => {
    // Период закрыт счётом, и он сошёлся до цента: любая версия здесь ложная.
    const out = explainDiff({
      totals: totals({ docRows: 12, netAmount: 91.94, grossPump: 109.41 }),
      rec: { netDiff: 0, grossDiff: 0, unpricedCount: 0 },
      invoiceGross: 109.41,
    });
    expect(out).toEqual([]);
  });

  it("счёт сошёлся, но строки без цены остались — молчим только про сошедшееся", () => {
    // Молчание оправдано нулём разницы, а не самим фактом счёта: разошлось —
    // разбор работает как прежде.
    const out = explainDiff({
      totals: totals({ docRows: 12, unpriced: 2 }),
      rec: { netDiff: -40, grossDiff: -50, unpricedCount: 2 },
      invoiceGross: 1240,
    });
    expect(out.map((c) => c.code)).toContain("unpriced");
  });

  it("без брутто счёта причину не выдумываем", () => {
    // Разделить «не те цены» и «не те строки» нечем: говорим только то, что
    // знаем наверняка.
    const out = explainDiff({
      totals: totals({ unpriced: 1 }),
      rec: { netDiff: -50, grossDiff: null, unpricedCount: 1 },
      invoiceGross: null,
    });
    expect(out.map((c) => c.code)).toEqual(["unpriced"]);
  });
});

describe("пустой период со счётом", () => {
  it("говорит «строк нет вовсе», а не «не хватает строк»", () => {
    // Прод, 22.09: файл откатили, итог счёта остался — карточка показывала
    // красный минус во весь счёт и советовала «добрать строки».
    const totals = { count: 0, netAmount: 0, grossPump: 0, unpriced: 0, voided: 0, docRows: 0 } as never;
    const causes = explainDiff({
      totals,
      rec: { netDiff: -11119.84, grossDiff: -13232.61, unpricedCount: 0 },
      invoiceGross: 13232.61,
    });
    expect(causes.map((c) => c.code)).toEqual(["no_rows"]);
    expect(causes[0].values.diff).toBe(11119.84);
  });
});
