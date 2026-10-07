// Таблица ширин знаков Noto Sans для раскладки ленты P-touch (src/lib/inventory/font-metrics.ts).
// Разовый генератор: шрифт в репозитории не меняется, таблица коммитится готовой.
// Запуск: node scripts/gen-font-metrics.mjs > src/lib/inventory/font-metrics.ts
// Ширины — advanceWidth глифа в единицах шрифта / unitsPerEm (доли кегля), округлено вверх, без кернинга
// (кернинг в Noto Sans только сужает строку — оценка остаётся с запасом).
import { openSync as open } from "fontkit";

const DIR = "src/lib/reports/render/fonts";
const CHARS =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz" +
  "ÄÖÜäöüß ĂÂÎȘȚăâîșțÇĞİıŞçğşĄĆĘŁŃÓŚŹŻąćęłńóśźżÉÈÊËÀÁÍÚÑéèêëàáíúñ" +
  "-/._#+&()";

function table(file) {
  const font = open(`${DIR}/${file}`);
  const out = {};
  for (const ch of Array.from(CHARS)) {
    const g = font.glyphForCodePoint(ch.codePointAt(0));
    if (!g || g.id === 0) throw new Error(`${file}: нет глифа ${ch}`);
    out[ch] = Math.ceil((g.advanceWidth / font.unitsPerEm) * 10000) / 10000;
  }
  return out;
}

function literal(name, t) {
  const rows = Object.entries(t).map(([ch, w]) => `  ${JSON.stringify(ch)}: ${w},`);
  return `export const ${name}: Readonly<Record<string, number>> = {\n${rows.join("\n")}\n};\n`;
}

process.stdout.write(
  `// СГЕНЕРИРОВАНО: node scripts/gen-font-metrics.mjs > src/lib/inventory/font-metrics.ts — руками не править.\n` +
    `// Ширина знака Noto Sans (src/lib/reports/render/fonts) в долях кегля (advanceWidth / unitsPerEm).\n\n` +
    `/** Noto Sans Bold — номер на наклейке. */\n` +
    literal("NOTO_SANS_BOLD_EM", table("NotoSans-Bold.ttf")) +
    `\n/** Noto Sans Regular — название на наклейке. */\n` +
    literal("NOTO_SANS_REGULAR_EM", table("NotoSans-Regular.ttf")),
);
