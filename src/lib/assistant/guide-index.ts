// Индекс справочника ассистента: APP_GUIDE, разобранный на разделы двух уровней
// и на куски для поиска.
//
// Зачем: 24.10 справочник целиком в системном промпте вырос до ~218 тысяч токенов
// при окне 200 тысяч у Haiku — прод отвечал «prompt is too long». Поэтому справочник
// отдаётся по запросу: раздел целиком или найденные куски. Сам текст справочника
// не трогаем — индекс строится из него при загрузке модуля, и новая строка в
// app-guide.ts попадает в индекс без отдельной правки.
//
// Правила заголовков (держит guide-index.test.ts: ≥ 40 разделов, ни один не длиннее
// 15 000 знаков, куски ≤ 7 000; короткие куски — только целые короткие разделы). Базовые — из плана:
// - первый уровень: `═══ НАЗВАНИЕ ═══` и строка `НАЗВАНИЕ (/маршрут…` с начала строки,
//   где НАЗВАНИЕ — заглавные буквы, цифры, пробелы и «»·,&/–—- (≥ 3 знаков);
// - второй уровень: пункт списка `- НАЗВАНИЕ (/маршрут…` или `- НАЗВАНИЕ — /маршрут`
//   (название и в кавычках: `- «Мой профиль» (/settings/profile…`) и ЗАГЛАВНАЯ строка
//   ≤ 140 знаков (можно с `- `), оканчивающаяся `:`, `.` или `(с ДД.ММ)`.
// Добавлены 24.10, когда базовых не хватило на 15 000 (без них не делились «Рабочее
// время» — 50 тыс., «Отчёты» — 41 тыс., Мастерская, Топливо, ДТП, Compliance…):
// - первый уровень: `Раздел Название /маршрут` (вход в Compliance);
// - второй уровень: пункт `- Обычное название: /маршрут`, `- Название (/маршрут)` (≤ 40
//   знаков, без кавычек и двоеточия внутри) и `- Название /маршрут` — только у названия
//   обычным регистром в 1–3 слова; маршрут посреди фразы («- QR НА НАКЛЕЙКЕ ведёт на /i/…»)
//   заголовком не делает;
//   экранная строка с пометкой даты в скобках (`СВОЯ ПОЧТА ВХОДА И ПАРОЛЬ (/settings, с 27.09)`)
//   — второй уровень: это абзац о части экрана, а не сам экран;
//   пункт с заглавной вводной фразой `- ОТКУДА ЧАСЫ. …`, `- КТО В МЕСЯЦЕ: …`, `- … — …`;
//   строка с заглавной вводной фразой `МЕТКА МАШИНЫ НА КАРТЕ: …`, `ДАННЫЕ ШИНЫ CAN (с 26.09). …`
//   (одно слово — только с `:` или ` —`: `СРОК: …`, `ТОПЛИВО — …`);
//   заглавное название с маршрутом не первым в скобках `МЕСЯЧНЫЙ ЛИСТ КУРЬЕРОВ («Лист» …, /…`.
// Заголовок без `- ` впереди не засчитывается, если предыдущая строка оборвалась на
// заглавном слове или запятой: это перенос фразы («… ДНИ» → «ВЫБИРАЮТСЯ ЧИПАМИ (с 25.09):»).
// Раздел второго уровня тянется до следующего заголовка любого уровня; `text`
// раздела первого уровня — только его собственный текст до первого дочернего
// заголовка. Текст до первого заголовка — раздел «Введение» (id `intro`).
// id — из пути маршрута без запроса (`/kepgeo?tab=events` → `kepgeo`); путь занят, а запрос
// был — из названия (`/tourenplanung?view=day` → `den-kurerov-flex`); без маршрута — из
// названия. Сначала id раздают разделам первого уровня, потом второго: `settings` — у хаба.
// Куски не пересекают границу раздела: у каждого раздела свои, короткий раздел — один кусок.
// Если тест 15 000 знаков упал — расширяй правило заголовка здесь, а не правь справочник.

import { APP_GUIDE } from "./app-guide";

export type GuideSection = {
  id: string;
  title: string;
  route: string | null;
  level: 1 | 2;
  parent: string | null;
  text: string;
};

export type GuideChunk = { id: string; section: string; title: string; route: string | null; text: string };

const CAPS = "А-ЯЁA-Z0-9ÄÖÜ";
const ROUTE = "(/[^\\s,;)]*)";

const H1_RULE = /^═══\s*(.+?)\s*═══\s*$/;
// Длинное тире «—» в названии экрана тоже бывает: «KEPGEO — ЖИВАЯ КАРТА ПАРКА (/kepgeo)».
const H1_SCREEN = new RegExp(`^([${CAPS}][${CAPS} «»·,&/–—-]{2,}?) \\(${ROUTE}`);
const H1_SECTION = /^Раздел ([^/\n]{1,60}?) (\/[a-z][^\s,;:)]*)/;
const H2_LIST = new RegExp(`^- ([${CAPS}«][${CAPS} «»·,&/–—-]{2,}?|«[^»]{2,}») (?:\\(${ROUTE}|— ${ROUTE})`);
// Пункт списка с обычным названием и маршрутом сразу после двоеточия или в скобках:
// «- Ремонты: /workshop/repairs», «- Список штрафов (/incidents/fines)». Маршрут посреди
// фразы («- QR НА НАКЛЕЙКЕ ведёт на /i/…») заголовком не делает.
const H2_LIST_ROUTE = /^- ([А-ЯЁA-Z][^/()«»:—\n]{1,40}?)(?: \(|: )(\/[a-z][^\s,;:)]*)/;
// Маршрут сразу за названием через пробел — только у короткого названия обычным регистром
// (1–3 слова, первое с заглавной): «- Обход /compliance-management/briefings/…/round».
// Без этого правила раздел Compliance — один кусок на 22 тысячи знаков.
const H2_LIST_BARE = /^- ([А-ЯЁA-Z][а-яёa-z]+(?: [A-Za-zÄÖÜäöüßА-Яа-яЁё]+){0,2}) (\/[a-z][^\s,;:)]*)/;
// Маршрут с пометкой даты внутри скобок («СВОЯ ПОЧТА ВХОДА И ПАРОЛЬ (/settings, с 27.09).») —
// абзац о части экрана, а не сам экран: второй уровень, маршрут своему хабу не перебивает.
const ROUTE_WITH_DATE = /^[^(]*\(\/[^\s,;)]*, с \d{2}\.\d{2}/;
// Заглавное название, а маршрут в скобках не первым: «МЕСЯЧНЫЙ ЛИСТ КУРЬЕРОВ («Лист» → …, /tourenplanung?…».
const H2_SCREEN_LATE = new RegExp(`^([${CAPS}][${CAPS} «»·,&/–—-]{2,}?) \\(«[^)\\n]*?(/[a-z][^\\s,;:)]*)`);
const H2_LIST_CAPS = new RegExp(`^- («?[${CAPS}][${CAPS} «»·,&/–-]{4,}?»?)(?:[.:]| —| \\()`);
// Заглавная вводная фраза абзаца: «МЕТКА МАШИНЫ НА КАРТЕ: кружок…», «ДАННЫЕ ШИНЫ CAN (с 26.09). Если…».
const H2_LEAD = new RegExp(`^(«?[${CAPS}][${CAPS} «»·,&/–-]*[${CAPS}»])(?: \\(с \\d{2}\\.\\d{2}[^)]*\\))?(?:[.:]| —)(?: |$)`);
const DATE_SUFFIX = /\s*\(с \d{2}\.\d{2}(?:\.\d{2,4})?\)$/;

const MIN_CHUNK = 300;
const MAX_CHUNK = 7_000;
const CHUNK_WINDOW = 5_000;

type Heading = { level: 1 | 2; title: string; route: string | null };

/** Заглавная строка-подзаголовок: без строчных букв, ≤ 140 знаков, кончается `:`/`.`/`(с ДД.ММ)`. */
function capsHeading(line: string): string | null {
  const s = line.trim();
  if (s.length > 140) return null;
  const hasDate = DATE_SUFFIX.test(s);
  if (!hasDate && !/[:.]$/.test(s)) return null;
  const body = s.replace(/^- /, "").replace(DATE_SUFFIX, "").replace(/[:.]$/, "").trim();
  if (/[a-zа-яёäöüß]/.test(body)) return null;
  if ((body.match(/[А-ЯЁA-ZÄÖÜ]/g) ?? []).length < 3) return null;
  // Хвост перенесённой строки («КОМПЬЮТЕРЕ»).») — не заголовок.
  if (!/^[А-ЯЁA-Z0-9ÄÖÜ«]/.test(body) || !balanced(body)) return null;
  return hasDate ? s.replace(/^- /, "").replace(/[:.]$/, "") : body;
}

function balanced(s: string): boolean {
  const count = (re: RegExp) => (s.match(re) ?? []).length;
  return count(/«/g) === count(/»/g) && count(/\(/g) === count(/\)/g);
}

function unquote(s: string): string {
  const t = s.trim();
  return /^«[^«»]*»$/.test(t) ? t.slice(1, -1) : t;
}

function classify(line: string, prev: string): Heading | null {
  const h = matchHeading(line, prev);
  if (!h) return null;
  // Хвостовая пунктуация — не часть названия и маршрута: «/fleet/new.», «ПОКА ОН ЧИСТ,».
  return { ...h, title: h.title.replace(/[\s.,;:]+$/, ""), route: h.route?.replace(/[.,;:]+$/, "") ?? null };
}

function matchHeading(line: string, prev: string): Heading | null {
  let m = H1_RULE.exec(line);
  if (m) {
    // Пояснение в скобках («(с 03.10)», «(вопросы …)») — не часть названия.
    const title = m[1].replace(/\s*\(.*\)\s*$/, "").trim() || m[1].trim();
    return { level: 1, title, route: null };
  }
  m = H2_LIST.exec(line);
  if (m) return { level: 2, title: unquote(m[1]), route: m[2] ?? m[3] };
  m = H2_LIST_ROUTE.exec(line) ?? H2_LIST_BARE.exec(line);
  if (m) return { level: 2, title: m[1].trim(), route: m[2] };
  m = H2_LIST_CAPS.exec(line);
  if (m && balanced(m[1])) return { level: 2, title: unquote(m[1]), route: null };

  // Дальше — заголовки без «- » впереди. Если предыдущая строка оборвалась на заглавном
  // слове или запятой («… ДНИ» → «ВЫБИРАЮТСЯ ЧИПАМИ (с 25.09): …»), это перенос фразы.
  if (/[А-ЯЁA-ZÄÖÜ,–-]$/.test(prev.trimEnd())) return null;
  m = H1_SCREEN.exec(line);
  if (m) return { level: ROUTE_WITH_DATE.test(line) ? 2 : 1, title: m[1].trim(), route: m[2] };
  m = H1_SECTION.exec(line);
  if (m) return { level: 1, title: m[1].trim(), route: m[2] };
  m = H2_SCREEN_LATE.exec(line);
  if (m) return { level: 2, title: m[1].trim(), route: m[2] };
  m = H2_LEAD.exec(line);
  // Одно слово («ТОПЛИВО — …», «СРОК: …») — только с «:» или «—»: «DATEV.» в начале строки бывает и переносом.
  if (m && balanced(m[1]) && (m[1].includes(" ") || /^\S+(?::| —)/.test(line)) && /[А-ЯЁA-Z]{3}/.test(m[1]))
    return { level: 2, title: unquote(m[1]), route: null };
  const caps = capsHeading(line);
  if (caps) return { level: 2, title: caps, route: null };
  return null;
}

const TRANSLIT: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y",
  к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f",
  х: "h", ц: "ts", ч: "ch", ш: "sh", щ: "sch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
  ä: "a", ö: "o", ü: "u", ß: "ss",
};

function slug(s: string): string {
  const latin = [...s.toLowerCase()].map((ch) => TRANSLIT[ch] ?? ch).join("");
  return latin.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}


function splitChunks(text: string): string[] {
  const blocks: string[] = [];
  let cur: string[] = [];
  for (const line of text.split("\n")) {
    if ((line.trim() === "" || line.startsWith("- ")) && cur.length) {
      blocks.push(cur.join("\n"));
      cur = [];
    }
    cur.push(line);
  }
  if (cur.length) blocks.push(cur.join("\n"));

  const merged: string[] = [];
  for (const b of blocks.map((x) => x.trim()).filter(Boolean)) {
    const last = merged.length - 1;
    if (last >= 0 && (b.length < MIN_CHUNK || merged[last].length < MIN_CHUNK)) merged[last] += "\n" + b;
    else merged.push(b);
  }

  const out: string[] = [];
  for (const c of merged) {
    if (c.length <= MAX_CHUNK) {
      out.push(c);
      continue;
    }
    let buf: string[] = [];
    let n = 0;
    for (const line of c.split("\n")) {
      if (n + line.length > CHUNK_WINDOW && buf.length) {
        out.push(buf.join("\n"));
        buf = [];
        n = 0;
      }
      buf.push(line);
      n += line.length + 1;
    }
    // Короткий хвост окна — к предыдущему окну (≤ 5 000 + 300, в пределах 7 000).
    if (buf.length && n < MIN_CHUNK && out.length) out[out.length - 1] += "\n" + buf.join("\n");
    else if (buf.length) out.push(buf.join("\n"));
  }
  return out;
}

/**
 * Куски по разделам; через границу раздела ничего не клеится — у каждого раздела свои
 * куски, с его названием и маршрутом. Короткий раздел (шапка «═══ ОСТАЛЬНЫЕ РАЗДЕЛЫ ═══»,
 * строка «- «Компания» (/settings/company)…») остаётся одним куском меньше 300 знаков.
 */
function buildChunks(sections: GuideSection[]): GuideChunk[] {
  return sections.flatMap((s) =>
    splitChunks(s.text).map((text, i) => ({ id: `${s.id}#${i + 1}`, section: s.id, title: s.title, route: s.route, text })),
  );
}

type Draft = { heading: Heading; parent: Draft | null; lines: string[] };

export function parseGuide(guide: string): { sections: GuideSection[]; chunks: GuideChunk[] } {
  const intro = (): Draft => ({ heading: { level: 1, title: "Введение", route: null }, parent: null, lines: [] });
  const drafts: Draft[] = [];
  let current: Draft | null = null;
  let currentL1: Draft | null = null;

  let prev = "";
  for (const line of guide.split("\n")) {
    const h = classify(line, prev);
    prev = line;
    if (!h) {
      if (!current && line.trim()) drafts.push((current = intro()));
      current?.lines.push(line);
      continue;
    }
    // Подзаголовок до первого заголовка первого уровня — ребёнок введения.
    if (h.level === 2 && !currentL1) {
      currentL1 = drafts[0] ?? null;
      if (!currentL1) drafts.push((currentL1 = intro()));
    }
    current = { heading: h, parent: h.level === 2 ? currentL1 : null, lines: [line] };
    drafts.push(current);
    if (h.level === 1) currentL1 = current;
  }

  // id: сначала разделы первого уровня, потом второго — тогда «settings» достаётся хабу
  // «НАСТРОЙКИ (/settings)», а не абзацу о его части, стоящему выше по тексту.
  const used = new Set<string>();
  const ids = new Map<Draft, string>();
  const claim = (base: string) => {
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    return id;
  };
  for (const level of [1, 2] as const) {
    for (const d of drafts) {
      if (d.heading.level !== level) continue;
      if (d === drafts[0] && d.heading.title === "Введение" && !d.heading.route) {
        ids.set(d, claim("intro"));
        continue;
      }
      ids.set(d, claim(baseId(d.heading, used)));
    }
  }

  const sections: GuideSection[] = drafts.map((d) => ({
    id: ids.get(d)!,
    title: d.heading.title,
    route: d.heading.route,
    level: d.heading.level,
    parent: d.parent ? ids.get(d.parent)! : null,
    text: d.lines.join("\n").trim(),
  }));
  return { sections, chunks: buildChunks(sections) };
}

/**
 * Основа id: путь маршрута без запроса (`/fuel/audit` → `fuel-audit`). Если путь уже занят,
 * а у маршрута был запрос (`/tourenplanung?view=day` при хабе `/tourenplanung`) — название
 * (`den-kurerov-flex`): «tourenplanung-2» ничего не говорит. Без маршрута — название.
 */
function baseId(h: Heading, used: Set<string>): string {
  const path = h.route ? slug(h.route.split("?")[0]) : "";
  if (path && !(used.has(path) && h.route!.includes("?"))) return path;
  return slug(h.title) || path || "section";
}

export const GUIDE = parseGuide(APP_GUIDE);

const byId = new Map(GUIDE.sections.map((s) => [s.id, s]));
const byTitle = new Map<string, GuideSection>();
for (const s of GUIDE.sections) {
  const key = s.title.toLowerCase();
  if (!byTitle.has(key)) byTitle.set(key, s);
}

/** Раздел по id или по названию (без учёта регистра); при одинаковых названиях — первый. */
export function guideSection(idOrTitle: string): GuideSection | null {
  const q = idOrTitle.trim();
  return byId.get(q) ?? byId.get(q.toLowerCase()) ?? byTitle.get(q.toLowerCase()) ?? null;
}

/**
 * Раздел первого уровня целиком: свой текст и тексты детей по порядку документа, через
 * пустую строку. Так в промпт кладутся GUIDE_INLINE_SECTIONS — `text` раздела первого уровня
 * кончается на первом дочернем заголовке, и без детей («СОГЛАСИЕ ЧЕЛОВЕКА НА ИИ») они
 * пропали бы и из промпта, и из поиска. У раздела второго уровня — только его текст.
 */
export function guideSectionFullText(idOrTitle: string): string {
  const s = guideSection(idOrTitle);
  if (!s) return "";
  return [s, ...GUIDE.sections.filter((c) => c.parent === s.id)].map((x) => x.text).join("\n\n");
}

/** Текст раздела или пустая строка, если такого нет. */
export function guideSectionText(idOrTitle: string): string {
  return guideSection(idOrTitle)?.text ?? "";
}

// ─── Поиск ───────────────────────────────────────────────────────────────────
//
// BM25 (k1 = 1.2, b = 0.75) по кускам. Слово: нижний регистр, «ё» → «е»; кириллица —
// первые 5 букв (грубый стемминг: «отпуск», «отпуска», «отпуском» — одно слово);
// латиница, цифры и маршруты (`/fuel/audit`) — целиком; короче 3 знаков — отбрасываем.
// Служебные слова (STOP_WORDS: «что», «как», «такое», «wie», «ist», «the»…) не входят ни в
// индекс, ни в запрос и не дают усиления по названию: иначе «что такое Blockchain»
// находило разделы по «такое», а «как настроить SAP» — «КАК ВОЙТИ».
// Усиления: слово запроса есть в названии раздела или его родителя — ×2; маршрут из
// запроса (без `?…`) совпадает с маршрутом раздела или родителя — ×2. Порог: кусок в
// выдаче, только если его счёт не меньше 25 % лучшего — хвост слабых совпадений по одному
// частому слову модели не помогает, а уводит её в соседний раздел — и только если в нём
// лучшее покрытие слов запроса из достижимого (см. lookupGuide). Структуры строятся один раз
// при загрузке модуля. Разделы, которые и так стоят в системном промпте
// (GUIDE_INLINE_SECTIONS), в выдачу не попадают — вместе с детьми.

// Счёт — внутренний: в tool_result он модели не нужен, а лишние числа она пересказывает.
export type GuideHit = { section: string; title: string; route: string | null; text: string };
export type GuideLookupInput = { query?: unknown; section?: unknown; limit?: unknown };

/** Разделы первого уровня, которые целиком стоят в промпте; сравнение — `title.startsWith`. */
export const GUIDE_INLINE_SECTIONS = ["ЧТО УМЕЮ Я САМ", "АССИСТЕНТ И ДАННЫЕ ФИРМЫ"] as const;

const K1 = 1.2;
const B = 0.75;
const MAX_HITS_TEXT = 20_000;
const MIN_SCORE_SHARE = 0.25;
// Слово запроса, которое встречается не больше чем в RARE_DF кусках, покрытия не требует.
const RARE_DF = 3;

// Служебные слова ru/de/en — сравниваются до стемминга, в нижнем регистре, «ё» → «е».
const STOP_WORDS = new Set(
  (
    // ru
    "что это эта этот эти как где такое такой такая такие так сам сама само сами есть или для при про " +
    "уже еще можно нужно надо мне меня мой моя мое мои его она они оно вот там тут когда если чтобы " +
    "тоже также только все весь вся был была были быть будет кто чем чего почему зачем какой какая " +
    "какое какие свой своя свои чтоб либо через над под же ведь разве " +
    // de
    "wie was ist ich der die das und ein eine einen einem einer wo wer kann man mit für von den dem des " +
    "auf aus bei mich mein meine sich sind nicht auch oder wird werden habe hat wann warum welche gibt " +
    "zu es im am an um bitte " +
    // en
    "the is a an of and or to in on for how what where who why can do does my it this that with be are"
  ).split(" "),
);

const TOKEN = /\/[a-z][\w\-/…?=&.]*|[\p{L}\p{N}]+/gu;

function term(raw: string): string | null {
  let w = raw.toLowerCase().replace(/ё/g, "е");
  if (w.startsWith("/")) return w.replace(/[.…/]+$/, "") || null;
  if (w.length < 3 || STOP_WORDS.has(w)) return null;
  if (/[а-я]/.test(w)) w = w.slice(0, 5);
  return w;
}

function guideTerms(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(TOKEN)) {
    const t = term(m[0]);
    if (t) out.push(t);
  }
  return out;
}

// Синонимы — только в запросе: слово остаётся и добавляет русскую основу. Термины
// интерфейса справочник и так пишет по-немецки (Fahrzeugkontrolle, Warenschaden), а
// обиходные слова — по-русски, хотя человек спрашивает их по-немецки: «Urlaub» → отпуск,
// «Mitarbeiter» → сотрудник, «Frist» → срок; «Fahrzeugkontrolle» → обход — так экран
// называют в тексте. Пополнять, когда немецкий вопрос не находит своего раздела.
const SYNONYMS: Record<string, string[]> = {
  urlaub: ["отпус"],
  mitarbeiter: ["сотру"],
  frist: ["срок"],
  fahrzeugkontrolle: ["обход"],
  // Немецкое имя процесса (глоссарий): справочник зовёт экран «Fahrzeugkontrolle» и «обход».
  abfahrtkontrolle: ["обход", "fahrzeugkontrolle"],
};

const routePath = (r: string | null) => (r ? r.split("?")[0].replace(/[.…/]+$/, "") : null);

/**
 * Слова запроса группами: слово и его равноценные формы — синонимы и маршрут без `?…`
 * (`/tourenplanung?view=day` встречается в тексте как есть, а маршруты разделов в индексе
 * без параметров — иначе усиление по маршруту не срабатывало бы). Группа «есть в куске»,
 * если в нём есть любая её форма.
 */
function queryGroups(query: string): string[][] {
  return [...new Set(guideTerms(query))].map((t) => {
    const path = t.startsWith("/") ? routePath(t) : null;
    return [...new Set([t, ...(path && path !== t ? [path] : []), ...(SYNONYMS[t] ?? [])])];
  });
}

type Doc = { chunk: GuideChunk; tf: Map<string, number>; len: number; titleTerms: Set<string>; routes: Set<string>; scope: Set<string> };

const isInline = (s: GuideSection | undefined) => !!s && GUIDE_INLINE_SECTIONS.some((t) => s.title.startsWith(t));

const DOCS: Doc[] = GUIDE.chunks.flatMap((chunk) => {
  const own = byId.get(chunk.section)!;
  const parent = own.parent ? byId.get(own.parent) : undefined;
  if (isInline(own) || isInline(parent)) return [];
  const tf = new Map<string, number>();
  const terms = guideTerms(chunk.text);
  for (const t of terms) tf.set(t, (tf.get(t) ?? 0) + 1);
  const titleTerms = new Set(guideTerms(`${own.title} ${parent?.title ?? ""}`));
  const routes = new Set([routePath(own.route), routePath(parent?.route ?? null)].filter((r): r is string => !!r));
  const scope = new Set([own.id, ...(parent ? [parent.id] : [])]);
  return [{ chunk, tf, len: terms.length, titleTerms, routes, scope }];
});
const AVG_LEN = DOCS.reduce((n, d) => n + d.len, 0) / Math.max(DOCS.length, 1);
const DF = new Map<string, number>();
for (const d of DOCS) for (const t of d.tf.keys()) DF.set(t, (DF.get(t) ?? 0) + 1);

function idf(t: string): number {
  const df = DF.get(t) ?? 0;
  return Math.log(1 + (DOCS.length - df + 0.5) / (df + 0.5));
}

// Маршрут → раздел: сначала первый уровень, потом второй — «/settings» у хаба «НАСТРОЙКИ»,
// а не у абзаца о его части, «/marktzugang» — у раздела, а не у вкладки «Обзор».
const byRoute = new Map<string, GuideSection>();
for (const level of [1, 2] as const)
  for (const s of GUIDE.sections) if (s.level === level && s.route && !byRoute.has(s.route)) byRoute.set(s.route, s);

/** Раздел по id, названию (без учёта регистра) или маршруту (точно, «/fuel/audit»). */
function sectionByAny(v: string): GuideSection | null {
  return guideSection(v) ?? byRoute.get(v.trim()) ?? null;
}

function clampLimit(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  if (!Number.isFinite(n)) return 3;
  return Math.min(5, Math.max(1, Math.trunc(n)));
}

/** Куски справочника под вопрос: лучшие `limit` (1..5, по умолчанию 3), не больше 20 000 знаков. */
export function lookupGuide(input: GuideLookupInput): { hits: GuideHit[]; total: number } {
  const query = typeof input.query === "string" ? input.query : "";
  const groups = queryGroups(query);
  const terms = [...new Set(groups.flat())];
  if (!terms.length) return { hits: [], total: 0 };
  const limit = clampLimit(input.limit);
  const scopeSection = typeof input.section === "string" ? sectionByAny(input.section) : null;
  const queryRoutes = terms.filter((t) => t.startsWith("/"));

  // Покрытие ОТНОСИТЕЛЬНОЕ: сколько обычных групп запроса есть в куске; в выдаче — только
  // куски с лучшим покрытием, какого достиг хоть один кусок. Есть кусок со всеми словами
  // («Где включить полный режим?» → «КАК СДЕЛАТЬ») — шум по одному-двум словам («полный
  // месяц» в отпусках, «полный админ» в правах) отсекается, хотя по счёту он того же веса и
  // порог 25 % его не режет. Нет такого куска — побеждают лучшие частичные: в «где
  // посмотреть штрафы водителя» глагола «посмотреть» в разделе штрафов нет, и требование
  // «все слова» (правило до 25.10) давало пусто. Редкие слова (≤ RARE_DF кусков) в покрытие
  // не входят — только поднимают счёт: «eintragen» в справочнике один раз и не там, где
  // отпуск, а «Urlaub eintragen Mitarbeiter» обязан найти отпуск.
  const groupDf = (g: string[]) => Math.max(...g.map((t) => DF.get(t) ?? 0));
  const common = groups.filter((g) => groupDf(g) > RARE_DF);
  const all: { doc: Doc; score: number; covered: number }[] = [];
  for (const doc of DOCS) {
    if (scopeSection && !doc.scope.has(scopeSection.id)) continue;
    let score = 0;
    // Сколько слов запроса нашлось в куске; служебные в terms не попадают (term()).
    let matched = 0;
    for (const t of terms) {
      const f = doc.tf.get(t);
      if (!f) continue;
      matched++;
      score += (idf(t) * f * (K1 + 1)) / (f + K1 * (1 - B + (B * doc.len) / AVG_LEN));
    }
    if (score <= 0 || matched === 0) continue;
    const covered = common.filter((g) => g.some((t) => doc.tf.has(t))).length;
    if (terms.some((t) => doc.titleTerms.has(t))) score *= 2;
    if (queryRoutes.some((r) => doc.routes.has(r))) score *= 2;
    all.push({ doc, score, covered });
  }
  const bestCovered = Math.max(0, ...all.map((x) => x.covered));
  // Одно слово от лучшего покрытия прощается ЛЮБОМУ запросу: модель дописывает к вопросу
  // лишнее слово («тур архив удалить»), и при строгом «как у лучшего» выигрывали куски,
  // где есть все три слова по разу, а раздел «ТУРЫ» без «удалить» выпадал (прод 25.10).
  // Полное покрытие по-прежнему в плюсе — множителем к счёту, а не фильтром.
  const minCovered = Math.max(0, bestCovered - 1);
  const covering = all
    .filter((x) => x.covered >= minCovered)
    .map((x) => ({ ...x, score: x.score * (1 + x.covered / Math.max(1, common.length)) }))
    .sort((a, b) => b.score - a.score);
  const best = covering[0]?.score ?? 0;
  const scored = covering.filter((x) => x.score >= best * MIN_SCORE_SHARE);

  const hits: GuideHit[] = [];
  let size = 0;
  for (const { doc } of scored.slice(0, limit)) {
    if (hits.length && size + doc.chunk.text.length > MAX_HITS_TEXT) break;
    size += doc.chunk.text.length;
    const { section, title, route, text } = doc.chunk;
    hits.push({ section, title, route, text });
  }
  return { hits, total: scored.length };
}

/**
 * Оглавление для промпта: разделы первого уровня и под ними, с отступом в два пробела,
 * дети с маршрутом. Строка — «название — маршрут»; id печатается только у раздела без
 * маршрута («название — id»): guide_lookup принимает и маршрут, а id ради маршрутных
 * разделов съедал треть оглавления. Детей без маршрута нет — полный двухуровневый список
 * 14,5 тысячи знаков. Одинаковые названия («Карточка») различает родитель над ними.
 */
export function guideToc(): string {
  const line = (s: GuideSection) => `${s.title} — ${s.route ?? s.id}`;
  // Раздел без маршрута и без собственного текста (заголовок-обложка вроде «ОСТАЛЬНЫЕ РАЗДЕЛЫ»)
  // в оглавление не попадает: модель передавала его id в `section` и получала пусто (25.10).
  return GUIDE.sections
    .filter((s) => (s.level === 1 || s.route) && (s.route || s.text.trim().length >= 300))
    .map((s) => (s.level === 2 ? `  ${line(s)}` : line(s)))
    .join("\n");
}
