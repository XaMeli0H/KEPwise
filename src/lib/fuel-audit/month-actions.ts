// src/lib/fuel-audit/month-actions.ts — чистые решения действий месяца и решения у находки
// (спек 2026-10-11, § 3.3, 3.6, 3.8). Без клиентов Supabase и Date.now(): действия
// (`src/lib/actions/fuel-month.ts`, `setFindingStatus`) только читают и пишут, а «можно ли» и
// «что положить в журнал» решается здесь и проверяется тестами.
import { addDays } from "./period";
import { noteRequirement } from "./note-required";
import { snapshotState, type MonthSummarySnapshot } from "./month-summary";
import {
  activeMarks, monthHalves, normalizeStatus,
  type FindingVerdict, type MonthCloseDetails, type MonthInput, type MonthKey, type MonthStatusKind, type MonthSummary,
} from "./month";

/** Причина человека в журнале месяца: объяснение в два-три предложения. */
export const REASON_MAX = 500;
/** Машин в одном «вне аудита»: экран с большим парком шлёт пачками не больше этой. */
export const EXCLUDE_MAX = 200;
/** Запас вокруг сегодняшней точки пробега — как `HALF_MARGIN_DAYS` в fuel-odometer.ts. */
const HALF_MARGIN_DAYS = 16;
/** Дальше этого назад от сегодня пересчёт после нового показания не идёт. */
const ODOMETER_LOOKBACK_DAYS = 92;

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Месяц глазами действия — часть `MonthView` (month-server.ts), нужная решению. */
export type ActionMonthView = { status: MonthStatusKind; summary: MonthSummary; input: MonthInput };

/** «2026-09» из ввода — или null: дата целиком, «2026-13» и не строка месяцем не считаются. */
export function parseMonthKey(value: unknown): MonthKey | null {
  return typeof value === "string" && MONTH_RE.test(value) ? value : null;
}

/** Колонка `month` журнала — первое число месяца. */
export function monthDate(month: MonthKey): string {
  return `${month}-01`;
}

/** Ключи двух половин месяца для пересчёта находок. */
export function monthHalfKeys(month: MonthKey): [string, string] {
  return [`${month}-H1`, `${month}-H2`];
}

/** Причина словами: обрезанная до `REASON_MAX`; пустая строка — причины нет. */
export function cleanReason(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, REASON_MAX) : "";
}

/**
 * В месяце есть что проверять: он не раньше начала аудита и уже закончился. Иначе у него нет
 * ни счётчика, ни закрытия — и пометки «вне аудита» или «расхождение принято» ничего не значат.
 */
export function monthWorkable(status: MonthStatusKind): boolean {
  return status !== "before_start" && status !== "running";
}

/** Последнее из closed/reopened — `closed`: месяц закрыт сейчас (в том числе «с хвостами»). */
export function monthClosedNow(view: Pick<ActionMonthView, "input">): boolean {
  return activeMarks(view.input.events).lastCloseOrReopen?.kind === "closed";
}

/**
 * Что делать с месяцем перед правкой: `ok` — править; `open_first` — отказ «сначала открой»;
 * `sync_reopen` — сначала дописать в журнал системное «открыт снова», потом править.
 *
 * Решает ВЫЧИСЛЕННЫЙ статус, а не один журнал:
 *   • закрыт и хвостов нет (статус `closed`) — закрытый месяц не правят (решение контролёра
 *     11.10): сначала человек открывает его сам, с причиной (`reopenMonth`);
 *   • в журнале последнее — `closed`, но хвосты есть (статус `reopened`, § 3.4, строка 3:
 *     запись «открыт снова» после пересчёта не удалась) — экран показывает месяц открытым, и
 *     отказ был бы тупиком. Журнал сначала делают правдивым: событие с причиной из того, что
 *     блокирует месяц УЖЕ СЕЙЧАС, до действия человека, — и только потом действие;
 *   • закрывали и открыли событием либо не закрывали вовсе — править.
 */
export function monthGate(view: Pick<ActionMonthView, "status" | "input">): "ok" | "open_first" | "sync_reopen" {
  if (!monthClosedNow(view)) return "ok";
  return view.status === "reopened" ? "sync_reopen" : "open_first";
}

/**
 * Пометки («вне аудита», «расхождение принято» и их отмены): в идущем месяце и до начала
 * аудита их нет вовсе (`not_closable`), дальше — как `monthGate`.
 */
export function markGate(view: Pick<ActionMonthView, "status" | "input">): "ok" | "open_first" | "sync_reopen" | "not_closable" {
  return monthWorkable(view.status) ? monthGate(view) : "not_closable";
}

/**
 * Пробег шага 3 этой машине. Действие пишет в журнал пробега служебным ключом, поэтому круг
 * машин узкий: только машины ЭТОГО месяца (с привязанными заправками в нём — список
 * загрузчика, тот же, что у «вне аудита»). Иначе человек с правом на топливо двигал бы пробег
 * и график ТО любой машины компании. Идущий месяц годится (показание пригодится его концу),
 * месяц до начала аудита — нет (`not_closable`); закрытый — как `monthGate`. Закрытый месяц
 * не выдаёт, есть ли в нём машина: «сначала открой» важнее, чем `not_found`.
 */
export function odometerGate(
  view: Pick<ActionMonthView, "status" | "input">,
  vehicleId: string,
): "ok" | "open_first" | "sync_reopen" | "not_closable" | "not_found" {
  if (view.status === "before_start") return "not_closable";
  const gate = monthGate(view);
  if (gate === "open_first") return gate;
  if (!view.input.vehicles.some((v) => v.id === vehicleId)) return "not_found";
  return gate;
}

/**
 * Привязка заправки к машине из находки («Указать машину», «Не та машина», «Отменить»). В
 * месяце до начала аудита её нет (`not_closable`): он открыт только на чтение. В идущем
 * месяце привязывать можно — заправки уже есть, а счётчика ещё нет. Закрытый — как
 * `monthGate`: закрытый месяц не правят (решение контролёра 11.10), и привязка — тоже правка:
 * в замороженном месяце она сменила бы машину без пересчёта находок.
 */
export function bindingGate(view: Pick<ActionMonthView, "status" | "input">): "ok" | "open_first" | "sync_reopen" | "not_closable" {
  return view.status === "before_start" ? "not_closable" : monthGate(view);
}

/**
 * Точечная правка заправки на её карточке: ручная привязка и аннулирование. Те же ворота
 * закрытого месяца, что у привязки из находки, — иначе правило «закрытый месяц не правят»
 * обходилось бы через карточку. Отличие одно: месяц ДО начала аудита здесь открыт (`ok`).
 * Он вне аудита, а карточка заправки — место, где чинят старые данные; экран месяца таких
 * кнопок там не показывает, поэтому привязке из находки сервер отказывает (`bindingGate`).
 */
export function fillGate(view: Pick<ActionMonthView, "status" | "input">): "ok" | "open_first" | "sync_reopen" {
  return view.status === "before_start" ? "ok" : monthGate(view);
}

/**
 * Месяц ручного итога счёта — или null, если период не ровно одна половина счёта (1–15 или
 * 16–конец месяца). Итог — данные шага 1 месяца, и в закрытом месяце его не правят, как и
 * пометки; ворота проверяют ИМЕННО тот месяц, чью половину действие запишет или удалит.
 * Форма шага 1 шлёт только точную половину, поэтому всё остальное (период через границу
 * месяца, произвольный отрезок, испорченные даты) — отказ: такой итог экран месяца всё равно
 * не учитывает, а проверить «все месяцы, которых он касается» было бы лазейкой мимо ворот.
 */
export function invoiceHalfMonth(periodFrom: string, periodTo: string): MonthKey | null {
  if (!ISO_DATE_RE.test(periodFrom) || !ISO_DATE_RE.test(periodTo)) return null;
  const month = parseMonthKey(periodFrom.slice(0, 7));
  if (!month) return null;
  return monthHalves(month).some((h) => h.from === periodFrom && h.to === periodTo) ? month : null;
}

/**
 * Прятать ли кнопки на карточке заправки. То же правило, что применит сервер (`fillGate`):
 * кнопок нет, только когда сервер ответил бы «сначала открой месяц». Месяц, закрытый по
 * журналу, но с хвостами, кнопки показывает — сервер сам допишет «открыт снова»; решать по
 * одному журналу значило бы тупик: карточка шлёт открывать месяц, а на экране месяца кнопки
 * «Открыть снова» нет. Месяц не прочитался (null) — кнопки остаются, отказ даст сервер.
 */
export function fillCardLocked(view: Pick<ActionMonthView, "status" | "input"> | null): boolean {
  return view !== null && fillGate(view) === "open_first";
}

/**
 * Почему месяц нельзя закрыть — или null. `already` — закрыт и хвостов нет: второе `closed`
 * подряд журналу не нужно (двойное нажатие, вторая вкладка).
 */
export function closeRefusal(view: ActionMonthView): "fuelMonthNotClosable" | "fuelMonthNotReady" | "already" | null {
  if (!monthWorkable(view.status)) return "fuelMonthNotClosable";
  if (view.status === "closed") return "already";
  if (view.summary.left > 0 || view.summary.waitingInvoice) return "fuelMonthNotReady";
  return null;
}

/**
 * Итог на момент закрытия (§ 3.3). Считать только у месяца, готового к закрытию (N = 0):
 * тогда каждая половина, которая не сходится или осталась без счёта, закрыта действующим
 * принятием — иначе шаг 1 не был бы нулём.
 */
export function closeDetails(view: ActionMonthView): MonthCloseDetails {
  const excluded = activeMarks(view.input.events).excludedVehicles;
  return {
    // Только машины этого месяца: пометка у машины, заправки которой потом перепривязали,
    // в итог не идёт.
    excluded: view.input.vehicles.filter((v) => excluded.has(v.id)).length,
    no_consumption: view.summary.noConsumption,
    accepted_halves: view.input.reconcile ? view.input.halves.filter((h) => !h.hasInvoice || !h.matches).length : 0,
  };
}

/**
 * Ответ закрытия и сбора итога. `summary` — лёг ли снимок итога в событие; `mail` — судьба
 * письма владельцам: `sent` — ушло хоть одно, `skipped` — слать некому (или демо), `failed` —
 * не ушло ни одно или почта не ответила вовремя. Без снимка письма нет, и поля нет.
 */
export type CloseResult = {
  ok: boolean; error?: string; summary?: "saved" | "missing"; mail?: "sent" | "skipped" | "failed";
  /** Месяц уже закрыт (или итог уже собран), а человек ввёл примечание: оно НЕ записано. */
  noteDropped?: boolean;
};

/**
 * Пропало ли примечание: событие не записано («уже так»), а непустой текст (после `cleanReason`)
 * был. Решает действие без базы; пустое примечание терять нечего.
 */
export function noteWasDropped(wrote: boolean, note: unknown): boolean {
  return !wrote && cleanReason(note) !== "";
}

/**
 * Что кладём в `details` события `closed`: итог закрытия, замороженный итог месяца (если он
 * собрался) и признак «собрано позже» — так событие отличают от настоящего закрытия.
 * Без снимка ключа `summary` нет вовсе: парсер снимка читает его отсутствие как «итога нет».
 */
export function closeEventDetails(
  view: ActionMonthView, summary: MonthSummarySnapshot | null, collected: boolean,
): Record<string, unknown> {
  return { ...closeDetails(view), ...(summary ? { summary } : {}), ...(collected ? { collected: true } : {}) };
}

/**
 * Можно ли собрать итог: месяц должен быть закрыт и без хвостов (статус `closed`, не
 * `reopened`). Последнее закрытие уже со снимком — второй не нужен (`already`).
 */
export function collectRefusal(view: ActionMonthView): "fuelSummaryNotClosed" | "already" | null {
  if (view.status !== "closed") return "fuelSummaryNotClosed";
  return snapshotState(view.input.events).state === "snapshot" ? "already" : null;
}

/**
 * Снимок расхождения для «принять расхождение» / «счёта не будет» — или null, если принимать
 * нечего: фирма счета не сверяет либо половина сходится. Ключи читает `monthSummary`:
 * принятие действует, пока расхождение то же.
 */
export function halfSnapshot(view: Pick<ActionMonthView, "input">, half: 1 | 2): { net_diff: number } | { no_invoice: true } | null {
  if (!view.input.reconcile) return null;
  const h = view.input.halves[half - 1];
  if (!h.hasInvoice) return { no_invoice: true };
  if (h.matches || h.netDiff == null) return null;
  return { net_diff: h.netDiff };
}

/**
 * У половины уже лежит действующее принятие с ТЕМ ЖЕ снимком — второе событие не нужно
 * (двойное нажатие, вторая вкладка). Сравнение — как в `monthSummary`: «счёта не будет» с
 * «счёта не будет», нетто с нетто в целых центах.
 */
export function sameAcceptance(
  view: Pick<ActionMonthView, "input">,
  half: 1 | 2,
  snapshot: { net_diff: number } | { no_invoice: true },
): boolean {
  const details = activeMarks(view.input.events).acceptedHalves.get(half)?.details;
  if (!details) return false;
  if ("no_invoice" in snapshot) return details.no_invoice === true;
  if (details.no_invoice === true) return false;
  const was = details.net_diff;
  return typeof was === "number" && Math.round(was * 100) === Math.round(snapshot.net_diff * 100);
}

const VERDICTS: readonly FindingVerdict[] = ["open", "ok", "wrong_vehicle", "violation"];

/** Решение, которое действие ПИШЕТ. Старые `checked` и `explained` только читаются (§ 3.6). */
export function isVerdict(value: unknown): value is FindingVerdict {
  return typeof value === "string" && (VERDICTS as readonly string[]).includes(value);
}

/**
 * Почему решение нельзя вынести — или null (§ 3.6):
 *   • «не та машина» — только у находки по заправке;
 *   • у жёсткой находки решение без комментария не принимается — и у четырёх заметных: «две
 *     заправки подряд», «в нерабочий день», «в праздник» (13.11.2026) и перепробег K
 *     (10.12.2026) — `noteRequirement`.
 *     Возврат в «открыто» комментария не требует: вернуть неверное решение должно быть
 *     можно всегда.
 */
export function verdictRefusal(p: {
  status: FindingVerdict; severity: string; rule: string; subjectKind: string; note: string;
}): "findingVerdictNotAllowed" | "findingNoteRequired" | null {
  if (p.status === "open") return null;
  if (p.status === "wrong_vehicle" && p.subjectKind !== "transaction") return "findingVerdictNotAllowed";
  if (noteRequirement(p) !== null && !p.note.trim()) return "findingNoteRequired";
  return null;
}

/** Решение возвращают: было любое (в том числе старое `checked` / `explained`), стало «открыто». */
export function isVerdictReturn(before: Parameters<typeof normalizeStatus>[0], next: FindingVerdict): boolean {
  return next === "open" && normalizeStatus(before) !== "open";
}

/**
 * Открывает ли возврат решения закрытый месяц: только если находка входит в «осталось N» —
 * жёсткая или мягкая и не ушедшая (`resolved_gone`). Возврат решения у подсказки (`info`) или
 * у находки, которой для правил уже нет, счётчик не меняет — и месяц не трогает.
 */
export function verdictReturnReopens(f: { severity: string; resolvedGone: boolean }): boolean {
  return !f.resolvedGone && (f.severity === "hard" || f.severity === "soft");
}

/**
 * Отрезок дат, половины которого пересчитать после показания, внесённого сегодня. Новая точка
 * закрывает интервал от ПРОШЛОГО показания до сегодня — расход (правила P и N) меняется во
 * всех половинах этого интервала, а не только вокруг сегодня: человек, закрывающий сентябрь
 * 12 октября, вносит пробег сегодня, а прошлый обход был в августе. Назад — не дальше
 * `ODOMETER_LOOKBACK_DAYS`; без прошлого показания — запас вокруг сегодня.
 */
export function odometerRecomputeRange(today: string, previousDay: string | null): { from: string; to: string } {
  const near = addDays(today, -HALF_MARGIN_DAYS);
  const far = addDays(today, -ODOMETER_LOOKBACK_DAYS);
  const prev = previousDay && ISO_DATE_RE.test(previousDay) ? previousDay : null;
  const from = prev === null || prev > near ? near : prev < far ? far : prev;
  return { from, to: addDays(today, HALF_MARGIN_DAYS) };
}

/**
 * Отрезки дат, половины которых пересчитать после АННУЛИРОВАНИЯ показания. Исчезнувшая точка
 * меняет интервал и ДО себя, и ПОСЛЕ (соседние точки теперь смыкаются через неё), поэтому
 * первый отрезок — запас вокруг дня самой точки, без потолка давности: показание могли
 * внести и полгода назад. Второй — от точки до сегодня, как после нового показания
 * (`odometerRecomputeRange`, с потолком давности): расход считался от неё вперёд.
 */
export function odometerVoidRanges(today: string, entryDay: string): { from: string; to: string }[] {
  const forward = odometerRecomputeRange(today, entryDay);
  if (!ISO_DATE_RE.test(entryDay)) return [forward];
  return [{ from: addDays(entryDay, -HALF_MARGIN_DAYS), to: addDays(entryDay, HALF_MARGIN_DAYS) }, forward];
}
