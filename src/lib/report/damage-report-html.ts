// Самодостаточный файл-отчёт (HTML, печатная вёрстка) по сессии осмотра
// или кузовного ремонта: схема с метками (inline SVG), таблица, виновник,
// оценка, подписи (data URL). Открывается в браузере/почте, печатается в PDF.

import { t, type Locale } from '@/lib/i18n/messages'
import { DAMAGE_TYPE_LABEL_KEYS, VIEW_LABEL_KEYS, zoneLabelKey } from '@/lib/fleet/damage-marks'
import { renderSketchSvg, reportTypeColor } from '@/lib/report/sketch-svg'
import type { DamageMark, SignatureRole, VehicleView } from '@/types/vehicle-inspection'

const ALL_VIEWS: VehicleView[] = ['front', 'rear', 'left', 'right', 'top']

export interface ReportSignature {
  role: SignatureRole
  name: string
  dataUrl: string | null
  signedAtStr: string
}

export interface InspectionReportFile {
  orgName: string
  vehicleLabel: string
  dateStr: string
  inspectorName: string
  culpritName: string | null
  culpritNote: string | null
  marks: DamageMark[]
  estimate: number | null
  estimateNote: string | null
  signatures: ReportSignature[]
  sessionId: string
}

export interface RepairReportFile {
  orgName: string
  vehicleLabel: string
  dateStr: string
  performedBy: string
  actualCost?: number | null
  items: { mark: DamageMark; resolutionLabel: string }[]
  note: string | null
  sessionId: string
}

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
}

function baseDoc(locale: Locale, title: string, body: string, sessionId: string): string {
  return `<!DOCTYPE html><html lang="${locale}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #1a1d21; background: #fff; padding: 28px; max-width: 800px; margin: 0 auto; font-size: 14px; }
  h1 { font-size: 19px; margin-bottom: 2px; }
  .sub { color: #667085; font-size: 13px; margin-bottom: 16px; }
  h2 { font-size: 14px; margin: 18px 0 8px; }
  table { border-collapse: collapse; width: 100%; margin: 8px 0; }
  th, td { border: 1px solid #d9dde3; padding: 5px 9px; font-size: 13px; text-align: left; vertical-align: top; }
  th { background: #f4f5f7; }
  .num { display: inline-block; width: 19px; height: 19px; border-radius: 99px; color: #fff; font-size: 11px; font-weight: 700; text-align: center; line-height: 19px; }
  .kv { margin: 4px 0; }
  .sketch { border: 1px solid #eef0f3; border-radius: 10px; padding: 8px; margin: 8px 0; page-break-inside: avoid; }
  .sketch p { font-size: 12px; color: #667085; margin-bottom: 2px; }
  .sig { display: inline-block; margin: 6px 14px 6px 0; page-break-inside: avoid; }
  .sig img { height: 64px; border: 1px solid #d9dde3; border-radius: 8px; background: #fff; display: block; }
  .sig span { font-size: 12px; color: #667085; }
  footer { margin-top: 22px; font-size: 11px; color: #98a2b3; border-top: 1px solid #eef0f3; padding-top: 8px; }
  @media print { body { padding: 0; } }
</style></head><body>${body}
<footer>KEPwise · ${esc(title)} · ID ${esc(sessionId)}</footer></body></html>`
}

function sketchBlocks(locale: Locale, marks: DamageMark[]): string {
  const numbered = marks.map((mark, i) => ({ mark, num: i + 1 }))
  return ALL_VIEWS.filter((v) => marks.some((m) => m.view === v))
    .map(
      (v) =>
        `<div class="sketch"><p>${esc(t(locale, VIEW_LABEL_KEYS[v]))}</p>${renderSketchSvg(v, numbered)}</div>`,
    )
    .join('')
}

function marksTable(locale: Locale, marks: DamageMark[], extraHeader = '', extraCell?: (i: number) => string): string {
  const rows = marks
    .map((m, i) => {
      const typeLabel = m.damageType ? t(locale, DAMAGE_TYPE_LABEL_KEYS[m.damageType]) : m.label
      const zoneKey = zoneLabelKey(m.view, m.zoneId)
      const zoneLabel = zoneKey ? t(locale, zoneKey) : m.label
      return `<tr><td><span class="num" style="background:${reportTypeColor(m.damageType)}">${i + 1}</span></td><td>${esc(typeLabel)}</td><td>${esc(t(locale, VIEW_LABEL_KEYS[m.view]))}</td><td>${esc(zoneLabel)}</td>${extraCell ? `<td>${extraCell(i)}</td>` : ''}</tr>`
    })
    .join('')
  return `<table><tr><th>№</th><th>${t(locale, 'dmgColType')}</th><th>${t(locale, 'dmgColView')}</th><th>${t(locale, 'dmgColZone')}</th>${extraHeader}</tr>${rows}</table>`
}

export function buildInspectionReportFile(locale: Locale, d: InspectionReportFile): { filename: string; html: string } {
  const roleLabel: Record<SignatureRole, string> = {
    driver: t(locale, 'roleDriver'),
    inspector: t(locale, 'roleInspector'),
    witness: t(locale, 'roleWitness'),
  }
  const body =
    `<h1>${t(locale, 'dmgMailInspectionTitle')} — ${esc(d.vehicleLabel)}</h1>` +
    `<div class="sub">${esc(d.orgName)} · ${esc(d.dateStr)}</div>` +
    `<div class="kv"><b>${t(locale, 'roleInspector')}:</b> ${esc(d.inspectorName)}</div>` +
    `<div class="kv"><b>${t(locale, 'dmgStepCulprit')}:</b> ${esc(d.culpritName ?? t(locale, 'dmgCulpritUnknown'))}${d.culpritNote ? ` — ${esc(d.culpritNote)}` : ''}</div>` +
    `<div class="kv"><b>${t(locale, 'dmgEstimateLabel')}:</b> ${d.estimate != null ? `${d.estimate} €` : '—'}${d.estimateNote ? ` (${esc(d.estimateNote)})` : ''}</div>` +
    `<h2>${t(locale, 'damagesLabel')} (${d.marks.length})</h2>` +
    marksTable(locale, d.marks) +
    sketchBlocks(locale, d.marks) +
    `<h2>${t(locale, 'dmgStepSignatures')}</h2>` +
    d.signatures
      .map(
        (s) =>
          `<div class="sig">${s.dataUrl ? `<img src="${s.dataUrl}" alt="">` : ''}<span>${esc(roleLabel[s.role])} — ${esc(s.name)} · ${esc(s.signedAtStr)}</span></div>`,
      )
      .join('')
  const html = baseDoc(locale, `${t(locale, 'dmgMailInspectionTitle')} — ${d.vehicleLabel}`, body, d.sessionId)
  return { filename: `kepwise-damage-report-${d.sessionId.slice(0, 8)}.html`, html }
}

export function buildRepairReportFile(locale: Locale, d: RepairReportFile): { filename: string; html: string } {
  const marks = d.items.map((i) => i.mark)
  const body =
    `<h1>${t(locale, 'dmgMailRepairTitle')} — ${esc(d.vehicleLabel)}</h1>` +
    `<div class="sub">${esc(d.orgName)} · ${esc(d.dateStr)}</div>` +
    `<div class="kv"><b>${t(locale, 'dmgRepairedByLabel')}:</b> ${esc(d.performedBy)}</div>` +
    `<div class="kv"><b>${t(locale, 'dmgActualCostLabel')}:</b> ${d.actualCost != null ? `${d.actualCost} €` : '—'}</div>` +
    (d.note ? `<div class="kv"><b>${t(locale, 'comment')}:</b> ${esc(d.note)}</div>` : '') +
    `<h2>${t(locale, 'dmgBodyRepair')} (${d.items.length})</h2>` +
    marksTable(locale, marks, `<th>${t(locale, 'dmgColStatus')}</th>`, (i) => esc(d.items[i].resolutionLabel)) +
    sketchBlocks(locale, marks)
  const html = baseDoc(locale, `${t(locale, 'dmgMailRepairTitle')} — ${d.vehicleLabel}`, body, d.sessionId)
  return { filename: `kepwise-repair-report-${d.sessionId.slice(0, 8)}.html`, html }
}
