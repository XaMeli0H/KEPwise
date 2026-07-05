// Письма в бюро о повреждениях: фиксация осмотра и кузовной ремонт.
// Чистые функции (без I/O) — собирают subject+html на локали организации.

import { t, type Locale } from '@/lib/i18n/messages'

export interface ReportMarkLine {
  num: number
  typeLabel: string
  viewLabel: string
  zoneLabel: string
}

export interface InspectionReportData {
  vehicleLabel: string
  dateStr: string
  inspectorName: string
  culpritName: string | null
  culpritNote: string | null
  marks: ReportMarkLine[]
  estimate: number | null
  estimateNote: string | null
  signatureLines: string[]
  url: string
}

export interface RepairReportData {
  vehicleLabel: string
  dateStr: string
  performedBy: string
  actualCost?: number | null
  items: { num: number; typeLabel: string; zoneLabel: string; resolutionLabel: string }[]
  note: string | null
  url: string
}

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
}

const TABLE_STYLE = 'border-collapse:collapse;width:100%;margin:8px 0'
const CELL_STYLE = 'border:1px solid #d9dde3;padding:4px 8px;font-size:13px;text-align:left'

export function inspectionReportEmail(
  locale: Locale,
  d: InspectionReportData,
): { subject: string; html: string } {
  const subject = `[KEPwise] ${t(locale, 'damagesLabel')}: ${d.vehicleLabel} — ${d.marks.length}${
    d.estimate != null ? `, ~${d.estimate} €` : ''
  }`
  const rows = d.marks
    .map(
      (m) =>
        `<tr><td style="${CELL_STYLE}">${m.num}</td><td style="${CELL_STYLE}">${esc(m.typeLabel)}</td>` +
        `<td style="${CELL_STYLE}">${esc(m.viewLabel)}</td><td style="${CELL_STYLE}">${esc(m.zoneLabel)}</td></tr>`,
    )
    .join('')
  const html =
    `<p><b>${t(locale, 'dmgMailInspectionTitle')}</b> — ${esc(d.vehicleLabel)}</p>` +
    `<p>${t(locale, 'dmgDate')}: ${esc(d.dateStr)}<br>` +
    `${t(locale, 'roleInspector')}: ${esc(d.inspectorName)}<br>` +
    `${t(locale, 'dmgStepCulprit')}: ${esc(d.culpritName ?? t(locale, 'dmgCulpritUnknown'))}` +
    `${d.culpritNote ? ` — ${esc(d.culpritNote)}` : ''}</p>` +
    `<table style="${TABLE_STYLE}"><tr>` +
    `<th style="${CELL_STYLE}">№</th><th style="${CELL_STYLE}">${t(locale, 'dmgColType')}</th>` +
    `<th style="${CELL_STYLE}">${t(locale, 'dmgColView')}</th><th style="${CELL_STYLE}">${t(locale, 'dmgColZone')}</th>` +
    `</tr>${rows}</table>` +
    `<p>${t(locale, 'dmgEstimateLabel')}: <b>${d.estimate != null ? `${d.estimate} €` : '—'}</b>` +
    `${d.estimateNote ? ` (${esc(d.estimateNote)})` : ''}<br>` +
    `${t(locale, 'dmgStepSignatures')}: ${d.signatureLines.map(esc).join(', ')}</p>` +
    `<p><a href="${esc(d.url)}">${t(locale, 'dmgOpenInApp')} →</a></p>`
  return { subject, html }
}

export function repairReportEmail(
  locale: Locale,
  d: RepairReportData,
): { subject: string; html: string } {
  const subject = `[KEPwise] ${t(locale, 'dmgBodyRepair')}: ${d.vehicleLabel} — ${d.items.length} ${t(locale, 'dmgClosedCount')}`
  const rows = d.items
    .map(
      (m) =>
        `<tr><td style="${CELL_STYLE}">${m.num}</td><td style="${CELL_STYLE}">${esc(m.typeLabel)}</td>` +
        `<td style="${CELL_STYLE}">${esc(m.zoneLabel)}</td><td style="${CELL_STYLE}">${esc(m.resolutionLabel)}</td></tr>`,
    )
    .join('')
  const html =
    `<p><b>${t(locale, 'dmgMailRepairTitle')}</b> — ${esc(d.vehicleLabel)}</p>` +
    `<p>${t(locale, 'dmgDate')}: ${esc(d.dateStr)}<br>` +
    `${t(locale, 'dmgRepairedByLabel')}: ${esc(d.performedBy)}</p>` +
    `<table style="${TABLE_STYLE}"><tr>` +
    `<th style="${CELL_STYLE}">№</th><th style="${CELL_STYLE}">${t(locale, 'dmgColType')}</th>` +
    `<th style="${CELL_STYLE}">${t(locale, 'dmgColZone')}</th><th style="${CELL_STYLE}">${t(locale, 'dmgColStatus')}</th>` +
    `</tr>${rows}</table>` +
    `<p>${t(locale, 'dmgActualCostLabel')}: <b>${d.actualCost != null ? `${d.actualCost} €` : '—'}</b></p>` +
    `${d.note ? `<p>${t(locale, 'comment')}: ${esc(d.note)}</p>` : ''}` +
    `<p><a href="${esc(d.url)}">${t(locale, 'dmgOpenInApp')} →</a></p>`
  return { subject, html }
}
