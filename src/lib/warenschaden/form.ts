// Чистые помощники формы требования и блока «Кто погасил»: сборка входа действий из
// полей, текст автопроверки по жалобе, день срока в поясе фирмы. Без I/O — и для
// клиента, и для тестов. Проверки здесь те же, что на сервере (`validateSplit`):
// форма называет ошибку до отправки, сервер всё равно проверяет сам.
import type { updateWarenschaden, WarenschadenInput } from "@/lib/actions/warenschaden";
import type { LinkDecision } from "./link-rules";
import { splitAmounts, validateSplit, type SplitInput, type SplitPreset } from "./split";
import type {
  WarenschadenDriverSource,
  WarenschadenFault,
  WarenschadenFileKind,
  WarenschadenKind,
} from "@/types/database";

export type ClaimFileDraft = { path: string; kind: WarenschadenFileKind };

/** Поля формы как их держит браузер: числа и даты — строками, пусто — "". */
export type ClaimFormState = {
  parcel: string;
  extras: string[];
  receivedOn: string;
  kind: WarenschadenKind;
  amount: string;
  clientClaimNo: string;
  letterDate: string;
  aplDate: string;
  weight: string;
  deliveryAddress: string;
  invoiceNote: string;
  addressee: string;
  creditorNo: string;
  depotCode: string;
  tourNo: string;
  driverId: string;
  driverSource: WarenschadenDriverSource | null;
  /** Уже загруженные файлы этого сохранения (пути в бакете) и их типы. */
  files: ClaimFileDraft[];
};

export function emptyClaimForm(today: string): ClaimFormState {
  return {
    parcel: "",
    extras: [],
    receivedOn: today,
    kind: "lost",
    amount: "",
    clientClaimNo: "",
    letterDate: "",
    aplDate: "",
    weight: "",
    deliveryAddress: "",
    invoiceNote: "",
    addressee: "",
    creditorNo: "",
    depotCode: "",
    tourNo: "",
    driverId: "",
    driverSource: null,
    files: [],
  };
}

/** Число из поля: пусто — null, запятая как разделитель, мусор — NaN (форма его не отправит). */
export function parseDecimal(s: string): number | null {
  const v = s.trim().replace(",", ".");
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
}

const noSpaces = (s: string) => s.replace(/\s/g, "");
const orNull = (s: string) => (s.trim() ? s.trim() : null);

export function formToInput(s: ClaimFormState): WarenschadenInput {
  const driverId = s.driverId.trim();
  return {
    parcelNumber: noSpaces(s.parcel),
    extraParcels: s.extras.map(noSpaces).filter(Boolean),
    receivedOn: s.receivedOn,
    kind: s.kind,
    amountEur: parseDecimal(s.amount),
    clientClaimNo: s.clientClaimNo.trim(),
    letterDate: orNull(s.letterDate),
    aplDate: orNull(s.aplDate),
    weightKg: parseDecimal(s.weight),
    deliveryAddress: s.deliveryAddress.trim(),
    invoiceNote: s.invoiceNote.trim(),
    addressee: s.addressee.trim(),
    creditorNo: s.creditorNo.trim(),
    depotCode: s.depotCode.trim(),
    clientTourNo: s.tourNo.trim(),
    driverId: driverId || null,
    driverSource: driverId ? s.driverSource : null,
    sourceFilePaths: s.files.map((f) => f.path),
    sourceFileKinds: Object.fromEntries(s.files.map((f) => [f.path, f.kind])),
  };
}

type Patch = Parameters<typeof updateWarenschaden>[0];

const PAPER_KEYS = [
  "receivedOn",
  "kind",
  "amountEur",
  "clientClaimNo",
  "letterDate",
  "aplDate",
  "weightKg",
  "deliveryAddress",
  "invoiceNote",
  "addressee",
  "creditorNo",
  "depotCode",
] as const;

/**
 * Вход правки. `paper: false` — у ожидаемого бумаги ещё нет: блок скрыт, и его поля (с
 * датой поступления и крестиком) не уходят. `splitLocked` — закрытое «Потеряно»: сумма и
 * водитель заблокированы (`warenschaden_split_locked`), поэтому не отправляются вовсе.
 */
export function formToPatch(id: string, s: ClaimFormState, opts: { paper: boolean; splitLocked: boolean }): Patch {
  const input: Partial<WarenschadenInput> = formToInput(s);
  delete input.sourceFilePaths;
  delete input.sourceFileKinds;
  const patch: Patch = { id, ...input, addSourceFiles: s.files.map((f) => ({ path: f.path, kind: f.kind })) };
  if (!opts.paper) for (const k of PAPER_KEYS) delete patch[k];
  if (opts.splitLocked) {
    delete patch.amountEur;
    delete patch.driverId;
    delete patch.driverSource;
  }
  return patch;
}

/** Ключ текста автопроверки под полем посылки (таблица «Автопроверка» спека). */
export function linkNoticeKey(d: Pick<LinkDecision, "tone" | "closeComplaintAsLost">): string {
  switch (d.tone) {
    case "red":
      return "uhbNoPriorHint";
    case "yellow":
      return "uhbPriorSignatureHint";
    case "green_open":
      return d.closeComplaintAsLost ? "uhbLinkOpenWillClose" : "uhbLinkOpenComment";
    case "other_depot":
      return "uhbLinkOtherDepot";
    default:
      return "uhbLinkFound";
  }
}

/** Момент (ISO) → день YYYY-MM-DD в поясе фирмы; пусто или мусор — "". */
export function isoToLocalDate(iso: string | null | undefined, timeZone: string): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(t),
  );
}

// ─── «Кто погасил» ───────────────────────────────────────────────────────────

export type SplitDraft = {
  preset: SplitPreset;
  /** Доля фирмы при «Другая сумма», строкой поля. */
  companyEur: string;
  faultLevel: WarenschadenFault | "";
  comment: string;
};

export const EMPTY_SPLIT: SplitDraft = { preset: "company", companyEur: "", faultLevel: "", comment: "" };

export function splitDraftToInput(d: SplitDraft, filePaths: string[]): SplitInput {
  const company = d.preset === "custom" ? parseDecimal(d.companyEur) : null;
  return {
    preset: d.preset,
    companyEur: company === null ? undefined : company,
    faultLevel: d.faultLevel || null,
    comment: d.comment.trim(),
    filePaths,
  };
}

/** Код ошибки или null — тем же `validateSplit`, что у действия. */
export function splitDraftError(
  amount: number | null,
  d: SplitDraft,
  opts: { faultRequired: boolean; hasDriver: boolean },
): string | null {
  return validateSplit(amount, splitDraftToInput(d, []), opts);
}

/** Доли на лету; без суммы или с кривой «Другой суммой» — null (рисовать нечего). */
export function splitPreview(amount: number | null, d: SplitDraft): { companyEur: number; driverEur: number } | null {
  if (amount === null || !Number.isFinite(amount) || amount <= 0) return null;
  const input = splitDraftToInput(d, []);
  if (validateSplit(amount, input, { faultRequired: false, hasDriver: true }) === "warenschaden_split_mismatch") return null;
  return splitAmounts(amount, input.preset, input.companyEur);
}

/**
 * Черновик «Изменить доли» из сохранённых долей: вся сумма на фирме — «Фирма», вся на
 * водителе — «Водитель», иначе «Другая сумма» с долей фирмы (50/50 тоже так: копейка
 * округления делает его неотличимым от ручного ввода, а итог тот же).
 */
export function splitDraftOf(
  c: { company_eur: number | null; driver_eur: number | null; fault_level: WarenschadenFault | null; split_comment: string },
  amount: number | null,
): SplitDraft {
  const base = { faultLevel: c.fault_level ?? "", comment: c.split_comment ?? "" } as const;
  if (c.company_eur === null || amount === null) return { ...EMPTY_SPLIT, ...base };
  const cents = (n: number) => Math.round(n * 100);
  if (cents(c.company_eur) === cents(amount)) return { ...base, preset: "company", companyEur: "" };
  if (cents(c.company_eur) === 0) return { ...base, preset: "driver", companyEur: "" };
  return { ...base, preset: "custom", companyEur: String(c.company_eur) };
}

/** Тот же выбор файлов: сравниваем сами `File`, обёртка-массив пересобирается при каждой правке. */
export function sameFiles<T>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && a.every((f, i) => f === b[i]);
}
