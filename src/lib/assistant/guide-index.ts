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
// 15 000 знаков, куски 300–7 000). Базовые — из плана:
// - первый уровень: `═══ НАЗВАНИЕ ═══` и строка `НАЗВАНИЕ (/маршрут…` с начала строки,
//   где НАЗВАНИЕ — заглавные буквы, цифры, пробелы и «»·,&/–—- (≥ 3 знаков);
// - второй уровень: пункт списка `- НАЗВАНИЕ (/маршрут…` или `- НАЗВАНИЕ — /маршрут`
//   (название и в кавычках: `- «Мой профиль» (/settings/profile…`) и ЗАГЛАВНАЯ строка
//   ≤ 140 знаков (можно с `- `), оканчивающаяся `:`, `.` или `(с ДД.ММ)`.
// Добавлены 24.10, когда базовых не хватило на 15 000 (без них не делились «Рабочее
// время» — 50 тыс., «Отчёты» — 41 тыс., Мастерская, Топливо, ДТП, Compliance…):
// - первый уровень: `Раздел Название /маршрут` (вход в Compliance);
// - второй уровень: пункт `- Обычное название: /маршрут`, `- Название (/маршрут)`,
//   `- Название /маршрут` (≤ 40 знаков, без кавычек и двоеточия внутри);
//   пункт с заглавной вводной фразой `- ОТКУДА ЧАСЫ. …`, `- КТО В МЕСЯЦЕ: …`, `- … — …`;
//   строка с заглавной вводной фразой `МЕТКА МАШИНЫ НА КАРТЕ: …`, `ДАННЫЕ ШИНЫ CAN (с 26.09). …`
//   (одно слово — только с `:` или ` —`: `СРОК: …`, `ТОПЛИВО — …`);
//   заглавное название с маршрутом не первым в скобках `МЕСЯЧНЫЙ ЛИСТ КУРЬЕРОВ («Лист» …, /…`.
// Заголовок без `- ` впереди не засчитывается, если предыдущая строка оборвалась на
// заглавном слове или запятой: это перенос фразы («… ДНИ» → «ВЫБИРАЮТСЯ ЧИПАМИ (с 25.09):»).
// Раздел второго уровня тянется до следующего заголовка любого уровня; `text`
// раздела первого уровня — только его собственный текст до первого дочернего
// заголовка. Текст до первого заголовка — раздел «Введение» (id `intro`).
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
// Пункт списка с обычным названием и маршрутом: «- Ремонты: /workshop/repairs», «- Список штрафов (/incidents/fines)».
const H2_LIST_ROUTE = /^- ([А-ЯЁA-Z][^/()«»:—\n]{1,40}?)(?::| —|:? —)? \(?(\/[a-z][^\s,;:)]*)/;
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
  m = H2_LIST_ROUTE.exec(line);
  if (m) return { level: 2, title: m[1].trim(), route: m[2] };
  m = H2_LIST_CAPS.exec(line);
  if (m && balanced(m[1])) return { level: 2, title: unquote(m[1]), route: null };

  // Дальше — заголовки без «- » впереди. Если предыдущая строка оборвалась на заглавном
  // слове или запятой («… ДНИ» → «ВЫБИРАЮТСЯ ЧИПАМИ (с 25.09): …»), это перенос фразы.
  if (/[А-ЯЁA-ZÄÖÜ,–-]$/.test(prev.trimEnd())) return null;
  m = H1_SCREEN.exec(line);
  if (m) return { level: 1, title: m[1].trim(), route: m[2] };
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

function baseId(h: Heading): string {
  return (h.route ? slug(h.route) : "") || slug(h.title) || "section";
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
    if (buf.length) out.push(buf.join("\n"));
  }
  return out;
}

type Piece = { section: GuideSection; text: string };

/**
 * Куски по разделам. Внутри раздела мелкое уже склеено, и меньше 300 знаков остаётся
 * только раздел, который сам по себе короткий (шапка «═══ ОСТАЛЬНЫЕ РАЗДЕЛЫ ═══», одна
 * строка «- «Компания» (/settings/company)…»). Такой кусок клеится к СЛЕДУЮЩЕМУ (шапка
 * вводит то, что идёт за ней; у последнего — к предыдущему), а принадлежит склейка
 * разделу, чьего текста в ней больше всего: так у куска честное название для поиска.
 */
function buildChunks(sections: GuideSection[]): GuideChunk[] {
  const groups: Piece[][] = sections.flatMap((section) =>
    splitChunks(section.text).map((text) => [{ section, text }]),
  );
  const size = (g: Piece[]) => g.reduce((n, p) => n + p.text.length + 1, -1);
  for (let i = 0; i < groups.length; i++) {
    if (size(groups[i]) >= MIN_CHUNK) continue;
    if (i + 1 < groups.length && size(groups[i]) + size(groups[i + 1]) < MAX_CHUNK) {
      groups[i + 1] = [...groups[i], ...groups[i + 1]];
      groups.splice(i--, 1);
    } else if (i > 0 && size(groups[i - 1]) + size(groups[i]) < MAX_CHUNK) {
      groups[i - 1] = [...groups[i - 1], ...groups[i]];
      groups.splice(i--, 1);
      i--;
    }
  }

  const counter = new Map<string, number>();
  return groups.map((g) => {
    const owner = g.reduce((a, b) => (b.text.length > a.text.length ? b : a)).section;
    const n = (counter.get(owner.id) ?? 0) + 1;
    counter.set(owner.id, n);
    return {
      id: `${owner.id}#${n}`,
      section: owner.id,
      title: owner.title,
      route: owner.route,
      text: g.map((p) => p.text).join("\n"),
    };
  });
}

export function parseGuide(guide: string): { sections: GuideSection[]; chunks: GuideChunk[] } {
  const sections: GuideSection[] = [];
  const used = new Map<string, number>();
  const uniqueId = (base: string) => {
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    return n === 1 ? base : `${base}-${n}`;
  };

  let current: GuideSection | null = null;
  let currentL1: GuideSection | null = null;
  let buf: string[] = [];
  const flush = () => {
    if (current) current.text = buf.join("\n").trim();
    buf = [];
  };
  const open = (s: GuideSection) => {
    sections.push(s);
    current = s;
  };

  let prev = "";
  for (const line of guide.split("\n")) {
    const h = classify(line, prev);
    prev = line;
    if (!h) {
      if (!current && line.trim()) open({ id: uniqueId("intro"), title: "Введение", route: null, level: 1, parent: null, text: "" });
      buf.push(line);
      continue;
    }
    flush();
    if (h.level === 2 && !currentL1) {
      // Подзаголовок до первого заголовка первого уровня — ребёнок введения.
      currentL1 = sections.find((s) => s.id === "intro") ?? null;
      if (!currentL1) {
        open({ id: uniqueId("intro"), title: "Введение", route: null, level: 1, parent: null, text: "" });
        currentL1 = current;
      }
    }
    const s: GuideSection = {
      id: uniqueId(baseId(h)),
      title: h.title,
      route: h.route,
      level: h.level,
      parent: h.level === 2 ? currentL1!.id : null,
      text: "",
    };
    open(s);
    if (h.level === 1) currentL1 = s;
    buf.push(line);
  }
  flush();

  return { sections, chunks: buildChunks(sections) };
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

/** Текст раздела или пустая строка, если такого нет. */
export function guideSectionText(idOrTitle: string): string {
  return guideSection(idOrTitle)?.text ?? "";
}
