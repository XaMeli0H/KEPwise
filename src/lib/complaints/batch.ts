import type { ComplaintKind, ClientFlags } from "@/types/database";
import type { ComplaintInput } from "@/lib/actions/complaints";
import type { ComplaintExtraction } from "@/lib/assistant/complaint-photo";
import { parcelBase, taskKey } from "@/lib/complaints/task-keys";
import { suggestKind } from "@/lib/complaints/reason-map";

/** Всё распознанное, что на карточке не редактируется, но уходит в запись как есть. */
export type BatchExtra = Omit<
  Partial<ComplaintInput>,
  | "parcelNumber"
  | "occurredOn"
  | "kind"
  | "description"
  | "value"
  | "driverId"
  | "comment"
  | "sourcePhotoPaths"
  | "clientTourNo"
>;

export type BatchCardData = {
  parcelNumber: string;
  occurredOn: string;
  kind: ComplaintKind;
  description: string;
  value: number;
  driverId: string | null;
  /** Tour-Nr с бумаги (`clientTourNo` записи). */
  tourNumber: string;
  comment: string;
  extra: BatchExtra;
};

export const BATCH_KINDS: ComplaintKind[] = [
  "information",
  "not_received",
  "wrong_delivery",
  "ase_place",
  "parcelshop",
  "not_delivered",
  "redirect_ignored",
  "pickup",
  "damage",
  "other",
];

/** Список невалидных полей ([] — карточку можно вносить). */
export function validateCard(c: BatchCardData): (keyof BatchCardData)[] {
  const bad: (keyof BatchCardData)[] = [];
  // Без номера посылки жалобу не записать (addComplaint: parcel_required) — человек вписывает его сам.
  if (!c.parcelNumber.trim()) bad.push("parcelNumber");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(c.occurredOn)) bad.push("occurredOn");
  if (!BATCH_KINDS.includes(c.kind)) bad.push("kind");
  if (!c.description.trim()) bad.push("description");
  if (!Number.isFinite(c.value) || c.value < 0) bad.push("value");
  return bad;
}

/**
 * Распознанное с бумаги → вход `addComplaint`. Тип: таблица причин Auftraggeber (ТЗ 5.3) главнее
 * догадки модели; неизвестное — `other`, человек подтверждает на карточке.
 */
export function toComplaintInput(e: ComplaintExtraction, today: string): Partial<ComplaintInput> {
  const out: Partial<ComplaintInput> = {
    parcelNumber: e.parcelNumber ?? "",
    occurredOn: e.occurredOn ?? today,
    kind: suggestKind(e.carrierCategory ?? "", e.carrierReason ?? "") ?? e.kindSuggestion ?? "other",
    description: e.description ?? e.carrierReason ?? "—",
    value: e.value ?? 0,
    comment: "",
  };
  const set = <K extends keyof ComplaintInput>(k: K, v: ComplaintInput[K] | undefined) => {
    if (v !== undefined) out[k] = v;
  };
  set("clientTaskNo", e.clientTaskNo);
  set("clientTaskStatus", e.clientTaskStatus);
  set("carrierCategory", e.carrierCategory);
  set("carrierReason", e.carrierReason);
  set("documentDueAt", e.dueAt);
  set("clientTourNo", e.tourNumber);
  set("clientVehicleNo", e.clientVehicleNo);
  set("clientDriverName", e.driver);
  set("clientFlags", e.clientFlags);
  set("infoRaw", e.infoRaw);
  set("handwrittenNote", e.handwrittenNote);
  set("taskEvents", e.taskEvents);
  set("parcelEvents", e.parcelEvents);
  set("deliveredAt", e.deliveredAt);
  set("deliveredInfo", e.deliveredInfo);
  set("deliveryAddress", e.deliveryAddress);
  return out;
}

/** Карточка пакета из распознавания: редактируемое — наверху, остальное — в `extra`. */
export function cardFromExtraction(e: ComplaintExtraction, today: string): BatchCardData {
  const {
    parcelNumber,
    occurredOn,
    kind,
    description,
    value,
    comment,
    clientTourNo,
    ...extra
  } = toComplaintInput(e, today);
  return {
    parcelNumber: parcelNumber ?? "",
    occurredOn: occurredOn ?? today,
    kind: kind ?? "other",
    description: description ?? "—",
    value: value ?? 0,
    driverId: null,
    tourNumber: clientTourNo ?? "",
    comment: comment ?? "",
    extra,
  };
}

/** Карточка → вход `addComplaint` (без потерь: всё распознанное едет в запись). */
export function buildComplaintInput(c: BatchCardData, sourcePhotoPaths: string[]): ComplaintInput {
  return {
    ...c.extra,
    parcelNumber: c.parcelNumber,
    occurredOn: c.occurredOn,
    kind: c.kind,
    description: c.description,
    value: c.value,
    driverId: c.driverId,
    comment: c.comment,
    clientTourNo: c.tourNumber || undefined,
    sourcePhotoPaths,
  };
}

/**
 * Один и тот же номер посылки на двух бумагах: Auftraggeber печатает Referenz-Nr то с
 * хвостовой контрольной цифрой («43015589868 6»), то без («43015589868»).
 * Сравниваем только цифры; допускаем расхождение на одну хвостовую цифру,
 * если общая часть достаточно длинная, чтобы не склеить случайные номера.
 */
export function sameParcel(a: string, b: string): boolean {
  const da = a.replace(/\D/g, "");
  const db = b.replace(/\D/g, "");
  if (!da || !db) return false;
  if (da === db) return true;
  const [short, long] = da.length <= db.length ? [da, db] : [db, da];
  return short.length >= 8 && long.length - short.length === 1 && long.startsWith(short);
}

/**
 * Найти среди готовых карточек «партнёра» — вторую бумагу той же жалобы
 * (Auftraggeber печатает Task Report + Paketdaten с одним Referenz-Nr): совпадает
 * номер посылки (с точностью до контрольной цифры), а вес (Gewicht [kg])
 * либо совпадает, либо неизвестен у одной из бумаг. Разный вес = разные
 * посылки, не склеиваем.
 */
export function findSameComplaint<T extends { parcelNumber: string; weightKg?: number }>(
  cards: T[],
  next: { parcelNumber: string; weightKg?: number },
): T | undefined {
  if (!next.parcelNumber.trim()) return undefined;
  return cards.find((c) => {
    if (!sameParcel(c.parcelNumber, next.parcelNumber)) return false;
    if (c.weightKg != null && next.weightKg != null && Math.abs(c.weightKg - next.weightKg) > 0.01) {
      return false;
    }
    return true;
  });
}

type Extraction = { data: BatchCardData; missing: string[] };

const isEmpty = (v: unknown) =>
  v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

/** Поля extra двух бумаг: непустое от первой, иначе от второй; флаги складываются. */
function mergeExtra(a: BatchExtra, b: BatchExtra): BatchExtra {
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const av = (a as Record<string, unknown>)[k];
    const bv = (b as Record<string, unknown>)[k];
    out[k] = !isEmpty(av) ? av : bv;
  }
  const flags: ClientFlags = { ...b.clientFlags, ...a.clientFlags };
  if (Object.keys(flags).length) out.clientFlags = flags;
  return out as BatchExtra;
}

/**
 * Слить данные двух бумаг одной жалобы: недостающее у одной берём у другой.
 * Дата — предпочитаем реально прочитанную (не подставленное «сегодня»),
 * тип — конкретный побеждает other, сумма — максимум, описания складываются.
 */
export function mergeExtractions(a: Extraction, b: Extraction): Extraction {
  const am = new Set(a.missing);
  const bm = new Set(b.missing);
  const occurredOn = !am.has("occurredOn")
    ? a.data.occurredOn
    : !bm.has("occurredOn")
      ? b.data.occurredOn
      : a.data.occurredOn;
  const kind = a.data.kind !== "other" ? a.data.kind : b.data.kind;
  const descParts = [a.data.description, b.data.description]
    .map((d) => d.trim())
    .filter((d) => d && d !== "—");
  const description = [...new Set(descParts)].join(" · ") || a.data.description;
  const commentParts = [a.data.comment, b.data.comment].map((c) => c.trim()).filter(Boolean);
  return {
    data: {
      parcelNumber: a.data.parcelNumber || b.data.parcelNumber,
      occurredOn,
      kind,
      description,
      value: Math.max(a.data.value, b.data.value),
      driverId: a.data.driverId ?? b.data.driverId,
      tourNumber: a.data.tourNumber || b.data.tourNumber,
      comment: [...new Set(commentParts)].join(" · "),
      extra: mergeExtra(a.data.extra, b.data.extra),
    },
    missing: [...am].filter((k) => bm.has(k)),
  };
}

export type BatchDuplicateKind = "task" | "parcel";

/**
 * Что не даёт записать карточку: только та же задача Auftraggeber. Та же посылка с той же причиной —
 * предупреждение, записывать можно (спек «Дубли»).
 */
export function duplicateBlocksSave(kind: BatchDuplicateKind | undefined): boolean {
  return kind === "task";
}

/**
 * Дубли внутри пачки и против базы. Сначала по номеру задачи (`taskKey`, как в базе: любые
 * пробелы и регистр) — такая запись не создаётся; затем по основе посылки (`parcelBase`) И
 * той же причине перевозчика — предупреждение (спек: посылка + причина). Пустые номера
 * дублями не считаются. `existing` — ключи, которые база уже знает (`tasks` — taskKey,
 * `parcels` — parcelBase жалоб с той же причиной: её сверяет findComplaintDuplicates).
 */
export function batchDuplicates(
  cards: { id: string; clientTaskNo?: string; parcelNumber: string; carrierReason?: string }[],
  existing: { tasks: Set<string>; parcels: Set<string> },
): Map<string, BatchDuplicateKind> {
  const out = new Map<string, BatchDuplicateKind>();
  const count = (keys: (string | null)[]) => {
    const m = new Map<string, number>();
    for (const k of keys) if (k) m.set(k, (m.get(k) ?? 0) + 1);
    return m;
  };
  const taskOf = (c: { clientTaskNo?: string }) => (c.clientTaskNo ? taskKey(c.clientTaskNo) || null : null);
  const baseOf = (c: { parcelNumber: string }) => parcelBase(c.parcelNumber) || null;
  const parcelReasonOf = (c: { parcelNumber: string; carrierReason?: string }) => {
    const b = baseOf(c);
    return b ? `${b}|${(c.carrierReason ?? "").trim().toLowerCase()}` : null;
  };
  const tasks = count(cards.map(taskOf));
  const parcels = count(cards.map(parcelReasonOf));
  for (const c of cards) {
    const t = taskOf(c);
    if (t && ((tasks.get(t) ?? 0) > 1 || existing.tasks.has(t))) {
      out.set(c.id, "task");
      continue;
    }
    const pr = parcelReasonOf(c);
    const b = baseOf(c);
    if (pr && ((parcels.get(pr) ?? 0) > 1 || (b && existing.parcels.has(b)))) out.set(c.id, "parcel");
  }
  return out;
}

/**
 * Код отказа маршрута распознавания → ключ текста. «ИИ выключен для тебя» и
 * «ключ ИИ не настроен» — не «Не распозналось»: повтор тут не поможет, и
 * человек должен знать, к кому идти.
 */
export function photoErrorKey(code: unknown): string {
  switch (code) {
    case "ai_limit_reached":
      return "aiLimitReached";
    case "provider_limit":
      return "aiProviderLimit";
    case "ai_disabled":
      return "aiDisabledByOrg";
    case "forbidden":
      return "aiNoAccess";
    // «Все локации»: распознаёт и заводит жалобы только одна локация (C8, 08.10).
    case "allLocPickToEdit":
      return "allLocPickToEdit";
    // Номер посылки не прочитался: обычно карточка строится из остального (см. photo-batch),
    // сюда — только если распознанного нет вовсе.
    case "parcel_not_read":
      return "cbatchNoParcel";
    case "not_configured":
    case "usage_unavailable":
      return "aiUnavailable";
    default:
      return "cbatchFail";
  }
}
