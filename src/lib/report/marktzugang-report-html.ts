// src/lib/report/marktzugang-report-html.ts — чистый билдер печатной шпаргалки § 6 PostG:
// MarktzugangReportData → самодостаточный HTML, без I/O. Заменяет пятистраничный
// pqkep-report-html.ts (PQ-KEP — добровольная анкета) одной печатной страницей:
// это Ausfüllhilfe для онлайн-формы Bundesnetzagentur (Anbieterverzeichnis, § 4 PostG),
// НЕ подаваемый документ — заголовок и подпись обязаны это утверждать (maReportHint).
// Экран-vs-печать и .paper/A4 — по образцу удалённого pqkep-report-html: инлайн-CSS,
// экранные кнопки .noprint, @media print прячет их и убирает фон/тени.
// esc() перенесена дословно из pqkep-report-html.ts (та же функция экранирования,
// не переписана заново).
import type { Locale } from "@/lib/i18n/messages";
import { t, tFormat } from "@/lib/i18n/messages";
import { EXEMPTION_LABEL_KEY, EXEMPTIBLE_TYPES } from "@/lib/marktzugang/exemptions";
import { MA_DOC_NAME_KEY } from "@/lib/marktzugang/nachweise";
import type { NachweisStatus } from "@/lib/marktzugang/nachweise";
import type { EmploymentType, MaRegistrationStatus } from "@/types/database";
import type { MarktzugangReportData } from "./marktzugang-report-data";

// ——— i18n-ключи локальных таблиц (перенесены по образцу export-route.ts и page.tsx) ———

const STATUS_KEY: Record<NachweisStatus, string> = {
  ok: "maStOk",
  expiring: "maStExpiring",
  expired: "maStExpired",
  missing: "maStMissing",
  not_required: "maStNotRequired",
};

const REG_STATUS_LABEL_KEY: Record<MaRegistrationStatus, string> = {
  not_submitted: "maRegStNotSubmitted",
  submitted: "maRegStSubmitted",
  provisional: "maRegStProvisional",
  registered: "maRegStRegistered",
  rejected: "maRegStRejected",
};

// Порядок категорий занятости в шпаргалке — как на странице /marktzugang и в экспорте.
const HEADCOUNT_ROWS: [EmploymentType, string][] = [
  ["full_time", "maFullTime"],
  ["part_time", "maPartTime"],
  ["temporary", "maTemporary"],
  ["lent_out", "maLentOut"],
  ["mini_job", "maMiniJob"],
  ["borrowed", "maBorrowed"],
  ["managing_director", "maManagingDir"],
];

// ——— утилиты (esc — перенесена дословно из pqkep-report-html.ts) ———

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

/** YYYY-MM-DD → DD.MM.YYYY; null/пусто → «—». */
function dateDe(iso: string | null | undefined): string {
  if (!iso) return "—";
  const [y, m, d] = iso.split("-");
  return `${d}.${m}.${y}`;
}

/** Пустые значения профиля печатаем прочерком — поле в форме BNetzA есть всегда. */
function dash(value: string | null | undefined): string {
  return value && value.trim() ? esc(value) : "—";
}

function sect(title: string): string {
  return `<div class="sect">${title}</div>`;
}

function fieldRowHtml(label: string, valueHtml: string): string {
  return `<div class="fieldrow"><label>${label}</label><div class="val">${valueHtml}</div></div>`;
}

function fieldRow(label: string, value: string | null | undefined): string {
  return fieldRowHtml(label, dash(value));
}

// ——— секции ———

function section1Company(data: MarktzugangReportData, locale: Locale): string {
  const p = data.profile;
  let hrValue = "—";
  if (p) {
    if (p.hr_registered) {
      const details = [p.hr_number, p.hr_court].filter((s) => s && s.trim()).join(", ");
      hrValue = `${t(locale, "yes")}${details ? ` &nbsp;·&nbsp; ${esc(details)}` : ""}`;
    } else {
      hrValue = t(locale, "no");
    }
  }
  const plzOrt = p ? [p.postal_code, p.city].filter((s) => s && s.trim()).join(" ") : "";
  const branches = p
    ? p.branches.length
      ? esc(p.branches.map((b) => `${b.street}, ${b.postal_code} ${b.city}`).join(" · "))
      : "—"
    : "—";
  const clients = p?.clients.length ? esc(p.clients.join(", ")) : "—";
  return `
  ${sect(`${t(locale, "maProfileTitle")} (§ 6 Abs. 1 PostG)`)}
  ${fieldRow(t(locale, "name"), data.orgName)}
  ${fieldRow(t(locale, "maLegalForm"), p?.legal_form)}
  ${fieldRowHtml(t(locale, "maHrRegistered"), hrValue)}
  ${fieldRow(t(locale, "maStreet"), p?.street)}
  ${fieldRowHtml(t(locale, "maPostalCode") + " / " + t(locale, "maCity"), esc(plzOrt) || "—")}
  ${fieldRowHtml(t(locale, "maBranches"), branches)}
  ${fieldRow(t(locale, "maContactName"), p?.contact_name)}
  ${fieldRow(t(locale, "maContactFunction"), p?.contact_function)}
  ${fieldRow(t(locale, "phone"), p?.contact_phone)}
  ${fieldRow(t(locale, "email"), p?.contact_email)}
  ${fieldRowHtml(t(locale, "maClients"), clients)}`;
}

function section2Vehicles(data: MarktzugangReportData, locale: Locale): string {
  const { byClass, underThreshold, over, total } = data.vehicles;
  return `
  ${sect(t(locale, "maVehiclesSection"))}
  <table>
    <tr><th>M1</th><th>N1</th><th>N2</th><th>N3</th><th>${t(locale, "exportTotal")}</th></tr>
    <tr><td class="n">${byClass.M1}</td><td class="n">${byClass.N1}</td><td class="n">${byClass.N2}</td><td class="n">${byClass.N3}</td><td class="n">${total}</td></tr>
  </table>
  <div class="srcnote">${tFormat(locale, "maVehiclesSummary", { under: underThreshold, over })}</div>`;
}

function section3Staff(data: MarktzugangReportData, locale: Locale): string {
  const rows = HEADCOUNT_ROWS.map(
    ([type, labelKey]) => `<tr><td>${t(locale, labelKey)}</td><td class="n">${data.headcount.counts[type]}</td></tr>`,
  ).join("");
  const unknownRow =
    data.headcount.unknownCount > 0
      ? `<tr><td>${t(locale, "maUnknown")}</td><td class="n">${data.headcount.unknownCount}</td></tr>`
      : "";
  return `
  ${sect(t(locale, "maStaffSection"))}
  <table>
    <tr><th>${t(locale, "name")}</th><th class="n">${t(locale, "exportTotal")} — ${dateDe(data.generatedAt)}</th></tr>
    ${rows}${unknownRow}
    <tr><th>${t(locale, "exportTotal")}</th><th class="n">${data.headcount.total}</th></tr>
  </table>`;
}

function section4Documents(data: MarktzugangReportData, locale: Locale): string {
  const rows = data.documents
    .map((d) => {
      const name = `${t(locale, MA_DOC_NAME_KEY[d.docType])}${d.label ? ` (${esc(d.label)})` : ""}`;
      return `<tr><td>${name}</td><td>${dateDe(d.issuedOn)}</td><td>${dateDe(d.validUntil)}</td><td>${t(locale, STATUS_KEY[d.status])}</td></tr>`;
    })
    .join("");
  return `
  ${sect(`${t(locale, "maDocumentsTitle")} (§ 6 Abs. 2 S. 1, § 6 Abs. 3 PostG)`)}
  <table>
    <tr><th>${t(locale, "name")}</th><th>${t(locale, "maDocIssuedOn")}</th><th>${t(locale, "maDocValidUntilLabel")}</th><th>${t(locale, "status")}</th></tr>
    ${rows}
  </table>`;
}

function section5Registration(data: MarktzugangReportData, locale: Locale): string {
  const route = data.exemptionRoute;
  const exemptedNames =
    route === "none" ? "—" : EXEMPTIBLE_TYPES.map((dt) => t(locale, MA_DOC_NAME_KEY[dt])).join(", ");
  const p = data.profile;
  const statusKey = p ? REG_STATUS_LABEL_KEY[p.bnetza_status] : REG_STATUS_LABEL_KEY.not_submitted;
  // На экране (/marktzugang/documents) рядом с маршрутом всегда стоит оговорка
  // maExemptionHint — признание PQ-сертификата по § 6 Abs. 4 S. 2 официально не
  // подтверждено (спека, раздел 13.1). Отчёт — тот артефакт, с которым владелец
  // садится заполнять форму ведомства, и не должен выглядеть увереннее экрана.
  const exemptionHint = route !== "none" ? `<div class="srcnote">${t(locale, "maExemptionHint")}</div>` : "";
  return `
  ${sect(`${t(locale, "maRegTitle")} (§ 6 Abs. 4 PostG)`)}
  ${fieldRowHtml(t(locale, EXEMPTION_LABEL_KEY[route]), exemptedNames)}
  ${exemptionHint}
  ${fieldRow(t(locale, "status"), t(locale, statusKey))}
  ${fieldRow(t(locale, "maStammnummer"), p?.bnetza_stammnummer)}
  ${fieldRow(t(locale, "maAppliedOn"), dateDe(p?.bnetza_applied_on))}
  ${fieldRow(t(locale, "maRegisteredOn"), dateDe(p?.bnetza_registered_on))}
  ${fieldRow(t(locale, "maProvisionalUntil"), dateDe(p?.bnetza_provisional_until))}`;
}

// ——— документ целиком ———

export function renderMarktzugangReportHtml(data: MarktzugangReportData, locale: Locale): string {
  const title = `${t(locale, "maReportTitle")} — ${esc(data.orgName)} — ${dateDe(data.generatedAt)}`;
  return `<!DOCTYPE html><html lang="${locale}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="only light"><title>${title}</title>
<style>
  :root { color-scheme: only light; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: #f4f6fa; font-family: "Helvetica Neue", Arial, sans-serif; padding: 24px 12px 48px; }
  .paper { background: #fff; color: #17202b; width: 210mm; max-width: 100%; min-height: 277mm;
    margin: 0 auto 24px; box-shadow: 0 2px 14px rgba(10,20,40,.18); border-radius: 3px;
    padding: 44px 50px 70px; position: relative; font-size: 11.5px; line-height: 1.45; }
  .paper table { border-collapse: collapse; width: 100%; font-variant-numeric: tabular-nums; }
  .paper td, .paper th { border: 1px solid #c7d0dd; padding: 4.5px 7px; text-align: left; }
  .paper th { font-weight: 700; background: #f1f4f8; }
  .paper td.n, .paper th.n { text-align: right; }
  .pfoot { margin-top: 26px; display: flex; justify-content: space-between; gap: 16px;
    font-size: 8.5px; color: #6b7789; border-top: 1px solid #d6dde8; padding-top: 7px; }
  .srcnote { font-size: 9px; color: #6b7789; margin-top: 8px; }
  .kwmark { font-weight: 800; font-size: 13px; color: #0f1b35; letter-spacing: .02em; }
  .kwmark i { font-style: normal; color: #2563eb; }
  .c-head { border-bottom: 3px solid #0f1b35; padding-bottom: 10px; margin-bottom: 6px; display: flex; justify-content: space-between; align-items: flex-end; }
  .c-head h4 { margin: 0; font-size: 17px; letter-spacing: -.01em; }
  .c-head .meta { text-align: right; font-size: 9.5px; color: #6b7789; }
  .hint { font-size: 10.5px; color: #b45309; background: #fffbeb; border: 1px solid #f2d491; border-radius: 6px;
    padding: 7px 10px; margin-bottom: 16px; }
  .sect { display: flex; align-items: center; gap: 8px; font-weight: 700; font-size: 12px; margin: 20px 0 8px; color: #0f1b35; }
  .sect::after { content: ""; flex: 1; height: 1px; background: #e3e9f2; }
  .fieldrow { display: flex; align-items: baseline; gap: 14px; margin: 8px 0; }
  .fieldrow label { width: 195px; flex: none; color: #3d4c61; }
  .fieldrow .val { flex: 1; border-bottom: 1px solid #9aa8ba; padding: 0 2px 1px; min-height: 15px; }
  .noprint { position: fixed; top: 12px; right: 12px; display: flex; gap: 8px; z-index: 10; }
  .noprint button { border: 0; border-radius: 12px; background: #2563eb; color: #fff; font-size: 14px; font-weight: 600; padding: 11px 16px; cursor: pointer; box-shadow: 0 4px 14px rgba(37,99,235,.35); font-family: inherit; }
  .noprint button.ghost { background: #f0f1f4; color: #3c4453; box-shadow: none; }
  @media print {
    body { background: #fff; padding: 0; }
    .noprint { display: none; }
    .paper { box-shadow: none; border-radius: 0; margin: 0 auto; }
  }
</style></head><body>
<div class="noprint"><button onclick="window.print()">${t(locale, "maReportPrintButton")}</button><button class="ghost" onclick="history.length>1?history.back():location.assign('/marktzugang')">${t(locale, "maReportCloseButton")}</button></div>
<div class="paper">
  <div class="c-head">
    <div><div class="kwmark">KEP<i>wise</i></div><h4>${t(locale, "maReportTitle")}</h4></div>
    <div class="meta">${esc(data.orgName)}<br>${t(locale, "maReportDueDate")} ${dateDe(data.generatedAt)}</div>
  </div>
  <div class="hint">${t(locale, "maReportHint")}</div>
  ${section1Company(data, locale)}
  ${section2Vehicles(data, locale)}
  ${section3Staff(data, locale)}
  ${section4Documents(data, locale)}
  ${section5Registration(data, locale)}
  <div class="pfoot"><span>${t(locale, "maReportCreatedWith")} ${dateDe(data.generatedAt)}</span><span>${t(locale, "maReportHint")}</span></div>
</div>
</body></html>`;
}
