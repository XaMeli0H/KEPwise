// src/lib/marktzugang/export-server.ts — выгрузки Marktzugang (этап 5, спек
// § 12 и § 12.6): данные на момент выгрузки → немецкие листы (чек-лист BNetzA,
// Ausfüllhilfe Eigenerklärung, обложки пакетов) и сборный PDF из оригиналов.
// Только сервер; права проверяет роут до вызова.
import "server-only";
import { createHash } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { ReportDocument, ReportSection } from "@/lib/reports/document";
import type { MaSubcontractor } from "@/types/database";
import type { HeadcountRow } from "./facts";
import {
  EK_CATEGORIES,
  EK_LABEL_DE,
  coverStatusDe,
  ekColumn,
  ekYears,
  entryNumbers,
  bnetzaStaff,
  fleetEmpty,
  fleetCount,
  packageEntries,
  type EkColumn,
  type FleetCount,
  type ManualRow,
  type PackageEntry,
  type TurnoverRow,
} from "./export-model";
import { companyOrgIds, getMaState, inMaFolder, instanceLabel, restrictedPaths, type MaState } from "./query";
import { listShortName } from "./trackers";

export const EXPORT_FOOTER = "Vorbereitet mit KEPwise. KEPwise reicht nichts in Ihrem Namen ein.";
/** Сумма оригиналов, выше которой сборный PDF не собирается (§ 12.6 п. 7). */
export const PACKAGE_MAX_BYTES = 45 * 1024 * 1024;

const LEGAL_FORM_DE: Record<string, string> = {
  gmbh: "GmbH",
  ug: "UG (haftungsbeschränkt)",
  ag: "AG",
  gmbh_co_kg: "GmbH & Co. KG",
  kg: "KG",
  ohg: "OHG",
  gbr: "GbR",
  ek: "e. K.",
  einzel: "Einzelunternehmen",
  other: "andere",
};

export type ExportContext = {
  state: MaState;
  today: string;
  companyName: string;
  years: [number, number, number];
  columns: [EkColumn, EkColumn, EkColumn];
  fleet: [FleetCount, FleetCount, FleetCount];
  manualYears: number[];
  /** null — выгружающему оборот не открыт (не админ или сеанс поддержки). */
  turnover: TurnoverRow[] | null;
  subcontractors: Pick<MaSubcontractor, "id" | "name" | "address" | "drivers_count" | "pq_reg_nr">[];
  /** Сотрудников без даты начала (в численность не вошли). */
  noStart: number;
  /** Машин без «в парке с» — в прошлые годы не вошли. */
  noFleetSince: number;
  /** С какой даты фирма в KEPwise: годы раньше — неполные (QA этапа 5). */
  inKepwiseSince: string | null;
};

/** Ни одного сотрудника ни в одном столбце (и никого без даты начала). */
export function staffEmpty(ctx: Pick<ExportContext, "columns" | "noStart">): boolean {
  return ctx.noStart === 0 && ctx.columns.every((c) => c.sum.total === 0 && c.unclassified === 0);
}

const num = (n: number) => new Intl.NumberFormat("de-DE", { maximumFractionDigits: 1 }).format(n);
/** Пустое поле для руки: пустую строку рендер печатает как «—», а «—» читается как ноль. */
const BLANK = "\u00a0";
const eur = (n: number | null) =>
  n === null ? BLANK : new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR", maximumFractionDigits: 0 }).format(n);
export const dateDe = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}.${m}.${y}`;
};

/** Данные выгрузки на сегодня — заново при каждом нажатии (§ 11.10). */
export async function loadExportContext(companyId: string, today: string, companyName: string): Promise<ExportContext> {
  const supabase = await createClient();
  const state = await getMaState(companyId, today, true);
  const years = ekYears(today);
  const [y0, y1] = years;
  const [avg0, avg1, fleet0, fleet1, manual, turnover, subs, org] = await Promise.all([
    supabase.rpc("ma_headcount_avg", { p_company: companyId, p_year: y0 }),
    supabase.rpc("ma_headcount_avg", { p_company: companyId, p_year: y1 }),
    supabase.rpc("ma_fleet", { p_company: companyId, p_on: `${y0}-12-31` }),
    supabase.rpc("ma_fleet", { p_company: companyId, p_on: `${y1}-12-31` }),
    supabase.from("ma_headcount_manual").select("year, category, total, kep").eq("organization_id", companyId),
    // Оборот — RLS пускает только админа без сеанса поддержки (209, § 12.6 п. 10).
    state.rights.canSeeRestricted
      ? supabase
          .from("ma_turnover")
          .select("year, subcontractor_id, total_eur, kep_eur, through_date")
          .eq("organization_id", companyId)
      : Promise.resolve({ data: null, error: null }),
    supabase
      .from("ma_subcontractors")
      .select("id, name, address, drivers_count, pq_reg_nr")
      .eq("organization_id", companyId)
      .is("archived_at", null)
      .order("name"),
    supabase.from("organizations").select("created_at").eq("id", companyId).maybeSingle(),
  ]);
  for (const r of [avg0, avg1, fleet0, fleet1, manual, subs]) if (r.error) throw new Error(r.error.message);
  const manualRows = ((manual.data ?? []) as ManualRow[]).map((m) => ({
    ...m,
    total: Number(m.total),
    kep: m.kep === null ? null : Number(m.kep),
  }));
  const toNum = (rows: unknown) =>
    ((rows ?? []) as (HeadcountRow & { headcount: number | string })[]).map((r) => ({ ...r, headcount: Number(r.headcount) }));
  return {
    state,
    today,
    companyName: state.profile?.legal_name || companyName,
    years,
    columns: [
      ekColumn(y0, toNum(avg0.data), manualRows),
      ekColumn(y1, toNum(avg1.data), manualRows),
      ekColumn(null, toNum(state.headcount)),
    ],
    fleet: [
      fleetCount((fleet0.data ?? []) as never[]),
      fleetCount((fleet1.data ?? []) as never[]),
      fleetCount(state.fleet),
    ],
    manualYears: [...new Set(manualRows.map((m) => m.year))],
    turnover: turnover.data
      ? (turnover.data as TurnoverRow[]).map((t) => ({
          ...t,
          total_eur: t.total_eur === null ? null : Number(t.total_eur),
          kep_eur: t.kep_eur === null ? null : Number(t.kep_eur),
        }))
      : null,
    subcontractors: (subs.data ?? []) as ExportContext["subcontractors"],
    noStart: state.gaps.find((g) => g.gap === "employees_no_start")?.n ?? 0,
    noFleetSince: state.gaps.find((g) => g.gap === "vehicles_no_since")?.n ?? 0,
    inKepwiseSince: (org.data?.created_at as string | undefined)?.slice(0, 10) ?? null,
  };
}

function baseDoc(ctx: ExportContext, title: string, sections: ReportSection[], facts: { label: string; value: string }[]): ReportDocument {
  return {
    locale: "de",
    title,
    subject: ctx.companyName,
    subjectShort: ctx.companyName,
    period: `Stand: ${dateDe(ctx.today)}`,
    generatedAt: `Erstellt am ${dateDe(ctx.today)}`,
    company: ctx.companyName,
    summary: { tiles: [], facts, factsAsOf: "" },
    summaryTitle: "Überblick",
    factsTitle: "Unternehmen",
    contentsTitle: "Inhalt",
    internalMark: "intern",
    internalShort: "intern",
    timelineColumns: ["Datum", "Art", "Beschreibung"],
    photoUnavailable: "Bild nicht verfügbar",
    pageLabel: "Seite {n} von {total}",
    footerNote: EXPORT_FOOTER,
    sections,
  };
}

function companyFacts(ctx: ExportContext) {
  const p = ctx.state.profile;
  const addr = p ? [p.street, [p.postal_code, p.city].filter(Boolean).join(" ")].filter(Boolean).join(", ") : "";
  const self = "— bitte selbst eintragen";
  return [
    { label: "Firmenname laut Handelsregister", value: p?.legal_name || self },
    { label: "Rechtsform", value: p?.legal_form_code ? LEGAL_FORM_DE[p.legal_form_code] ?? p.legal_form_code : self },
    { label: "Anschrift", value: addr || self },
    { label: "Handelsregister", value: p?.hr_number ? [p.hr_number, p.hr_court].filter(Boolean).join(", ") : "—" },
    { label: "Steuernummer", value: p?.steuernummer || "—" },
    { label: "USt-IdNr.", value: p?.ust_id || "—" },
    { label: "Betriebsnummer", value: [p?.betriebsnummer, ...(p?.extra_betriebsnummern ?? [])].filter(Boolean).join(", ") || "—" },
  ];
}

// ── Ausfüllhilfe Eigenerklärung ─────────────────────────────────────────────

export function buildAusfuellhilfe(ctx: ExportContext): ReportDocument {
  const [c0, c1, c2] = ctx.columns;
  const [y0, y1, y2] = ctx.years;
  const colTitle = (c: EkColumn, y: number) =>
    c.year === null ? `aktuell (${dateDe(ctx.today)})` : `${y} Ø${c.source === "manual" ? " (manuell erfasst)" : ""}`;
  // «k. A.» (keine Angabe) — «в KEP» не вносили; не ноль (QA этапа 5).
  const pair = (x: { total: number; kep: number | null }) => `${num(x.total)} / ${x.kep === null ? "k. A." : num(x.kep)}`;
  const cell = (c: EkColumn, k: (typeof EK_CATEGORIES)[number]) => pair(c.cells[k]);
  const staffRows = EK_CATEGORIES.map((k) => [EK_LABEL_DE[k], cell(c0, k), cell(c1, k), cell(c2, k)]);
  staffRows.push(["Summe", pair(c0.sum), pair(c1.sum), pair(c2.sum)]);

  const notes: string[] = [
    "Je Zelle: gesamt / davon im KEP-Bereich (Fahrer, Disponenten, Vorarbeiter, Transport- und Fuhrparkleitung).",
    `${y0} und ${y1}: jahresdurchschnittlich beschäftigte Personen (Mittel aus 12 Monatsenden), aktuell: Stand ${dateDe(ctx.today)}.`,
  ];
  const unclassified = ctx.columns.map((c, i) => (c.unclassified > 0 ? `${[y0, y1, "aktuell"][i]}: ${num(c.unclassified)}` : "")).filter(Boolean);
  if (unclassified.length) notes.push(`Unvollständig — ohne Beschäftigungsart, nicht zugeordnet: ${unclassified.join("; ")}.`);
  if (ctx.noStart > 0) notes.push(`Unvollständig — ${ctx.noStart} Beschäftigte ohne Eintrittsdatum sind nicht enthalten.`);
  // Ни одного человека — нули выглядят как настоящие цифры (QA 30.09), как и пустой парк ниже.
  if (staffEmpty(ctx)) notes.push("Unvollständig — in KEPwise sind keine Beschäftigten erfasst; die Nullen bitte selbst prüfen.");
  // Прошлые годы — по сегодняшней карточке: смена типа или должности в году не видна.
  if (c0.source === "average" || c1.source === "average") {
    notes.push("Vorjahre berechnet mit der heutigen Beschäftigungsart und Tätigkeit; Wechsel im Jahr bitte manuell erfassen.");
  }
  if (ctx.inKepwiseSince) {
    const early = [c0, c1].filter((c) => c.source === "average" && c.year !== null && ctx.inKepwiseSince! > `${c.year}-01-01`).map((c) => c.year);
    if (early.length) {
      notes.push(
        `Unvollständig — das Unternehmen wird erst seit ${dateDe(ctx.inKepwiseSince)} in KEPwise geführt; ausgeschiedene Beschäftigte für ${early.join(" und ")} fehlen, bitte manuell erfassen.`,
      );
    }
  }

  const [f0, f1, f2] = ctx.fleet;
  const fleetRows = [
    ["bis 3,5 t zGM", String(f0.light), String(f1.light), String(f2.light)],
    ["über 3,5 t zGM", String(f0.heavy), String(f1.heavy), String(f2.heavy)],
  ];
  const fleetNotes = [`${y0} und ${y1}: Stand 31.12.; aktuell: ${dateDe(ctx.today)}. Nur im KEP-Bereich eingesetzte Fahrzeuge.`];
  // Машины без «в парке с» в прошлые годы не попадают (П11) — ноль тогда не правда.
  if (ctx.noFleetSince > 0) {
    fleetNotes.push(`Unvollständig — ${ctx.noFleetSince} Fahrzeuge ohne Datum „im Bestand seit“ sind in ${y0} und ${y1} nicht enthalten.`);
  }
  if (fleetEmpty(ctx.state.fleet)) fleetNotes.push("Unvollständig — in KEPwise sind keine Fahrzeuge erfasst; die Nullen bitte selbst prüfen.");
  const unknownFleet = ctx.fleet.some((f) => f.unknown > 0);
  if (unknownFleet) fleetNotes.push(`Unvollständig — Fahrzeuge ohne Gewichtsangabe: ${ctx.fleet.map((f) => f.unknown).join(" / ")}.`);

  const sections: ReportSection[] = [
    {
      id: "hint",
      title: "Hinweis",
      internal: false,
      personal: false,
      blocks: [
        {
          kind: "note",
          text: "Ausfüllhilfe: Bitte die Angaben in das Formular PQ-KEP (Eigenerklärung v15.2, Eigenerklärung Umsätze v1.2) übertragen und dort unterschreiben. Dieses Blatt selbst ist keine Erklärung.",
        },
      ],
    },
    {
      id: "staff",
      title: "Beschäftigte",
      internal: false,
      personal: false,
      blocks: [
        { kind: "table", columns: ["Kategorie", colTitle(c0, y0), colTitle(c1, y1), colTitle(c2, y2)], rows: staffRows },
        ...notes.map((text) => ({ kind: "note" as const, text })),
      ],
    },
    {
      id: "fleet",
      title: "Fahrzeuge",
      internal: false,
      personal: false,
      blocks: [
        { kind: "table", columns: ["Fahrzeuge", `${y0}`, `${y1}`, "aktuell"], rows: fleetRows },
        ...fleetNotes.map((text) => ({ kind: "note" as const, text })),
      ],
    },
    {
      id: "subs",
      title: "Nachunternehmer",
      internal: false,
      personal: false,
      blocks: ctx.subcontractors.length
        ? [
            {
              kind: "table",
              columns: ["Name", "Anschrift", "Fahrer", "PQ-KEP-Nr."],
              rows: ctx.subcontractors.map((s) => [s.name, s.address || "", s.drivers_count === null ? "" : String(s.drivers_count), s.pq_reg_nr || "—"]),
            },
          ]
        : [{ kind: "note", text: "Keine Nachunternehmer erfasst — bitte prüfen." }],
    },
    {
      id: "turnover",
      title: "Umsätze",
      internal: false,
      personal: false,
      blocks: turnoverBlocks(ctx),
    },
  ];
  return baseDoc(ctx, "Angaben zur Eigenerklärung PQ-KEP — Ausfüllhilfe", sections, companyFacts(ctx));
}

function turnoverBlocks(ctx: ExportContext): ReportSection["blocks"] {
  const [y0, y1, y2] = ctx.years;
  if (ctx.turnover === null) {
    // Не админ: поля для руки, без цифр (§ 12.6 п. 10, 14).
    return [
      { kind: "table", columns: ["Jahr", "Gesamtumsatz", "davon KEP"], rows: [[`${y0}`, BLANK, BLANK], [`${y1}`, BLANK, BLANK], [`seit 01.01.${y2}`, BLANK, BLANK]] },
      { kind: "note", text: "Umsätze trägt die Geschäftsführung ein." },
    ];
  }
  const own = (y: number) => ctx.turnover!.find((t) => t.year === y && !t.subcontractor_id) ?? null;
  // «bis» — у любого года, закрытого не итогом: сумма «с 01.01. по 15.09.» после
  // Нового года не должна печататься как годовой оборот (QA этапа 5).
  const label = (y: number, current: boolean) => {
    const through = own(y)?.through_date;
    const partial = through && through < `${y}-12-31`;
    return current ? `seit 01.01.${y}${through ? ` bis ${dateDe(through)}` : ""}` : `${y}${partial ? ` (nur bis ${dateDe(through!)})` : ""}`;
  };
  const rows = [
    [label(y0, false), eur(own(y0)?.total_eur ?? null), eur(own(y0)?.kep_eur ?? null)],
    [label(y1, false), eur(own(y1)?.total_eur ?? null), eur(own(y1)?.kep_eur ?? null)],
    [label(y2, true), eur(own(y2)?.total_eur ?? null), eur(own(y2)?.kep_eur ?? null)],
  ];
  const blocks: ReportSection["blocks"] = [{ kind: "table", columns: ["Jahr", "Gesamtumsatz", "davon KEP"], rows }];
  const subRows = ctx.subcontractors
    .map((s) => {
      const a = ctx.turnover!.find((t) => t.subcontractor_id === s.id && t.year === y1);
      const b = ctx.turnover!.find((t) => t.subcontractor_id === s.id && t.year === y2);
      return a || b ? [s.name, eur(a?.total_eur ?? null), eur(b?.total_eur ?? null)] : null;
    })
    .filter((r): r is string[] => r !== null);
  if (subRows.length) blocks.push({ kind: "table", title: "Umsätze an Nachunternehmer", columns: ["Nachunternehmer", `${y1}`, `${y2}`], rows: subRows });
  else if (ctx.subcontractors.length) blocks.push({ kind: "note", text: "Umsätze an Nachunternehmer: bitte selbst eintragen." });
  return blocks;
}

// ── BNetzA: чек-лист онлайн-формы ───────────────────────────────────────────

export function buildBnetzaChecklist(ctx: ExportContext, entries: PackageEntry[]): ReportDocument {
  const { state } = ctx;
  const p = state.profile;
  const nums = entryNumbers(entries);
  const staff = bnetzaStaff(state.headcount);
  const noFleet = fleetEmpty(state.fleet);
  const businessNotes: string[] = [];
  if (staffEmpty(ctx)) businessNotes.push("Unvollständig — in KEPwise sind keine Beschäftigten erfasst; die Nullen bitte selbst prüfen.");
  if (ctx.noStart > 0) businessNotes.push(`Unvollständig — ${ctx.noStart} Beschäftigte ohne Eintrittsdatum sind nicht enthalten.`);
  const untyped = state.headcount.filter((r) => r.category === "unknown").reduce((n, r) => n + r.headcount, 0);
  if (untyped > 0) businessNotes.push(`Davon ohne Beschäftigungsart: ${num(untyped)} — bitte prüfen.`);
  if (!noFleet && ctx.fleet[2].unknown > 0) {
    businessNotes.push(`Unvollständig — ${ctx.fleet[2].unknown} Fahrzeuge ohne Gewichtsangabe sind nicht zugeordnet.`);
  }
  const self = "— bitte selbst eintragen";
  const directors = state.directors.filter((d) => (!d.until || d.until >= ctx.today) && (!d.since || d.since <= ctx.today));
  const route = p?.bnetza_route;
  const sections: ReportSection[] = [
    {
      id: "company",
      title: "Angaben zum Unternehmen",
      internal: false,
      personal: false,
      blocks: [
        {
          kind: "kv",
          rows: [
            ...companyFacts(ctx),
            { label: "Ansprechpartner", value: [p?.contact_name, p?.contact_function].filter(Boolean).join(", ") || self },
            { label: "Telefon / E-Mail", value: [p?.contact_phone, p?.contact_email].filter(Boolean).join(" / ") || self },
            { label: "ELSTER-Unternehmenskonto", value: p?.elster_ready ? "vorhanden" : "prüfen" },
          ],
        },
      ],
    },
    {
      id: "directors",
      title: "Geschäftsführer / Vertretungsberechtigte",
      internal: false,
      personal: false,
      blocks: directors.length
        ? [
            { kind: "table", columns: ["Name", "seit"], rows: directors.map((d) => [d.full_name, d.since ? dateDe(d.since) : ""]) },
            { kind: "note", text: "Geburtsdatum, Anschrift und weitere Angaben der Geschäftsführer: bitte selbst eintragen." },
          ]
        : [{ kind: "note", text: "Keine Geschäftsführer erfasst — bitte im Unternehmensprofil ergänzen." }],
    },
    {
      id: "business",
      title: "Tätigkeit",
      internal: false,
      personal: false,
      blocks: [
        {
          kind: "kv",
          rows: [
            { label: "Beschäftigte (aktuell)", value: `${num(staff.total)}, davon im KEP-Bereich ${num(staff.kep)}` },
            {
              label: "Fahrzeuge bis / über 3,5 t",
              value: noFleet ? "keine Fahrzeuge in KEPwise erfasst — bitte selbst eintragen" : `${ctx.fleet[2].light} / ${ctx.fleet[2].heavy}`,
            },
            { label: "Nachunternehmer", value: ctx.subcontractors.length ? ctx.subcontractors.map((s) => s.name).join(", ") : "keine erfasst — bitte prüfen" },
            {
              label: "Auftraggeber (Vfg. 42/2026 Z. 2)",
              value: (p?.clients ?? []).length ? `${p!.clients.join(", ")} — Anschrift bitte selbst eintragen` : "Auftraggeber im Profil angeben",
            },
            {
              label: "Antragsweg",
              value:
                route === "license"
                  ? "Variante A — Erlaubnis nach GüKG / EU-Lizenz"
                  : route === "documents"
                    ? "Variante B — Nachweise (Führungszeugnis, Steuern, Schuldnerverzeichnis …)"
                    : "Variante wählen (A: GüKG/EU-Lizenz, B: Nachweise)",
            },
          ],
        },
        // Пробелы — не нули: этот лист переносят в анкету BNetzA (QA 29.09, E1).
        ...businessNotes.map((text) => ({ kind: "note" as const, text })),
      ],
    },
    {
      id: "uploads",
      title: "Unterlagen für den Upload",
      internal: false,
      personal: false,
      blocks: [
        {
          kind: "table",
          columns: ["Nr.", "Unterlage", "Status"],
          rows: entries.map((e, i) => [nums[i], entryTitle(ctx, e), coverStatusDe(e, dateDe)]),
        },
        { kind: "note", text: "Die Dateien werden einzeln heruntergeladen — das Online-Formular nimmt sie einzeln entgegen." },
      ],
    },
  ];
  return baseDoc(ctx, "BNetzA Anbieterverzeichnis — Checkliste für das Online-Formular", sections, companyFacts(ctx));
}

export function entryTitle(ctx: ExportContext, e: PackageEntry): string {
  const names = e.docTypes.map((c) => ctx.state.catalog.docTypes.get(c)?.name_de ?? c).join(" oder ");
  const type = ctx.state.catalog.docTypes.get(e.docTypes[0]);
  const inst = type && e.instanceKey ? instanceLabel(type.instance_kind, e.instanceKey, ctx.state.catalog, ctx.state.directors) : "";
  return inst ? `${names} — ${inst}` : names;
}

// ── Пакеты PQ-KEP / Auftraggeber ─────────────────────────────────────────────────────

export function listEntries(ctx: ExportContext, list: string): PackageEntry[] {
  const tracker = ctx.state.trackers.find((t) => t.list.code === list);
  if (!tracker) return [];
  return packageEntries(tracker, ctx.state.documents, { canSeeRestricted: ctx.state.rights.canSeeRestricted });
}

export function buildPackageCover(
  ctx: ExportContext,
  list: string,
  entries: PackageEntry[],
  skipped: ReadonlySet<string>,
  complete: boolean,
  noFile: ReadonlySet<string> = new Set(),
): ReportDocument {
  const nums = entryNumbers(entries);
  const rows = entries.map((e, i) => {
    // Файла в KEPwise нет (запись без файла) — дошлют; есть, но в PDF не
    // встраивается (зашифрован, docx) — лежит отдельным файлом рядом.
    const status =
      e.docId && noFile.has(e.docId)
        ? "wird gesondert nachgereicht"
        : e.docId && skipped.has(e.docId)
          ? "Dokument separat beigefügt"
          : coverStatusDe(e, dateDe);
    return [nums[i], entryTitle(ctx, e), status];
  });
  const notes = [
    "Soweit Originale elektronisch signiert sind, liegen sie zusätzlich als einzelne Dateien bei; dieses Gesamt-PDF dient der Übersicht.",
  ];
  if (!complete) notes.unshift("Unterlagen unvollständig — fehlende Unterlagen werden nachgereicht.");
  return baseDoc(
    ctx,
    `Unterlagen ${listShortName(list)}`,
    [
      {
        id: "list",
        title: "Unterlagen",
        internal: false,
        personal: false,
        blocks: [{ kind: "table", columns: ["Nr.", "Unterlage", "Status"], rows }, ...notes.map((text) => ({ kind: "note" as const, text }))],
      },
    ],
    companyFacts(ctx),
  );
}

// ── Оригиналы ────────────────────────────────────────────────────────────────

export const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export type Original = { docId: string; path: string; bytes: Uint8Array; sha256: string };

/** Файлы документов — служебным ключом ПОСЛЕ гарда и сверки папки компании. */
export async function readOriginals(companyId: string, docIds: readonly string[], docs: MaState["documents"]): Promise<Original[]> {
  const orgIds = await companyOrgIds(companyId);
  const admin = createAdminClient();
  // Открытая строка с путём закрытого документа — не его оригинал (QA 29.09, S2).
  const openPaths = docIds.map((id) => docs.find((d) => d.id === id)).filter((d) => d?.file_path && !d.restricted).map((d) => d!.file_path as string);
  const closed = await restrictedPaths(orgIds, openPaths);
  const out: Original[] = [];
  for (const id of docIds) {
    const doc = docs.find((d) => d.id === id);
    if (!doc?.file_path || !inMaFolder(doc.file_path, orgIds, true)) continue;
    if (!doc.restricted && closed.has(doc.file_path)) continue;
    const { data } = await admin.storage.from("documents").download(doc.file_path);
    if (!data) continue;
    const bytes = new Uint8Array(await data.arrayBuffer());
    out.push({ docId: id, path: doc.file_path, bytes, sha256: sha256(bytes) });
  }
  return out;
}

/**
 * Сборный PDF: обложка + оригиналы. Не встраивается (зашифрованный, docx,
 * битый) — пропускается, вызывающий пишет это на обложке (§ 12.6 п. 7).
 */
export async function mergeOriginals(originals: readonly Original[]): Promise<{ parts: Uint8Array[]; skipped: Set<string> }> {
  const skipped = new Set<string>();
  const parts: Uint8Array[] = [];
  for (const o of originals) {
    try {
      const out = await PDFDocument.create();
      if (isPdf(o.bytes)) {
        const src = await PDFDocument.load(o.bytes, { updateMetadata: false });
        const pages = await out.copyPages(src, src.getPageIndices());
        for (const pg of pages) out.addPage(pg);
      } else if (isJpeg(o.bytes) || isPng(o.bytes) || isHeic(o.bytes)) {
        // HEIC с iPhone (записи прежнего модуля — новые загрузки браузер уже
        // переводит в JPEG) — в JPEG на сервере, pdf-lib HEIC не встраивает.
        const bytes = isHeic(o.bytes) ? await heicToJpeg(o.bytes) : o.bytes;
        const img = isPng(bytes) ? await out.embedPng(bytes) : await out.embedJpg(bytes);
        // A4 по ширине, пропорции сохраняются.
        const w = 595;
        const h = Math.round((img.height / img.width) * w);
        const page = out.addPage([w, h]);
        page.drawImage(img, { x: 0, y: 0, width: w, height: h });
      } else {
        skipped.add(o.docId);
        continue;
      }
      parts.push(await out.save());
    } catch {
      skipped.add(o.docId);
    }
  }
  return { parts, skipped };
}

export async function concatPdfs(pdfs: readonly Uint8Array[]): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  for (const bytes of pdfs) {
    const src = await PDFDocument.load(bytes, { updateMetadata: false });
    const pages = await out.copyPages(src, src.getPageIndices());
    for (const pg of pages) out.addPage(pg);
  }
  return out.save();
}

const isPdf = (b: Uint8Array) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46;
const isJpeg = (b: Uint8Array) => b[0] === 0xff && b[1] === 0xd8;
const isPng = (b: Uint8Array) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
/** HEIF/HEIC: коробка `ftyp` с брендом heic/heix/hevc/mif1 (фото iPhone). */
export const isHeic = (b: Uint8Array) => {
  if (b.length < 12) return false;
  const box = String.fromCharCode(...b.slice(4, 12));
  return /^ftyp(heic|heix|hevc|hevx|mif1|msf1)$/.test(box);
};

async function heicToJpeg(bytes: Uint8Array): Promise<Uint8Array> {
  const { default: convert } = await import("heic-convert");
  const out = await convert({ buffer: Buffer.from(bytes), format: "JPEG", quality: 0.85 });
  return new Uint8Array(out);
}

/** Цифры для снимка — без оборота (он отдельной колонкой, § 12.6 п. 10). */
export function snapshotFigures(ctx: ExportContext) {
  return {
    as_of: ctx.today,
    years: ctx.years,
    staff: ctx.columns.map((c) => ({ year: c.year, source: c.source, cells: c.cells, sum: c.sum, unclassified: c.unclassified })),
    fleet: ctx.fleet,
    no_start: ctx.noStart,
    no_fleet_since: ctx.noFleetSince,
    subcontractors: ctx.subcontractors.map((s) => ({ name: s.name, drivers: s.drivers_count, pq_reg_nr: s.pq_reg_nr })),
    profile: companyFacts(ctx),
  };
}
