// src/lib/personnel/onboarding-standard.ts — стандартный список приёма (172) и
// переход фирмы на него (204).
//
// Список 172 — лист фирмы-пилота в редакции 22.09: восемь административных пунктов
// (договоры и кадровые бумаги) и одиннадцать операционных. В базе он живёт функцией
// `onboarding_standard_items()` (204); здесь — его зеркало для предпросмотра. Сторож
// `onboarding-standard.test.ts` сверяет оба списка по тексту миграции.
//
// Без I/O: план считается и на странице настроек (предпросмотр), и в действии
// (перепроверка перед применением).
import type { JobRole } from "@/types/database";
import type { OnboardingGroup, OnboardingGroupRoles, OnboardingItemRow } from "./onboarding-items";

export interface StandardItem {
  key: string;
  group: OnboardingGroup;
}

/** Порядок = sort_order (1…19). `field` — «Административные», `office` — «Операционные». */
export const STANDARD_ONBOARDING: readonly StandardItem[] = [
  { key: "internship_contract", group: "field" },
  { key: "internship_contract_change", group: "field" },
  { key: "contract", group: "field" },
  { key: "contract_change", group: "field" },
  { key: "personnel_questionnaire", group: "field" },
  { key: "briefings", group: "field" },
  { key: "accommodation_docs", group: "field" },
  { key: "parenthood_proof", group: "field" },
  { key: "id", group: "office" },
  { key: "scanner", group: "office" },
  { key: "tour", group: "office" },
  { key: "docs", group: "office" },
  { key: "training", group: "office" },
  { key: "sublease", group: "office" },
  { key: "vehicle", group: "office" },
  { key: "card", group: "office" },
  { key: "equipment_instructions", group: "office" },
  { key: "clothing", group: "office" },
  { key: "timesheet", group: "office" },
];

/** Набор 125 (13 пунктов): фирма с ним целиком, без своих пунктов и переименований, переводится миграцией 204 сама. */
export const LEGACY_125_KEYS: readonly string[] = [
  "id", "scanner", "tour", "docs", "internship_contract", "training", "contract",
  "sublease", "vehicle", "card", "equipment_instructions", "clothing", "timesheet",
];

const STANDARD_GROUP = new Map(STANDARD_ONBOARDING.map((s) => [s.key, s.group]));

export function standardGroup(key: string): OnboardingGroup | null {
  return STANDARD_GROUP.get(key) ?? null;
}

// ── Похожесть названий ──────────────────────────────────────────────────────

/**
 * Служебные слова шести языков, которые не отличают один пункт от другого:
 * «Änderung ZUM Arbeitsvertrag» и «Änderung Arbeitsvertrag» — один и тот же лист.
 */
const STOPWORDS = new Set([
  "der", "die", "das", "den", "dem", "des", "zum", "zur", "und", "oder", "fur", "von", "mit", "bei", "eine", "ein",
  "the", "and", "for", "with", "to", "of",
  "для", "при", "или",
  "si", "sau", "la", "de", "cu", "din", "pentru",
  "ve", "ile", "icin",
  "do", "dla", "lub", "oraz",
]);

/** Нижний регистр, без диакритики, ß → ss, только буквы и цифры. */
export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function tokens(title: string): string[] {
  return normalizeTitle(title)
    .split(" ")
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w));
}

/** Одно слово — склонённая форма другого («Unterweisung» / «Unterweisungen»). */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.length >= 5 && long.startsWith(short) && long.length - short.length <= 3;
}

function bigrams(s: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < s.length - 1; i++) out.push(s.slice(i, i + 2));
  return out;
}

/** Коэффициент Дайса по парам букв — ловит слитное и раздельное написание. */
function dice(a: string, b: string): number {
  const x = bigrams(a);
  const y = bigrams(b);
  if (x.length === 0 || y.length === 0) return 0;
  const pool = new Map<string, number>();
  for (const g of y) pool.set(g, (pool.get(g) ?? 0) + 1);
  let hit = 0;
  for (const g of x) {
    const n = pool.get(g) ?? 0;
    if (n > 0) {
      hit++;
      pool.set(g, n - 1);
    }
  }
  return (2 * hit) / (x.length + y.length);
}

/**
 * Похожесть двух названий, 0…1. Два взгляда, берём лучший:
 *   • слова (Жаккар, склонённые формы — одно слово): «Nachweis Elterneigenschaft»
 *     ≈ «Nachweis der Elterneigenschaft»;
 *   • буквы слитно (Дайс): «Unterkunft Unterlagen» ≈ «Unterkunftunterlagen».
 * Жаккар, а не «доля меньшего»: «Arbeitsvertrag» НЕ дубль «Änderung zum Arbeitsvertrag».
 */
export function titleSimilarity(a: string, b: string): number {
  const ta = tokens(a);
  const tb = tokens(b);
  if (ta.length === 0 || tb.length === 0) return 0;
  const used = new Set<number>();
  let common = 0;
  for (const w of ta) {
    const j = tb.findIndex((v, i) => !used.has(i) && sameWord(w, v));
    if (j >= 0) {
      used.add(j);
      common++;
    }
  }
  const jaccard = common / (ta.length + tb.length - common);
  const glued = dice(ta.join(""), tb.join(""));
  return Math.max(jaccard, glued);
}

/** Порог «похоже на дубль». Подобран на листе фирмы-пилота; см. тесты. */
export const DUPLICATE_THRESHOLD = 0.8;

// ── План перехода ───────────────────────────────────────────────────────────

export interface MergeSuggestion {
  /** Ключ своего пункта фирмы. */
  from: string;
  fromTitle: string;
  /** Ключ стандартного пункта, который появится. */
  to: string;
  score: number;
}

export interface StandardUpgradePlan {
  /** Стандартные пункты, которых у фирмы нет, — появятся (в порядке стандарта). */
  add: StandardItem[];
  /** Стандартные пункты фирмы в чужой колонке — переедут в колонку стандарта. */
  move: { key: string; from: OnboardingGroup; to: OnboardingGroup }[];
  /** Свои пункты, похожие на добавляемые: предлагаем объединить (отметки перейдут). */
  suggestions: MergeSuggestion[];
  /** Своих пунктов всего — остаются как есть, в конце своих колонок. */
  ownCount: number;
  /** Порядок стандартных пунктов отличается от стандарта. */
  reorder: boolean;
  /** Ничего делать не нужно. */
  upToDate: boolean;
}

/**
 * План перехода фирмы на стандартный список.
 *
 * `labels` — подписи стандартных пунктов на всех шести языках (ключ пункта →
 * варианты): свой пункт фирма могла назвать по-немецки, по-русски или смешанно.
 *
 * Переименованные фирмой стандартные пункты остаются со своим названием — план
 * их не трогает, только колонку и порядок.
 */
export function planStandardUpgrade(
  items: Pick<OnboardingItemRow, "key" | "title" | "group" | "isDefault" | "sortOrder">[],
  labels: Record<string, string[]>,
): StandardUpgradePlan {
  const byKey = new Map(items.map((i) => [i.key, i]));
  const add = STANDARD_ONBOARDING.filter((s) => !byKey.has(s.key));
  const move = items
    .filter((i) => i.isDefault && STANDARD_GROUP.has(i.key) && STANDARD_GROUP.get(i.key) !== i.group)
    .map((i) => ({ key: i.key, from: i.group, to: STANDARD_GROUP.get(i.key)! }));
  const own = items.filter((i) => !i.isDefault);

  // Все пары «свой → добавляемый» с оценкой; жадно от лучшей: каждый свой пункт и
  // каждый стандартный участвуют не больше чем в одном объединении.
  // Равная оценка (служебные слова отброшены) решается написанием целиком:
  // «Änderung zum Arbeitsvertrag» ближе к стандарту, чем «Änderung Arbeitsvertrag».
  const pairs: (MergeSuggestion & { tie: number })[] = [];
  for (const o of own) {
    if (!o.title.trim()) continue;
    for (const s of add) {
      const variants = labels[s.key] ?? [];
      const score = Math.max(0, ...variants.map((l) => titleSimilarity(o.title, l)));
      if (score < DUPLICATE_THRESHOLD) continue;
      const tie = Math.max(0, ...variants.map((l) => dice(normalizeTitle(o.title), normalizeTitle(l))));
      pairs.push({ from: o.key, fromTitle: o.title, to: s.key, score, tie });
    }
  }
  pairs.sort((a, b) => b.score - a.score || b.tie - a.tie || a.to.localeCompare(b.to));
  const takenFrom = new Set<string>();
  const takenTo = new Set<string>();
  const suggestions: MergeSuggestion[] = [];
  for (const p of pairs) {
    if (takenFrom.has(p.from) || takenTo.has(p.to)) continue;
    takenFrom.add(p.from);
    takenTo.add(p.to);
    suggestions.push({ from: p.from, fromTitle: p.fromTitle, to: p.to, score: p.score });
  }
  const order = new Map(STANDARD_ONBOARDING.map((s, i) => [s.key, i]));
  suggestions.sort((a, b) => order.get(a.to)! - order.get(b.to)!);

  const present = items
    .filter((i) => i.isDefault && order.has(i.key))
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((i) => order.get(i.key)!);
  const reorder = present.some((v, i) => i > 0 && v < present[i - 1]);

  return {
    add: [...add],
    move,
    suggestions,
    ownCount: own.length,
    reorder,
    upToDate: add.length === 0 && move.length === 0 && !reorder,
  };
}

/**
 * Объединения, которые можно применить: только из плана (свой → добавляемый),
 * каждый ключ один раз. Всё прочее отбрасывается молча — база проверит то же
 * самое ещё раз и откажет целиком, если сюда пролезет чужое.
 */
export function cleanMerges(
  plan: StandardUpgradePlan,
  ownKeys: Set<string>,
  merges: { from: string; to: string }[],
): { from: string; to: string }[] {
  const addKeys = new Set(plan.add.map((a) => a.key));
  const seenFrom = new Set<string>();
  const seenTo = new Set<string>();
  const out: { from: string; to: string }[] = [];
  for (const m of merges) {
    if (!ownKeys.has(m.from) || !addKeys.has(m.to)) continue;
    if (seenFrom.has(m.from) || seenTo.has(m.to)) continue;
    seenFrom.add(m.from);
    seenTo.add(m.to);
    out.push({ from: m.from, to: m.to });
  }
  return out;
}

/**
 * Предупреждение предпросмотра: перенос в другую колонку меняет, КОМУ пункт положен, если
 * у фирмы настроены должности колонок (171). Группируем по целевой колонке:
 *   • `restricted` — целевая колонка ограничена должностями `roles`: остальным пункты
 *     больше не положены;
 *   • `opened` — целевая колонка для всех, а исходная была ограничена `roles`: теперь
 *     пункты положены всем.
 * Обе колонки без должностей (или одинаковые списки) — предупреждать не о чем.
 */
export interface MoveRoleWarning {
  to: OnboardingGroup;
  keys: string[];
  kind: "restricted" | "opened";
  roles: JobRole[];
}

export function moveRoleWarnings(
  plan: Pick<StandardUpgradePlan, "move">,
  groupRoles: OnboardingGroupRoles,
): MoveRoleWarning[] {
  const same = (a: JobRole[], b: JobRole[]) => a.length === b.length && a.every((r) => b.includes(r));
  const out = new Map<string, MoveRoleWarning>();
  for (const m of plan.move) {
    const toRoles = groupRoles[m.to] ?? [];
    const fromRoles = groupRoles[m.from] ?? [];
    if (same(toRoles, fromRoles)) continue;
    const kind = toRoles.length > 0 ? "restricted" : "opened";
    const roles = kind === "restricted" ? toRoles : fromRoles;
    const id = `${m.to}:${kind}`;
    const w = out.get(id) ?? { to: m.to, keys: [], kind, roles };
    w.keys.push(m.key);
    out.set(id, w);
  }
  return [...out.values()];
}
