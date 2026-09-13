// src/lib/activity/names.ts — имена событий журнала активности.
//
// Имя события не содержит персональных данных ПО ПОСТРОЕНИЮ (спек
// 2026-09-13-admin-domain-analytics-design, «Статистика активности»):
//   • ссылка — только целевой путь с `[id]` вместо идентификаторов; текст
//     ссылки не берётся никогда (в списках это фамилии, госномера, карты);
//   • кнопка / summary / [data-track] — data-track, иначе aria-label, иначе
//     текст до 40 символов; четыре цифры подряд — имя отбрасывается целиком
//     (госномер, номер карты, IBAN);
//   • на путях отпусков и больничных клики не собираются вовсе.
// Всё чистое; DOM трогает только clickName. Сторож — privacy.test.ts.

export type ActivityDevice = "phone" | "desktop";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NUMERIC_RE = /^\d+$/;
const SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;
/** Четыре цифры подряд — госномер, карта, IBAN, телефон. */
const DIGITS_RE = /\d{4}/;
const NAME_MAX = 40;

/**
 * Путь без query и hash; UUID и чисто числовые сегменты → `[id]`, чтобы
 * «карточка машины» была одной строкой статистики, а не сотней.
 */
export function pathPattern(pathname: string): string {
  let p = pathname;
  const cut = p.search(/[?#]/);
  if (cut >= 0) p = p.slice(0, cut);
  p = p.replace(/\/{2,}/g, "/");
  if (!p.startsWith("/")) p = `/${p}`;
  const out = p
    .split("/")
    .map((seg) => (UUID_RE.test(seg) || NUMERIC_RE.test(seg) ? "[id]" : seg))
    .join("/");
  return out.length > 1 && out.endsWith("/") ? out.slice(0, -1) : out;
}

/**
 * Цель ссылки как путь относительно origin. Абсолютный http(s)-URL — его
 * pathname; другие схемы (mailto:, tel:) — только схема: адрес и номер —
 * персональные данные.
 */
function linkTarget(href: string): string {
  const scheme = SCHEME_RE.exec(href)?.[0].toLowerCase();
  if (!scheme) return pathPattern(href);
  if (scheme !== "http:" && scheme !== "https:") return scheme;
  try {
    return pathPattern(new URL(href).pathname);
  } catch {
    return "/";
  }
}

export interface NameInput {
  tag: string;
  href?: string | null;
  dataTrack?: string | null;
  ariaLabel?: string | null;
  text?: string | null;
}

/** Имя события клика по правилам выше; null — клик не записываем. */
export function nameFor(input: NameInput): string | null {
  if (input.tag.toLowerCase() === "a") {
    const href = input.href?.trim();
    if (!href) return null;
    const name = `link:${linkTarget(href)}`;
    return DIGITS_RE.test(name) ? null : name;
  }
  const raw = [input.dataTrack, input.ariaLabel, input.text].find((v) => v && v.trim()) ?? "";
  const collapsed = raw.replace(/\s+/g, " ").trim();
  // Цифры ищем в ПОЛНОМ тексте: обрезка до 40 могла бы отрезать номер и
  // оставить фамилию рядом с ним.
  if (!collapsed || DIGITS_RE.test(collapsed)) return null;
  return collapsed.slice(0, NAME_MAX).trim() || null;
}

/** Тонкая DOM-обёртка над nameFor: ближайшая a / button / summary / [data-track]. */
export function clickName(el: Element): string | null {
  const nearest = el.closest("a,button,summary,[data-track]");
  if (!nearest) return null;
  // Кнопка внутри ссылки (<Link><Button>…) — это переход: берём ссылку, иначе
  // в журнал уйдёт текст кнопки, а по правилу для переходов пишется путь.
  const anchor = nearest.tagName === "A" ? nearest : nearest.closest("a");
  const target = anchor ?? nearest;
  return nameFor({
    tag: target.tagName,
    href: target.getAttribute("href"),
    dataTrack: target.getAttribute("data-track"),
    ariaLabel: target.getAttribute("aria-label"),
    text: target.textContent,
  });
}

/**
 * Где клики не собираем: отпуска (`/scheduling/**`) и карточка сотрудника
 * (`/employees/[id]` — раздел отсутствий и больничных живёт на ней; ст. 9
 * DSGVO). Там остаётся только `view` пути.
 */
const NO_CLICK_PREFIXES = ["/scheduling", "/employees/[id]"];

export function clicksAllowed(pathname: string): boolean {
  const p = pathPattern(pathname);
  return !NO_CLICK_PREFIXES.some((pre) => p === pre || p.startsWith(`${pre}/`));
}

/** Телефон — по User-Agent или по ширине окна (узкое окно = телефонная раскладка). */
export function deviceOf(userAgent: string, width: number): ActivityDevice {
  return /Mobi|Android|iPhone/.test(userAgent) || width < 640 ? "phone" : "desktop";
}
