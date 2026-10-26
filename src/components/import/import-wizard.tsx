// src/components/import/import-wizard.tsx
"use client";

// Мастер импорта: файл → ИИ раскладывает по разделам (машины / сотрудники /
// топливо / отпуска / повреждения) → человек снимает галочки с лишнего →
// один коммит пишет всё в порядке зависимостей.

import { Fragment, useState, useTransition, type ReactNode } from "react";
import { IMPORT_HINTS, type ImportHint } from "@/lib/import/schema";
import { useI18n } from "@/lib/i18n/context";
import { Button } from "@/components/ui/button";
import { AppIcon, type AppIconName } from "@/components/ui/app-icon";
import { importAll } from "@/lib/actions/import";
import { errorCode } from "@/lib/i18n/action-errors";
import { importAnalyzeErrorKey } from "@/lib/import/analyze-error";
import { useAiConsent } from "@/components/ai/ai-consent-provider";
import { INVENTORY_WARNING_KEYS, inventoryErrorKey } from "@/lib/import/inventory-rows";
import { compressImage } from "@/lib/fleet/photo-upload";
import {
  IMPORT_SECTIONS,
  type ImportSection,
  type AnalyzeResult,
  type ImportSummary,
  type ImportPayload,
  type TemplateIssue,
  type FineCandidate,
  type InventoryCandidate,
} from "@/lib/import/schema";
import { payloadRowsFor } from "@/lib/import/wizard-payload";
import { TEMPLATE_SHEETS } from "@/lib/import/template-schema";
import { coerceCell, looksWrong } from "@/lib/import/values";
import { MISSING_FIELD_LABEL_KEYS } from "@/lib/import/completeness";
import { DownloadLink } from "@/components/download/download-link";
import { INV_UNIT_KEY } from "@/lib/inventory/labels";
import type { ItemUnit } from "@/types/inventory";

type Annotated = {
  duplicate?: boolean;
  missing?: string[];
  update?: boolean;
  /** Сотрудник уже есть — строка допишет эти пустые поля карточки (17.10). */
  fill_fields?: string[];
  /** Имя карточки, которую строка дополнит. */
  fill_name?: string;
  /** Поля файла, которые карточка не примет — в ней уже другое. */
  fill_kept?: string[];
  /** Почему совпавший сотрудник остался дублем. */
  dup_reason?: "nothing" | "ambiguous" | "conflict" | "archived";
  tour_number?: string;
  vehicle_ref?: string;
};

/** Подпись колонки листа сотрудников по ключу поля — для «в карточке другое». */
const EMPLOYEE_COLUMN_LABEL = new Map(
  (TEMPLATE_SHEETS.find((sh) => sh.key === "employees")?.columns ?? []).map((c) => [c.key, c.labelKey]),
);

/** Бейдж дубля сотрудника: что именно помешало дописать карточку. */
const DUP_REASON_KEY = {
  nothing: "importDupNothingToFill",
  ambiguous: "importDupAmbiguous",
  conflict: "importDupConflict",
  archived: "importDupArchived",
} as const;

// Ответ анализа: шаблонная ветка добавляет к результату разбор построчных ошибок.
type Analyzed = AnalyzeResult & {
  issues?: TemplateIssue[];
  source?: "template";
  /** Сколько записей раздела не вернулось в файле — их импорт не трогает. */
  untouched?: Partial<Record<ImportSection, number>>;
  /**
   * Загрузка в архиве, заведённая при разборе. Доезжает до записи, чтобы импорт
   * снял прежние значения строк и его можно было откатить. null — архив не
   * завёлся; импорт пройдёт, но откатить его будет нельзя.
   */
  runId?: string | null;
};

// Адаптивный вход: таблицы, документы, текст и фото/скриншоты таблиц.
// HEIC с айфона конвертируется на клиенте перед отправкой.
const ACCEPT = ".xlsx,.xls,.csv,.pdf,.docx,.doc,.txt,.md,.png,.jpg,.jpeg,.webp,.heic,.heif,image/*";

const isImage = (f: File) =>
  /^image\//.test(f.type) || /\.(png|jpe?g|webp|gif|hei[cf])$/i.test(f.name);

const SECTION_TITLE_KEY: Record<ImportSection, string> = {
  vehicles: "importSecVehicles",
  employees: "importSecEmployees",
  cards: "importSecCards",
  leaves: "importSecLeaves",
  damages: "importSecDamages",
  inventory: "invImportSection",
  fines: "importSecFines",
};

/** Куда вести из отчёта, чтобы поправить запись после импорта. */
const SECTION_HREF: Partial<Record<ImportSection, (id: string) => string>> = {
  employees: (id) => `/employees/${id}`,
  vehicles: (id) => `/fleet/${id}`,
  cards: (id) => `/cards/registry/${id}`,
  inventory: (id) => `/inventory/${id}`,
};

const SECTION_ICON: Record<ImportSection, AppIconName> = {
  vehicles: "truck",
  employees: "users",
  cards: "card",
  leaves: "calendar",
  damages: "wrench",
  inventory: "package",
  fines: "file",
};

/** Компактная строка предпросмотра — все ключевые поля одной строкой. */
function rowText(
  sectionKey: ImportSection,
  row: Record<string, unknown>,
  t: (key: string) => string = (key) => key,
): string {
  const p = (v: unknown) => (v == null || v === "" ? null : String(v));
  switch (sectionKey) {
    case "vehicles":
      // Первым — госномер: внутренний номер парка людям не показываем (23.10).
      return [
        p(row.plate_number),
        [p(row.make), p(row.model)].filter(Boolean).join(" "),
        p(row.year),
        p(row.current_odometer) && `${p(row.current_odometer)} km`,
        p(row.driver_ref),
        p(row.tour_number),
      ]
        .filter(Boolean)
        .join(" · ");
    case "employees":
      return [
        p(row.full_name),
        p(row.employee_code),
        p(row.employed_since),
        p(row.vehicle_ref),
      ]
        .filter(Boolean)
        .join(" · ");
    case "cards":
      return [
        p(row.card_number),
        p(row.provider),
        p(row.valid_until),
        p(row.holder_ref),
        p(row.monthly_limit_liters) && `${p(row.monthly_limit_liters)} L`,
      ]
        .filter(Boolean)
        .join(" · ");
    case "leaves":
      return [
        p(row.employee_ref),
        `${p(row.starts_on) ?? "?"} → ${p(row.ends_on) ?? "?"}`,
        p(row.leave_type),
        p(row.note),
      ]
        .filter(Boolean)
        .join(" · ");
    case "damages":
      return [
        p(row.vehicle_ref),
        p(row.damage_type),
        row.view && row.zone_id ? `${row.view}/${row.zone_id}` : null,
        p(row.description),
        row.resolved === true ? "✓" : null,
      ]
        .filter(Boolean)
        .join(" · ");
    case "inventory": {
      // Номер — тот, с которым вещь будет заведена (с префиксом локации, если задан).
      const plan = (row as InventoryCandidate).plan;
      return [
        p(plan?.number) ?? p(row.inventory_number),
        p(row.name),
        p(row.place),
        // Единица — словом на языке экрана («Stück», «Ries»), а не кодом «pcs».
        p(row.quantity) &&
          [
            p(row.quantity),
            p(row.unit) && (INV_UNIT_KEY[p(row.unit) as ItemUnit] ? t(INV_UNIT_KEY[p(row.unit) as ItemUnit]) : p(row.unit)),
          ]
            .filter(Boolean)
            .join(" "),
      ]
        .filter(Boolean)
        .join(" · ");
    }
    case "fines":
      // Предпросмотр рисует строку штрафа сам (FineRowText): в ней бейджи.
      return [p(row.occurred_on), p(row.plate), p(row.driver), p(row.amount)].filter(Boolean).join(" · ");
  }
}

const FINE_VEHICLE_KEY: Record<string, string> = {
  text: "finesImpVehicleText",
  ambiguous: "finesImpVehicleAmbiguous",
};
const FINE_DRIVER_KEY: Record<string, string> = {
  text: "finesImpDriverText",
  later_hire: "finesImpDriverLater",
  ambiguous: "finesImpDriverAmbiguous",
  company: "finesImpDriverCompany",
};
const FINE_CODE_KEY: Record<string, string> = {
  no_date: "finesImpNoDate",
  plate_required: "finesImpPlateRequired",
  duplicate: "finesImpDuplicate",
  merged_away: "finesImpMergedAway",
};
const FINE_WARNING_KEY: Record<string, string> = {
  status_unknown: "finesImpWarnStatusUnknown",
  violation_unknown: "finesImpWarnViolationUnknown",
  amount_text: "finesImpWarnAmountText",
  time_text: "finesImpWarnTimeText",
  date_before_offence: "finesImpWarnDateBefore",
  date_in_future: "finesImpWarnDateFuture",
  occurred_in_future: "finesImpWarnOccurredFuture",
  paid_without_amount: "finesImpWarnPaidNoAmount",
  estimated_date: "finesImpWarnEstimated",
};

/** Строка штрафа, которую импорт не возьмёт: план сказал «пропустить». Дубль можно вернуть галочкой. */
const fineBlocked = (row: unknown) => {
  const plan = (row as FineCandidate).plan;
  return plan?.action === "skip" && plan.code !== "duplicate";
};
const fineSkipped = (row: unknown) => (row as FineCandidate).plan?.action === "skip";

/** Исход дела после импорта — показываем в строке, чтобы статус из таблицы не оказался сюрпризом. */
const FINE_OUTCOME_KEY: Record<string, string> = {
  received: "fineStReceived",
  forwarded: "fineForwarded",
  paid: "finePaid",
  paid_by_driver: "fineTplPaidByDriver",
  appealed: "fineAppealed",
  company: "fineStDriverUnresolved",
};

const fineWarnBadge = "mx-1 rounded-md bg-warning/15 px-1.5 py-0.5 font-medium text-warning";

/** Дата · номер · водитель · нарушение · сумма — с пометками, к чему привязалось. */
function FineRowText({ row, t, tf }: { row: FineCandidate; t: Translate; tf: TranslateF }) {
  const plan = row.plan;
  const clip = (v: string) => (v.length > 40 ? `${v.slice(0, 39)}…` : v);
  const violation = clip(String(row.violation ?? "").trim());
  const amount = String(row.amount ?? "").trim();
  const vehicleKey = plan && FINE_VEHICLE_KEY[plan.vehicle];
  const driverKey = plan && FINE_DRIVER_KEY[plan.driver];
  const plate = String(row.plate ?? "").trim();
  const driver = String(row.driver ?? "").trim();
  const parts: ReactNode[] = [
    String(row.occurred_on ?? "").trim(),
    plate && (
      <span key="plate">
        {plate}
        {vehicleKey && <span className={fineWarnBadge}>{t(vehicleKey)}</span>}
      </span>
    ),
    driver && (
      <span key="driver">
        {driver}
        {driverKey && <span className={fineWarnBadge}>{t(driverKey)}</span>}
      </span>
    ),
    violation,
    plan?.amountMissing ? (
      <span key="amount" className={fineWarnBadge}>
        {t("fineNeedsAmount")}
      </span>
    ) : (
      amount
    ),
    plan && (!fineSkipped(row) || plan.code === "duplicate") && (
      <span key="outcome" className="font-medium text-muted-foreground">
        {t(FINE_OUTCOME_KEY[plan.outcome] ?? "fineStReceived")}
      </span>
    ),
  ].filter(Boolean);
  return (
    <>
      {plan?.mergedFrom ? (
        <span className="mr-1.5 rounded-md bg-accent/15 px-1.5 py-0.5 font-medium text-accent">
          {tf("finesImpMerged", { n: String(plan.mergedFrom) })}
        </span>
      ) : null}
      {parts.map((part, i) => (
        <Fragment key={i}>
          {i > 0 && " · "}
          {part}
        </Fragment>
      ))}
    </>
  );
}

/** Сводка над списком штрафов + поимённо строки, которые пропадут без правки файла. */
function FinesSummary({ rows, t, tf }: { rows: FineCandidate[]; t: Translate; tf: TranslateF }) {
  const plans = rows.map((r) => r.plan);
  const count = (f: (p: NonNullable<FineCandidate["plan"]>) => boolean) =>
    plans.filter((p) => p && f(p)).length;
  const lost = rows.filter((r) => r.plan?.code === "no_date" || r.plan?.code === "plate_required");
  return (
    <div className="mt-2 space-y-1 text-xs text-muted-foreground">
      <p>
        {tf("finesImpSummary", {
          total: String(rows.length),
          vehicles: String(count((p) => p.vehicle === "linked")),
          drivers: String(count((p) => p.driver === "linked")),
          // Только строки, которые будут записаны: пропущенные и слитые «без суммы» не считаем.
          noAmount: String(count((p) => p.action === "create" && p.amountMissing)),
          dups: String(count((p) => p.code === "duplicate")),
          merged: String(count((p) => !!p.mergedFrom)),
          noDate: String(count((p) => p.code === "no_date")),
        })}
      </p>
      {lost.length > 0 && (
        <ul className="space-y-0.5 text-danger">
          {lost.map((r, i) => (
            <li key={i}>
              {[r.case_number, r.plate, r.driver]
                .map((v) => String(v ?? "").trim())
                .filter(Boolean)
                .join(" · ") || "—"}
              {" — "}
              {t(FINE_CODE_KEY[r.plan?.code ?? ""] ?? "")}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Строка «Inventar», которую импорт не возьмёт: план сказал «ошибка». */
const inventoryBlocked = (row: unknown) => (row as InventoryCandidate).plan?.action === "error";

type Translate = (key: string) => string;
type TranslateF = (key: string, vars: Record<string, string>) => string;

const ISSUE_REASON_KEY: Record<TemplateIssue["reason"], string> = {
  required: "tplIssueRequired",
  value: "tplIssueValue",
  duplicate: "tplIssueDuplicateDriver",
  suspect: "tplIssueSuspect",
};

function sheetTitle(sheet: TemplateIssue["sheet"], t: Translate): string {
  const found = TEMPLATE_SHEETS.find((s) => s.key === sheet);
  return found ? t(found.titleKey) : sheet;
}

/**
 * Памятка «дозаполнить» называет поля своими именами (`odometer`), а в машинах
 * колонка зовётся иначе — сводим одно к другому, иначе поле не найдётся.
 */
function missingColumn(sheet: TemplateIssue["sheet"], field: string): string {
  if (sheet === "vehicles" && field === "odometer") return "current_odometer";
  return field;
}

function columnOf(sheet: TemplateIssue["sheet"], key: string) {
  return TEMPLATE_SHEETS.find((s) => s.key === sheet)?.columns.find((c) => c.key === key);
}

function columnTitle(sheet: TemplateIssue["sheet"], key: string, t: Translate): string {
  const col = columnOf(sheet, key);
  return col ? t(col.labelKey) : key;
}

/**
 * Замечание с полем ввода: опечатку правят здесь же, не возвращаясь в Excel.
 * Значение уходит через тот же `coerceCell`, что и разбор файла, поэтому в базу
 * попадёт ровно то, что человек видит. Пустая строка очищает ячейку.
 */
function IssueRow({
  issue,
  value,
  onCommit,
  t,
}: {
  issue: TemplateIssue;
  value: unknown;
  onCommit: (text: string) => boolean;
  t: Translate;
}) {
  const [text, setText] = useState(value == null ? "" : String(value));
  const [bad, setBad] = useState(false);
  const editable = issue.reason !== "required";
  return (
    <li className="border-t border-warning/20 py-1.5 first:border-t-0">
      <p className="text-muted-foreground">
        {sheetTitle(issue.sheet, t)} · {t("tplRow")} {issue.row} ·{" "}
        <b className="font-medium">{columnTitle(issue.sheet, issue.column, t)}</b> —{" "}
        {t(ISSUE_REASON_KEY[issue.reason])}
      </p>
      {editable && (
        <input
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setBad(false);
          }}
          onBlur={() => setBad(!onCommit(text))}
          className={`mt-1 min-h-9 w-full rounded-lg border bg-card px-2 text-xs ${
            bad ? "border-danger" : "border-border"
          }`}
        />
      )}
    </li>
  );
}

/** Пустое поле строки: подпись сверху, значение уходит тем же разбором. */
function FillField({
  label,
  onCommit,
}: {
  label: string;
  onCommit: (text: string) => boolean;
}) {
  const [text, setText] = useState("");
  const [bad, setBad] = useState(false);
  return (
    <label className="flex flex-col gap-0.5">
      <span className="text-[10px] uppercase tracking-wide">{label}</span>
      <input
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setBad(false);
        }}
        onBlur={() => text.trim() && setBad(!onCommit(text))}
        className={`min-h-8 w-28 rounded-lg border bg-card px-2 text-xs ${
          bad ? "border-danger" : "border-border"
        }`}
      />
    </label>
  );
}

export function ImportWizard({ allowed }: { allowed: readonly ImportSection[] }) {
  const { t, tf, tError } = useI18n();
  const [files, setFiles] = useState<File[]>([]);
  // «Что в файле»: пусто — модель решает сама; иначе всё кладётся в один раздел.
  const [hint, setHint] = useState<"" | ImportHint>("");
  const [analyzing, setAnalyzing] = useState(false);
  // Согласие на ИИ (272) — server-first: шаблон читается без ИИ, и только ответ маршрута
  // говорит, что файл чужой и пойдёт к модели; тогда диалог и повтор разбора.
  const { reask } = useAiConsent();
  const [result, setResult] = useState<Analyzed | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Исключённые строки: "section:index"
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  // Опустевшая ячейка в строке нашей выгрузки стирает значение. По умолчанию
  // так и есть — но человек, собравший файл из кусков, может это отключить.
  const [keepEmptied, setKeepEmptied] = useState(false);
  // Лист «Bußgelder» — история, не работа (276): по умолчанию да, перенос
  // таблицы фирмы не должен превращаться в 600 открытых дел.
  const [finesHistory, setFinesHistory] = useState(true);
  const [summary, setSummary] = useState<ImportSummary | null>(null);
  // «Дозаполнить вручную»: импортированные строки с пустыми полезными полями
  const [fillLater, setFillLater] = useState<string[]>([]);
  const [pending, startTransition] = useTransition();

  function reset() {
    setResult(null);
    setError(null);
    setSummary(null);
    setFillLater([]);
    setExcluded(new Set());
  }

  async function onAnalyze(retried = false) {
    if (!files.length) return;
    setAnalyzing(true);
    reset();
    try {
      const fd = new FormData();
      for (const f of files) {
        if (isImage(f)) {
          // Фото/скриншот (в т.ч. HEIC) → сжатый JPEG: дешевле и надёжнее для модели
          const jpeg = await compressImage(f);
          fd.append("file", jpeg, f.name.replace(/\.[^.]+$/, "") + ".jpg");
        } else {
          fd.append("file", f);
        }
      }
      if (hint) fd.append("hint", hint);
      const res = await fetch("/api/import/analyze", { method: "POST", body: fd });
      const data = await res.json();
      if (data?.error === "aiConsentRequired" && !retried) {
        // Файл не шаблон — его прочтёт модель: спрашиваем согласие и повторяем разбор.
        setAnalyzing(false);
        if (await reask()) return onAnalyze(true);
        setError(t("aiConsentRequired"));
        return;
      }
      if (!res.ok) {
        // Код отказа → текст; «Все локации» — «выбери локацию» (C8, 08.10).
        setError(t(importAnalyzeErrorKey(data?.error)));
        return;
      }
      const analyzed = data as Analyzed;
      // Дубли исключаем сразу — их видно по бейджу, галочку вернуть нельзя
      const pre = new Set<string>();
      for (const s of IMPORT_SECTIONS) {
        analyzed[s].forEach((row, i) => {
          if ((row as { duplicate?: boolean }).duplicate || inventoryBlocked(row) || fineSkipped(row)) pre.add(`${s}:${i}`);
        });
      }
      setExcluded(pre);
      setResult(analyzed);
    } catch {
      setError(t("importFailed"));
    } finally {
      setAnalyzing(false);
    }
  }

  /** Строка кандидата, к которой относится замечание (по номеру строки файла). */
  function rowOf(issue: TemplateIssue): Record<string, unknown> | undefined {
    const rows = result?.[issue.sheet] as Record<string, unknown>[] | undefined;
    return rows?.find((r) => r.row === issue.row);
  }

  /**
   * Правка одной ячейки в предпросмотре. Значение проходит через тот же
   * `coerceCell`, что и разбор файла, поэтому в базу уйдёт ровно то, что видно.
   * Возвращает false, если прочитать введённое не удалось.
   */
  function applyValue(
    sheet: TemplateIssue["sheet"],
    rowNumber: number,
    columnKey: string,
    text: string,
  ): boolean {
    const col = columnOf(sheet, columnKey);
    if (!col || !result) return false;
    const { value, error } = coerceCell(col, text);
    if (error) return false;

    setResult((prev) => {
      if (!prev) return prev;
      const rows = prev[sheet] as Record<string, unknown>[];
      const next = rows.map((r) => {
        if (r.row !== rowNumber) return r;
        const patched = { ...r, [columnKey]: value };
        if (value === undefined) delete patched[columnKey];
        // Приложение хранит и составное имя — держим его в согласии с частями.
        if (sheet === "employees" && (columnKey === "first_name" || columnKey === "last_name")) {
          const full = [patched.first_name, patched.last_name]
            .filter((v) => typeof v === "string" && v.trim())
            .join(" ");
          if (full) patched.full_name = full;
        }
        // Заполненное поле уходит из памятки «дозаполнить вручную».
        const missing = (r.missing as string[] | undefined)?.filter(
          (f) => missingColumn(sheet, f) !== columnKey || value === undefined,
        );
        if (missing?.length) patched.missing = missing;
        else delete patched.missing;
        return patched;
      });

      // Замечание снимаем, только если оно действительно исчерпано.
      const taken =
        typeof value === "string" &&
        next.some((r) => r.row !== rowNumber && String(r[columnKey] ?? "") === value);
      const solved = value !== undefined && !looksWrong(columnKey, value);
      const issues = (prev.issues ?? []).filter(
        (x) =>
          !(
            x.sheet === sheet &&
            x.row === rowNumber &&
            x.column === columnKey &&
            solved &&
            !(x.reason === "duplicate" && taken)
          ),
      );
      return { ...prev, [sheet]: next, issues };
    });
    return true;
  }

  function toggle(key: string) {
    setExcluded((prev) => {
      const n = new Set(prev);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });
  }

  // Сколько строк придут со стиранием — считаем по тем, что реально уйдут.
  const clearingRows = result
    ? IMPORT_SECTIONS.reduce(
        (sum, s) =>
          sum +
          result[s].filter(
            (row, i) =>
              !excluded.has(`${s}:${i}`) && ((row as { cleared?: string[] }).cleared?.length ?? 0) > 0,
          ).length,
        0,
      )
    : 0;

  const selectedCount = result
    ? IMPORT_SECTIONS.reduce(
        (sum, s) => sum + result[s].filter((_, i) => !excluded.has(`${s}:${i}`)).length,
        0,
      )
    : 0;

  function onImport() {
    if (!result) return;
    startTransition(async () => {
      const payload = Object.fromEntries(
        IMPORT_SECTIONS.map((s) => [
          s,
          payloadRowsFor<unknown>(s, result[s], excluded)
            .map((row) => {
              if (!keepEmptied) return row;
              // Отказались стирать — снимаем пометку, строка обновится обычным
              // порядком, пустые ячейки просто не тронут базу.
              const rest = { ...(row as Record<string, unknown>) };
              delete rest.cleared;
              return rest;
            }),
        ]),
      ) as unknown as ImportPayload;
      payload.finesHistory = finesHistory;
      // Памятка «дозаполнить»: что из импортируемого осталось с пустыми полями
      const todo: string[] = [];
      for (const s of IMPORT_SECTIONS) {
        for (const row of payload[s] ?? []) {
          const { missing } = row as Annotated;
          if (missing?.length) {
            const ref = rowText(s, row as Record<string, unknown>).split(" · ")[0];
            todo.push(
              `${ref} — ${missing.map((f) => t(MISSING_FIELD_LABEL_KEYS[f] ?? f)).join(", ")}`,
            );
          }
        }
      }
      setFillLater(todo);
      try {
        setSummary(await importAll(payload, result?.runId ?? null));
      } catch (e) {
        // Например, «архив загрузки не завёлся» — инвентарь без отката не пишем.
        setError(tError(errorCode(e)));
      }
    });
  }

  return (
    <div className="space-y-4">
      <div className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
        {/* Одна дорога вместо двух: файл всегда приходит с данными компании.
            У новой компании их просто нет — и файл приходит пустым бланком. */}
        <p className="flex items-center gap-2 text-sm font-medium">
          <AppIcon name="download" className="size-4" />
          {t("tplDownload")}
        </p>
        {/* Порядок не формальность: водителя можно выбрать из списка, только
            если сотрудники уже загружены, а карту выдать — если есть и водитель,
            и машина. Поэтому шаги пронумерованы. */}
        <div className="flex flex-wrap gap-2">
          {TEMPLATE_SHEETS.filter((sheet) => allowed.includes(sheet.key)).map((sheet, i) => (
            <DownloadLink
              key={sheet.key}
              href={`/api/import/template?sheet=${sheet.key}`}
              className="min-h-11 flex-1 rounded-xl border border-border px-3 py-2.5 text-center text-sm font-medium"
            >
              <span className="mr-1.5 text-muted-foreground">{i + 1}</span>
              {t(sheet.titleKey)}
            </DownloadLink>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{t("tplExportHint")}</p>
        {/* Порядок «сотрудники → парк → карты» — только когда в цепочке больше одного
            листа: человеку с одним «Инвентарём» он ни о чём не говорит. */}
        {allowed.filter((key) => key === "employees" || key === "vehicles" || key === "cards").length > 1 && (
          <p className="text-xs text-muted-foreground">{t("tplOrderHint")}</p>
        )}
      </div>

      <div className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
        <label className="flex min-h-11 cursor-pointer items-center justify-center rounded-xl border border-dashed border-border px-4 py-3 text-center text-sm text-muted-foreground">
          <input
            type="file"
            accept={ACCEPT}
            multiple
            className="hidden"
            onChange={(e) => {
              setFiles(Array.from(e.target.files ?? []));
              reset();
            }}
          />
          {files.length === 0
            ? t("importPickFile")
            : files.length === 1
              ? files[0].name
              : `${files[0].name} +${files.length - 1}`}
        </label>
        {/* Подсказка модели: файл «фамилии + даты» одинаково похож на сотрудников
            и на отпуска — без выбора человека это угадывание. */}
        <label className="block">
          <span className="mb-1 block text-xs text-muted-foreground">{t("importHintLabel")}</span>
          <select
            aria-label={t("importHintLabel")}
            value={hint}
            onChange={(e) => setHint(e.target.value as "" | ImportHint)}
            className="min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm"
          >
            <option value="">{t("importHintAuto")}</option>
            {IMPORT_HINTS.map((h) => (
              <option key={h} value={h}>{t(SECTION_TITLE_KEY[h])}</option>
            ))}
          </select>
        </label>
        <Button onClick={() => void onAnalyze()} disabled={!files.length || analyzing} className="w-full">
          {analyzing ? t("importAnalyzing") : t("importAnalyze")}
        </Button>
        {error && <p className="text-sm text-danger">{error}</p>}
      </div>

      {result && !summary && (
        <>
          <div className="rounded-2xl bg-card p-4 text-sm shadow-sm">
            <span className="text-muted-foreground">
              {result.source === "template"
                ? t("tplParsed")
                : `${t("importConfidence")}: ${Math.round(result.confidence * 100)}%`}
            </span>
            {result.notes && (
              <p className="mt-1 text-xs text-muted-foreground">
                {t("importNotes")}: {result.notes}
              </p>
            )}
            {selectedCount === 0 && (
              <p className="mt-2 text-sm text-muted-foreground">{t("importNoRows")}</p>
            )}
            {result.untouched && Object.values(result.untouched).some(Boolean) && (
              // Удалённая из файла строка не удаляет запись — говорим об этом
              // прямо, иначе человек уверен, что удалил.
              <p className="mt-2 rounded-xl bg-muted p-2 text-xs text-muted-foreground">
                {tf("tplUntouched", {
                  count: String(
                    Object.values(result.untouched).reduce((sum, n) => sum + (n ?? 0), 0),
                  ),
                })}
              </p>
            )}
            {clearingRows > 0 && (
              // Стирание — единственное необратимое, что делает импорт. Поэтому
              // о нём говорим до записи и даём отказаться одной галочкой.
              <div className="mt-2 rounded-xl bg-warning/10 p-2 text-xs">
                <p className="text-warning">
                  {tf("tplClearing", { count: String(clearingRows) })}
                </p>
                <label className="mt-1 flex min-h-11 cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    className="size-4 rounded"
                    checked={keepEmptied}
                    onChange={(ev) => setKeepEmptied(ev.target.checked)}
                  />
                  {t("tplClearingKeep")}
                </label>
              </div>
            )}
            {result.issues && result.issues.length > 0 && (
              <details className="mt-2 rounded-xl bg-warning/10 p-2 text-xs" open>
                <summary className="cursor-pointer font-medium text-warning">
                  {t("tplIssues")} ({result.issues.length})
                </summary>
                <ul className="mt-1">
                  {result.issues.slice(0, 30).map((issue) => (
                    <IssueRow
                      key={`${issue.sheet}:${issue.row}:${issue.column}:${issue.reason}`}
                      issue={issue}
                      value={rowOf(issue)?.[issue.column]}
                      onCommit={(text) => applyValue(issue.sheet, issue.row, issue.column, text)}
                      t={t}
                    />
                  ))}
                </ul>
              </details>
            )}
          </div>

          {IMPORT_SECTIONS.map((s) => {
            const rows = result[s];
            if (!rows.length) return null;
            // Раздел без права записи: строки покажем, но объясним заранее —
            // импорт их всё равно отклонит («нет прав»).
            if (!allowed.includes(s)) {
              return (
                <details key={s} className="rounded-2xl bg-card p-4 shadow-sm">
                  <summary className="cursor-pointer text-sm font-semibold text-muted-foreground">
                    <AppIcon name={SECTION_ICON[s]} className="inline size-4 -translate-y-px" />{" "}
                    {t(SECTION_TITLE_KEY[s])} ({rows.length}) · {t("forbidden")}
                  </summary>
                </details>
              );
            }
            const isTemplate =
              result.source === "template" && TEMPLATE_SHEETS.some((sh) => sh.key === s);
            const active = rows.filter((_, i) => !excluded.has(`${s}:${i}`)).length;
            return (
              <details key={s} className="rounded-2xl bg-card p-4 shadow-sm" open>
                <summary className="cursor-pointer text-sm font-semibold">
                  <AppIcon name={SECTION_ICON[s]} className="inline size-4 -translate-y-px" />{" "}
                  {t(SECTION_TITLE_KEY[s])} ({active}/{rows.length})
                </summary>
                {s === "fines" && (
                  <>
                    <FinesSummary rows={rows as FineCandidate[]} t={t} tf={tf} />
                    <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-2 text-xs">
                      <input
                        type="checkbox"
                        className="size-4 rounded"
                        checked={finesHistory}
                        onChange={(ev) => setFinesHistory(ev.target.checked)}
                      />
                      {t("finesImpHistory")}
                    </label>
                  </>
                )}
                <ul className="mt-2">
                  {rows.map((row, i) => {
                    const key = `${s}:${i}`;
                    const off = excluded.has(key);
                    const {
                      duplicate: dup,
                      missing,
                      update,
                      fill_fields: fill,
                      fill_name: fillName,
                      fill_kept: fillKept,
                      dup_reason: dupReason,
                      tour_number: fillTour,
                      vehicle_ref: fillVehicle,
                    } = row as Annotated;
                    const plan = s === "inventory" ? (row as InventoryCandidate).plan : undefined;
                    const finePlan = s === "fines" ? (row as FineCandidate).plan : undefined;
                    const blocked = dup || plan?.action === "error" || fineBlocked(row);
                    return (
                      <li
                        key={key}
                        className={`flex items-start gap-2 border-t border-border py-1.5 text-xs ${off ? "opacity-40" : ""}`}
                      >
                        <input
                          type="checkbox"
                          checked={!off}
                          disabled={blocked}
                          onChange={() => toggle(key)}
                          className="mt-0.5"
                        />
                        <span className="min-w-0 break-words">
                          {dup && (
                            <span className="mr-1.5 rounded-md bg-warning/15 px-1.5 py-0.5 font-medium text-warning">
                              {dupReason ? t(DUP_REASON_KEY[dupReason]) : t("importDuplicate")}
                            </span>
                          )}
                          {fill && fill.length > 0 && (
                            // Сотрудник уже заведён (часто — короткая карточка под
                            // доступ): строка не дубль, она допишет пустые поля.
                            <span className="mr-1.5 rounded-md bg-accent/15 px-1.5 py-0.5 font-medium text-accent">
                              {tf("importWillFillCard", { name: fillName ?? "", count: String(fill.length) })}
                            </span>
                          )}
                          {update && (
                            // Строка вернулась из выгрузки: не дубль, её обновят.
                            <span className="mr-1.5 rounded-md bg-accent/15 px-1.5 py-0.5 font-medium text-accent">
                              {t("importWillUpdate")}
                            </span>
                          )}
                          {plan?.action === "create" && (
                            <span className="mr-1.5 rounded-md bg-success/15 px-1.5 py-0.5 font-medium text-success">
                              {t("invImpWillCreate")}
                            </span>
                          )}
                          {plan?.action === "update" && (
                            <span className="mr-1.5 rounded-md bg-accent/15 px-1.5 py-0.5 font-medium text-accent">
                              {t("importWillUpdate")}
                            </span>
                          )}
                          {s === "fines" ? (
                            <FineRowText row={row as FineCandidate} t={t} tf={tf} />
                          ) : (
                            rowText(s, row as Record<string, unknown>, t)
                          )}
                          {finePlan?.code && (
                            <span className="mt-0.5 block text-danger">{t(FINE_CODE_KEY[finePlan.code])}</span>
                          )}
                          {finePlan?.warnings.map((w) => (
                            <span key={w} className="mt-0.5 block text-warning">
                              {t(FINE_WARNING_KEY[w] ?? w)}
                            </span>
                          ))}
                          {fill && fill.length > 0 && fillKept && fillKept.length > 0 && (
                            <span className="mt-0.5 block text-muted-foreground">
                              {tf("importFillKept", {
                                fields: fillKept.map((f) => t(EMPLOYEE_COLUMN_LABEL.get(f) ?? f)).join(", "),
                              })}
                            </span>
                          )}
                          {fill && fill.length > 0 && (fillTour || fillVehicle) && (
                            <span className="mt-0.5 block text-warning">{t("importFillNoLinks")}</span>
                          )}
                          {plan?.action === "error" && plan.code && (
                            <span className="mt-0.5 block text-danger">
                              {tError(inventoryErrorKey(plan.code))}
                            </span>
                          )}
                          {plan?.warnings.map((w) => (
                            <span key={w} className="mt-0.5 block text-warning">
                              {tf(INVENTORY_WARNING_KEYS[w] ?? w, {
                                place: String((row as InventoryCandidate).place ?? "").trim(),
                              })}
                            </span>
                          ))}
                          {!dup && !fill?.length && missing && missing.length > 0 && (
                            // Пустые поля дозаполняем здесь же: возвращаться в
                            // Excel ради телефона или пробега — лишний круг.
                            // Когда поля показаны, слова «дозаполнить» лишние:
                            // подпись над полем говорит то же, а строка списка
                            // из-за неё переносилась и раздувала список.
                            <span className="ml-1.5 text-muted-foreground">
                              {!isTemplate && `✎ ${t("importFillLater")}:`}
                              {isTemplate ? (
                                <span className="mt-1 flex flex-wrap gap-1.5">
                                  {missing.map((f) => (
                                    <FillField
                                      key={f}
                                      label={t(MISSING_FIELD_LABEL_KEYS[f] ?? f)}
                                      onCommit={(text) =>
                                        applyValue(
                                          s as TemplateIssue["sheet"],
                                          (row as { row?: number }).row ?? -1,
                                          missingColumn(s as TemplateIssue["sheet"], f),
                                          text,
                                        )
                                      }
                                    />
                                  ))}
                                </span>
                              ) : (
                                <> {missing.map((f) => t(MISSING_FIELD_LABEL_KEYS[f] ?? f)).join(", ")}</>
                              )}
                            </span>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </details>
            );
          })}

          {/* Откат живёт только у загрузок по нашему шаблону: ИИ-разбор не заводит
              запись в журнале, и снимков строк у него нет. Человек должен узнать
              это ДО записи, а не когда придёт отменять. */}
          {selectedCount > 0 && result.source !== "template" && (
            <p className="rounded-2xl bg-warning/10 p-3 text-xs text-warning">
              {t("importNoRollback")}
            </p>
          )}

          {selectedCount > 0 && (
            <Button onClick={onImport} disabled={pending} className="w-full">
              {pending
                ? t("importImporting")
                : `${t("importConfirm")} (${selectedCount})`}
            </Button>
          )}
        </>
      )}

      {summary && (
        <div className="space-y-2 rounded-2xl bg-card p-4 text-sm shadow-sm">
          <p className="font-semibold text-success">{t("importDone")}</p>
          {fillLater.length > 0 && (
            <details className="rounded-xl bg-warning/10 p-2 text-xs" open>
              <summary className="cursor-pointer font-medium text-warning">
                ✎ {t("importFillLater")} ({fillLater.length})
              </summary>
              <ul className="mt-1 list-disc pl-4 text-muted-foreground">
                {fillLater.slice(0, 30).map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </details>
          )}
          {IMPORT_SECTIONS.map((s) => {
            const sec = summary[s];
            if (!sec) return null;
            return (
              <div key={s} className="border-t border-border pt-2 first:border-t-0">
                <p>
                  <AppIcon name={SECTION_ICON[s]} className="inline size-4 -translate-y-px" />{" "}
                  {t(SECTION_TITLE_KEY[s])} — {t("importInserted")}: <b>{sec.inserted}</b>
                  {sec.updated ? (
                    <>
                      {" · "}
                      {t("importUpdated")}: <b>{sec.updated}</b>
                    </>
                  ) : null}
                  {sec.filled ? (
                    <>
                      {" · "}
                      {t("importFilledCards")}: <b>{sec.filled}</b>
                    </>
                  ) : null}{" "}
                  · {t("importSkipped")}: {sec.skipped}
                  {s === "fines" && finesHistory && sec.inserted > 0 ? (
                    <>
                      {" · "}
                      {tf("finesImpHistoryDone", { n: String(sec.inserted) })}
                    </>
                  ) : null}
                </p>
                {sec.created && sec.created.length > 0 && SECTION_HREF[s] && (
                  // После записи правки идут в карточке — даём туда прямой путь.
                  <p className="mt-1 flex flex-wrap gap-1.5">
                    {sec.created.slice(0, 40).map((rec) => (
                      <a
                        key={rec.id}
                        href={SECTION_HREF[s]!(rec.id)}
                        className="rounded-lg border border-border px-2 py-0.5 text-xs"
                      >
                        {rec.label}
                      </a>
                    ))}
                  </p>
                )}
                {sec.duplicates.length > 0 && (
                  <p className="text-xs text-warning">
                    🔁 {t("importDuplicatesSkipped")}: {sec.duplicates.join(", ")}
                  </p>
                )}
                {sec.errors.length > 0 && (
                  <details className="text-xs text-danger">
                    <summary>
                      {t("importErrors")} ({sec.errors.length})
                    </summary>
                    <ul className="mt-1 list-disc pl-4">
                      {sec.errors.slice(0, 20).map((e, i) => (
                        <li key={i}>{e}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
