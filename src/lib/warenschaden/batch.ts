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
  glsClaimNo: string;
  letterDate: string;
  aplDate: string;
  weightKg: number | null;
  deliveryAddress: string;
  invoiceNote: string;
  addressee: string;
  creditorNo: string;
  depotCode: string;
  glsTourNo: string;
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
    glsClaimNo: e?.glsClaimNo ?? "",
    letterDate: e?.letterDate ?? "",
    aplDate: e?.aplDate ?? "",
    weightKg: e?.weightKg ?? null,
    deliveryAddress: e?.deliveryAddress ?? "",
    invoiceNote: e?.invoiceNote ?? "",
    addressee: e?.addressee ?? "",
    creditorNo: e?.creditorNo ?? "",
    depotCode: e?.depotCode ?? "",
    glsTourNo: "",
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
    glsClaimNo: c.glsClaimNo.trim(),
    letterDate: orNull(c.letterDate),
    aplDate: orNull(c.aplDate),
    weightKg: c.weightKg,
    deliveryAddress: c.deliveryAddress.trim(),
    invoiceNote: c.invoiceNote.trim(),
    addressee: c.addressee.trim(),
    creditorNo: c.creditorNo.trim(),
    depotCode: c.depotCode.trim(),
    glsTourNo: c.glsTourNo.trim(),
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
): Record<string, ExistingClaim> {
  const out: Record<string, ExistingClaim> = {};
  for (const c of claims) {
    const cur = out[c.parcel_base];
    if (!cur || RANK[c.status] < RANK[cur.status]) out[c.parcel_base] = { id: c.id, status: c.status };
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
