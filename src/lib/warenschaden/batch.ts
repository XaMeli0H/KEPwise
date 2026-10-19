// Пачка бумаг «Из файлов» (спек «Приход бумаги», п. 2): ответы маршрута распознавания по
// каждому файлу → группы по посылке → карточки-предложения → вход действий. Чистая логика
// без I/O — и для экрана, и для тестов. Файлы в бакет уходят только при подтверждении
// (п. 9): здесь у файла лишь id, путь в бакете приходит картой `paths` (id → путь).
import type { WarenschadenInput } from "@/lib/actions/warenschaden";
import { parcelBase } from "@/lib/complaints/task-keys";
import { photoErrorKey } from "@/lib/complaints/batch";
import type { UhbExtraction } from "./parse-uhb";
import type {
  WarenschadenDriverSource,
  WarenschadenFileKind,
  WarenschadenKind,
  WarenschadenStatus,
} from "@/types/database";

/** Ответ `POST /api/warenschaden/document` по одному файлу. */
export type FileRead = {
  id: string;
  fileName: string;
  kind: WarenschadenFileKind | "unknown";
  parcelNumber?: string;
  extraction?: UhbExtraction;
  source: "text" | "ai" | "none";
  error?: string;
};

export type FileGroup = { parcelBase: string | null; uhb?: FileRead; others: FileRead[] };

export type BatchCardData = {
  parcelNumber: string;
  receivedOn: string;
  kind: WarenschadenKind;
  amountEur: number | null;
  amountMismatch: boolean;
  clientClaimNo: string;
  letterDate: string;
  aplDate: string;
  weightKg: number | null;
  deliveryAddress: string;
  invoiceNote: string;
  addressee: string;
  creditorNo: string;
  depotCode: string;
  clientTourNo: string;
  driverId: string;
  driverSource: WarenschadenDriverSource | null;
  files: { id: string; kind: WarenschadenFileKind }[];
};

const baseOf = (n: string | undefined) => {
  const v = (n ?? "").replace(/\s/g, "");
  return v ? parcelBase(v) : null;
};

/**
 * Группы по `parcel_base` в порядке первого файла. Файл без номера получает номер из
 * ссылки «Бумага пришла» (`fallbackParcel`), иначе — своя группа: соседние безымянные
 * файлы не обязаны быть одной посылкой. UHB группы — первый файл вида `uhb`; нет такого —
 * нераспознанный файл (скан без ИИ может оказаться UHB: человек дозаполнит карточку сам).
 */
export function groupByParcel(files: readonly FileRead[], fallbackParcel?: string): FileGroup[] {
  const fallback = baseOf(fallbackParcel);
  const groups: { parcelBase: string | null; files: FileRead[] }[] = [];
  for (const f of files) {
    // Битый файл — отказ пачки, не карточка и не «прочее» в чужой группе (экран отсекает его
    // раньше; здесь — вторая линия, чтобы пустая карточка не родилась из него).
    if (f.error === "unreadable") continue;
    const base = baseOf(f.parcelNumber) ?? fallback;
    const g = base ? groups.find((x) => x.parcelBase === base) : undefined;
    if (g) g.files.push(f);
    else groups.push({ parcelBase: base, files: [f] });
  }
  return groups.map(({ parcelBase: base, files: list }) => {
    const uhb = list.find((f) => f.kind === "uhb") ?? list.find((f) => f.source === "none");
    return { parcelBase: base, uhb, others: list.filter((f) => f !== uhb) };
  });
}

const fileKindOf = (k: FileRead["kind"]): WarenschadenFileKind => (k === "unknown" ? "other" : k);

/** Карточка группы с UHB; без UHB — null (группе предлагается «Приложить к существующему»). */
export function cardFromGroup(group: FileGroup, today: string): BatchCardData | null {
  const u = group.uhb;
  if (!u) return null;
  const e = u.extraction;
  return {
    parcelNumber:
      e?.parcelNumber ?? u.parcelNumber ?? group.others.find((f) => f.parcelNumber)?.parcelNumber ?? group.parcelBase ?? "",
    receivedOn: today,
    kind: e?.kind ?? "lost",
    amountEur: e?.amountEur ?? null,
    amountMismatch: e?.amountMismatch ?? false,
    clientClaimNo: e?.clientClaimNo ?? "",
    letterDate: e?.letterDate ?? "",
    aplDate: e?.aplDate ?? "",
    weightKg: e?.weightKg ?? null,
    deliveryAddress: e?.deliveryAddress ?? "",
    invoiceNote: e?.invoiceNote ?? "",
    addressee: e?.addressee ?? "",
    creditorNo: e?.creditorNo ?? "",
    depotCode: e?.depotCode ?? "",
    clientTourNo: "",
    driverId: "",
    driverSource: null,
    files: [{ id: u.id, kind: "uhb" }, ...group.others.map((f) => ({ id: f.id, kind: fileKindOf(f.kind) }))],
  };
}

const badNumber = (n: number | null) => n !== null && (!Number.isFinite(n) || n < 0);

/** Невалидные поля ([] — можно подтверждать). Пустая сумма — предупреждение, не блок. */
export function validateBatchCard(c: BatchCardData): (keyof BatchCardData)[] {
  const bad: (keyof BatchCardData)[] = [];
  if (!c.parcelNumber.trim()) bad.push("parcelNumber");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(c.receivedOn)) bad.push("receivedOn");
  if (badNumber(c.amountEur)) bad.push("amountEur");
  if (badNumber(c.weightKg)) bad.push("weightKg");
  return bad;
}

/** Загруженные файлы карточки парами «путь + тип»; незагруженные пропускаются. */
export function sourceFilesOf(
  files: BatchCardData["files"],
  paths: Readonly<Record<string, string>>,
): { path: string; kind: WarenschadenFileKind }[] {
  return files.flatMap((f) => (paths[f.id] ? [{ path: paths[f.id], kind: f.kind }] : []));
}

const orNull = (s: string) => (s.trim() ? s.trim() : null);

/** Карточка → вход `addWarenschaden`. */
export function buildWarenschadenInput(c: BatchCardData, paths: Readonly<Record<string, string>>): WarenschadenInput {
  const files = sourceFilesOf(c.files, paths);
  const driverId = c.driverId.trim();
  return {
    parcelNumber: c.parcelNumber.replace(/\s/g, ""),
    receivedOn: c.receivedOn,
    kind: c.kind,
    amountEur: c.amountEur,
    amountMismatch: c.amountMismatch,
    clientClaimNo: c.clientClaimNo.trim(),
    letterDate: orNull(c.letterDate),
    aplDate: orNull(c.aplDate),
    weightKg: c.weightKg,
    deliveryAddress: c.deliveryAddress.trim(),
    invoiceNote: c.invoiceNote.trim(),
    addressee: c.addressee.trim(),
    creditorNo: c.creditorNo.trim(),
    depotCode: c.depotCode.trim(),
    clientTourNo: c.clientTourNo.trim(),
    driverId: driverId || null,
    driverSource: driverId ? c.driverSource : null,
    sourceFilePaths: files.map((f) => f.path),
    sourceFileKinds: Object.fromEntries(files.map((f) => [f.path, f.kind])),
  };
}

export type ExistingClaim = { id: string; status: WarenschadenStatus };

// Чем живее требование, тем вероятнее, что бумага — к нему.
const RANK: Record<WarenschadenStatus, number> = {
  open: 0,
  expected: 1,
  no_consequence: 2,
  lost: 3,
  found: 4,
  rejected: 5,
};

/** Требования организации по `parcel_base` — для групп без UHB («Приложить к существующему»). */
export function existingByParcel(
  claims: readonly { id: string; parcel_base: string; status: WarenschadenStatus }[],
  /** Доп. посылки требований: бумага по второй посылке тоже находит своё требование. */
  extraParcels: readonly { claim_id: string; parcel_base: string }[] = [],
): Record<string, ExistingClaim> {
  const out: Record<string, ExistingClaim> = {};
  const put = (base: string, id: string, status: WarenschadenStatus) => {
    const cur = out[base];
    if (!cur || RANK[status] < RANK[cur.status]) out[base] = { id, status };
  };
  const statusById = new Map(claims.map((c) => [c.id, c.status]));
  for (const c of claims) put(c.parcel_base, c.id, c.status);
  for (const p of extraParcels) {
    const status = statusById.get(p.claim_id);
    if (status) put(p.parcel_base, p.claim_id, status);
  }
  return out;
}

/**
 * Код отказа маршрута → ключ текста. Отказы ИИ различаются словами (п. 9): нет права у
 * человека / ИИ выключен у фирмы / ключ не настроен / лимит — те же ключи, что у пачки жалоб.
 */
export function fileErrorKey(code: unknown): string | null {
  switch (code) {
    case undefined:
    case null:
    case "":
      return null;
    case "ai_none_user":
      return "aiNoAccess";
    // Согласие человека на ИИ (272) не дано — карточка показывает причину и «Zustimmen».
    case "ai_consent_required":
      return "aiConsentRequired";
    case "unreadable":
      return "uhbErrUnreadable";
    case "ai_unavailable":
      return "uhbScanNeedsAi";
    case "bad_file":
      return "uhbErrBadFile";
    default:
      return photoErrorKey(code);
  }
}

/** Откуда поля карточки: текстовый слой PDF, ИИ или ничего. */
export function readSourceKey(source: FileRead["source"]): string {
  return source === "text" ? "uhbBatchReadText" : source === "ai" ? "uhbBatchReadAi" : "uhbNotRecognized";
}

// ─── Карточки экрана ─────────────────────────────────────────────────────────

export type CardStatus = "ready" | "saving" | "saved";

/** Карточка группы с UHB: предложение завести (или дополнить) требование. */
export type BatchClaimCard = {
  key: string;
  type: "claim";
  data: BatchCardData;
  /** Ответы маршрута по файлам карточки (UHB первым) — имена, источник, отказ. */
  reads: FileRead[];
  status: CardStatus;
  error?: string;
  /** Schaden-Nr. уже заведён (Mahnung, п. 12) — предлагаем приложить файлы к нему. */
  existsId?: string;
  savedId?: string;
  driverManual: boolean;
  driverName?: string;
  /** Тур подставлен из жалобы связи (сбрасывается, если связь пропала). */
  tourFromComplaint: boolean;
  link: LinkLike | null;
  linkFor: string | null;
};

/** Группа без UHB: приложить к требованию по посылке, если оно есть. */
export type BatchAttachCard = {
  key: string;
  type: "attach";
  parcelBase: string | null;
  reads: FileRead[];
  kinds: Record<string, WarenschadenFileKind>;
  existing: ExistingClaim | null;
  status: CardStatus;
  error?: string;
};

export type BatchCard = BatchClaimCard | BatchAttachCard;

/** Что карточке нужно от автопроверки (подмножество `WarenschadenLinkPreview`). */
export type LinkLike = {
  tone: string;
  closeComplaintAsLost: boolean;
  complaint: { driver_id: string | null; driverName: string; client_tour_no: string; delivered_at: string | null } | null;
};

export const linkKeyOf = (d: BatchCardData) => `${d.parcelNumber.replace(/\s/g, "")}|${d.kind}`;

/** Карточка ничего не распознала (скан без ИИ, сбой) — подтверждается только по одной (п. 9). */
export function isUnread(c: BatchCard): boolean {
  return c.type === "claim" && c.reads[0]?.source === "none";
}

/** Карточку нельзя подтвердить: ошибки полей, проверка ещё идёт, другое депо или дубль. */
export function claimBlocked(c: BatchClaimCard): boolean {
  return (
    validateBatchCard(c.data).length > 0 ||
    c.linkFor !== linkKeyOf(c.data) ||
    c.link?.tone === "other_depot" ||
    Boolean(c.existsId)
  );
}

/** Карточки для «Подтвердить все»: готовые, без блоков; нераспознанные — только по одной. */
export function confirmAllTargets(cards: readonly BatchCard[]): BatchCard[] {
  return cards.filter((c) => {
    if (c.status !== "ready" || isUnread(c)) return false;
    return c.type === "claim" ? !claimBlocked(c) : Boolean(c.existing);
  });
}

/**
 * Ответ автопроверки → карточка. Нашлась жалоба — водитель и тур из неё (ручной выбор не
 * перебивается); жалобы больше нет (номер поправили) — подставленное из прежней жалобы снимается.
 */
export function applyLink(c: BatchClaimCard, link: LinkLike | null, linkFor: string): BatchClaimCard {
  const data = { ...c.data };
  let { driverName, tourFromComplaint } = c;
  const from = link?.complaint ?? null;
  if (from) {
    // Тур, подставленный из прежней жалобы, — заменяется туром новой (или пустеет): иначе
    // после правки номера посылки карточка несла бы тур чужой жалобы.
    if (tourFromComplaint) {
      data.clientTourNo = from.client_tour_no ?? "";
      tourFromComplaint = Boolean(from.client_tour_no);
    } else if (!data.clientTourNo.trim() && from.client_tour_no) {
      data.clientTourNo = from.client_tour_no;
      tourFromComplaint = true;
    }
    if (!c.driverManual && from.driver_id) {
      data.driverId = from.driver_id;
      data.driverSource = "complaint";
      driverName = from.driverName;
    } else if (!c.driverManual && data.driverSource === "complaint") {
      // Новая жалоба без водителя: водитель прежней жалобы к этой бумаге не относится.
      data.driverId = "";
      data.driverSource = null;
      driverName = undefined;
    }
  } else {
    if (!c.driverManual && data.driverSource === "complaint") {
      data.driverId = "";
      data.driverSource = null;
      driverName = undefined;
    }
    if (tourFromComplaint) {
      data.clientTourNo = "";
      tourFromComplaint = false;
    }
  }
  return { ...c, data, link, linkFor, driverName, tourFromComplaint };
}

/**
 * Правка полей карточки. Смена Schaden-Nr. снимает «уже есть» — дубль проверится заново при
 * сохранении (п. 12); правка тура руками — тур больше не «из жалобы».
 */
export function editCard(c: BatchClaimCard, p: Partial<BatchCardData>, manualDriver = false): BatchClaimCard {
  const next: BatchClaimCard = { ...c, data: { ...c.data, ...p } };
  if (p.clientClaimNo !== undefined && p.clientClaimNo !== c.data.clientClaimNo) {
    next.existsId = undefined;
    next.error = undefined;
  }
  if (p.clientTourNo !== undefined) next.tourFromComplaint = false;
  if (manualDriver) {
    next.driverManual = true;
    next.driverName = undefined;
  }
  return next;
}

/**
 * Новые группы → карточки. Группа без UHB той же посылки, что неподтверждённая карточка
 * требования (бумаги дослали вторым выбором), докладывается в неё, а не висит отдельно.
 */
export function placeGroups(
  cards: readonly BatchCard[],
  groups: readonly FileGroup[],
  ctx: { today: string; existing: Readonly<Record<string, ExistingClaim>>; newKey: () => string },
): BatchCard[] {
  const out = [...cards];
  for (const g of groups) {
    const data = cardFromGroup(g, ctx.today);
    if (data) {
      out.push({
        key: ctx.newKey(),
        type: "claim",
        data,
        reads: [g.uhb!, ...g.others],
        status: "ready",
        driverManual: false,
        tourFromComplaint: false,
        link: null,
        linkFor: null,
      });
      continue;
    }
    const i = g.parcelBase
      ? out.findIndex(
          (c) => c.type === "claim" && c.status === "ready" && baseOf(c.data.parcelNumber) === g.parcelBase,
        )
      : -1;
    if (i >= 0) {
      const c = out[i] as BatchClaimCard;
      out[i] = {
        ...c,
        reads: [...c.reads, ...g.others],
        data: { ...c.data, files: [...c.data.files, ...g.others.map((f) => ({ id: f.id, kind: fileKindOf(f.kind) }))] },
      };
      continue;
    }
    out.push({
      key: ctx.newKey(),
      type: "attach",
      parcelBase: g.parcelBase,
      reads: g.others,
      kinds: Object.fromEntries(g.others.map((f) => [f.id, fileKindOf(f.kind)])),
      existing: g.parcelBase ? (ctx.existing[g.parcelBase] ?? null) : null,
      status: "ready",
    });
  }
  return out;
}

/**
 * Одна загрузка на файл: второй вызов во время первой получает тот же незавершённый Promise
 * («Подтвердить» и «Подтвердить все» разом не грузят файл дважды); отказ забывается — повтор
 * попробует снова.
 */
export function onceById<T>(cache: Map<string, Promise<T>>, id: string, run: () => Promise<T>): Promise<T> {
  const cur = cache.get(id);
  if (cur) return cur;
  const p = run();
  cache.set(id, p);
  p.catch(() => {
    if (cache.get(id) === p) cache.delete(id);
  });
  return p;
}
