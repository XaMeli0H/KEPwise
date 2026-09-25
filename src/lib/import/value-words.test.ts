import { describe, expect, it } from "vitest";
import { LOCALES, t } from "@/lib/i18n/messages";
import { BOOL_OPTIONS, TEMPLATE_SHEETS } from "./template-schema";
import { VALUE_WORDS } from "./value-words";

// Таблица подписей в value-words.ts — копия части словаря, вынесенная, чтобы
// messages.ts (шесть языков, ~1 МБ) не уезжал в браузер вместе с мастером
// импорта. Копия обязана совпадать с оригиналом: иначе файл, заполненный по
// новому переводу, молча перестанет разбираться.
function expected(): Record<string, string[]> {
  const keys = new Set<string>(["yes", "no"]);
  for (const sheet of TEMPLATE_SHEETS) {
    for (const col of sheet.columns) {
      const options = [...(col.type === "bool" ? BOOL_OPTIONS : []), ...(col.options ?? []), ...(col.accepts ?? [])];
      for (const o of options) if (o.labelKey) keys.add(o.labelKey);
    }
  }
  const out: Record<string, string[]> = {};
  for (const k of [...keys].sort()) out[k] = LOCALES.map((l) => t(l, k));
  return out;
}

describe("подписи значений импорта совпадают со словарём", () => {
  it("value-words.ts — точная копия нужной части messages.ts", () => {
    const want = expected();
    const fresh = Object.entries(want)
      .map(([k, v]) => `  ${k}: ${JSON.stringify(v)},`)
      .join("\n");
    expect(
      VALUE_WORDS,
      `value-words.ts разошёлся со словарём (сменили перевод или добавили вариант в шаблон).\n` +
        `Замени тело VALUE_WORDS на:\n{\n${fresh}\n}`,
    ).toEqual(want);
  });
});
