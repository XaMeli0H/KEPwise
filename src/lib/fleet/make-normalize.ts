// src/lib/fleet/make-normalize.ts — марка и модель к принятому виду.
//
// Люди пишут «MB», «VW T6», «MAN TGE», «Mercedes Sprinter» — в поле марки
// оказывается сокращение или марка вместе с моделью, и логотип не находится,
// а справочник плодит дубли. Одна функция для показа, импорта, формы и
// миграции 136: сокращение → каноническая марка, хвост после марки → модель.
// Чистая логика без I/O. Правила те же, что в SQL миграции 136, — менять
// вместе.

/** Каноническая марка → ключи написаний (без регистра, пробелов и знаков). */
const ALIASES: [string, string[]][] = [
  ["Mercedes-Benz", ["mercedesbenz", "mercedes", "merc", "mb", "daimler", "benz"]],
  ["Volkswagen", ["volkswagen", "vw", "vwnutzfahrzeuge", "vwn"]],
  ["MAN", ["man"]],
  ["Ford", ["ford"]],
  ["Fiat", ["fiat"]],
  ["Renault", ["renault"]],
  ["Peugeot", ["peugeot"]],
  ["Citroën", ["citroen", "citroën"]],
  ["Opel", ["opel"]],
  ["Toyota", ["toyota"]],
  ["Nissan", ["nissan"]],
  ["Iveco", ["iveco"]],
  ["Maxus", ["maxus", "saicmaxus", "saic"]],
  ["Hyundai", ["hyundai"]],
];

const KEY_TO_MAKE = new Map<string, string>();
for (const [make, keys] of ALIASES) for (const k of keys) KEY_TO_MAKE.set(k, make);

const key = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const words = (s: string) => s.trim().split(/[\s/]+/).filter(Boolean);

/** Каноническая марка по любому написанию или null, если марка неизвестна. */
export function canonicalMake(make: string | null | undefined): string | null {
  if (!make) return null;
  const k = key(make);
  if (!k) return null;
  return KEY_TO_MAKE.get(k) ?? null;
}

/**
 * Разбирает поле марки: ведущие слова, которые складываются в известную марку
 * («mercedes benz», «vw»), становятся каноническим названием, остальные слова —
 * хвост («Sprinter», «T6»). Неизвестная марка возвращается как есть, без хвоста.
 */
export function splitMake(raw: string): { make: string; rest: string; known: boolean } {
  const ws = words(raw);
  if (!ws.length) return { make: "", rest: "", known: false };
  // Сначала два слова («Mercedes Benz»), потом одно.
  for (const n of [2, 1]) {
    if (ws.length < n) continue;
    const make = KEY_TO_MAKE.get(key(ws.slice(0, n).join("")));
    if (make) return { make, rest: ws.slice(n).join(" "), known: true };
  }
  return { make: raw.trim(), rest: "", known: false };
}

/**
 * Модель, начинающаяся с той же марки («VW Crafter» при Volkswagen,
 * «Mercedes-Benz Sprinter 316»), — без неё: иначе после нормализации марки
 * модель удваивает её в карточке. Чужую марку в модели не трогаем.
 */
function stripMakeFromModel(model: string, make: string): string {
  const ws = words(model);
  for (const n of [2, 1]) {
    if (ws.length < n) continue;
    if (KEY_TO_MAKE.get(key(ws.slice(0, n).join(""))) === make) return ws.slice(n).join(" ");
  }
  return model;
}

/** Есть ли `needle` в `hay` целыми словами (без регистра). */
function hasWords(hay: string, needle: string): boolean {
  const squash = (s: string) => ` ${s.toLowerCase().replace(/\s+/g, " ").trim()} `;
  return squash(hay).includes(squash(needle));
}

/**
 * Марка и модель к принятому виду. Модель, начинающаяся с той же марки,
 * теряет её. Хвост из поля марки уходит в модель: если модель пуста —
 * целиком; если хвост уже есть в модели целым словом — ничего; иначе
 * спереди («MAN TGE» + «3.140» → «TGE 3.140»).
 */
export function normalizeMakeModel(
  make: string | null | undefined,
  model: string | null | undefined,
): { make: string; model: string } {
  const raw = (model ?? "").trim();
  const s = splitMake(make ?? "");
  if (!s.known) return { make: s.make, model: raw };
  const m = stripMakeFromModel(raw, s.make);
  if (!s.rest) return { make: s.make, model: m };
  if (!m) return { make: s.make, model: s.rest };
  if (hasWords(m, s.rest)) return { make: s.make, model: m };
  return { make: s.make, model: `${s.rest} ${m}` };
}
