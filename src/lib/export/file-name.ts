// src/lib/export/file-name.ts — имена выгружаемых файлов.
//
// Один офис нередко ведёт две фирмы сразу. Четыре файла «fuel-report.xlsx» в
// папке загрузок различить нечем, и данные одной компании уезжают в другую —
// это не гипотеза, а обычный вторник в бухгалтерии. Поэтому имя говорит три
// вещи словами человека: что это, чьё и на какой день —
// «Mitarbeiter – Sigma Spedition GmbH · Depot Köln – 02.10.2026.xlsx»; у
// документа о человеке или машине между «что» и фирмой стоит предмет:
// «Fahrzeugakte – K-AB 123 – Sigma Spedition GmbH – 02.10.2026.pdf».
//
// Нелатиница в имени ОСТАЁТСЯ (решение пересмотрено 02.10). Прежнее правило
// «выбрасывать всё не-ASCII, почта коверкает» давало «kepwise-ru.xlsx» фирме с
// русским названием и «Personalakte_employee» Петру Иванову. Теперь UTF-8 идёт
// в `filename*` (RFC 5987/6266 — его понимает любой живой браузер), а старым
// клиентам достаётся ASCII-замена в `filename="…"`: «Köln» → «Koeln»,
// «Ștefan» → «Stefan», «Логистика» → «Logistika».
//
// Модуль чистый и без словаря: им пользуются и маршруты, и клиент (KEPgeo CSV),
// а клиенту messages.ts тащить нельзя — «что» приходит готовой строкой.
import type { SessionContext } from "@/types/database";

/** Что подставить, когда от названия фирмы ничего не осталось. */
const FALLBACK = "KEPwise";
/** Потолок длины фирмы в имени, в кодовых точках (не в UTF-16 единицах). */
const COMPANY_MAX = 60;
/** Предмет документа (ФИО, номер машины, тема) — тот же потолок. */
const SUBJECT_MAX = 60;
const SEP = " – ";

/**
 * Знаки, которые запрещены в имени файла хотя бы в одной системе (Windows —
 * самая строгая), и управляющие. Слэши становятся дефисом — «A/B» читается как
 * «A-B», — остальное просто выпадает.
 */
function sanitize(s: string): string {
  return String(s ?? "")
    .replace(/[/\\]/g, "-")
    .replace(/[:*?"<>|]/g, "")
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Обрезка по кодовым точкам: срез по UTF-16 рвал бы эмодзи и составные знаки пополам. */
function cut(s: string, max: number): string {
  const points = Array.from(s);
  if (points.length <= max) return s;
  // Хвост без пробела, точки и разделителей: «Sigma ·» и «GmbH.» в имени выглядят
  // сломанными, а точка на конце имени Windows молча съедает.
  return points.slice(0, max).join("").replace(/[\s.·–-]+$/u, "");
}

/** Кусок «Фирма» имени файла: санитария, потолок, запасное слово. */
export function fileCompanyPart(company: string): string {
  const clean = cut(sanitize(company), COMPANY_MAX).replace(/[\s.]+$/u, "");
  return clean || FALLBACK;
}

/**
 * Фирма для имени файла — одно правило во всех маршрутах (спек § 2, П11):
 * компания; в депо — «Компания · Депо». У основной локации своё имя
 * (location_name) ставится, только когда у человека в компании больше одной
 * локации: фирме без локаций приписка ничего не говорит.
 *
 * «Все локации» (07.10) — подпись по тому, что В ФАЙЛЕ, а не по режиму:
 * `fileOrgIds` — депо, чьи данные в файле (`start.orgIds` маршрута с `allScope`),
 * `"company"` — данные на всю фирму (топливо). Больше одного депо или вся фирма —
 * только компания. Одно депо — его подпись: маршрут без общего режима, открытый из
 * старой вкладки, читает одну активную локацию, и файл «на компанию» врал бы.
 * Не передан — файл по активной локации. В обычном режиме `fileOrgIds` не влияет.
 */
export function fileCompanyLabel(
  session: Pick<SessionContext, "company" | "organization"> & {
    depots?: SessionContext["depots"];
    scope?: SessionContext["scope"];
  },
  fileOrgIds?: readonly string[] | "company",
): string {
  const org = session.organization;
  const company = session.company?.name ?? org?.name ?? "";
  if (!org) return company;
  if (session.scope?.all) {
    const ids = fileOrgIds ?? [org.id];
    if (ids === "company" || ids.length !== 1) return company;
    if (ids[0] !== org.id) {
      // Единственное депо файла — не активное (право на раздел только там).
      const only = session.depots?.find((d) => d.id === ids[0])?.name ?? "";
      return only && only !== company ? `${company} · ${only}` : company;
    }
  }
  const location = org.parent_id
    ? org.name
    : (session.depots?.length ?? 0) > 1
      ? (org.location_name ?? "")
      : "";
  return location && location !== company ? `${company} · ${location}` : company;
}

/** «2026-10-02» → «02.10.2026»: один вид во всех языках (решение владельца 02.10). */
export function fileDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ""));
  return m ? `${m[3]}.${m[2]}.${m[1]}` : sanitize(iso);
}

export type ExportFileNameInput = {
  /** Что это — на языке ДОКУМЕНТА: «Mitarbeiter», «Fahrzeugakte». */
  what: string;
  /** Предмет документа: ФИО, номер машины. Пусто — части нет. */
  subject?: string | null;
  /** Фирма — обычно `fileCompanyLabel(session)`. */
  company: string;
  /** Расширение без точки. */
  ext: string;
} & (
  | { /** День выгрузки, ISO. */ date: string; period?: never; label?: never }
  | { /** Период отчёта, ISO. */ period: { from: string; to: string }; date?: never; label?: never }
  | { /** Готовая метка: «KW 40 2026». */ label: string; date?: never; period?: never }
  | { /** Без даты: у документа дата выдачи неизвестна. */ undated: true; date?: never; period?: never; label?: never }
);

/** «Что – [Предмет –] Фирма – Дата.ext». */
export function exportFileName(input: ExportFileNameInput): string {
  const when =
    "undated" in input && input.undated
      ? ""
      : "period" in input && input.period
      ? input.period.from === input.period.to
        ? fileDate(input.period.from)
        : `${fileDate(input.period.from)}–${fileDate(input.period.to)}`
      : "label" in input && input.label
        ? sanitize(input.label)
        : fileDate(("date" in input && input.date) || "");
  const subject = input.subject ? cut(sanitize(input.subject), SUBJECT_MAX) : "";
  const parts = [sanitize(input.what) || FALLBACK, subject, fileCompanyPart(input.company), when].filter(Boolean);
  const ext = input.ext.replace(/^\.+/, "");
  return ext ? `${parts.join(SEP)}.${ext}` : parts.join(SEP);
}

// ── ASCII-замена ──────────────────────────────────────────────────────────────

const UMLAUTS: Record<string, string> = { Ä: "Ae", Ö: "Oe", Ü: "Ue", ä: "ae", ö: "oe", ü: "ue", ß: "ss", ẞ: "SS" };
/** Буквы без составной формы в Unicode — NFKD их не разложит. */
const PLAIN: Record<string, string> = { ł: "l", Ł: "L", ı: "i", đ: "d", Đ: "D", ø: "o", Ø: "O", æ: "ae", Æ: "Ae", œ: "oe", Œ: "Oe" };
/** Кириллица (русский и украинский) — по-немецки читаемой латиницей. */
const CYRILLIC: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "zh", з: "z", и: "i", й: "y",
  к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f",
  х: "kh", ц: "ts", ч: "ch", ш: "sh", щ: "shch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
  і: "i", ї: "yi", є: "ye", ґ: "g",
};

function cyrillic(c: string): string {
  const lower = c.toLowerCase();
  const out = CYRILLIC[lower];
  if (out === undefined) return c;
  // Заглавная остаётся заглавной: «Жуков» → «Zhukov», а не «zhukov».
  return c !== lower && out ? out[0].toUpperCase() + out.slice(1) : out;
}

/**
 * ASCII-вариант имени для `filename="…"` и для `download` подписанной ссылки:
 * умлауты — по-немецки (Köln → Koeln), диакритика ro/tr/pl снимается
 * (Ștefan → Stefan, Wałęsa → Walesa), кириллица транслитерируется, «–» и «·»
 * становятся дефисом; что осталось вне ASCII — выпадает. Совсем пусто —
 * «KEPwise» с тем же расширением.
 */
export function asciiFileName(name: string): string {
  const out = String(name ?? "")
    .replace(/[–—·]/g, "-")
    .replace(/[ÄÖÜäöüßẞ]/g, (c) => UMLAUTS[c])
    .replace(/[łŁıđĐøØæÆœŒ]/g, (c) => PLAIN[c])
    .replace(/[Ѐ-ӿ]/g, cyrillic)
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\x20-\x7e]/g, "")
    .replace(/["\\/:*?<>|]/g, "")
    .replace(/\s+/g, " ")
    .replace(/(?:\s*-\s*){2,}/g, " - ")
    .trim();
  const dot = out.lastIndexOf(".");
  const base = dot >= 0 ? out.slice(0, dot) : out;
  const ext = dot >= 0 ? out.slice(dot) : "";
  return /[A-Za-z0-9]/.test(base) ? out : `${FALLBACK}${ext}`;
}

/**
 * Имя для `createSignedUrl(path, ttl, { download })`. storage-js кодирует его
 * дважды (URLSearchParams, а поверх — encodeURI всей ссылки), и всё, кроме
 * `A–Z a–z 0–9 . _ -`, доезжает до человека в виде «%20» и «%C3%B6» (П1).
 * Поэтому здесь только эти знаки: пробелы — подчёркивание, разделители «–»
 * схлопываются. Человеческое UTF-8 имя клиент берёт из `fileName` ответа.
 */
export function storageDownloadName(name: string): string {
  return asciiFileName(name)
    .replace(/\s+-\s+/g, "_")
    .replace(/\s+/g, "_")
    .replace(/[^A-Za-z0-9._-]/g, "")
    .replace(/_{2,}/g, "_");
}

/** RFC 5987: encodeURIComponent оставляет `' ( ) *` как есть, а в `filename*` они запрещены. */
function rfc5987(value: string): string {
  return encodeURIComponent(value).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/**
 * Заголовок Content-Disposition — только через этот помощник (П14). Не-ASCII в
 * `filename="…"` роняет `new Response` в Node («Cannot convert argument to a
 * ByteString»), поэтому там ASCII-замена, а настоящее имя — в `filename*`.
 */
export function contentDisposition(name: string, opts?: { inline?: boolean }): string {
  // inline (02.11) — «Открыть»: браузер показывает PDF во вкладке, имя остаётся для «Сохранить».
  return `${opts?.inline ? "inline" : "attachment"}; filename="${asciiFileName(name)}"; filename*=UTF-8''${rfc5987(name)}`;
}
