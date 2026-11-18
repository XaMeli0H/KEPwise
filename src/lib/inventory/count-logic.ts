// Чистая логика пересчёта (Inventur): итог строки, прогресс по местам, свежесть
// подписей и «можно ли закрыть». Без обращений к базе — её зовёт и экран
// (кнопка заранее объясняет, чего не хватает), и тест.
//
// Правила зеркалят функции базы из миграции 224 один в один:
//   inventory_count_effective / inventory_count_results / inventory_close_count.
// Поменял правило там — поменяй здесь (и наоборот). Коды и порядок проверок
// у canClose те же, что у закрытия.
import type {
  InventoryCountEntry,
  InventoryCountLine,
  InventoryCountSignature,
} from "@/types/inventory";

export type EntryLite = Pick<
  InventoryCountEntry,
  "id" | "line_id" | "counted_qty" | "found_place_id" | "counted_by" | "counter_name" | "is_recount" | "created_at"
>;

export type LineLite = Pick<
  InventoryCountLine,
  | "id"
  | "source"
  | "item_id"
  | "item_kind"
  | "place_id"
  | "expected_qty"
  | "expected_status"
  | "difference_reason"
  | "withdrawn_at"
  | "same_as_line_id"
> & {
  /**
   * Только для строк обхода: вещь уже была в реестре до этого пересчёта
   * (в базе — нет события `created` с этим пересчётом). Тогда итог `found`,
   * иначе `recorded`. Без поля — считаем, что вещь заведена обходом.
   */
  item_existed?: boolean;
};

export type SignatureLite = Pick<
  InventoryCountSignature,
  "role" | "status" | "signer_user_id" | "signer_name" | "signed_at"
>;

export type LineState =
  | "open"
  | "ok"
  | "missing"
  | "still_missing"
  | "surplus"
  | "moved"
  | "found"
  | "recorded"
  | "conflict"
  | "withdrawn";

/** Итог строки без учёта конфликта (то, что считает база). */
type BaseResult = Exclude<LineState, "open" | "conflict" | "withdrawn">;

export type CloseCode =
  | "lines_open"
  | "added_line_zero"
  | "reason_missing"
  | "counter_signature_missing"
  | "counter_signature_stale"
  | "leader_signature_missing";

export type CloseCheck = { ok: true } | { ok: false; code: CloseCode };

export interface PlaceProgress {
  placeId: string | null;
  counted: number;
  total: number;
  differences: number;
  conflicts: number;
}

export type SignatureState = "signed" | "stale" | "missing" | "unable";

// ── Время и ключи ───────────────────────────────────────────────────────────

function ms(iso: string | null): number {
  if (!iso) return Number.NaN;
  return Date.parse(iso);
}

/** Считающий — ключ: uuid, а после удаления аккаунта — имя снимком (как в базе). */
function counterKey(e: Pick<EntryLite, "counted_by" | "counter_name">): string {
  return e.counted_by ?? `name:${e.counter_name}`;
}

function signerKey(s: Pick<SignatureLite, "signer_user_id" | "signer_name">): string {
  return s.signer_user_id ?? `name:${s.signer_name}`;
}

function isLater(a: EntryLite, b: EntryLite): boolean {
  const ta = ms(a.created_at);
  const tb = ms(b.created_at);
  if (ta !== tb) return ta > tb;
  return a.id > b.id;
}

// ── Отметки и итог строки ───────────────────────────────────────────────────

/** Действующая отметка: последняя по `created_at`, затем по `id`. */
export function effectiveEntry(entries: EntryLite[]): EntryLite | null {
  let best: EntryLite | null = null;
  for (const e of entries) {
    if (best === null || isLater(e, best)) best = e;
  }
  return best;
}

/** Последняя отметка каждого считающего. */
function lastPerCounter(entries: EntryLite[]): EntryLite[] {
  const by = new Map<string, EntryLite>();
  for (const e of entries) {
    const k = counterKey(e);
    const cur = by.get(k);
    if (!cur || isLater(e, cur)) by.set(k, e);
  }
  return [...by.values()];
}

function baseResult(line: LineLite, eff: EntryLite | null): BaseResult | null {
  if (eff === null) return null;
  const qty = eff.counted_qty;
  if (line.source === "added") {
    return line.item_id === null || line.item_existed !== true ? "recorded" : "found";
  }
  if (line.expected_status === "missing") return qty > 0 ? "found" : "still_missing";
  if (line.item_kind === "piece") {
    if (qty === 0) return "missing";
    if (eff.found_place_id !== null && eff.found_place_id !== line.place_id) return "moved";
    return "ok";
  }
  const expected = line.expected_qty ?? 0;
  if (qty === expected) return "ok";
  return qty < expected ? "missing" : "surplus";
}

/**
 * Причина разницы с умолчаниями базы: по количеству минус — consumption,
 * плюс — found_unbooked (причину вводить не надо); у штучной умолчания нет.
 */
function effectiveReason(line: LineLite, res: BaseResult | null): string | null {
  if (line.item_kind === "stock" && res === "missing") return line.difference_reason ?? "consumption";
  if (line.item_kind === "stock" && res === "surplus") return line.difference_reason ?? "found_unbooked";
  return line.difference_reason;
}

/** Строка живая: не снята и не привязана к другой («та же вещь»). */
function isLive(line: LineLite): boolean {
  return line.withdrawn_at === null && line.same_as_line_id === null;
}

/**
 * Итог строки. `entries` — все отметки самой строки и строк, привязанных к ней
 * как «та же вещь» (`same_as_line_id`); их свёртывает вызывающий (см. placeProgress).
 *
 * - `withdrawn` — строка снята («Добавлено по ошибке»); привязанная к другой
 *   («та же вещь») сама итога не имеет — её отметки считаются в целевой строке.
 * - `conflict` — у двух разных считающих последние отметки расходятся и
 *   последняя отметка не «пересчитать заново». База конфликтом не блокирует
 *   (берёт последнюю по времени), но руководитель должен его увидеть.
 * - Строка обхода без отметок — `recorded`: вещь заведена самим обходом.
 *   Закрытие же без отметки не пускает (см. canClose).
 */
export function lineResult(line: LineLite, entries: EntryLite[]): LineState {
  if (line.withdrawn_at !== null || line.same_as_line_id !== null) return "withdrawn";
  const eff = effectiveEntry(entries);
  if (eff === null) return line.source === "added" ? "recorded" : "open";
  const lasts = lastPerCounter(entries);
  if (lasts.length > 1 && !eff.is_recount && lasts.some((e) => e.counted_qty !== eff.counted_qty)) {
    return "conflict";
  }
  return baseResult(line, eff) ?? "open";
}

// ── Прогресс по местам ──────────────────────────────────────────────────────

/** Отметки живой строки: свои и строк, привязанных к ней. */
function foldEntries(
  line: LineLite,
  lines: LineLite[],
  entriesByLine: Record<string, EntryLite[]>,
): EntryLite[] {
  const own = entriesByLine[line.id] ?? [];
  const linked = lines
    .filter((l) => l.same_as_line_id === line.id && l.withdrawn_at === null)
    .flatMap((l) => entriesByLine[l.id] ?? []);
  return linked.length === 0 ? own : [...own, ...linked];
}

const DIFFERENCE_STATES: ReadonlySet<LineState> = new Set(["missing", "surplus", "moved", "found"]);

/**
 * Прогресс по местам снимка. Снятые строки и строки «та же вещь» в итог не входят.
 * Сделано — есть хотя бы одна отметка. Расхождение — missing / surplus / moved /
 * found (то, на что руководителю смотреть); still_missing и recorded — нет.
 */
export function placeProgress(
  lines: LineLite[],
  entriesByLine: Record<string, EntryLite[]>,
): PlaceProgress[] {
  const out = new Map<string | null, PlaceProgress>();
  for (const line of lines) {
    if (!isLive(line)) continue;
    const entries = foldEntries(line, lines, entriesByLine);
    const state = lineResult(line, entries);
    let p = out.get(line.place_id);
    if (!p) {
      p = { placeId: line.place_id, counted: 0, total: 0, differences: 0, conflicts: 0 };
      out.set(line.place_id, p);
    }
    p.total += 1;
    if (entries.length > 0) p.counted += 1;
    if (state === "conflict") p.conflicts += 1;
    else if (DIFFERENCE_STATES.has(state)) p.differences += 1;
  }
  return [...out.values()];
}

// ── Подписи ─────────────────────────────────────────────────────────────────

interface CounterInfo {
  key: string;
  lastAt: number;
}

function counters(entries: EntryLite[]): CounterInfo[] {
  const by = new Map<string, number>();
  for (const e of entries) {
    const k = counterKey(e);
    const t = ms(e.created_at);
    const cur = by.get(k);
    if (cur === undefined || t > cur) by.set(k, t);
  }
  return [...by.entries()].map(([key, lastAt]) => ({ key, lastAt }));
}

/** Подпись закрывает требование «подписал за свои отметки» (до проверки свежести). */
function coversCounter(s: SignatureLite, key: string): boolean {
  return (
    s.status !== "voided" &&
    signerKey(s) === key &&
    (s.role === "counter" || (s.role === "leader" && s.status === "signed"))
  );
}

function isFresh(s: SignatureLite, lastAt: number): boolean {
  return s.status === "signed" && ms(s.signed_at) >= lastAt;
}

function isUnable(s: SignatureLite): boolean {
  return s.role === "counter" && s.status === "unable";
}

/**
 * Состояние подписи каждого считавшего. `userId` — ключ считающего: uuid, а у
 * человека без аккаунта — `name:<имя>`. Подпись руководителя закрывает и его
 * роль считающего. `stale` — подпись есть, но раньше последней отметки.
 * `unable` («Unterschrift nicht möglich») закрывает требование.
 */
export function counterSignaturesFresh(
  entries: EntryLite[],
  signatures: SignatureLite[],
): { userId: string; state: SignatureState }[] {
  return counters(entries).map((c) => {
    const mine = signatures.filter((s) => coversCounter(s, c.key));
    if (mine.length === 0) return { userId: c.key, state: "missing" as const };
    if (mine.some((s) => isFresh(s, c.lastAt))) return { userId: c.key, state: "signed" as const };
    if (mine.some(isUnable)) return { userId: c.key, state: "unable" as const };
    return { userId: c.key, state: "stale" as const };
  });
}

// ── Закрытие ────────────────────────────────────────────────────────────────

export interface CloseInput {
  lines: LineLite[];
  entries: EntryLite[];
  signatures: SignatureLite[];
}

/**
 * Можно ли закрыть пересчёт. Те же коды и тот же порядок, что в
 * `inventory_close_count`: lines_open → added_line_zero → reason_missing →
 * counter_signature_missing → counter_signature_stale → leader_signature_missing.
 * (`snapshot_changed` и `count_not_open` клиент проверить не может — их скажет база.)
 *
 * - Открыта — живая строка без отметки (в том числе строка обхода).
 * - Строка обхода с действующей отметкой 0 — не «заведено» и не «нашлась»:
 *   её снимают «Добавлено по ошибке» (база отметку 0 у неё уже не принимает,
 *   правило держит старые данные).
 * - Причина нужна только у штучной вещи с итогом `missing`; у «по количеству»
 *   минус и плюс имеют умолчания, `still_missing` причины не требует.
 * - Считающие — все, кто оставил хотя бы одну отметку пересчёта (и на снятых
 *   строках тоже, как в базе).
 */
export function canClose(input: CloseInput): CloseCheck {
  const { lines, entries, signatures } = input;
  const byLine: Record<string, EntryLite[]> = {};
  for (const e of entries) (byLine[e.line_id] ??= []).push(e);

  const live = lines.filter(isLive).map((line) => {
    const eff = effectiveEntry(foldEntries(line, lines, byLine));
    return { line, eff, res: baseResult(line, eff) };
  });

  if (live.some((x) => x.res === null)) return { ok: false, code: "lines_open" };
  if (live.some((x) => x.line.source === "added" && x.eff?.counted_qty === 0)) {
    return { ok: false, code: "added_line_zero" };
  }
  if (
    live.some(
      (x) => x.line.item_kind === "piece" && x.res === "missing" && effectiveReason(x.line, x.res) === null,
    )
  ) {
    return { ok: false, code: "reason_missing" };
  }

  const cs = counters(entries);
  if (cs.some((c) => !signatures.some((s) => coversCounter(s, c.key)))) {
    return { ok: false, code: "counter_signature_missing" };
  }
  if (
    cs.some(
      (c) => !signatures.some((s) => coversCounter(s, c.key) && (isUnable(s) || isFresh(s, c.lastAt))),
    )
  ) {
    return { ok: false, code: "counter_signature_stale" };
  }
  if (!signatures.some((s) => s.role === "leader" && s.status === "signed")) {
    return { ok: false, code: "leader_signature_missing" };
  }
  return { ok: true };
}

/**
 * Предупреждение «наклейка пропадёт» (решение 2а, спек § 10): у строки обхода
 * вещь, которую база удалит вместе со строкой (заведена этим пересчётом, не
 * существовала раньше), уже с отметкой «наклеено». Остальным строкам — false.
 * `applied` — id вещей с `label_applied_at`.
 */
export function stickerWillBreak(
  line: Pick<LineLite, "source" | "item_id" | "item_existed">,
  applied: ReadonlySet<string>,
): boolean {
  if (line.source !== "added" || !line.item_id || line.item_existed) return false;
  return applied.has(line.item_id);
}

/**
 * Сколько строк запишет «Отметить остальное как не найденное» при выбранной области —
 * то же число, что вернёт `inventory_mark_rest_missing` (живые строки среза без единой отметки,
 * своей или строки «та же вещь»; `placeId` null — все места). Число показывает и подсказка рядом
 * с кнопкой, и подтверждение: каждая запись неизменна, править их потом только по одной
 * (17.11.2026: подсказка считала весь пересчёт, а кнопка писала выбранное место).
 * `rows` — живые строки; `entryCount` — отметки строки вместе со связанными «та же вещь».
 */
export function restMissingCount(
  rows: { source: LineLite["source"]; place_id: string | null; entryCount: number }[],
  placeId: string | null,
): number {
  return rows.filter(
    (r) => r.source === "snapshot" && r.entryCount === 0 && (placeId === null || r.place_id === placeId),
  ).length;
}
