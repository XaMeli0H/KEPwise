import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";

/**
 * «GLS» в коде — только там, где это история или формат чужой бумаги.
 *
 * С 18.10 продукт не привязан к одному заказчику: сторона, чьи бумаги и статусы
 * ведёт фирма, называется Auftraggeber (docs/i18n-glossary.md). Любой перевозчик
 * — клиент KEPwise, и экран, ассистент или комментарий со словом «GLS» снова
 * сделают продукт «приложением для GLS». Слово осталось только там, где без него
 * не обойтись: пресеты перевозчика, старые значения в базе, узнавание шапки
 * настоящего письма, журнал релизов.
 *
 * Нужно слово «GLS» в новом месте — это почти всегда ошибка: пиши Auftraggeber
 * или client. Если место и правда история или формат бумаги — добавь файл в
 * EXEMPT с причиной (одна строка). Для messages.ts исключения идут по ключам,
 * не по файлу целиком.
 */
const EXEMPT: Record<string, string> = {
  "src/app/(app)/marktzugang/export/page.tsx": "подпись старых отметок «подано» (получатель GLS в базе — история)",
  "src/lib/actions/marktzugang.ts": "комментарий: старые отметки GLS в базе — история",
  "src/lib/assistant/app-guide.ts": "справочник: старые выгрузки, ссылка /lists/GLS, список пресетов перевозчика",
  "src/lib/assistant/complaint-photo.ts": "подсказка формата бумаги для распознавания",
  "src/lib/assistant/warenschaden-photo.ts": "подсказка формата бумаги для распознавания",
  "src/lib/assistant/compliance-reference.ts": "правовой текст: примеры сетей перевозчиков",
  "src/lib/briefings/title-i18n.ts": "LEGACY_CONTENT: старые сохранённые тексты инструктажей",
  "src/components/complaints/complaint-history.tsx": "журнал жалоб до 270 хранит waiting_gls — история",
  "src/lib/demo/reset.ts": "демо-фирма: пресет перевозчика GLS",
  "src/lib/demo/seed.ts": "демо-фирма: пресет перевозчика GLS",
  "src/lib/i18n/glossary.ts": "объяснение, почему слово заменено на Auftraggeber",
  "src/lib/import/rollback.ts": "старый снимок откатов знает колонку gls_tour_number",
  "src/lib/marktzugang/export-kinds.ts": "старые виды снимков gls_* — история",
  "src/lib/marktzugang/profile-clients.ts": "прежняя свободная запись «GLS Germany» в профиле",
  "src/lib/marktzugang/reminder-plan.ts": "комментарий о фирмах, у которых список был до миграции 270",
  "src/lib/marktzugang/trackers.ts": "прежняя свободная запись «GLS Germany» в профиле",
  "src/lib/org/carriers.ts": "пресеты перевозчика",
  "src/lib/org/client-legacy.ts": "карта старых значений GLS → client",
  "src/lib/warenschaden/classify-document.ts": "узнавание номера посылки на настоящей бумаге",
  "src/lib/warenschaden/parse-uhb.ts": "узнавание шапки письма Haftungsanerkenntnis",
  "src/lib/whats-new.ts": "журнал релизов — история",
  "src/types/database.ts": "MaExportRecipient: историческое значение «GLS»",
};

/** Ключи messages.ts, где слово допустимо: заметки «Что нового» (история) и подсказка с пресетами. */
const MESSAGES_FILE = "src/lib/i18n/messages.ts";
const MESSAGES_KEY_OK = /^(whatsNew\w*|carrierHint)$/;

const WORD = /(^|[^A-Za-z0-9])(gls|gls_[a-z_]+)(?![A-Za-z0-9])/i;

function sourceFiles(): string[] {
  const out = execFileSync("git", ["ls-files", "src"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return out
    .split("\n")
    .filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.includes("__fixtures__"));
}

/** Строки messages.ts со словом, где ключ верхнего уровня не разрешён. */
function messagesOffenders(): string[] {
  const bad: string[] = [];
  let key = "";
  readFileSync(MESSAGES_FILE, "utf8")
    .split("\n")
    .forEach((line, i) => {
      const m = /^\s*([A-Za-z0-9_]+):\s/.exec(line);
      if (m) key = m[1];
      if (WORD.test(line) && !MESSAGES_KEY_OK.test(key)) bad.push(`${MESSAGES_FILE}:${i + 1} (ключ ${key || "?"})`);
    });
  return bad;
}

describe("нет GLS — продукт говорит «Auftraggeber»", () => {
  it("слово GLS есть только в известных исключениях", () => {
    const offenders = sourceFiles().filter(
      (f) => f !== MESSAGES_FILE && !(f in EXEMPT) && WORD.test(readFileSync(f, "utf8")),
    );
    expect(
      [...offenders, ...messagesOffenders()],
      `слово «GLS» вернулось в код. Продукт обслуживает любого заказчика, поэтому пишем Auftraggeber / client ` +
        `(docs/i18n-glossary.md). Если это история, пресет перевозчика или формат настоящей бумаги — ` +
        `добавь файл в EXEMPT в src/lib/qa/no-gls.test.ts с причиной (в messages.ts допустимы только ключи whatsNew* и carrierHint):`,
    ).toEqual([]);
  });

  it("список исключений не устарел", () => {
    const stale = Object.keys(EXEMPT).filter((f) => !WORD.test(readFileSync(f, "utf8")));
    expect(stale, `в этих файлах слова GLS больше нет — убери их из EXEMPT:\n${stale.join("\n")}`).toEqual([]);
  });

  it("messages.ts: исключения по ключам не устарели", () => {
    const text = readFileSync(MESSAGES_FILE, "utf8");
    expect(WORD.test(text), "в messages.ts не осталось GLS даже в whatsNew*/carrierHint — упрости сторож").toBe(true);
  });

  it("миграции после 270 не упоминают gls", () => {
    const bad = readdirSync("supabase/migrations")
      .filter((f) => {
        const m = /^\d+_(\d+)_/.exec(f);
        return m && Number(m[1]) > 270;
      })
      .filter((f) => /gls/i.test(readFileSync(`supabase/migrations/${f}`, "utf8")));
    expect(bad, `миграция после 270 называет заказчика GLS — используй client / Auftraggeber:\n${bad.join("\n")}`).toEqual([]);
  });
});
