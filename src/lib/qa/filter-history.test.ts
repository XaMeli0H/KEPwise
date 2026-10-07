// Сторож: фильтр на экране списка не копит историю браузера.
//
// Решение владельца 01.10: смена чипа, вкладки, периода или поиска на том же
// экране адрес ЗАМЕНЯЕТ, а не добавляет. Иначе «назад» листает прежние фильтры
// (пять нажатий на чипы — пять нажатий «назад»), а человек ждёт возврата на
// прежний экран. Ошибка не видна ни в сборке, ни в тестах — только в руке.
//
// Как правильно:
//   • ссылка-чип или ссылка-вкладка — `<Link replace scroll={false} …>`;
//   • переключатель в коде — `router.replace(…, { scroll: false })`;
//   • GET-форма (поиск, свой период) — `ReplaceGetForm` из
//     `src/components/ui/replace-get-form.tsx` или `AutoSubmitForm`.
// Переход на ДРУГОЙ экран (карточка, форма, раздел) остаётся обычным: туда
// «назад» и должен вести.

import { describe, expect, it } from "vitest";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

const WHY =
  "фильтр, чип, вкладка или период на том же экране должны ЗАМЕНЯТЬ адрес, а не класть его в историю " +
  "(решение владельца 01.10): кнопка «назад» обязана вести на прежний экран, а не на прежний фильтр. " +
  "Ссылке — `replace scroll={false}`, коду — `router.replace(…, { scroll: false })`, GET-форме — `ReplaceGetForm`.";

const read = (f: string) => readFileSync(f, "utf8");

/** Открывающий тег `<Link …>`, внутри которого встречается `anchor`. */
function linkTagWith(src: string, anchor: string): string | null {
  let from = 0;
  for (;;) {
    const start = src.indexOf("<Link", from);
    if (start < 0) return null;
    // Конец тега — первый `>` вне фигурных скобок (в `href={…}` бывают `=>`).
    let depth = 0;
    let end = start;
    for (let i = start; i < src.length; i++) {
      const c = src[i];
      if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0) {
        end = i;
        break;
      }
    }
    const tag = src.slice(start, end + 1);
    if (tag.includes(anchor)) return tag;
    from = end + 1;
  }
}

/** Ссылки-фильтры: файл и кусок, по которому узнаём нужный `<Link>`. */
const LINKS: [file: string, anchor: string, what: string][] = [
  ["src/app/(app)/marktzugang/documents/page.tsx", "/marktzugang/documents?f=", "чипы реестра Marktzugang"],
  ["src/app/(app)/marktzugang/documents/new/page.tsx", "href={q(m)}", "режим ИИ/вручную"],
  ["src/components/team/team-tabs.tsx", "href={tab.href}", "вкладки «Команды»"],
  ["src/components/incidents/fines-tabs.tsx", "href={tab.href}", "вкладки штрафов и ДТП"],
  ["src/components/platform/stats-nav.tsx", "href={href}", "вкладки статистики платформы"],
  ["src/components/ui/period-filter.tsx", "href={href}", "чипы периода"],
  ["src/components/worktime/month-header.tsx", "href={monthHref(view.month, f)}", "фильтры месяца «Рабочего времени»"],
  ["src/components/worktime/month-header.tsx", "href={monthHref(prev)}", "переключатель месяца «Рабочего времени»"],
  ["src/app/(app)/worktime/[employeeId]/page.tsx", "href={employeeHref(employeeId, prev)}", "переключатель месяца сотрудника «Рабочего времени»"],
];

/** Экраны, где свой период или поиск отправляется формой. */
const FORMS: [file: string, what: string][] = [
  ["src/app/(app)/fuel/transactions/page.tsx", "поиск заправок"],
  ["src/app/(app)/incidents/fines/by-driver/page.tsx", "свой период штрафов по водителям"],
  ["src/app/(app)/incidents/accidents/by-driver/page.tsx", "свой период ДТП по водителям"],
];

describe("фильтр на экране списка не копит историю (01.10)", () => {
  it.each(LINKS)("%s — ссылка с replace", (file, anchor, what) => {
    const tag = linkTagWith(read(file), anchor);
    expect(tag, `${file}: не нашёл <Link> для «${what}» по «${anchor}» — сторож устарел, поправь его`).not.toBeNull();
    expect(/\sreplace(\s|=|>|\/)/.test(tag!), `${file} (${what}): ${WHY}`).toBe(true);
  });

  it.each(FORMS)("%s — форма через ReplaceGetForm", (file, what) => {
    const src = read(file);
    expect(src.includes("<ReplaceGetForm"), `${file} (${what}): ${WHY}`).toBe(true);
    expect(/<form\b[^>]*method="get"/.test(src), `${file} (${what}): голая GET-форма. ${WHY}`).toBe(false);
  });

  it("голой GET-формы нет нигде, кроме двух форм-заменителей", () => {
    const out = execSync(`grep -rlF 'method="get"' src || true`, { encoding: "utf8" });
    const files = out
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean)
      .filter((f) => !f.includes(".test."))
      .filter((f) => f !== "src/components/ui/replace-get-form.tsx" && f !== "src/components/platform/auto-submit-form.tsx");
    expect(files, `GET-форма отправляется с записью в историю. ${WHY}`).toEqual([]);
  });

  it("формы-заменители сами меняют адрес через replace", () => {
    for (const f of ["src/components/ui/replace-get-form.tsx", "src/components/platform/auto-submit-form.tsx"]) {
      const src = read(f);
      expect(src.includes("router.replace("), `${f}: ${WHY}`).toBe(true);
      expect(src.includes("router.push("), `${f}: ${WHY}`).toBe(false);
    }
  });

  it("«Чьи права» в «Команде» переключает человека без записи в историю", () => {
    const src = read("src/components/team/person-switcher.tsx");
    expect(src.includes("router.push("), `person-switcher.tsx: ${WHY}`).toBe(false);
    expect(src.includes("router.replace("), `person-switcher.tsx: ${WHY}`).toBe(true);
  });

  it("вкладки KEPgeo заменяют адрес", () => {
    const src = read("src/components/kepgeo/kepgeo-screen.tsx");
    const start = src.indexOf("const onSelectTab");
    expect(start, "kepgeo-screen.tsx: не нашёл onSelectTab — сторож устарел, поправь его").toBeGreaterThan(-1);
    const body = src.slice(start, src.indexOf("\n  };", start));
    expect(/navigate\([^;]*"replace"\)/.test(body), `kepgeo-screen.tsx (onSelectTab): ${WHY}`).toBe(true);
  });

  it("«← Машины» из ленты и действий KEPgeo возвращается браузерным «назад»", () => {
    const src = read("src/components/kepgeo/kepgeo-screen.tsx");
    const start = src.indexOf("const backToList");
    expect(start, "kepgeo-screen.tsx: не нашёл backToList — сторож устарел, поправь его").toBeGreaterThan(-1);
    const body = src.slice(start, src.indexOf("\n  };", start));
    const why =
      "лента событий и действия машины открываются из списка с записью в историю; их «← Машины» обязано " +
      "вызывать history.back(), иначе в истории остаются два списка подряд и первое «назад» никуда не ведёт (01.10).";
    expect(body.includes("window.history.back()"), `kepgeo-screen.tsx (backToList): ${why}`).toBe(true);
    expect((src.match(/onClick=\{\(\) => backToList\(/g) ?? []).length, `kepgeo-screen.tsx: ${why}`).toBe(2);
  });
});
