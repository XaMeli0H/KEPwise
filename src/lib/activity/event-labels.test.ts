import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describeEvent, ACTION_LABEL_KEYS } from "@/lib/activity/event-labels";
import { messages } from "@/lib/i18n/messages";

describe("describeEvent", () => {
  it("известное действие — описание словами, код рядом", () => {
    expect(describeEvent("action", "recordOdometer")).toEqual({
      form: "action",
      labelKey: "actRecordOdometer",
      code: "recordOdometer",
    });
  });

  it("действие без описания не притворяется описанным", () => {
    expect(describeEvent("action", "somethingNew")).toEqual({
      form: "unknownAction",
      code: "somethingNew",
    });
  });

  it("клик по ссылке — это раздел, а не кнопка", () => {
    expect(describeEvent("click", "link:/fleet/[id]")).toEqual({
      form: "section",
      sectionKey: "fleet",
      path: "/fleet/[id]",
    });
  });

  it("надпись на кнопке остаётся как есть — переводить её нечем", () => {
    expect(describeEvent("click", "Finalizează predarea")).toEqual({
      form: "button",
      text: "Finalizează predarea",
    });
  });
});

describe("справочник действий", () => {
  it("у каждого описания есть текст во всех локалях", () => {
    const missing: string[] = [];
    for (const key of Object.values(ACTION_LABEL_KEYS)) {
      for (const [locale, dict] of Object.entries(messages)) {
        if (!(key in dict)) missing.push(`${locale}:${key}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("каждое действие, которое пишет trackAction, описано словами", () => {
    // Иначе на экране владельца копится латиница вроде `replaceFuelCard`, и
    // статистику перестают читать. Имена собираем из кода, а не из памяти.
    // src/lib/reports — общий вход выгрузок (beginReportExport) пишет reportExported
    // не из server action, а из маршрутов; без этой папки сторож его не видел бы.
    const names = new Set<string>();
    for (const rel of ["src/lib/actions", "src/lib/reports"]) {
      const dir = join(process.cwd(), rel);
      for (const file of readdirSync(dir)) {
        if (!file.endsWith(".ts") || file.endsWith(".test.ts")) continue;
        const src = readFileSync(join(dir, file), "utf8");
        for (const m of src.matchAll(/trackAction\(\s*[^,]+,\s*"([A-Za-z][A-Za-z0-9_]*)"/g)) {
          names.add(m[1]);
        }
      }
    }
    expect(names.size).toBeGreaterThan(0);
    const undescribed = [...names].filter((n) => !(n in ACTION_LABEL_KEYS)).sort();
    expect(
      undescribed,
      "Эти действия пишутся в журнал, но на экране владельца покажутся кодом.\n" +
        "Добавь ключ в ACTION_LABEL_KEYS (src/lib/activity/event-labels.ts)\n" +
        "и текст через npm run i18n:add.",
    ).toEqual([]);

    // И обратная сторона: описание без вызова — обещание, которого нет. 14.09
    // справочник описывал 16 действий при 9 живых вызовах, а заметка о релизе
    // перечисляла ремонты и туры, которых в журнале не было. Владелец решил бы,
    // что статистика врёт, а не что её не дописали.
    const unused = Object.keys(ACTION_LABEL_KEYS).filter((n) => !names.has(n)).sort();
    expect(
      unused,
      "Эти действия описаны словами, но trackAction их нигде не пишет.\n" +
        "Либо добавь вызов, либо убери ключ из ACTION_LABEL_KEYS.",
    ).toEqual([]);
  });
});
