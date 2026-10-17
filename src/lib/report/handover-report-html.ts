// HTML-отчёт «Замена автомобиля» (по образцу damage-report-html.ts): одна
// подпись водителя покрывает обе ноги — возврат старой машины (если была) и
// приёмку новой; для каждой — открытые повреждения на момент передачи,
// пробег, фото.

import { t, type Locale } from '@/lib/i18n/messages'
import { formatNumber } from '@/lib/i18n/datetime'
import { interpolate } from '@/lib/i18n/interpolate'
import type { TraceSource } from '@/lib/telematics/odometer-prefill'
import {
  baseDoc,
  esc,
  marksTable,
  photosBlock,
  reportFilename,
  sketchBlocks,
  type ReportBuildOptions,
  type ReportPhoto,
} from '@/lib/report/damage-report-html'
import type { DamageMark } from '@/types/vehicle-inspection'
import type { HandoverReason } from '@/types/vehicle-handover'

const REASON_LABEL_KEYS: Record<HandoverReason, string> = {
  breakdown: 'replaceReasonBreakdown',
  accident: 'replaceReasonAccident',
  scheduled: 'replaceReasonScheduled',
  reassignment: 'replaceReasonReassignment',
  archive_replacement: 'replaceReasonArchive',
  other: 'replaceReasonOther',
}

export interface ReplacementReportLeg {
  kind: 'return' | 'receive'
  vehicleLabel: string
  odometerKm: number
  /** Откуда пробег (след источника); нет следа — без пометки. */
  odometerTrace?: TraceSource
  note: string | null
  openMarks: DamageMark[]
  photos: ReportPhoto[]
}

export interface ReplacementReportFile {
  sha256?: string | null
  orgName: string
  dateStr: string
  driverName: string
  /** Прежний водитель машины, которую выдают (если была занята) — без подписи. */
  donorName: string | null
  /** Аккаунт (диспетчер/админ), оформивший замену — profiles.full_name. */
  performedByName: string
  reason: HandoverReason
  reasonNote: string | null
  legs: ReplacementReportLeg[]
  /**
   * Подписи по порядку: водитель, затем представитель фирмы. Список, а не одно
   * поле: при выдаче и возврате расписываются двое, и без подписи роли две
   * строки читаются как две попытки одного человека расписаться.
   */
  signatures: { name: string; dataUrl: string; signedAtStr: string; roleKey: string }[]
  sessionId: string
}

function odometerTraceText(locale: Locale, trace: TraceSource | undefined): string {
  if (!trace) return ''
  if (trace.source === 'telematics') return ` (${esc(t(locale, 'odoTraceTelematics'))})`
  if (trace.telematicsKm == null) return ''
  return ` (${esc(interpolate(t(locale, 'odoTraceManual'), { km: formatNumber(trace.telematicsKm, locale) }))})`
}

function legBlock(locale: Locale, leg: ReplacementReportLeg): string {
  const title = t(locale, leg.kind === 'return' ? 'replaceOldVehicleCard' : 'replaceNewVehicleCard')
  return (
    `<h2>${esc(title)} — ${esc(leg.vehicleLabel)}</h2>` +
    `<div class="kv"><b>${t(locale, 'odometer')}:</b> ${formatNumber(leg.odometerKm, locale)} km${odometerTraceText(locale, leg.odometerTrace)}</div>` +
    (leg.note ? `<div class="kv"><b>${t(locale, 'comment')}:</b> ${esc(leg.note)}</div>` : '') +
    `<div class="kv"><b>${t(locale, 'dmgOpenDamages')}:</b> ${leg.openMarks.length}</div>` +
    (leg.openMarks.length ? marksTable(locale, leg.openMarks) + sketchBlocks(locale, leg.openMarks) : '') +
    photosBlock(locale, leg.photos)
  )
}

export function buildReplacementReportFile(
  locale: Locale,
  d: ReplacementReportFile,
  opts: ReportBuildOptions = {},
): { filename: string; html: string } {
  const vehicleLabels = d.legs.map((l) => l.vehicleLabel).join(' / ')
  const body =
    `<h1>${t(locale, 'handoverReportTitle')} — ${esc(vehicleLabels)}</h1>` +
    `<div class="sub">${esc(d.orgName)} · ${esc(d.dateStr)}</div>` +
    `<div class="kv"><b>${t(locale, 'replaceStepDriver')}:</b> ${esc(d.driverName)}</div>` +
    (d.donorName
      ? `<div class="kv"><b>${t(locale, 'replaceDonorLabel')}:</b> ${esc(d.donorName)}</div>`
      : '') +
    `<div class="kv"><b>${t(locale, 'replaceStepReason')}:</b> ${esc(t(locale, REASON_LABEL_KEYS[d.reason]))}${d.reason === 'other' && d.reasonNote ? ` — ${esc(d.reasonNote)}` : ''}</div>` +
    `<div class="kv"><b>${t(locale, 'authorResponsible')}:</b> ${esc(d.performedByName)}</div>` +
    d.legs.map((leg) => legBlock(locale, leg)).join('') +
    `<h2>${t(locale, 'handoverStepSignatures')}</h2>` +
    d.signatures
      .map(
        (s) =>
          `<div class="sig">${s.dataUrl ? `<img src="${esc(s.dataUrl)}" alt="">` : ''}` +
          `<span>${esc(t(locale, s.roleKey))}: ${esc(s.name)} · ${esc(s.signedAtStr)}</span></div>`,
      )
      .join('')
  const filename = reportFilename('handover', vehicleLabels, d.dateStr)
  const html = baseDoc(
    locale,
    `${t(locale, 'handoverReportTitle')} — ${vehicleLabels} — ${d.dateStr}`,
    body,
    d.sessionId,
    d.sha256,
    opts.interactive ? { filename } : null,
  )
  return { filename, html }
}
