import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  describeEvent,
  ACTION_LABEL_KEYS,
  ACTION_NAME_CONSTANTS,
  CLIENT_ACTIONS,
  RETIRED_ACTION_NAMES,
} from "@/lib/activity/event-labels";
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

/**
 * Имена действий из исходника: `trackAction(сессия, "имя"` и `deps.track(сессия, "имя"`
 * (маршрут досье получает trackAction зависимостью). Вместо строки — константа из
 * ACTION_NAME_CONSTANTS; незнакомый идентификатор возвращается как `?ИМЯ`, чтобы сторож
 * упал, а не пропустил вызов молча.
 */
function trackedActionNames(src: string): string[] {
  const out: string[] = [];
  const re = /\b(?:trackAction|deps\.track)\(\s*[^,]+,\s*(?:"([A-Za-z][A-Za-z0-9_]*)"|([A-Za-z_][A-Za-z0-9_]*))/g;
  for (const m of src.matchAll(re)) {
    if (m[1]) out.push(m[1]);
    else out.push(ACTION_NAME_CONSTANTS[m[2]] ?? `?${m[2]}`);
  }
  return out;
}

function sourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) files.push(...sourceFiles(full));
    else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) files.push(full);
  }
  return files;
}

describe("сторож имён действий", () => {
  it("видит строку, константу и вызов через deps.track", () => {
    expect(trackedActionNames('await trackAction(session, "recordOdometer", "ok")')).toEqual(["recordOdometer"]);
    expect(trackedActionNames("await deps.track(session, REPORT_EXPORTED_ACTION, \"ok\")")).toEqual(["reportExported"]);
    expect(trackedActionNames('await deps.track(session, "somethingNew", "ok")')).toEqual(["somethingNew"]);
  });
  it("неописанное имя и незнакомая константа не проходят проверку", () => {
    const names = trackedActionNames('deps.track(s, "somethingNew", "ok"); trackAction(s, MYSTERY_ACTION, "ok")');
    expect(names.filter((n) => !(n in ACTION_LABEL_KEYS))).toEqual(["somethingNew", "?MYSTERY_ACTION"]);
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
    // src/lib/reports — выгрузки пишут reportExported не из server action, а из маршрутов:
    // общий вход (export-db-server.ts) и досье машины во вложенной vehicle/ через
    // deps.track. Обход рекурсивный — без него вызов досье сторож не видел (IS4).
    const names = new Set<string>();
    const perFile = new Map<string, string[]>();
    for (const rel of ["src/lib/actions", "src/lib/reports"]) {
      for (const file of sourceFiles(join(process.cwd(), rel))) {
        const found = trackedActionNames(readFileSync(file, "utf8"));
        if (found.length) perFile.set(file.slice(process.cwd().length + 1), found);
        for (const n of found) names.add(n);
      }
    }
    // Действия из браузера (сторож зависшей загрузки): имя должно реально
    // отправляться из его файла — иначе подпись описывала бы то, чего нет.
    const watchdog = readFileSync(join(process.cwd(), "src/components/layout/loading-watchdog.tsx"), "utf8");
    for (const n of CLIENT_ACTIONS) {
      expect(watchdog, `${n} описан как действие браузера, но сторож его не отправляет`).toContain(`report("${n}"`);
      names.add(n);
    }
    // Оба входа выгрузок действительно найдены — иначе сторож проверял бы пустоту.
    expect(perFile.get("src/lib/reports/export-db-server.ts")).toContain("reportExported");
    expect(perFile.get("src/lib/reports/vehicle/export-server.ts")).toContain("reportExported");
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
    // Исключение одно и поимённое: действия, которых уже нет, а события в журнале остались
    // (RETIRED_ACTION_NAMES). Подпись им нужна, вызова быть не должно.
    const retired = new Set(RETIRED_ACTION_NAMES);
    const unused = Object.keys(ACTION_LABEL_KEYS).filter((n) => !names.has(n) && !retired.has(n)).sort();
    expect(RETIRED_ACTION_NAMES.filter((n) => !(n in ACTION_LABEL_KEYS)), "у ушедшего действия нет подписи").toEqual([]);
    expect(RETIRED_ACTION_NAMES.filter((n) => names.has(n)), "действие снова пишется — убери его из RETIRED_ACTION_NAMES").toEqual([]);
    expect(
      unused,
      "Эти действия описаны словами, но trackAction их нигде не пишет.\n" +
        "Либо добавь вызов, либо убери ключ из ACTION_LABEL_KEYS.",
    ).toEqual([]);
  });
});
