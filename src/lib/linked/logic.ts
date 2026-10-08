// Чистая логика «Связанных фирм»: разбор отказов базы, чей ход в связке,
// отрезки «Прошлой истории». Без I/O — действия (Task 5+) и экраны только вызывают.
import { explainDbError } from "@/lib/actions/explain-error";
import { dateIn } from "@/lib/i18n/datetime";
import type { OtherCompanySuggestion } from "@/lib/incidents/suggest";
import {
  BLOCKERS_WITH_VALUE,
  TRANSFER_BLOCKERS,
  type CompanyLinkSides,
  type HistorySegment,
  type TransferBlocker,
  type TransferJournalRow,
  type TransferKind,
} from "./types";

/** Ключ словаря для причины, по которой передать нельзя: `lnkBlock_<код>`. */
export function blockerKey(b: TransferBlocker): string {
  return `lnkBlock_${b}`;
}

/**
 * Элемент `blockers` превью: `код` или `код:значение` (`plate_taken:KW-BL 21`).
 * Значение — всё после первого двоеточия, без обрезки внутри (в номере бывают пробелы).
 */
export function parseBlocker(raw: string): { code: TransferBlocker; value: string | null } {
  const i = raw.indexOf(":");
  if (i < 0) return { code: raw as TransferBlocker, value: null };
  const value = raw.slice(i + 1).trim();
  return { code: raw.slice(0, i) as TransferBlocker, value: value || null };
}

// ── Разбор `raise exception '<код>'` ─────────────────────────────────────────

// Блокеры: их отдаёт превью (237/238), а функция передачи кидает первый как исключение.
// Экран передачи показывает их списком под тем же ключом, что и отказ действия, —
// поэтому префикс один, `lnkBlock_`. Список один (`TRANSFER_BLOCKERS`), здесь — без
// тех, что идут со значением.
const BLOCK_CODES: readonly string[] = TRANSFER_BLOCKERS.filter(
  (c) => !(BLOCKERS_WITH_VALUE as readonly string[]).includes(c),
);

// Отказы со значением, которые блокером не бывают: страж «как мяч» (238) называет фирму,
// где объект сейчас, — `transferred_record_locked:Beta GmbH`.
export const LINK_CODES_WITH_VALUE = ["transferred_record_locked"] as const;

// Шаги связки (236) и общие отказы функций передачи, которые блокером не бывают.
export const LINK_CODES = [
  "not_found", "invalid_argument", "accept_required", "same_company", "not_a_company",
  "link_exists", "link_closed", "already_confirmed",
  // Пометку origin = 'transfer' ставит только функция передачи; из приложения это
  // не достижимо — отказ значит «обход через прямую запись», объяснение общее.
  "transfer_origin_forbidden",
] as const;

// Один обход по сообщению: самое левое совпадение выигрывает, длинные коды — раньше
// коротких. Границы — не буква/цифра/«_»: иначе `forbidden` нашёлся бы внутри
// `transfer_origin_forbidden`, а `not_found` — внутри `item_not_found`.
const ALL_CODES = [...LINK_CODES_WITH_VALUE, ...BLOCKERS_WITH_VALUE, ...BLOCK_CODES, ...LINK_CODES].sort(
  (a, b) => b.length - a.length,
);

/** Все коды, которые карта знает сама, — для сторожа от расхождения с SQL (logic.test.ts). */
export const KNOWN_TRANSFER_CODES: readonly string[] = ALL_CODES;
const CODE_RE = new RegExp(`(?<![A-Za-z0-9_])(${ALL_CODES.join("|")})(?![A-Za-z0-9_])(?::([^\\n]*))?`);

const WITH_VALUE = new Set<string>(BLOCKERS_WITH_VALUE);
const LINK_WITH_VALUE = new Set<string>(LINK_CODES_WITH_VALUE);
const LINK_ONLY = new Set<string>(LINK_CODES);

/**
 * Код для `ActionError` по тексту отказа функций связки и передачи (236–238).
 *
 * Блокеры → `lnkBlock_<код>`; значение у `plate_taken:KW-BL 21`, `vin_taken:…`,
 * `inventory_number_taken:…` сохраняется после двоеточия — экран подставит его в `{n}`
 * (`translateActionError`). Шаги связки и общие отказы → `lnkErr_<код>`.
 * Неизвестное — общий разбор `explainDbError` (с SQLSTATE, если он есть), как у
 * `moveErrorCode` в depots.ts.
 *
 * `forbidden` в разных руках значит разное: у передачи это блокер («нет права в одной
 * из фирм»), у шага связки — «подтверждает только собственник». Какой из двух случаев,
 * знает вызывающий: для шагов связки он передаёт `"link"`.
 */
export function transferErrorCode(
  message: string,
  context: "transfer" | "link" = "transfer",
  sqlstate?: string,
): string {
  const m = CODE_RE.exec(message);
  // SQLSTATE в общий разбор уходит вместе с текстом: отказ политики (42501) или
  // уникальный индекс (23505) без него теряют точное объяснение.
  if (!m) return explainDbError({ message, code: sqlstate });
  const code = m[1];
  if (LINK_WITH_VALUE.has(code)) {
    const value = (m[2] ?? "").trim();
    return value ? `lnkErr_${code}:${value}` : `lnkErr_${code}`;
  }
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
 * (у первого отрезка начала не знаем — `from: null`) до дня этой. Порядок: время
 * передачи, при равенстве — `id` (порядок стабилен между запросами). Время сравниваем
 * как момент (`Date.parse`), а не строкой: PostgREST отдаёт то `Z`, то `+00:00`, то
 * микросекунды. Дни считаем в часовом поясе `tz` (по умолчанию Берлин): в 23:30 UTC по
 * Берлину уже завтра.
 *
 * Показанная карточка (`currentRecordId`) — живой конец цепочки, если она получатель
 * последней передачи: тогда отрезок текущей фирмы не выводится, человек и так в ней.
 * Иначе (архивная карточка прежнего владельца) добавляем хвост «с последней передачи
 * по сегодня» — ответ на «где он теперь», название из снимка журнала. Решаем по ID
 * ЗАПИСИ, а не по названию фирмы: фирму переименуют, `target_org` бывает локацией
 * (снимок хранит название головной), а названия двух фирм могут совпасть.
 */
export function historySegments(
  rows: TransferJournalRow[],
  currentRecordId: string,
  today: string,
  tz?: string | null,
): HistorySegment[] {
  if (rows.length === 0) return [];
  const sorted = [...rows].sort(
    (a, b) => Date.parse(a.transferred_at) - Date.parse(b.transferred_at) || a.id.localeCompare(b.id),
  );
  const out: HistorySegment[] = [];
  let from: string | null = null;
  for (const r of sorted) {
    const to = dateIn(r.transferred_at, tz);
    out.push({ companyName: r.source_name, from, to, orgId: r.source_org, recordId: r.source_id, ongoing: false });
    from = to;
  }
  const last = sorted[sorted.length - 1];
  if (last.target_id !== currentRecordId) {
    out.push({
      companyName: last.target_name,
      from,
      to: today,
      orgId: last.target_org,
      recordId: last.target_id,
      ongoing: true,
    });
  }
  return out;
}

/**
 * Архивная карточка ОТДАВШЕЙ фирмы: куда и в какой день ушла эта запись (пометка
 * «Передана в фирму “Б” · 07.10.2026» вместо «В архиве»/«Defekt», финальное ревью 08.10).
 *
 * По отрезкам «Прошлой истории» (`historySegments`): хвост «где он сейчас» (`ongoing`)
 * есть, только когда показанная запись — не живой конец цепочки. Тогда ответ — фирма
 * отрезка ПОСЛЕ последнего отрезка этой записи и день, когда отрезок закрылся. null —
 * запись живая (вернули «как мяч»), объект не уезжал или журнал не прочитался: экран
 * показывает обычный архив, а «Вернуть в парк» откажет стражем базы со своим текстом.
 */
export function transferredAway(
  segments: readonly HistorySegment[],
  recordId: string,
): { companyName: string; on: string } | null {
  if (segments.length < 2 || !segments[segments.length - 1].ongoing) return null;
  for (let i = segments.length - 2; i >= 0; i--) {
    const s = segments[i];
    if (!s.ongoing && s.recordId === recordId) return { companyName: segments[i + 1].companyName, on: s.to };
  }
  return null;
}

// ── События статуса машины при передаче (237) ────────────────────────────────

/**
 * `vehicle_status_events.event_type` передачи → ключ словаря с `{name}`. Название другой
 * фирмы 237 пишет в `comment` (снимок в момент передачи): у отдавшей — получатель, у
 * получившей — отправитель.
 */
export const TRANSFER_EVENT_KEY: Record<string, string> = {
  transferred_out: "lnkTransferredTo",
  transferred_in: "lnkEvTransferredIn",
  returned_in: "lnkEvReturnedIn",
};

/** Строка события передачи для истории машины и досье; null — событие не про передачу. */
export function transferEventText(
  eventType: string,
  comment: string | null | undefined,
  tf: (key: string, params: Record<string, string>) => string,
): string | null {
  const key = TRANSFER_EVENT_KEY[eventType];
  if (!key) return null;
  return tf(key, { name: (comment ?? "").trim() || "—" });
}

// ── Где была машина в момент (штрафы, ДТП) ───────────────────────────────────

/** Что нужно от строки цепочки, чтобы определить место объекта в момент. */
export type LocationRow = Pick<
  TransferJournalRow,
  "id" | "source_id" | "target_id" | "source_name" | "target_name" | "transferred_at"
>;

/**
 * Была ли запись `recordId` в момент `atIso` в ДРУГОЙ фирме. null — была здесь (или
 * журнал молчит): обычная подсказка водителя.
 *
 * Правило: строки цепочки по времени; «где объект в момент t» — получатель последней
 * передачи с `transferred_at <= t` (передача в тот же миг уже состоялась: нарушение «в
 * момент передачи» принадлежит получателю), а если такой нет — отправитель первой
 * (объект ещё не уезжал). Это МОМЕНТЫ, не даты: нарушение в 08:00 в день передачи в 14:00
 * ещё у отправителя. Совпал ли отрезок с нашей записью, решают id записей (имена и
 * организации не годятся: фирму переименуют, у возврата А→Б→А запись та же). Цепочка А→Б→В
 * честно отвечает «в В», а не «в Б». `since` — день передачи по поясу `tz`.
 */
export function otherCompanyAt(
  rows: LocationRow[],
  recordId: string,
  atIso: string,
  tz?: string | null,
): OtherCompanySuggestion | null {
  const at = Date.parse(atIso);
  if (rows.length === 0 || Number.isNaN(at)) return null;
  const sorted = [...rows].sort(
    (a, b) => Date.parse(a.transferred_at) - Date.parse(b.transferred_at) || a.id.localeCompare(b.id),
  );
  let last: LocationRow | null = null;
  for (const r of sorted) {
    if (Date.parse(r.transferred_at) <= at) last = r;
    else break;
  }
  if (last) {
    if (last.target_id === recordId) return null;
    return { kind: "other_company", companyName: last.target_name, since: dateIn(last.transferred_at, tz), phase: "after" };
  }
  const first = sorted[0];
  if (first.source_id === recordId) return null;
  return { kind: "other_company", companyName: first.source_name, since: dateIn(first.transferred_at, tz), phase: "before" };
}

// ── Мост «Открыть в фирме …» ─────────────────────────────────────────────────

/** Собственное членство человека — то, что видно в `organization_members`. */
export type OwnMembership = {
  organization_id: string;
  is_owner: boolean;
  module_access: Record<string, string> | null;
};

/**
 * Какие права открывают карточку вида в организации: машину — «Автопарк» или
 * «Мастерская» (как гард `/fleet/[id]`), вещь — «Инвентарь» (как гард `/inventory/[id]`).
 * Совпадает с гардами страниц нарочно: кнопка, после которой карточка уведёт домой,
 * хуже её отсутствия.
 */
const OPEN_MODULES: Record<TransferKind, readonly string[]> = {
  vehicle: ["fleet", "maintenance"],
  inventory_item: ["inventory"],
};

/** Откроется ли карточка вида у человека с этим членством (владелец и admin=edit — всегда). */
export function membershipOpens(kind: TransferKind, m: OwnMembership): boolean {
  if (m.is_owner || m.module_access?.admin === "edit") return true;
  return OPEN_MODULES[kind].some((mod) => {
    const level = m.module_access?.[mod];
    return level === "view" || level === "edit";
  });
}

/**
 * Правит ли человек раздел в этом членстве: владелец, admin = edit или право раздела
 * «изменять» — как `transfer_can_edit` (237) и `inventory_transfer_can_edit` (243).
 */
export function membershipCanEdit(
  m: { is_owner?: boolean | null; module_access?: Record<string, unknown> | null },
  module: string,
): boolean {
  const access = m.module_access ?? {};
  return Boolean(m.is_owner) || access.admin === "edit" || access[module] === "edit";
}

/** Отрезок «Прошлой истории» с ответом «есть ли кнопка “Открыть в фирме …”». */
export type PastSegment = HistorySegment & { canOpen: boolean };

/**
 * Кнопка у отрезка — только когда открывать есть что и есть кому: фирма не удалена,
 * запись — не та, что уже открыта (у оживлённой карточки А её собственный отрезок «до
 * 07.10» ведёт сюда же), и у человека СОБСТВЕННОЕ активное членство с правом на вид
 * в организации отрезка. Платформенный админ без членства кнопки не получает: доступ
 * к истории решает только членство (спек § «Прошлая история»).
 */
export function withOpenRights(
  segments: HistorySegment[],
  currentRecordId: string,
  kind: TransferKind,
  memberships: readonly OwnMembership[],
): PastSegment[] {
  const byOrg = new Map(memberships.map((m) => [m.organization_id, m]));
  if (kind === "inventory_item") {
    // Вещь (243): сторона журнала — головная организация, а видит вещь член ЛОКАЦИИ её
    // места. `transfer_chain` отдаёт id стороны, только если её вещь человеку видна, —
    // значит, членство с «Инвентарём» в её локации у него есть. Головную не спрашиваем:
    // член одной локации в ней не состоит. Своё членство с «Инвентарём» хоть где-то —
    // чтобы платформа без членства кнопки не получала (переход всё равно решает сервер).
    const opens = memberships.some((m) => membershipOpens(kind, m));
    return segments.map((s) => ({
      ...s,
      canOpen: opens && s.recordId != null && s.recordId !== currentRecordId,
    }));
  }
  return segments.map((s) => {
    const m = s.orgId ? byOrg.get(s.orgId) : undefined;
    return {
      ...s,
      canOpen: Boolean(m) && s.recordId != null && s.recordId !== currentRecordId && membershipOpens(kind, m!),
    };
  });
}
