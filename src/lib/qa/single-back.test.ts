// Сторож: у экрана одна кнопка «назад» — та, что ставит оболочка.
//
// Стрелка «назад» есть в шапке телефона и строкой над содержимым на компьютере
// (app-shell.tsx, desktop-back-bar.tsx) на любой вложенной странице. Своя
// ссылка «‹ Пересчёты», «‹ ДТП и штрафы», «← Инструктажи» или «Назад» внизу
// страницы рядом с ней читалась как вторая кнопка «назад» — владелец 06.10:
// «двойная кнопка назад не ок». Выход для страницы, открытой из письма, push или
// QR, теперь даёт сама оболочка (`upwardPath` в src/lib/layout/desktop.ts), а
// форма создания уводит в карточку через `router.replace`, чтобы «назад» не
// возвращал в форму.
//
// Ловим ссылку, текст которой начинается со стрелки и названия раздела, и
// мелкий шеврон-«назад» из инвентаря. Исключения — там, где оболочкина стрелка
// не видна или ведёт в другое место (список ниже).

import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOTS = ["src/app/(app)", "src/components"];

// Где своя «назад» законна, с причиной. Кнопки внутри экрана (не ссылки) сторож
// не трогает: «← Машины» в шторке KEPgeo (карта во весь экран, шапки нет),
// «← Назад» в просмотре отчёта поверх экрана — это закрытие панели, а не уход
// со страницы.
const ALLOWED: Record<string, string> = {
  // Плашка «акт для ДТП»: ссылка ведёт в карточку ДТП (другой раздел), а
  // «назад» оболочки в разделе с колонкой — на карточку машины.
  "src/app/(app)/fleet/[id]/damage/page.tsx": "ссылка в другой раздел",
};

function files(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (path === "src/components/layout") continue;
      out.push(...files(path));
    } else if (name.endsWith(".tsx") && !name.includes(".test.")) {
      out.push(path);
    }
  }
  return out;
}

// Ссылка, текст которой — стрелка и название раздела: `‹ {t(locale, "incidents")}`,
// `← {t(locale, "briefingsSection")}`, одинокое `←`. Одинокое `‹` — это
// «предыдущий период» у переключателей месяца, его не ловим.
const ARROW_LABEL = /<(Link|a)\b(?:[^>]|=>)*>\s*(‹\s*\{t\(|←\s*(\{t\(|<\/(Link|a)>))/g;
// Шеврон, повёрнутый «влево», внутри ссылки — «‹ Пересчёты» инвентаря.
const CHEVRON_BACK = /<Link\b(?:[^>]|=>)*>\s*<AppIcon name="chevron" className="size-3 rotate-90" \/>/g;
// Ссылка с текстом «Назад» (ключ back) — вторая кнопка внизу страницы.
const BACK_TEXT = /<Link\b(?:[^>]|=>)*>\s*\{t\((locale, )?"back"\)\}\s*<\/Link>/g;

function offenders(): string[] {
  const hits: string[] = [];
  for (const root of ROOTS) {
    for (const path of files(root)) {
      if (ALLOWED[path]) continue;
      const src = readFileSync(path, "utf8");
      for (const re of [ARROW_LABEL, CHEVRON_BACK, BACK_TEXT]) {
        for (const m of src.matchAll(re)) {
          hits.push(`${path}:${src.slice(0, m.index).split("\n").length}`);
        }
      }
    }
  }
  return hits.sort();
}

describe("одна кнопка «назад» на экране", () => {
  it("страницы не ставят свою «‹ Раздел» рядом со стрелкой оболочки", () => {
    expect(offenders()).toEqual([]);
  });

  it("исключения ещё существуют (иначе список протух)", () => {
    for (const path of Object.keys(ALLOWED)) expect(() => statSync(path)).not.toThrow();
  });
});
