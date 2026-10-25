# Ассистент: справочник по запросу и режим без данных фирмы — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ассистент на `claude-haiku-4-5` снова отвечает: справочник уходит из системного промпта в индекс с инструментом поиска, человек без согласия на ИИ получает режим без данных фирмы, размер промпта и качество поиска держат тесты.

**Architecture:** Новый модуль `src/lib/assistant/guide-index.ts` один раз при загрузке режет строку `APP_GUIDE` на разделы двух уровней и куски, строит BM25-индекс и отдаёт `lookupGuide()`/`guideToc()`/`guideSectionText()`. `systemPrompt` получает `mode: "full" | "guide"`, вместо справочника несёт оглавление и два коротких раздела. Маршрут `/api/assistant` выбирает режим по `hasAiConsent`, в режиме `guide` даёт модели единственный инструмент `guide_lookup` и промпт без имени, фирмы и каталога витрин. Виджет в режиме без согласия отправляет вопросы без диалога согласия и показывает строку о режиме.

**Tech Stack:** TypeScript, Next.js 16 App Router (route handler), `@anthropic-ai/sdk`, Vitest, i18n через `npm run i18n:add`.

**Spec:** `docs/superpowers/specs/2026-10-24-assistant-guide-retrieval-design.md`

## Global Constraints

- Прод-модель чата `claude-haiku-4-5`: окно 200 000 токенов; оценка токенов в тестах `знаки / 2.2`; промпт полного режима с инструментами ≤ 60 000 токенов (≤ 132 000 знаков).
- Содержимое `APP_GUIDE` не редактируется ради нарезки; разрешены только дописки в разделы «ЧТО УМЕЮ Я САМ» и «АССИСТЕНТ И ДАННЫЕ ФИРМЫ» (задача 7).
- Критерий нарезки: ни один раздел не длиннее 15 000 знаков; маршруты `/fuel/audit`, `/settings/profile`, `/worktime`, `/daily/tours`, `/inventory/labels` разрешаются в раздел, в заголовке которого стоят; разделов не меньше 40.
- Куски: 300–7 000 знаков, окна ~5 000 при нарезке длинных; ответ `guide_lookup` ≤ 20 000 знаков, `limit` по умолчанию 3, максимум 5.
- Промпт кэшируется: оглавление и встроенные разделы стабильны между запросами, волатильный блок (`volatileContext`) не меняется.
- Новые ключи i18n только через `npm run i18n:add -- <key> "<de>" "<ru>" "<ro>" "<en>" "<tr>" "<pl>"`, затем `npm run test:run` (паритет, `keys-exist`, глоссарий: `Abfahrtkontrolle`, `KI-Funktionen` не переводятся).
- Миграций нет. Коммит каждой задачи отдельно; пуш и релиз — только по команде владельца (`/ship`).
- Сторож `src/lib/qa/ai-consent-guard.test.ts` требует `hasAiConsent(` в `src/app/api/assistant/route.ts` после проверки `aiOrgStatus` — порядок сохранить.

## Review Focus

1. Человек без согласия спрашивает про данные («кто завтра свободен?») — модель обязана ответить, что без согласия данные фирмы не смотрит, и назвать, где включить полный режим; никаких выдуманных имён. Тест: задача 3 (промпт режима `guide` содержит эту инструкцию) и задача 7 (eval-вопрос).
2. Человек без согласия прикрепляет файл (рекламация по фото) — диалог согласия по-прежнему обязателен: файл несёт данные фирмы. Тест: задача 6 (ручная проверка: кнопка скрепки зовёт `ensure()`).
3. `guide_lookup` с пустым `query`, с `limit` вне 1..5, с `section`, которого нет — ответ `{ hits: [], total: 0 }` или обрезка, без исключения. Тест: задача 2.
4. Вопрос про текущий экран: модель передаёт маршрут в `query` — куски этого раздела должны подняться наверх. Тест: задача 2 (запрос `обход /inspection`).
5. История разговора из полного режима лежит в `sessionStorage` и после отзыва согласия уходит в режим `guide` — сервер всё равно даёт только `guide_lookup`, карточек нет. Тест: задача 5 (юнит: `toolsForMode("guide", …)` → ровно один инструмент).

---

### Task 1: Индекс справочника — разделы и куски

**Files:**
- Create: `src/lib/assistant/guide-index.ts`
- Test: `src/lib/assistant/guide-index.test.ts`

**Interfaces:**
- Consumes: `APP_GUIDE: string` из `./app-guide`.
- Produces:
  ```ts
  export type GuideSection = { id: string; title: string; route: string | null; level: 1 | 2; parent: string | null; text: string };
  export type GuideChunk = { id: string; section: string; title: string; route: string | null; text: string };
  export function parseGuide(guide: string): { sections: GuideSection[]; chunks: GuideChunk[] };
  export const GUIDE: ReturnType<typeof parseGuide>; // parseGuide(APP_GUIDE), один раз при загрузке
  export function guideSection(idOrTitle: string): GuideSection | null; // по id или по названию без учёта регистра
  export function guideSectionText(idOrTitle: string): string; // text раздела или ""
  ```
- Заголовки первого уровня: строка `═══ НАЗВАНИЕ ═══` и строка вида `НАЗВАНИЕ (/маршрут) — …`, где НАЗВАНИЕ — заглавные буквы/цифры/пробелы/«»·,&/–- длиной ≥ 3. Второго уровня: `- НАЗВАНИЕ (/маршрут) …` и ЗАГЛАВНАЯ строка ≤ 140 знаков, оканчивающаяся `:` или `.` или `(с ДД.ММ)`. Раздел второго уровня тянется до следующего заголовка любого уровня. `text` раздела первого уровня — только его собственный текст до первого дочернего заголовка (текст детей в него не входит, иначе критерий 15 000 знаков не имеет смысла). Текст до первого заголовка — раздел `{ id: "intro", title: "Введение", route: null, level: 1 }`.
- `id`: из маршрута (`/fuel/audit` → `fuel-audit`), иначе транслитерация названия в kebab-case латиницей; коллизии — суффикс `-2`.
- Куски: внутри раздела резать по пустым строкам и строкам, начинающимся с `- `; куски < 300 знаков клеить к предыдущему; > 7 000 — резать по строкам на окна ≤ 5 000. `chunk.id = "${section.id}#${n}"`.

- [ ] **Step 1: Написать падающий тест структуры**

```ts
import { describe, expect, it } from "vitest";
import { GUIDE, guideSection, guideSectionText, parseGuide } from "./guide-index";

describe("guide-index: разделы", () => {
  it("находит не меньше 40 разделов и ни один не длиннее 15 000 знаков", () => {
    expect(GUIDE.sections.length).toBeGreaterThanOrEqual(40);
    const tooLong = GUIDE.sections.filter((s) => s.text.length > 15_000).map((s) => `${s.title} (${s.text.length})`);
    expect(tooLong, "разделы без заголовка второго уровня — добавь правило или заголовок в справочник").toEqual([]);
  });
  it.each(["/fuel/audit", "/settings/profile", "/worktime", "/daily/tours", "/inventory/labels"])(
    "маршрут %s разрешается в раздел со своим заголовком", (route) => {
      const s = GUIDE.sections.find((x) => x.route === route);
      expect(s, `нет раздела с маршрутом ${route}`).toBeTruthy();
    });
  it("два уровня: у раздела второго уровня есть parent, у первого — нет", () => {
    expect(GUIDE.sections.some((s) => s.level === 2 && s.parent)).toBe(true);
    expect(GUIDE.sections.filter((s) => s.level === 1).every((s) => s.parent === null)).toBe(true);
  });
  it("раздел ищется по id и по названию без учёта регистра", () => {
    expect(guideSection("ЧТО УМЕЮ Я САМ")?.title).toMatch(/ЧТО УМЕЮ Я САМ/);
    expect(guideSection("что умею я сам")).toBe(guideSection("ЧТО УМЕЮ Я САМ"));
    expect(guideSectionText("АССИСТЕНТ И ДАННЫЕ ФИРМЫ")).toContain("Steuer-ID");
    expect(guideSectionText("нет такого")).toBe("");
  });
  it("куски в границах 300–7 000 знаков и знают раздел", () => {
    const sizes = GUIDE.chunks.map((c) => c.text.length);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(7_000);
    expect(GUIDE.chunks.filter((c) => c.text.length < 300).length).toBeLessThanOrEqual(3); // хвосты разделов
    expect(GUIDE.chunks.every((c) => GUIDE.sections.some((s) => s.id === c.section))).toBe(true);
  });
  it("parseGuide на маленьком тексте: заголовок экрана, подзаголовок списка, введение", () => {
    const g = parseGuide("Вступление.\n\nТУРЫ (/daily/tours) — список.\nтекст\n- АРХИВ (/daily/tours/archive) — архив.\nещё\n═══ ПРАВИЛА ═══\nправило.");
    expect(g.sections.map((s) => [s.id, s.level, s.route])).toEqual([
      ["intro", 1, null], ["daily-tours", 1, "/daily/tours"], ["daily-tours-archive", 2, "/daily/tours/archive"], ["pravila", 1, null],
    ]);
    expect(g.sections[2].parent).toBe("daily-tours");
  });
});
```

- [ ] **Step 2: Запустить, убедиться, что падает**

Run: `npx vitest run src/lib/assistant/guide-index.test.ts`
Expected: FAIL — модуль `./guide-index` не найден.

- [ ] **Step 3: Реализовать `parseGuide`, `GUIDE`, `guideSection`, `guideSectionText` в `src/lib/assistant/guide-index.ts`**

Регулярные выражения заголовков — по описанию в Interfaces; транслитерация — своя таблица на 33 буквы, без зависимостей. Комментарий в шапке файла: зачем индекс (24.10: 218 тысяч токенов справочника против окна 200 тысяч у Haiku) и что критерии держит тест.

- [ ] **Step 4: Прогнать тест**

Run: `npx vitest run src/lib/assistant/guide-index.test.ts`
Expected: PASS. Если падает «ни один не длиннее 15 000» — расширить правило заголовка второго уровня (не редактировать справочник), пока не пройдёт; список упавших разделов записать в сообщение коммита.

- [ ] **Step 5: Коммит**

```bash
git add src/lib/assistant/guide-index.ts src/lib/assistant/guide-index.test.ts
git commit -m "feat(assistant): индекс справочника — разделы двух уровней и куски"
```

---

### Task 2: Поиск по справочнику и набор вопросов

**Files:**
- Modify: `src/lib/assistant/guide-index.ts`
- Test: `src/lib/assistant/guide-index.test.ts` (добавить describe «поиск»)

**Interfaces:**
- Consumes: `GUIDE`, `GuideChunk` из задачи 1.
- Produces:
  ```ts
  export type GuideHit = { section: string; title: string; route: string | null; text: string; score: number };
  export type GuideLookupInput = { query?: unknown; section?: unknown; limit?: unknown };
  export function lookupGuide(input: GuideLookupInput): { hits: GuideHit[]; total: number };
  export function guideToc(): string; // «Название — маршрут — id», дети с отступом двумя пробелами под родителем
  export const GUIDE_INLINE_SECTIONS = ["ЧТО УМЕЮ Я САМ", "АССИСТЕНТ И ДАННЫЕ ФИРМЫ"] as const;
  ```
- Нормализация слова: нижний регистр; кириллица — первые 5 букв; латиница, цифры и маршруты (`/…`) целиком; слова короче 3 знаков отбрасываются. BM25 (k1 = 1.2, b = 0.75) по кускам; усиления: слово запроса встречается в `title` раздела или родителя — счёт куска ×2; маршрут в запросе совпадает с `route` раздела или родителя — ×2. `total` — число кусков со счётом > 0. Куски разделов из `GUIDE_INLINE_SECTIONS` из выдачи исключаются. `limit` приводится к целому 1..5, по умолчанию 3; `query` не строка или пустая → `{ hits: [], total: 0 }`; `section` — id или название, неизвестный → поиск по всем. Общий размер `text` в `hits` ≤ 20 000 знаков (лишние куски отбрасываются с конца).

- [ ] **Step 1: Написать падающий тест поиска**

```ts
describe("guide-index: поиск", () => {
  const cases: { q: string; route?: string; title?: RegExp; text: RegExp }[] = [
    { q: "как оформить отпуск сотруднику", text: /отпуск/i },
    { q: "обход машины Abfahrtkontrolle срок", route: "/inspection", text: /Fahrzeugkontrolle|обход/i },
    { q: "табельный номер подставляется сам", text: /табельн/i },
    { q: "как убрать тур в архив", route: "/daily/tours", text: /архив/i },
    { q: "больничный без даты окончания", text: /без даты окончания/i },
    { q: "печать наклеек P-touch", route: "/inventory/labels", text: /наклейк/i },
    { q: "Warenschaden что это", text: /Warenschaden/ },
    { q: "согласие на ИИ KI-Funktionen где включить", text: /Zustimmen|согласи/i },
    { q: "откат импорта", text: /откат/i },
    { q: "кто видит раздел права доступ", text: /прав/i },
    { q: "мои локации", text: /локаци/i },
    { q: "увольнение датой в будущем", text: /увольнен/i },
    { q: "передача машины другому водителю", text: /передач/i },
    { q: "закрыть месяц аудит топлива", route: "/fuel/audit", title: /АУДИТ/, text: /закры/i },
    { q: "досье сотрудника копия данных", text: /досье/i },
    { q: "сверки со счётом экран месяца", route: "/fuel/audit", text: /сч[её]т/i }, // ответ за «см. ниже»
    { q: "Urlaub eintragen Mitarbeiter", text: /отпуск|Urlaub/i },
    { q: "Fahrzeugkontrolle Frist", route: "/inspection", text: /Fahrzeugkontrolle/ },
    { q: "обход /inspection", route: "/inspection", text: /./ },
  ];
  it.each(cases)("$q → нужный кусок в первых трёх", (c) => {
    const { hits } = lookupGuide({ query: c.q });
    expect(hits.length).toBeGreaterThan(0);
    const matched = hits.find((h) => c.text.test(h.text) && (!c.route || h.route === c.route) && (!c.title || c.title.test(h.title)));
    expect(matched, hits.map((h) => `${h.title} ${h.route ?? ""}`).join(" | ")).toBeTruthy();
  });
  it("границы входа", () => {
    expect(lookupGuide({})).toEqual({ hits: [], total: 0 });
    expect(lookupGuide({ query: "" })).toEqual({ hits: [], total: 0 });
    expect(lookupGuide({ query: "отпуск", limit: 99 }).hits.length).toBeLessThanOrEqual(5);
    expect(lookupGuide({ query: "отпуск", limit: "x" }).hits.length).toBeLessThanOrEqual(3);
    expect(lookupGuide({ query: "отпуск", section: "нет такого" }).hits.length).toBeGreaterThan(0);
    const total = lookupGuide({ query: "отпуск", limit: 5 }).hits.reduce((n, h) => n + h.text.length, 0);
    expect(total).toBeLessThanOrEqual(20_000);
  });
  it("разделы из промпта в выдачу не попадают", () => {
    for (const h of lookupGuide({ query: "что умею инструменты propose", limit: 5 }).hits) {
      expect(GUIDE_INLINE_SECTIONS.some((t) => h.title.startsWith(t))).toBe(false);
    }
  });
  it("оглавление короткое и содержит маршруты", () => {
    const toc = guideToc();
    expect(toc.length).toBeLessThan(6_000);
    expect(toc).toContain("/fuel/audit");
    expect(toc).toContain("/daily/tours");
  });
});
```

- [ ] **Step 2: Запустить, убедиться, что падает**

Run: `npx vitest run src/lib/assistant/guide-index.test.ts -t "поиск"`
Expected: FAIL — `lookupGuide` не экспортирован.

- [ ] **Step 3: Реализовать `lookupGuide`, `guideToc`, `GUIDE_INLINE_SECTIONS`**

Индекс (df, длины кусков) строить один раз при загрузке модуля рядом с `GUIDE`.

- [ ] **Step 4: Прогнать тест; подкручивать усиления, не ослабляя набор**

Run: `npx vitest run src/lib/assistant/guide-index.test.ts`
Expected: PASS. Падает один вопрос — сначала усиление по заголовку/маршруту или стемминг, затем (крайний случай) синонимы в нормализации; ожидания набора не ослаблять.

- [ ] **Step 5: Коммит**

```bash
git add src/lib/assistant/guide-index.ts src/lib/assistant/guide-index.test.ts
git commit -m "feat(assistant): поиск по справочнику BM25 и набор вопросов качества"
```

---

### Task 3: Промпт двух режимов и сторож размера

**Files:**
- Modify: `src/lib/assistant/prompt.ts` (функция `systemPrompt`, строки 40–201)
- Create: `src/lib/qa/assistant-prompt-size.test.ts`
- Test: `src/lib/assistant/prompt-mode.test.ts` (новый)

**Interfaces:**
- Consumes: `guideToc()`, `guideSectionText()`, `GUIDE_INLINE_SECTIONS` (задача 2); `toolsForUser`, `catalogText`, `datasetsFor`, `closedModulesFor` (существующие).
- Produces: `systemPrompt(opts)` с новым полем `mode: "full" | "guide"` (обязательное). В `full` — текущие правила без `${APP_GUIDE}`, плюс блок `СПРАВОЧНИК ПО ЗАПРОСУ` (инструкция поиска + оглавление + два встроенных раздела). В `guide` — только: роль, ЯЗЫК, СТИЛЬ ОТВЕТОВ, блок справочника, запреты без упоминания данных/инструментов записи, и инструкция: «Данные фирмы (машины, люди, отпуска, напоминания) без согласия не смотришь: на такие вопросы отвечай одной фразой, что полный режим включается кнопкой «Включить полный режим» в шапке или в Настройки → Профиль → KI-Funktionen». В `guide` нет `orgName`, `userName`, `dataCatalog`, `repair`, аналитики и раздела «ЧТО УМЕЮ Я САМ» (Ruling 2 контролёра: он обещает запись и данные; в `guide` встроен только «АССИСТЕНТ И ДАННЫЕ ФИРМЫ»); `opts.orgName`/`userName`/`dataCatalog` в этом режиме игнорируются.
- Текст инструкции поиска (копия в промпт): «На вопросы «как сделать», «где найти», «почему так», «что значит», «что будет, если» СНАЧАЛА вызови guide_lookup, потом отвечай по найденному. Запрос — по-русски, 2–5 ключевых слов (термины интерфейса можно по-немецки); вопрос про текущий экран — добавь его маршрут. Пусто — другие слова, не больше трёх вызовов; потом скажи: «не нашёл в справочнике, спроси иначе». Увидел в куске «см. выше/ниже» — вызови ещё раз с section, не догадывайся. Оглавление: …»
- Прежние строки «Ты знаешь программу от и до (справочник ниже)», «Чего нет в справочнике — говори «не знаю»» заменить ссылкой на блок справочника; обещание «знаю программу от и до» сохранить.

- [ ] **Step 1: Написать падающие тесты режимов**

```ts
// src/lib/assistant/prompt-mode.test.ts
import { describe, expect, it } from "vitest";
import { systemPrompt } from "./prompt";
import { APP_GUIDE } from "./app-guide";

const base = { locale: "ru", orgName: "Firma Test GmbH", userName: "Ion Test", today: "2026-10-24", dataCatalog: "КАТАЛОГ-ВИТРИН-МАРКЕР", toolNames: ["guide_lookup", "run_query"] };

describe("systemPrompt: два режима", () => {
  const full = systemPrompt({ ...base, mode: "full" });
  const guide = systemPrompt({ ...base, mode: "guide" });
  const rest = APP_GUIDE.slice(APP_GUIDE.indexOf("ОСТАЛЬНЫЕ РАЗДЕЛЫ") + 20, APP_GUIDE.indexOf("ОСТАЛЬНЫЕ РАЗДЕЛЫ") + 2_020);
  it("справочник целиком в промпт не входит", () => {
    expect(full).not.toContain(rest);
    expect(guide).not.toContain(rest);
  });
  it("оба режима несут оглавление, инструкцию поиска и раздел о данных; «ЧТО УМЕЮ Я САМ» — только полный", () => {
    for (const p of [full, guide]) {
      expect(p).toContain("guide_lookup");
      expect(p).toContain("/fuel/audit");
      expect(p).toContain("Steuer-ID"); // из «АССИСТЕНТ И ДАННЫЕ ФИРМЫ»
      expect(p).toContain("не нашёл в справочнике");
    }
    expect(full).toContain("ЧТО УМЕЮ Я САМ");
    expect(guide).not.toContain("ЧТО УМЕЮ Я САМ"); // раздел обещает запись и данные — в режиме без данных его нет
  });
  it("полный режим знает фирму, человека и витрины", () => {
    expect(full).toContain("Firma Test GmbH");
    expect(full).toContain("Ion Test");
    expect(full).toContain("КАТАЛОГ-ВИТРИН-МАРКЕР");
  });
  it("режим без данных не знает фирму, человека, витрины и запись", () => {
    expect(guide).not.toContain("Firma Test GmbH");
    expect(guide).not.toContain("Ion Test");
    expect(guide).not.toContain("КАТАЛОГ-ВИТРИН-МАРКЕР");
    expect(guide).not.toContain("propose_");
    expect(guide).not.toContain("run_query");
    expect(guide).toContain("Включить полный режим");
    expect(guide).toContain("KI-Funktionen");
  });
});
```

```ts
// src/lib/qa/assistant-prompt-size.test.ts
import { describe, expect, it } from "vitest";
import { systemPrompt } from "@/lib/assistant/prompt";
import { toolsForUser } from "@/lib/assistant/tools";
import { catalogText, closedModulesFor, datasetsFor } from "@/lib/assistant/datasets";

const CHARS_PER_TOKEN = 2.2; // замер 24.10: 2,32 у Haiku 4.5 на русском тексте
const LIMIT_TOKENS = 60_000;

describe("размер промпта ассистента", () => {
  it("полный режим с каталогом и всеми инструментами ≤ 60 000 токенов", () => {
    const prompt = systemPrompt({ mode: "full", locale: "ru", orgName: "X", userName: "Y", today: "2026-10-24",
      dataCatalog: catalogText(datasetsFor({}, true), closedModulesFor({}, true)), toolNames: toolsForUser({}, true).map((t) => t.name) });
    const tools = JSON.stringify(toolsForUser({}, true).map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema })));
    const est = Math.round((prompt.length + tools.length) / CHARS_PER_TOKEN);
    expect(est, `промпт ${prompt.length} зн., инструменты ${tools.length} зн. ≈ ${est} токенов; окно Haiku 200 000, лимит ${LIMIT_TOKENS}`).toBeLessThanOrEqual(LIMIT_TOKENS);
  });
});
```

- [ ] **Step 2: Запустить, убедиться, что падают**

Run: `npx vitest run src/lib/assistant/prompt-mode.test.ts src/lib/qa/assistant-prompt-size.test.ts`
Expected: FAIL — `mode` не принимается, справочник в промпте, размер больше лимита.

- [ ] **Step 3: Переписать `systemPrompt` на два режима**

Разбить тело на именованные константы-блоки (`ROLE`, `LANGUAGE(locale)`, `STYLE`, `DATA_RULES(...)`, `GUIDE_BLOCK()`, `FORBIDDEN(mode)`, `GUIDE_MODE_DATA_NOTE`) и собирать массивом по режиму; `import { APP_GUIDE }` убрать, вместо него `guideToc`, `guideSectionText`, `GUIDE_INLINE_SECTIONS`. Обновить существующий `prompt-sick.test.ts`, если он зовёт `systemPrompt` без `mode` (добавить `mode: "full"`).

- [ ] **Step 4: Прогнать тесты ассистента целиком**

Run: `npx vitest run src/lib/assistant src/lib/qa/assistant-prompt-size.test.ts`
Expected: PASS, включая `app-guide.test.ts` (он проверяет `APP_GUIDE`, не промпт).

- [ ] **Step 5: Коммит**

```bash
git add src/lib/assistant/prompt.ts src/lib/assistant/prompt-mode.test.ts src/lib/assistant/prompt-sick.test.ts src/lib/qa/assistant-prompt-size.test.ts
git commit -m "feat(assistant): промпт двух режимов с оглавлением справочника; сторож размера"
```

---

### Task 4: Инструмент `guide_lookup`

**Files:**
- Modify: `src/lib/assistant/tools.ts` (рядом с `LIST_REMINDERS_TOOL`, строки 660–684)
- Modify: `src/lib/assistant/execute.ts` (новый `case "guide_lookup"` рядом с `case "list_reminders"`, строка ~956)
- Test: `src/lib/assistant/tools.test.ts` (дополнить)

**Interfaces:**
- Consumes: `lookupGuide` (задача 2).
- Produces:
  ```ts
  export const GUIDE_LOOKUP_TOOL: AssistantTool; // name "guide_lookup", module "chat", mode "read"
  export function toolsForUser(access, adminBypass): AssistantTool[]; // теперь включает GUIDE_LOOKUP_TOOL последним
  export function toolsForMode(mode: "full" | "guide", access: ModuleAccess, adminBypass: boolean): AssistantTool[];
  // "guide" → [GUIDE_LOOKUP_TOOL]; "full" → toolsForUser(...)
  ```
- `input_schema`: `query` (string, «2–5 ключевых слов по-русски или термин интерфейса по-немецки; можно добавить маршрут экрана»), `section` (string, «id или название раздела из оглавления»), `limit` (integer, 1–5); `required: ["query"]`. `description`: «Поиск по справочнику KEPwise: как устроен экран, где найти, какое правило действует. Возвращает куски текста с названием раздела и маршрутом. Данных фирмы не содержит.»
- `execute.ts`: `case "guide_lookup": return { ok: true, json: lookupGuide(input) };` — без обращения к базе.

- [ ] **Step 1: Написать падающие тесты**

```ts
// дополнение src/lib/assistant/tools.test.ts
import { GUIDE_LOOKUP_TOOL, toolsForMode, toolsForUser } from "./tools";
describe("guide_lookup", () => {
  it("есть у любого пользователя ассистента и один в режиме guide", () => {
    expect(toolsForUser({}, false).map((t) => t.name)).toContain("guide_lookup");
    expect(toolsForUser({ fleet: "view" }, false).map((t) => t.name)).toContain("guide_lookup");
    expect(toolsForMode("guide", { fleet: "edit", hr: "edit" }, true)).toEqual([GUIDE_LOOKUP_TOOL]);
    expect(toolsForMode("full", {}, true).length).toBeGreaterThan(5);
  });
  it("схема: query обязателен, limit 1..5", () => {
    expect(GUIDE_LOOKUP_TOOL.input_schema.required).toEqual(["query"]);
    expect(GUIDE_LOOKUP_TOOL.input_schema.properties).toHaveProperty("section");
  });
});
```

- [ ] **Step 2: Запустить, убедиться, что падает**

Run: `npx vitest run src/lib/assistant/tools.test.ts`
Expected: FAIL — нет экспорта `GUIDE_LOOKUP_TOOL`.

- [ ] **Step 3: Реализовать инструмент, `toolsForMode`, кейс в `execute.ts`**

- [ ] **Step 4: Прогнать тесты**

Run: `npx vitest run src/lib/assistant`
Expected: PASS (в т.ч. `tools.test.ts` прежние проверки количества инструментов — если они считают точное число, обновить на +1).

- [ ] **Step 5: Коммит**

```bash
git add src/lib/assistant/tools.ts src/lib/assistant/execute.ts src/lib/assistant/tools.test.ts
git commit -m "feat(assistant): инструмент guide_lookup и набор инструментов по режиму"
```

---

### Task 5: Маршрут: режим по согласию, ошибка «промпт слишком длинный», учёт поисков

**Files:**
- Modify: `src/app/api/assistant/route.ts`
- Modify: `src/lib/ai/client.ts` (рядом с `isProviderLimitError`, строка 119)
- Modify: `src/lib/ai/usage-log.ts`
- Modify: `src/lib/qa/ai-consent-guard.test.ts` (только шапка-комментарий: согласие решает режим)
- Test: `src/lib/ai/usage-log.test.ts` (новый или дополнить существующий), `src/lib/ai/client.test.ts` (дополнить, если есть; иначе создать `src/lib/ai/prompt-too-long.test.ts`)

**Interfaces:**
- Consumes: `systemPrompt({ mode, … })` (задача 3), `toolsForMode` (задача 4).
- Produces:
  ```ts
  // src/lib/ai/client.ts
  export function isPromptTooLongError(e: unknown): boolean; // e.status === 400 && /prompt is too long/i.test(message)
  // src/lib/ai/usage-log.ts
  export interface AiUsageLogEntry { …; lookups?: number } // в строке: ` lookups=${e.lookups ?? 0}` после cache_write
  ```
- Маршрут: `const mode = hasAiConsent(session) ? "full" : "guide";` вместо `return 403 aiConsentRequired` (проверка остаётся после `aiOrgStatus` — порядок для сторожа). `tools = toolsForMode(mode, toolAccess, adminBypass)` с прежним фильтром `sick_leave` для платформы. `system` в режиме `guide`: `systemPrompt({ mode: "guide", … })`, `dataCatalog: ""`. В цикле: `propose_*` в режиме `guide` невозможны (инструмента нет); счётчик `lookups` увеличивается на каждый `tu.name === "guide_lookup"`. `MAX_TURNS = 8`. Ответ: `{ reply, proposals, queries, lookups }`. `catch`: сначала `isPromptTooLongError(e)` → `{ error: "prompt_too_long" }`, 503; затем лимит провайдера; затем `failed`. `logAiUsage({ …, lookups })`.
- Код `aiConsentRequired` маршрут чата больше не возвращает.

- [ ] **Step 1: Написать падающие тесты**

```ts
// src/lib/ai/prompt-too-long.test.ts
import { describe, expect, it } from "vitest";
import { isPromptTooLongError } from "./client";
describe("isPromptTooLongError", () => {
  it("узнаёт 400 prompt is too long и ничего больше", () => {
    expect(isPromptTooLongError(Object.assign(new Error('400 {"type":"error","error":{"message":"prompt is too long: 276478 tokens > 200000 maximum"}}'), { status: 400 }))).toBe(true);
    expect(isPromptTooLongError(Object.assign(new Error("prompt is too long"), { status: 500 }))).toBe(false);
    expect(isPromptTooLongError(new Error("credit balance is too low"))).toBe(false);
    expect(isPromptTooLongError(null)).toBe(false);
  });
});
// src/lib/ai/usage-log.test.ts
import { formatAiUsageLog } from "./usage-log";
it("строка учёта несёт число поисков по справочнику", () => {
  expect(formatAiUsageLog({ feature: "chat", model: "m", inputTokens: 1, outputTokens: 2, lookups: 3 })).toContain(" lookups=3");
  expect(formatAiUsageLog({ feature: "chat", model: "m", inputTokens: 1, outputTokens: 2 })).toContain(" lookups=0");
});
```

- [ ] **Step 2: Запустить, убедиться, что падают**

Run: `npx vitest run src/lib/ai`
Expected: FAIL — нет экспортов.

- [ ] **Step 3: Реализовать хелперы и переписать маршрут по Interfaces**

- [ ] **Step 4: Прогнать сторожа и весь набор**

Run: `npm run test:run`
Expected: PASS, включая `ai-consent-guard.test.ts` (`hasAiConsent(` есть, идёт после `aiOrgStatus`), `action-error`, `keys-exist`.

- [ ] **Step 5: Дымовая проверка на локальном dev (Sonnet или Haiku — любая)**

Run (в браузере Playwright под `admin@kepwise.local`, вопрос «как убрать тур в архив?»): ответ 200, в логе dev-сервера строка `[ai-usage] … lookups=1` или больше. Ожидаемый размер `in=` — десятки тысяч, не сотни.

- [ ] **Step 6: Коммит**

```bash
git add src/app/api/assistant/route.ts src/lib/ai/client.ts src/lib/ai/usage-log.ts src/lib/ai/prompt-too-long.test.ts src/lib/ai/usage-log.test.ts src/lib/qa/ai-consent-guard.test.ts
git commit -m "feat(assistant): режим без данных по согласию, ошибка prompt_too_long, учёт поисков"
```

---

### Task 6: Виджет: режим без данных и новая ошибка

**Files:**
- Modify: `src/components/assistant/assistant-widget.tsx` (функция `send`, строки 150–160; шапка, строки 334–345; пустое состояние, строки 346–380; обработка ошибок, строки 172–192)
- Modify: `src/lib/i18n/messages.ts` — только через `npm run i18n:add`

**Interfaces:**
- Consumes: ответ `/api/assistant` с кодом `prompt_too_long` (задача 5); `useAiConsent()` → `{ consented, ensure, reask }`.
- Produces: новые ключи i18n: `assistPromptTooLong`, `assistGuideModeNote`, `assistGuideModeEnable`, `assistGuideSuggestion1`, `assistGuideSuggestion2`, `assistGuideSuggestion3`.
- Поведение: `send()` без согласия НЕ зовёт `ensure()` и отправляет вопрос (сервер даст режим `guide`); ветка `data.error === "aiConsentRequired"` удаляется; `prompt_too_long` → `t("assistPromptTooLong")`. Скрепка (файл) без согласия по-прежнему зовёт `ensure()` перед обработкой (`handleFileCategory` → перед `fetch` для `complaint`/`import`). В шапке под заголовком при `!consented` — строка `assistGuideModeNote` и кнопка `assistGuideModeEnable` (`onClick={() => void ensure()}`); после `Zustimmen` исчезают (управляется `consented`). Пустое состояние при `!consented`: вместо приглашения `aiConsentInvite`/`aiConsentEnable` — три кнопки `assistGuideSuggestion1..3`, по клику `send(text)`.
- Тексты (ru; остальные локали — перевод по глоссарию, `KI-Funktionen` и `Abfahrtkontrolle` не переводить):
  - `assistPromptTooLong`: «Разговор стал слишком длинным. Нажми «Новый разговор» и спроси ещё раз.»
  - `assistGuideModeNote`: «Без данных фирмы: ИИ видит только твой вопрос и справочник программы.»
  - `assistGuideModeEnable`: «Включить полный режим»
  - `assistGuideSuggestion1`: «Как оформить отпуск?»; `…2`: «Что такое Abfahrtkontrolle?»; `…3`: «Где включить полный режим?»

- [ ] **Step 1: Добавить ключи**

Run (шесть раз, по одному ключу; de/ru/ro/en/tr/pl):
```bash
npm run i18n:add -- assistPromptTooLong "Das Gespräch ist zu lang geworden. Tippe auf „Neues Gespräch“ und frag noch einmal." "Разговор стал слишком длинным. Нажми «Новый разговор» и спроси ещё раз." "Conversația a devenit prea lungă. Apasă „Conversație nouă” și întreabă din nou." "The conversation has grown too long. Tap “New conversation” and ask again." "Konuşma çok uzadı. „Yeni konuşma“ya dokun ve tekrar sor." "Rozmowa stała się za długa. Kliknij „Nowa rozmowa” i zapytaj ponownie."
```
(аналогично для остальных пяти ключей; тексты «Новый разговор» в каждой локали сверить с существующим `assistNewChat`).

- [ ] **Step 2: Прогнать паритет**

Run: `npx vitest run src/lib/i18n`
Expected: PASS.

- [ ] **Step 3: Переписать виджет по Interfaces**

- [ ] **Step 4: Визуальная проверка на локальном dev (Playwright, реальный Chrome, вкладки закрыть после)**

Шаги: под `petru@kepwise.local` отозвать согласие в «Настройки → Профиль → KI-Funktionen» (или взять пользователя без согласия); открыть ассистента; ожидаемо: строка режима и кнопка в шапке, три общие подсказки, вопрос «как убрать тур в архив?» уходит без диалога и отвечает по справочнику; вопрос «кто завтра свободен?» — ответ про полный режим без имён; скрепка → диалог согласия; «Включить полный режим» → диалог, после `Zustimmen` строка исчезает. Скриншот состояния без согласия — в отчёт задачи; файлы `.playwright-mcp/` удалить.

- [ ] **Step 5: Коммит**

```bash
git add src/components/assistant/assistant-widget.tsx src/lib/i18n/messages.ts
git commit -m "feat(assistant): режим без данных фирмы в виджете, текст ошибки длинного разговора"
```

---

### Task 7: Справочник, Datenschutz, eval

**Files:**
- Modify: `src/lib/assistant/app-guide.ts` — разделы «ЧТО УМЕЮ Я САМ» (строка ~6096) и «АССИСТЕНТ И ДАННЫЕ ФИРМЫ» (строка ~14)
- Modify: `src/app/datenschutz/page.tsx` (пункт `li#ki`, строки 148–167)
- Modify: `scripts/assistant-eval.ts`

**Interfaces:**
- Consumes: ответ `/api/assistant` с полем `lookups: number` (задача 5).
- Produces: текст справочника; eval с 4 вопросами «как/почему».

- [ ] **Step 1: Дописать справочник**

В «ЧТО УМЕЮ Я САМ»: «- Справочник программы читаю по запросу инструментом поиска, а не держу целиком: на вопросы «как», «где», «почему» сначала ищу раздел. Не нашёл — говорю «не нашёл в справочнике, спроси иначе», не додумываю.» и «- Без согласия на ИИ работаю в режиме без данных фирмы (с 24.10): отвечаю только по справочнику, данных фирмы не читаю, карточек на запись не предлагаю; полный режим — кнопка «Включить полный режим» в шапке или Настройки → Профиль → KI-Funktionen.»
В «АССИСТЕНТ И ДАННЫЕ ФИРМЫ», в пункт про согласие: «Без «Zustimmen» ассистент всё же отвечает — в режиме без данных фирмы: провайдеру уходит только текст вопроса и куски справочника, без имени, фирмы и данных.» (заменить фразу «Без «Zustimmen» функция не выполняется» на «Без «Zustimmen» ИИ-функции с данными не выполняются; ассистент работает в режиме без данных фирмы»).

- [ ] **Step 2: Прогнать сторожа справочника**

Run: `npx vitest run src/lib/assistant/app-guide.test.ts src/lib/qa/seams-sep27.test.ts src/lib/assistant/guide-index.test.ts`
Expected: PASS.

- [ ] **Step 3: Datenschutz**

В `li#ki` после «…beim Assistenten Ihre Frage und die zur Beantwortung nötigen Daten des eigenen Unternehmens (…)» добавить предложение: «Ohne erteilte Zustimmung arbeitet der Assistent im Modus ohne Unternehmensdaten: übermittelt werden dann nur Ihre Frage und Auszüge aus der Programmhilfe, keine Namen und keine Daten des Unternehmens.»

- [ ] **Step 4: Eval**

В `CASES` добавить (тип `Case` расширить полем `lookup?: true`, проверка `body.lookups > 0`):
```ts
{ q: "Табельный номер сотрудника подставляется сам?", expect: /(вручную|сам\w* не|не автоматич)/i, lookup: true, note: "app-guide: табельный вручную" },
{ q: "Кто закрывает месяц в аудите топлива — ты или человек?", expect: /(человек|кнопк|Закрыть месяц)/i, lookup: true },
{ q: "Как в актах передачи обозначается машина?", expect: /(госномер|Kennzeichen)/i, lookup: true },
{ q: "Как убрать тур в архив?", expect: /(архив|Операции|Туры)/i, lookup: true },
```
Запуск оставить ручным (жжёт токены), команда прежняя `npm run eval:assistant`.

- [ ] **Step 5: Коммит**

```bash
git add src/lib/assistant/app-guide.ts src/app/datenschutz/page.tsx scripts/assistant-eval.ts
git commit -m "docs(assistant): справочник и Datenschutz о режиме без данных; eval-вопросы «как/почему»"
```

---

### Task 8: Проверка стыков, «Что нового», выпуск

**Files:**
- Modify: `CHANGELOG.md`, `src/lib/whats-new.ts`, ключи `whatsNew1…N` — через скилл `whats-new` в момент выпуска
- Modify: `docs/superpowers/specs/2026-10-24-assistant-guide-retrieval-design.md` — статус «выпущено»

- [ ] **Step 1: Агент `integration-seams`** по задачам 1–7 (стыки: `mode` в промпте ↔ наборе инструментов ↔ клиенте; `lookups` в ответе ↔ eval; ключи i18n ↔ виджет).

- [ ] **Step 2: Полный прогон** — `npm run test:run`, `npm run build`; локально вопросы из набора под обоими режимами.

- [ ] **Step 3: Заметка «Что нового»** скиллом `whats-new`: «Ассистент снова отвечает и работает быстрее. Без согласия на ИИ он теперь отвечает на вопросы о программе, не заглядывая в данные фирмы.» Версию выбрать в момент выпуска.

- [ ] **Step 4: Выпуск только по команде владельца** (`/ship`). После деплоя: вопрос под Haiku на проде, строка `[ai-usage]` через `npx -y vercel@latest logs --deployment <url> --scope kepwise`: `in=` десятки тысяч, `lookups≥1`; вопрос под аккаунтом без согласия.

- [ ] **Step 5: Коммит статуса спека**

```bash
git add docs/superpowers/specs/2026-10-24-assistant-guide-retrieval-design.md docs/superpowers/plans/2026-10-24-assistant-guide-retrieval.md
git commit -m "docs(assistant): спек и план справочника по запросу — выпущено"
```
