// HTML-акт передачи машины (по образцу damage-report-html.ts): ОДИН акт — ОДНА машина
// и ОДНО направление. Выдача (Übergabe) и возврат (Rückgabe) — разные документы, даже
// когда оформлены одним «Фахрцойгвексель»: до 23.10 замена давала общий акт на обе
// ноги, и водитель получал в руки документ, где его сдача и приём стояли вперемешку.
//
// Машина в акте называется ТОЛЬКО госномером (и маркой с моделью): внутренний номер
// парка — учётная цифра программы, в документе ей не место (решение владельца 23.10).

import { t, tFormat, type Locale } from '@/lib/i18n/messages'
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

/** Направление акта: машина уходит водителю или возвращается в депо. */
export type HandoverReportKind = 'issue' | 'return'

export interface HandoverReportFile {
  sha256?: string | null
  orgName: string
  dateStr: string
  kind: HandoverReportKind
  /** Госномер — то, чем машина названа в акте. */
  plate: string
  /** Марка и модель под госномером; пусто — только госномер. */
  vehicleName: string | null
  /** Водитель, который получает или сдаёт машину. */
  driverName: string
  /** Аккаунт (диспетчер/админ), оформивший акт — profiles.full_name. */
  performedByName: string
  reason: HandoverReason
  reasonNote: string | null
  odometerKm: number
  /** Откуда пробег (след источника, v0.86): нет следа — без пометки. */
  odometerTrace?: TraceSource
  note: string | null
  openMarks: DamageMark[]
  photos: ReportPhoto[]
  /**
   * Акт оформлен в рамках замены машины: какую сдали и какую получили. Строка связывает
   * два отдельных документа между собой — без неё возврат и выдача читались бы как два
   * несвязанных события одного дня.
   */
  replacement: { fromPlate: string; toPlate: string } | null
  /**
   * Водителя при сдаче не было (прежний водитель занятой машины при замене, 05.10):
   * акт прямо говорит, что подпись фирмы — единственная, а не забытая вторая.
   */
  driverAbsent?: boolean
  /**
   * Подписи по порядку: водитель, затем представитель фирмы. Список, а не одно
   * поле: при выдаче и возврате расписываются двое, и без подписи роли две
   * строки читаются как две попытки одного человека расписаться.
   */
  signatures: { name: string; dataUrl: string; signedAtStr: string; roleKey: string }[]
  sessionId: string
  /**
   * Акт составлен заново из старого (решение владельца 23.10): из общего акта замены
   * (`combined`) или из одиночного акта на другом языке (`single`). Внизу — когда и из
   * чего составлен, и ссылка на подписанный оригинал. Оригинал не меняется, у него свой
   * хэш в журнале.
   */
  reissued?: { reissuedOnStr: string; originalDateStr: string; originalHref: string | null; from: 'combined' | 'single' }
}

function odometerTraceText(locale: Locale, trace: TraceSource | undefined): string {
  if (!trace) return ''
  if (trace.source === 'telematics') return ` (${esc(t(locale, 'odoTraceTelematics'))})`
  if (trace.telematicsKm == null) return ''
  return ` (${esc(interpolate(t(locale, 'odoTraceManual'), { km: formatNumber(trace.telematicsKm, locale) }))})`
}

function reissuedNote(locale: Locale, r: HandoverReportFile['reissued']): string {
  if (!r) return ''
  const key = r.from === 'single' ? 'handoverReportReissuedSingle' : 'handoverReportReissued'
  const text = esc(tFormat(locale, key, { date: r.reissuedOnStr, original: r.originalDateStr }))
  const link = r.originalHref ? ` <a href="${esc(r.originalHref)}">${esc(t(locale, 'handoverReportOpenOriginal'))}</a>` : ''
  return `<div class="kv reissued" style="margin-top:18px;font-size:12px;color:#667085">${text}${link}</div>`
}

export function handoverReportTitle(locale: Locale, kind: HandoverReportKind): string {
  return t(locale, kind === 'issue' ? 'handoverReportTitleIssue' : 'handoverReportTitleReturn')
}

export function buildHandoverReportFile(
  locale: Locale,
  d: HandoverReportFile,
  opts: ReportBuildOptions = {},
): { filename: string; html: string } {
  const title = handoverReportTitle(locale, d.kind)
  const vehicleLine = d.vehicleName ? `${esc(d.plate)} · ${esc(d.vehicleName)}` : esc(d.plate)
  const body =
    `<h1>${esc(title)} — ${esc(d.plate)}</h1>` +
    `<div class="sub">${esc(d.orgName)} · ${esc(d.dateStr)}</div>` +
    `<div class="kv"><b>${t(locale, 'vehicle')}:</b> ${vehicleLine}</div>` +
    `<div class="kv"><b>${t(locale, 'handoverRoleDriver')}:</b> ${esc(d.driverName)}</div>` +
    `<div class="kv"><b>${t(locale, 'replaceStepReason')}:</b> ${esc(t(locale, REASON_LABEL_KEYS[d.reason]))}${d.reason === 'other' && d.reasonNote ? ` — ${esc(d.reasonNote)}` : ''}</div>` +
    (d.replacement
      ? `<div class="kv"><b>${t(locale, 'replaceVehicleTitle')}:</b> ${esc(
          tFormat(locale, 'handoverReportPartOfReplace', { from: d.replacement.fromPlate, to: d.replacement.toPlate }),
        )}</div>`
      : '') +
    `<div class="kv"><b>${t(locale, 'authorResponsible')}:</b> ${esc(d.performedByName)}</div>` +
    `<h2>${esc(t(locale, d.kind === 'issue' ? 'replaceNewVehicleCard' : 'replaceOldVehicleCard'))}</h2>` +
    `<div class="kv"><b>${t(locale, 'odometer')}:</b> ${formatNumber(d.odometerKm, locale)} km${odometerTraceText(locale, d.odometerTrace)}</div>` +
    (d.note ? `<div class="kv"><b>${t(locale, 'comment')}:</b> ${esc(d.note)}</div>` : '') +
    `<div class="kv"><b>${t(locale, 'dmgOpenDamages')}:</b> ${d.openMarks.length}</div>` +
    (d.openMarks.length ? marksTable(locale, d.openMarks) + sketchBlocks(locale, d.openMarks, d.plate) : '') +
    photosBlock(locale, d.photos) +
    `<h2>${t(locale, 'handoverStepSignatures')}</h2>` +
    (d.driverAbsent ? `<div class="kv">${esc(t(locale, 'handoverDonorAbsent'))}</div>` : '') +
    d.signatures
      .map(
        (s) =>
          `<div class="sig">${s.dataUrl ? `<img src="${esc(s.dataUrl)}" alt="">` : ''}` +
          `<span>${esc(t(locale, s.roleKey))}: ${esc(s.name)} · ${esc(s.signedAtStr)}</span></div>`,
      )
      .join('') +
    reissuedNote(locale, d.reissued)
  const filename = reportFilename(d.kind === 'issue' ? 'handover' : 'return', d.plate, d.dateStr)
  const html = baseDoc(
    locale,
    `${title} — ${d.plate} — ${d.dateStr}`,
    body,
    d.sessionId,
    d.sha256,
    opts.interactive ? { filename } : null,
  )
  return { filename, html }
}
