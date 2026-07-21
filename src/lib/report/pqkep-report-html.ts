// src/lib/report/pqkep-report-html.ts — чистый билдер печатного отчёта
// «PQ-KEP Bereitschaftsbericht»: PqReportData → самодостаточный HTML, без I/O.
// Вёрстка и стили — по утверждённому макету
// docs/superpowers/specs/assets/pqkep-report-mockup.html (страницы 1–5).
// Язык отчёта — всегда немецкий (документ для переноса в портал pq-kep.de),
// поэтому строки — немецкие константы, не i18n (в отличие от damage-report-html,
// который локализуется под зрителя). Экран-vs-печать — по образцу damage-report-html:
// самодостаточный документ с инлайн-CSS, экранные кнопки в .noprint, @media print
// прячет их и убирает фон/тени; страницы .paper = A4 (210mm × min 277mm,
// page-break-after: always), на экране ужимаются через max-width: 100%.
// § 2a (Ausweismitführungspflicht): заметка о покрытии письменных уведомлений
// на стр. 2 после «Sofort handeln» (см. noticesNote) — этап 5.
import { NACHWEIS_RULES, worstNachweisStatus } from "@/lib/pqkep/nachweise";
import type { NachweisCycle, NachweisStatus } from "@/lib/pqkep/nachweise";
import type { EmploymentType, PqDocumentType } from "@/types/database";
import type { PqReportData } from "./pqkep-report-data";

// ——— немецкие константы (формулировки — из утверждённого макета) ———

const DOC_NAME_DE: Record<PqDocumentType, string> = {
  handelsregister: "Handelsregisterauszug",
  gewerbeanmeldung: "Gewerbeanmeldung",
  bnetza: "Anbieterverzeichnis Bundesnetzagentur (§ 4 PostModG)",
  ihk: "IHK-Mitgliedsbescheinigung",
  finanzamt: "Bescheinigung in Steuersachen (Finanzamt)",
  krankenkasse: "UB Krankenkasse",
  bg_verkehr: "Qualifizierte UB der BG Verkehr",
  gzr: "Auszug Gewerbezentralregister",
  eigenerklaerungen: "Eigenerklärungen (unterzeichnet)",
  gueterkraft_lizenz: "Güterkraftverkehrslizenz",
};

const CYCLE_DE: Record<NachweisCycle, string> = {
  quarterly: "alle 3 Monate!",
  yearly: "jährlich",
  on_change: "bei Änderung",
  until_expiry: "bis Gültigkeitsende",
};

// Порядок и подписи строк матрицы — как в анкете Eigenerklärungen v15.1.
const CATEGORY_ROWS_DE: [EmploymentType, string][] = [
  ["full_time", "Vollzeitkräfte"],
  ["part_time", "Teilzeitkräfte"],
  ["temporary", "vorübergehend Beschäftigte"],
  ["lent_out", "verliehene Beschäftigte"],
  ["mini_job", "nicht sozialversicherungspflichtige Beschäftigte (Minijobber)"],
];
const OTHER_CATEGORY_ROWS_DE: [EmploymentType, string][] = [
  ["borrowed", "überlassene / entliehene Beschäftigte"],
  ["managing_director", "Geschäftsführer ausführend tätig"],
];

const FOOT_CREATED = "Erstellt mit KEPwise am";
const FOOT_SUBMIT = "Die Einreichung bei pq-kep.de erfolgt durch das Unternehmen";
const FOOT_STRUKTUR = "Struktur: Eigenerklärungen 3.1.2_111_v15.1";

// Ampel-цвета «бумаги» (светлая печать) — из макета.
const DOT = { ok: "#059669", warn: "#d97706", bad: "#dc2626", mut: "#9aa8ba" } as const;
const TEXT_WARN = "#b45309";
const TEXT_BAD = "#dc2626";

// ——— утилиты ———

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

const NUM_DE = new Intl.NumberFormat("de-DE");

/** Центы → «1.234.567 €» (немецкая группировка, целые евро); null → «—». */
function euroFromCents(cents: number | null | undefined): string {
  return cents == null ? "—" : `${NUM_DE.format(Math.round(cents / 100))} €`;
}

/** YYYY-MM-DD → DD.MM.YYYY; null/пусто → «—». */
function dateDe(iso: string | null | undefined): string {
  if (!iso) return "—";
  const [y, m, d] = iso.split("-");
  return `${d}.${m}.${y}`;
}

function daysUntil(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 86_400_000);
}

/** Пустые значения профиля печатаем прочерком — поле в анкете есть всегда. */
function dash(value: string | null | undefined): string {
  return value && value.trim() ? esc(value) : "—";
}

// ——— строительные блоки страниц ———

function pfoot(page: number, stichtag: string, withStruktur: boolean): string {
  return (
    `<div class="pfoot"><span>${FOOT_CREATED} ${stichtag}</span>` +
    `<span>${FOOT_SUBMIT}${withStruktur ? ` · ${FOOT_STRUKTUR}` : ""}</span>` +
    `<span>Seite ${page}/5</span></div>`
  );
}

type ChipKind = "ok" | "warn" | "bad";
const CHIP_STYLE: Record<ChipKind, { bg: string; fg: string }> = {
  ok: { bg: "rgba(16,185,129,.13)", fg: "#34d399" },
  warn: { bg: "rgba(245,158,11,.14)", fg: "#fbbf24" },
  bad: { bg: "rgba(239,68,68,.15)", fg: "#f87171" },
};

function chip(kind: ChipKind, html: string): string {
  const s = CHIP_STYLE[kind];
  return `<span class="chip" style="background:${s.bg}; color:${s.fg}"><span class="dot" style="background:${s.fg}"></span>${html}</span>`;
}

function sect(title: string): string {
  return `<div class="sect">${title}</div>`;
}

function cHead(title: string, metaHtml: string): string {
  return `<div class="c-head"><h4>${title}</h4><div class="meta">${metaHtml}</div></div>`;
}

function fieldRowHtml(label: string, valueHtml: string): string {
  return `<div class="fieldrow"><label>${label}</label><div class="val auto">${valueHtml}</div></div>`;
}

function fieldRow(label: string, value: string | null | undefined): string {
  return fieldRowHtml(label, dash(value));
}

/** Худший статус по каждому из 10 типов (несколько касс → один Ampel-пункт). */
function worstByType(data: PqReportData): Map<PqDocumentType, NachweisStatus> {
  const grouped = new Map<PqDocumentType, NachweisStatus[]>();
  for (const n of data.nachweise) {
    const list = grouped.get(n.docType) ?? [];
    list.push(n.status);
    grouped.set(n.docType, list);
  }
  return new Map([...grouped].map(([docType, list]) => [docType, worstNachweisStatus(list)]));
}

// ——— Стр. 1: обложка ———

function coverPage(data: PqReportData, docOk: number, docTotal: number): string {
  const p = data.readiness.percent;
  const stichtag = dateDe(data.generatedAt);
  const missing = data.driversMissing.length;
  const unknown = data.yearData.unknownCount;
  const orgLine =
    esc(data.orgName) +
    (data.profile?.city ? ` · ${esc(data.profile.city)}` : "") +
    (data.profile?.clients.length ? `<br>Auftraggeber: ${esc(data.profile.clients.join(", "))}` : "");
  const chips = [
    chip("ok", `Fuhrpark: ${data.summary.vehicles.total} Fahrzeuge erfasst`),
    unknown > 0
      ? chip("warn", `Personal: ${unknown} von ${data.summary.employees.total} ohne Kategorie`)
      : chip("ok", `Personal: ${data.summary.employees.total} Beschäftigte kategorisiert`),
    chip(docOk === docTotal ? "ok" : "warn", `Nachweise: ${docOk} von ${docTotal} aktuell`),
    missing > 0
      ? chip("bad", `${missing} Fahrer ohne gültigen Ausweis`)
      : chip("ok", "Alle Fahrer-Ausweise gültig"),
  ].join("");
  return `<div class="paper cover">
  <div class="cover-top">
    <div class="kwmark">KEP<i>wise</i></div>
    <span class="chip" style="background:#1c2f54; color:#b9c6dc">Stichtag ${stichtag}</span>
  </div>
  <h3>PQ-KEP Bereitschafts&shy;bericht</h3>
  <div class="org">${orgLine}</div>
  <div class="ringrow">
    <div class="ring" style="background:conic-gradient(#34d399 0 ${p}%, #2a3f6b ${p}% 100%)"><div><div><b>${p}%</b><small>bereit</small></div></div></div>
    <div class="cover-stats">${chips}</div>
  </div>
  ${pfoot(1, stichtag, false)}
</div>`;
}

// ——— Стр. 2: Statusübersicht ———

function nachweisRow(data: PqReportData, n: PqReportData["nachweise"][number]): string {
  const rule = NACHWEIS_RULES[n.docType];
  let cyc = CYCLE_DE[rule.cycle];
  if (n.docType === "gueterkraft_lizenz" && n.status !== "not_required" && data.summary.vehicles.over > 0) {
    cyc += ` · nötig: ${data.summary.vehicles.over} Fzg. ab 3,5 t`;
  }
  const name = `${DOC_NAME_DE[n.docType]}${n.label ? ` (${esc(n.label)})` : ""} <span class="cyc">· ${cyc}</span>`;
  let dot: string = DOT.ok;
  let nameStyle = "";
  let statusHtml = "";
  switch (n.status) {
    case "ok":
      statusHtml =
        rule.cycle === "until_expiry" && n.validUntil
          ? `gültig bis ${dateDe(n.validUntil)} ✓`
          : rule.cycle === "on_change"
            ? "aktuell ✓"
            : `${dateDe(n.issuedOn)} ✓`;
      break;
    case "expiring":
      dot = DOT.warn;
      nameStyle = ' style="font-weight:700"';
      statusHtml = `<span style="color:${TEXT_WARN}; font-weight:700">fällig in ${n.validUntil ? daysUntil(data.generatedAt, n.validUntil) : "?"} Tagen</span>`;
      break;
    case "expired":
      dot = DOT.bad;
      nameStyle = ' style="font-weight:700"';
      statusHtml = `<span style="color:${TEXT_BAD}; font-weight:700">abgelaufen${n.validUntil ? ` ${dateDe(n.validUntil)}` : ""}</span>`;
      break;
    case "missing":
      dot = DOT.bad;
      nameStyle = ' style="font-weight:700"';
      statusHtml = `<span style="color:${TEXT_BAD}; font-weight:700">fehlt — besorgen</span>`;
      break;
    case "not_required":
      dot = DOT.mut;
      statusHtml = '<span style="color:#6b7789">nicht nötig</span>';
      break;
  }
  return `<tr><td${nameStyle}><span class="ampel" style="background:${dot}"></span>${name}</td><td>${statusHtml}</td></tr>`;
}

/** «Sofort handeln» — из readiness.tasks (red+yellow); водители — пофамильно. */
function actionRows(data: PqReportData): string {
  const rows: string[] = [];
  const dotFor = (severity: "red" | "yellow") => (severity === "red" ? DOT.bad : DOT.warn);
  for (const task of data.readiness.tasks) {
    if (task.key === "ausweis") {
      for (const drv of data.driversMissing) {
        rows.push(
          drv.reason === "expired"
            ? `<tr><td><span class="ampel" style="background:${DOT.bad}"></span><b>${esc(drv.name)}</b> — KEP-Ausweis abgelaufen</td><td>vor Prüfung erneuern</td></tr>`
            : `<tr><td><span class="ampel" style="background:${DOT.bad}"></span><b>${esc(drv.name)}</b> — KEP-Ausweis fehlt</td><td>beim Auftraggeber beantragen</td></tr>`,
        );
      }
      continue;
    }
    const dot = dotFor(task.severity);
    if (task.docType) {
      const name = DOC_NAME_DE[task.docType];
      if (task.severity === "yellow") {
        // Срок — ближайший validUntil среди expiring-записей этого типа.
        const due = data.nachweise
          .filter((n) => n.docType === task.docType && n.status === "expiring" && n.validUntil)
          .map((n) => n.validUntil!)
          .sort()[0];
        rows.push(
          `<tr><td><span class="ampel" style="background:${dot}"></span><b>${name}</b> — Folgebescheinigung anfordern</td><td>${due ? `bis ${dateDe(due)}` : "zeitnah"}</td></tr>`,
        );
      } else {
        const expired = task.labelKey === "pqTaskDocExpired";
        rows.push(
          `<tr><td><span class="ampel" style="background:${dot}"></span><b>${name}</b> — ${expired ? "abgelaufen" : "fehlt"}</td><td>${expired ? "umgehend erneuern" : "beantragen"}</td></tr>`,
        );
      }
      continue;
    }
    switch (task.key) {
      case "unknown-employees":
        rows.push(
          `<tr><td><span class="ampel" style="background:${dot}"></span><b>Personal</b> — ${task.count ?? 0} Beschäftigte ohne Kategorie</td><td>in KEPwise kategorisieren</td></tr>`,
        );
        break;
      case "revenue":
        rows.push(
          `<tr><td><span class="ampel" style="background:${dot}"></span><b>Umsätze</b> — Angaben unvollständig</td><td>unter /pqkep/data ergänzen</td></tr>`,
        );
        break;
      case "ausweis-notices":
        rows.push(
          `<tr><td><span class="ampel" style="background:${dot}"></span><b>Fahrer</b> — ${task.count ?? 0} ohne § 2a-Hinweis</td><td>Hinweis aushändigen</td></tr>`,
        );
        break;
      case "profile":
        rows.push(
          `<tr><td><span class="ampel" style="background:${dot}"></span><b>Unternehmensdaten</b> — unvollständig</td><td>PQ-Profil vervollständigen</td></tr>`,
        );
        break;
    }
  }
  if (rows.length === 0) {
    rows.push(
      `<tr><td><span class="ampel" style="background:${DOT.ok}"></span>Alle Prüfpunkte erfüllt ✓</td><td></td></tr>`,
    );
  }
  return rows.join("");
}

/** § 2a SchwarzArbG: заметка о покрытии письменных Mitarbeiter-Hinweise, сразу
 * после «Sofort handeln». drivers === 0 → блок скрываем целиком (вопрос
 * неприменим, «0 von 0» только бы запутал); поле опционально в PqReportData. */
function noticesNote(data: PqReportData): string {
  const nc = data.noticesCoverage;
  if (!nc || nc.drivers === 0) return "";
  return `<div class="c-note" style="margin-top:8px">§ 2a SchwarzArbG (Ausweismitführungspflicht): schriftliche Mitarbeiter-Hinweise dokumentiert für ${nc.notified} von ${nc.drivers} Fahrern.</div>`;
}

function statusPage(data: PqReportData, docOk: number, docTotal: number): string {
  const stichtag = dateDe(data.generatedAt);
  const open = docTotal - docOk;
  const missing = data.driversMissing.length;
  return `<div class="paper">
  ${cHead("Statusübersicht", `${esc(data.orgName)}<br>Stichtag ${stichtag} · erstellt mit KEPwise`)}
  <div class="c-summary">
    <div class="c-tile"><b>${data.readiness.percent}%</b><span>PQ-Bereitschaft</span></div>
    <div class="c-tile${open > 0 ? " warn" : ""}"><b>${open}/${docTotal}</b><span>Nachweise offen</span></div>
    <div class="c-tile${missing > 0 ? " bad" : ""}"><b>${missing}</b><span>Fahrer ohne Ausweis</span></div>
  </div>
  ${sect("Nachweise (Aktualisierungszyklus laut Grundlagen 4.1)")}
  <table class="c-doc">${data.nachweise.map((n) => nachweisRow(data, n)).join("")}</table>
  ${sect("Sofort handeln")}
  <table class="c-doc">${actionRows(data)}</table>
  ${noticesNote(data)}
  ${pfoot(2, stichtag, false)}
</div>`;
}

// ——— Стр. 3: Datenblatt Unternehmen ———

function companyPage(data: PqReportData): string {
  const stichtag = dateDe(data.generatedAt);
  const p = data.profile;
  let hrValue = "—";
  if (p) {
    if (p.hr_registered) {
      const details = [p.hr_number, p.hr_court].filter((s) => s && s.trim()).join(", ");
      hrValue = `ja ☒${details ? ` &nbsp;·&nbsp; ${esc(details)}` : ""}`;
    } else {
      hrValue = "nein ☐";
    }
  }
  const plzOrt = p ? [p.postal_code, p.city].filter((s) => s && s.trim()).join(" ") : "";
  const branches = p
    ? p.branches.length
      ? esc(p.branches.map((b) => `${b.street}, ${b.postal_code} ${b.city}`).join(" · "))
      : "keine"
    : "—";
  return `<div class="paper">
  ${cHead("Datenblatt — Informationen zum Unternehmen", `${FOOT_STRUKTUR}<br>zum Übertragen in das Portal pq-kep.de`)}
  ${sect("Informationen zum Unternehmen")}
  ${fieldRow("Name des Unternehmens", data.orgName)}
  ${fieldRow("Rechtsform", p?.legal_form)}
  ${fieldRowHtml("Im Handelsregister eingetragen", hrValue)}
  ${fieldRow("Straße / Nr.", p?.street)}
  ${fieldRow("PLZ / Ort", plzOrt)}
  ${fieldRow("Homepage", p?.homepage)}
  ${fieldRowHtml("Niederlassungen", branches)}
  ${sect("Kontaktdaten Ansprechpartner")}
  ${fieldRow("Name, Vorname", p?.contact_name)}
  ${fieldRow("Funktion", p?.contact_function)}
  ${fieldRow("Telefonnummer", p?.contact_phone)}
  ${fieldRow("E-Mail-Adresse", p?.contact_email)}
  ${sect("Name des Auftraggebers")}
  ${fieldRowHtml("&nbsp;", p?.clients.length ? esc(p.clients.join(", ")) : "—")}
  <div class="srcnote"><span class="auto">automatisch aus dem PQ-Profil der Organisation (/pqkep/profile)</span></div>
  ${pfoot(3, stichtag, true)}
</div>`;
}

// ——— Стр. 4: Personal-матрица + Fahrzeuge ———

function headcountCells(data: PqReportData, category: EmploymentType): string {
  return data.yearData.years
    .map((year) => {
      const counts = data.yearData.headcounts[year]?.[category] ?? { total: 0, kep: 0 };
      const override = data.yearData.overrides[year]?.find((o) => o.category === category);
      const totalCls = override && override.total_count !== null ? "manual" : "auto";
      const kepCls = override && override.kep_count !== null ? "manual" : "auto";
      return `<td class="n ${totalCls}">${counts.total}</td><td class="n ${kepCls}">${counts.kep}</td>`;
    })
    .join("");
}

function personnelPage(data: PqReportData): string {
  const stichtag = dateDe(data.generatedAt);
  const [y0, y1, y2] = data.yearData.years;
  const row = ([category, label]: [EmploymentType, string]) =>
    `<tr><td>${label}</td>${headcountCells(data, category)}</tr>`;
  const unknown = data.yearData.unknownCount;
  return `<div class="paper">
  ${cHead("Datenblatt — Beschäftigte und Fahrzeuge", `${FOOT_STRUKTUR}<br>Stichtag ${stichtag}`)}
  ${sect("Anzahl der jahresdurchschnittlich beschäftigten Personen (gesamt / im Bereich KEP)")}
  <table>
    <tr><th rowspan="2" style="width:34%">Nachweispflichtige Beschäftigte</th><th colspan="2" style="text-align:center">${y0}</th><th colspan="2" style="text-align:center">${y1}</th><th colspan="2" style="text-align:center">aktuell ${y2}</th></tr>
    <tr><th class="n">gesamt</th><th class="n">KEP</th><th class="n">gesamt</th><th class="n">KEP</th><th class="n">gesamt</th><th class="n">KEP</th></tr>
    ${CATEGORY_ROWS_DE.map(row).join("\n    ")}
    <tr><th colspan="7">Andere Beschäftigte</th></tr>
    ${OTHER_CATEGORY_ROWS_DE.map(row).join("\n    ")}
  </table>
  ${unknown > 0 ? `<div class="srcnote"><span class="manual">nicht kategorisiert: ${unknown}</span> — vor dem Übertragen in KEPwise kategorisieren</div>` : ""}
  ${sect("Anzahl der zum Einsatz kommenden Fahrzeuge")}
  <table style="max-width:420px">
    <tr><th>Art der Fahrzeuge</th><th class="n" style="width:90px">Anzahl</th></tr>
    <tr><td>bis 3,5 Tonnen</td><td class="n auto">${data.summary.vehicles.underThreshold}</td></tr>
    <tr><td>ab 3,5 Tonnen</td><td class="n auto">${data.summary.vehicles.over}</td></tr>
  </table>
  <div class="srcnote"><span class="auto">Wert automatisch berechnet — Jahresdurchschnitt aus Personal und Fuhrpark</span> &nbsp;·&nbsp; <span class="manual">Wert manuell überschrieben (/pqkep/data)</span></div>
  ${pfoot(4, stichtag, true)}
</div>`;
}

// ——— Стр. 5: Nachunternehmer + Umsatz ———

function revenuePage(data: PqReportData): string {
  const stichtag = dateDe(data.generatedAt);
  const [y0, y1, y2] = data.yearData.years;
  const subs = data.yearData.subcontractors;
  const subRows = subs.length
    ? subs
        .map(
          (s) =>
            `<tr><td class="manual">${esc(s.name)}</td><td class="manual">${esc(s.address)}</td><td class="n manual">${euroFromCents(s.revenues[y1])}</td><td class="n manual">${euroFromCents(s.revenues[y2])}</td></tr>`,
        )
        .join("")
    : '<tr><td colspan="4" style="color:#6b7789">keine</td></tr>';
  const revCell = (year: number, field: "total_cents" | "kep_cents") =>
    `<td class="n manual">${euroFromCents(data.yearData.revenues[year]?.[field])}</td>`;
  const throughDate = data.yearData.revenues[y2]?.through_date ?? data.generatedAt;
  return `<div class="paper">
  ${cHead("Datenblatt — Nachunternehmer und Umsätze", `Struktur: 3.1.2_111_v15.1 + 3.1.2_112<br>Stichtag ${stichtag}`)}
  ${sect("Angaben zu Unterauftragnehmern / Nachunternehmern")}
  <table>
    <tr><th>Name</th><th>Anschrift</th><th class="n" style="width:16%">Umsatz ${y1}</th><th class="n" style="width:16%">Umsatz ${y2}</th></tr>
    ${subRows}
  </table>
  <div class="c-note" style="margin-top:8px">Neue Nachunternehmer sind der PQ-Stelle unaufgefordert zu melden; sie müssen selbst präqualifiziert sein oder alle Nachweise vorlegen.</div>
  ${sect("Angaben zum Gesamtumsatz (netto)")}
  <table>
    <tr><th></th><th class="n">${y0}</th><th class="n">${y1}</th><th class="n">01.01.${y2} – ${dateDe(throughDate)}</th></tr>
    <tr><td>Gesamtumsatz des Unternehmens</td>${revCell(y0, "total_cents")}${revCell(y1, "total_cents")}${revCell(y2, "total_cents")}</tr>
    <tr><td>Davon mit KEP-Diensten</td>${revCell(y0, "kep_cents")}${revCell(y1, "kep_cents")}${revCell(y2, "kep_cents")}</tr>
  </table>
  ${sect("Legende")}
  <div class="srcnote" style="font-size:10px"><span class="auto">Wert automatisch aus KEPwise (Personal / Fuhrpark / Profil)</span><br><span class="manual">Wert manuell erfasst (/pqkep/data), wird pro Jahr gespeichert</span><br>Reihenfolge aller Felder entspricht dem Portal pq-kep.de — zum direkten Übertragen.</div>
  ${pfoot(5, stichtag, true)}
</div>`;
}

// ——— документ целиком ———

export function renderPqKepReportHtml(data: PqReportData): string {
  const byType = worstByType(data);
  const docTotal = byType.size;
  const docOk = [...byType.values()].filter((s) => s === "ok" || s === "not_required").length;
  const title = `PQ-KEP Bereitschaftsbericht — ${data.orgName} — ${dateDe(data.generatedAt)}`;
  return `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="only light"><title>${esc(title)}</title>
<style>
  :root { color-scheme: only light; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: #f4f6fa; font-family: "Helvetica Neue", Arial, sans-serif; padding: 24px 12px 48px; }
  /* A4-страница: на экране ужимается (max-width), на печати — реальный лист. */
  .paper { background: #fff; color: #17202b; width: 210mm; max-width: 100%; min-height: 277mm;
    margin: 0 auto 24px; box-shadow: 0 2px 14px rgba(10,20,40,.18); border-radius: 3px;
    padding: 44px 50px 70px; position: relative; page-break-after: always;
    font-size: 11.5px; line-height: 1.45; }
  .paper table { border-collapse: collapse; width: 100%; font-variant-numeric: tabular-nums; }
  .paper td, .paper th { border: 1px solid #c7d0dd; padding: 4.5px 7px; text-align: left; }
  .paper th { font-weight: 700; background: #f1f4f8; }
  .paper td.n, .paper th.n { text-align: right; }
  .pfoot { position: absolute; left: 50px; right: 50px; bottom: 26px; display: flex; justify-content: space-between; gap: 16px;
    font-size: 8.5px; color: #6b7789; border-top: 1px solid #d6dde8; padding-top: 7px; }
  .auto { color: #2563eb; }
  .manual { color: #17202b; background: #fdf6dd; padding: 0 3px; border-radius: 2px; }
  .srcnote { font-size: 9px; color: #6b7789; margin-top: 12px; }
  .srcnote .auto::before { content: "● "; font-size: 7px; vertical-align: 1px; }
  .kwmark { font-weight: 800; font-size: 13px; color: #0f1b35; letter-spacing: .02em; }
  .kwmark i { font-style: normal; color: #2563eb; }
  .c-head { border-bottom: 3px solid #0f1b35; padding-bottom: 10px; margin-bottom: 20px; display: flex; justify-content: space-between; align-items: flex-end; }
  .c-head h4 { margin: 0; font-size: 17px; letter-spacing: -.01em; }
  .c-head .meta { text-align: right; font-size: 9.5px; color: #6b7789; }
  .sect { display: flex; align-items: center; gap: 8px; font-weight: 700; font-size: 12px; margin: 20px 0 8px; color: #0f1b35; }
  .sect::after { content: ""; flex: 1; height: 1px; background: #e3e9f2; }
  /* обложка */
  .cover { background: linear-gradient(160deg, #0f1b35 55%, #16264a); color: #e6ecf6; }
  .cover .pfoot { border-top-color: #2a3f6b; color: #7f90ad; }
  .cover-top { display: flex; justify-content: space-between; align-items: center; }
  .cover .kwmark { color: #fff; font-size: 16px; }
  .chip { display: inline-flex; align-items: center; gap: 7px; border-radius: 999px; padding: 5px 12px; font-size: 10.5px; font-weight: 600; }
  .chip .dot { width: 7px; height: 7px; border-radius: 50%; flex: none; }
  .cover h3 { font-size: 30px; line-height: 1.15; margin: 120px 0 8px; font-weight: 800; letter-spacing: -.01em; max-width: 14ch; }
  .cover .org { font-size: 13.5px; color: #b9c6dc; }
  .ringrow { display: flex; align-items: center; gap: 26px; margin-top: 52px; }
  .ring { width: 132px; height: 132px; border-radius: 50%; flex: none; display: grid; place-items: center; }
  .ring > div { width: 100px; height: 100px; border-radius: 50%; background: #0f1b35; display: grid; place-items: center; text-align: center; }
  .ring b { font-size: 26px; display: block; }
  .ring small { font-size: 9px; color: #93a3bc; letter-spacing: .06em; text-transform: uppercase; }
  .cover-stats { display: flex; flex-direction: column; gap: 9px; }
  /* сводка */
  .c-summary { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin: 14px 0 6px; }
  .c-tile { border: 1px solid #dde4ee; border-radius: 6px; padding: 10px 12px; }
  .c-tile b { font-size: 19px; display: block; font-variant-numeric: tabular-nums; }
  .c-tile span { font-size: 9px; color: #6b7789; text-transform: uppercase; letter-spacing: .05em; }
  .c-tile.warn { border-color: #f2d491; background: #fffbeb; }
  .c-tile.bad { border-color: #f3b4b4; background: #fef2f2; }
  .ampel { width: 9px; height: 9px; border-radius: 50%; display: inline-block; margin-right: 7px; vertical-align: -1px; }
  .c-doc td { border: none; border-bottom: 1px solid #e8edf4; padding: 5px 6px; }
  .c-doc td:last-child { text-align: right; white-space: nowrap; }
  .c-doc .cyc { color: #6b7789; font-size: 9px; }
  .c-note { background: #f1f4f8; border-left: 3px solid #0f1b35; padding: 8px 12px; font-size: 10px; margin-top: 14px; }
  /* datenblatt-поля */
  .fieldrow { display: flex; align-items: baseline; gap: 14px; margin: 10px 0; }
  .fieldrow label { width: 195px; flex: none; color: #3d4c61; }
  .fieldrow .val { flex: 1; border-bottom: 1px solid #9aa8ba; padding: 0 2px 1px; min-height: 15px; }
  /* экранные кнопки (печать их прячет) */
  .noprint { position: fixed; top: 12px; right: 12px; display: flex; gap: 8px; z-index: 10; }
  .noprint button { border: 0; border-radius: 12px; background: #2563eb; color: #fff; font-size: 14px; font-weight: 600; padding: 11px 16px; cursor: pointer; box-shadow: 0 4px 14px rgba(37,99,235,.35); font-family: inherit; }
  .noprint button.ghost { background: #f0f1f4; color: #3c4453; box-shadow: none; }
  @media print {
    body { background: #fff; padding: 0; }
    .noprint { display: none; }
    .paper { box-shadow: none; border-radius: 0; margin: 0 auto; }
  }
</style></head><body>
<div class="noprint"><button onclick="window.print()">Drucken / PDF</button><button class="ghost" onclick="history.length>1?history.back():location.assign('/pqkep')">Schließen</button></div>
${coverPage(data, docOk, docTotal)}
${statusPage(data, docOk, docTotal)}
${companyPage(data)}
${personnelPage(data)}
${revenuePage(data)}
</body></html>`;
}
