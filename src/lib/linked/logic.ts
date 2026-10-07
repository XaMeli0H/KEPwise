// Чистая логика «Связанных фирм»: разбор отказов базы, чей ход в связке,
// отрезки «Прошлой истории». Без I/O — действия (Task 5+) и экраны только вызывают.
import { explainDbError } from "@/lib/actions/explain-error";
import { dateIn } from "@/lib/i18n/datetime";
import {
  BLOCKERS_WITH_VALUE,
  type CompanyLinkSides,
  type HistorySegment,
  type TransferBlocker,
  type TransferJournalRow,
} from "./types";

/** Ключ словаря для причины, по которой передать нельзя: `lnkBlock_<код>`. */
export function blockerKey(b: TransferBlocker): string {
  return `lnkBlock_${b}`;
}

// ── Разбор `raise exception '<код>'` ─────────────────────────────────────────

// Блокеры: их отдаёт превью (237/238), а функция передачи кидает первый как исключение.
// Экран передачи показывает их списком под тем же ключом, что и отказ действия, —
// поэтому префикс один, `lnkBlock_`.
const BLOCK_CODES = [
  "link_inactive", "forbidden",
  "handed_out", "open_repairs", "unsigned_damage", "open_tasks",
  "tracker_lock_schedule", "tracker_live_link", "tracker_check_failed",
  "count_open", "qty_invalid", "place_other_org", "place_required", "place_archived",
  "target_item_invalid", "item_missing",
] as const;

// Шаги связки (236) и общие отказы функций передачи, которые блокером не бывают.
const LINK_CODES = [
  "not_found", "invalid_argument", "accept_required", "same_company", "not_a_company",
  "link_exists", "link_closed", "already_confirmed",
  // Пометку origin = 'transfer' ставит только функция передачи; из приложения это
  // не достижимо — отказ значит «обход через прямую запись», объяснение общее.
  "transfer_origin_forbidden",
] as const;

// Один обход по сообщению: самое левое совпадение выигрывает, длинные коды — раньше
// коротких. Границы — не буква/цифра/«_»: иначе `forbidden` нашёлся бы внутри
// `transfer_origin_forbidden`, а `not_found` — внутри `item_not_found`.
const ALL_CODES = [...BLOCKERS_WITH_VALUE, ...BLOCK_CODES, ...LINK_CODES].sort((a, b) => b.length - a.length);
const CODE_RE = new RegExp(`(?<![A-Za-z0-9_])(${ALL_CODES.join("|")})(?![A-Za-z0-9_])(?::([^\\n]*))?`);

const WITH_VALUE = new Set<string>(BLOCKERS_WITH_VALUE);
const LINK_ONLY = new Set<string>(LINK_CODES);

/**
 * Код для `ActionError` по тексту отказа функций связки и передачи (236–238).
 *
 * Блокеры → `lnkBlock_<код>`; значение у `plate_taken:KW-BL 21`, `vin_taken:…`,
 * `inventory_number_taken:…` сохраняется после двоеточия — экран подставит его в `{n}`
 * (`translateActionError`). Шаги связки и общие отказы → `lnkErr_<код>`.
 * Неизвестное — общий разбор `explainDbError`, как у `moveErrorCode` в depots.ts.
 *
 * `forbidden` в разных руках значит разное: у передачи это блокер («нет права в одной
 * из фирм»), у шага связки — «подтверждает только собственник». Какой из двух случаев,
 * знает вызывающий: для шагов связки он передаёт `"link"`.
 */
export function transferErrorCode(message: string, context: "transfer" | "link" = "transfer"): string {
  const m = CODE_RE.exec(message);
  if (!m) return explainDbError({ message });
  const code = m[1];
  if (WITH_VALUE.has(code)) {
    const value = (m[2] ?? "").trim();
    return value ? `lnkBlock_${code}:${value}` : `lnkBlock_${code}`;
  }
  if (code === "forbidden" && context === "link") return "lnkErr_forbidden";
  return LINK_ONLY.has(code) ? `lnkErr_${code}` : `lnkBlock_${code}`;
}

// ── Связка ───────────────────────────────────────────────────────────────────

/** Какая сторона пары — наша: `a`/`b` по id головной фирмы, `null` — связка не про нас. */
export function linkSideFor(link: Pick<CompanyLinkSides, "company_a" | "company_b">, companyId: string): "a" | "b" | null {
  if (link.company_a === companyId) return "a";
  if (link.company_b === companyId) return "b";
  return null;
}

/** Ждёт ли связка ответа именно нашей стороны: предложена, а наша отметка ещё пуста. */
export function awaitingMyConfirmation(link: CompanyLinkSides, companyId: string): boolean {
  if (link.status !== "proposed") return false;
  const side = linkSideFor(link, companyId);
  if (side === "a") return link.a_confirmed_at == null;
  if (side === "b") return link.b_confirmed_at == null;
  return false;
}

// ── Прошлая история ──────────────────────────────────────────────────────────

/**
 * Отрезки жизни объекта по фирмам из журнала передач одной цепочки (`object_key`).
 *
 * Каждая передача закрывает отрезок ОТПРАВИТЕЛЯ: он держал объект с прошлой передачи
 * (у первого отрезка начала не знаем — `from: null`) до дня этой. Порядок входа не
 * важен — сортируем по времени. Дни считаем в часовом поясе `tz` (по умолчанию Берлин):
 * в 23:30 UTC по Берлину уже завтра, а сторож `utc-dates` не зря не любит срез UTC.
 *
 * Отрезок ТЕКУЩЕЙ фирмы последним не выводится — человек и так в ней. Исключение —
 * взгляд со стороны фирмы, которая объект уже отдала: тогда последний получатель
 * (`target_name` последней строки) — не «мы», и его отрезок «с … по сегодня» нужен,
 * чтобы архивная карточка отвечала на вопрос «где он теперь». Сравнение — по названию:
 * текущую запись знает вызывающий, а отдаёт он нам имя фирмы.
 */
export function historySegments(
  rows: TransferJournalRow[],
  currentOrgCompany: string,
  today: string,
  tz?: string | null,
): HistorySegment[] {
  if (rows.length === 0) return [];
  // Date.parse, а не сравнение строк: PostgREST отдаёт то `Z`, то `+00:00`, то микросекунды.
  const sorted = [...rows].sort((a, b) => Date.parse(a.transferred_at) - Date.parse(b.transferred_at));
  const out: HistorySegment[] = [];
  let from: string | null = null;
  for (const r of sorted) {
    const to = dateIn(r.transferred_at, tz);
    out.push({ companyName: r.source_name, from, to, orgId: r.source_org });
    from = to;
  }
  const last = sorted[sorted.length - 1];
  if (last.target_name !== currentOrgCompany) {
    out.push({ companyName: last.target_name, from, to: today, orgId: last.target_org });
  }
  return out;
}
