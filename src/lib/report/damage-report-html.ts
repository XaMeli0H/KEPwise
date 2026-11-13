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

export interface ReportPhoto {
  num: number
  dataUrl: string
}

export interface InspectionReportFile {
  sha256?: string | null
  photos?: ReportPhoto[]
  orgName: string
  vehicleLabel: string
  dateStr: string
  inspectorName: string
  /** Ответственный — тот, кто провёл осмотр в программе (решение владельца 05.10). */
  responsibleName?: string | null
  culpritName: string | null
  culpritNote: string | null
  /** Машинный перевод на язык зрителя; в документе оригинал первичен. */
  culpritNoteTr?: string | null
  marks: DamageMark[]
  estimate: number | null
  estimateNote: string | null
  estimateNoteTr?: string | null
  signatures: ReportSignature[]
  sessionId: string
}

export interface RepairReportFile {
  sha256?: string | null
  photos?: ReportPhoto[]
  orgName: string
  vehicleLabel: string
  dateStr: string
  performedBy: string
  actualCost?: number | null
  items: { mark: DamageMark; resolutionLabel: string }[]
  note: string | null
  noteTr?: string | null
  sessionId: string
}

export function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
}

// Имя файла: только ASCII (Content-Disposition), номер машины + дата/время фиксации.
export function safeName(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9.]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
}

export function reportFilename(kind: 'damage' | 'repair' | 'handover' | 'return', vehicleLabel: string, dateStr: string): string {
  return `kepwise-${kind}-${safeName(vehicleLabel)}-${safeName(dateStr)}.html`
}

// Машинный перевод заметки: курсивом после оригинала, с явной пометкой.
export function trNote(locale: Locale, tr: string | null | undefined): string {
  return tr ? ` <i style="color:#667085">(${t(locale, 'dmgTranslated')}: ${esc(tr)})</i>` : ''
}

export function photosBlock(locale: Locale, photos?: ReportPhoto[]): string {
  if (!photos?.length) return ''
  const imgs = photos
    .map(
      (p) =>
        `<figure style="margin:0"><img src="${esc(p.dataUrl)}" alt="" style="width:100%;border-radius:10px;border:1px solid #eef0f3">` +
        `<figcaption style="font-size:12px;color:#667085">№ ${p.num}</figcaption></figure>`,
    )
    .join('')
  return `<h2>${t(locale, 'dmgPhoto')}</h2><div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px">${imgs}</div>`
}

// chrome (кнопки «Поделиться»/«←» + скрипты) — только в онлайн-просмотре;
// скачиваемый/отправляемый файл и снапшот-улика остаются чистыми.
export interface ReportChrome {
  filename: string
  /** Куда ведёт «←» без истории; по умолчанию срезается хвост /report/… из пути. */
  backHref?: string
}

/**
 * `nonce` — для роута, который отдаёт СОХРАНЁННЫЙ снимок под строгим CSP
 * (`script-src 'nonce-…'`): в такой странице исполняются только эти кнопки, а скрипт,
 * оказавшийся в самом снимке, браузер не запустит (проверка безопасности 12.11,
 * подмена снимка акта). Поэтому обработчики вешаются из скрипта, а не атрибутами
 * `onclick`: атрибут-обработчик строгий CSP блокирует всегда, с nonce или без.
 */
export function reportChromeHtml(locale: Locale, chrome: ReportChrome, nonce?: string): string {
  const backFallback = chrome.backHref
    ? `'${chrome.backHref}'`
    : `location.pathname.replace(/\\/report\\/.*$/,'')`
  const nonceAttr = nonce ? ` nonce="${nonce}"` : ''
  return `
<div class="noprint"><button id="__shareBtn">${t(locale, 'dmgShare')}</button></div>
<div class="noprint" id="__back" style="left:16px;right:auto;display:none"><button id="__backBtn" style="background:#f0f1f4;color:#3c4453;box-shadow:none">←</button></div>
<script${nonceAttr}>
if(window.self===window.top){document.getElementById('__back').style.display='block'}
document.getElementById('__backBtn').addEventListener('click',function(){history.length>1?history.back():location.assign(${backFallback})});
document.getElementById('__shareBtn').addEventListener('click',__share);
async function __share(){
  var btn=document.getElementById('__shareBtn');
  if(btn.disabled)return; // защита от двойного тапа — иначе уходят два файла
  btn.disabled=true;btn.textContent='…';
  try{
    // Десктоп: share-лист macOS кладёт файл в буфер дважды — просто скачиваем файл.
    var mob=/Android|iPhone|iPod/i.test(navigator.userAgent)||navigator.maxTouchPoints>1;
    if(!mob){
      var a=document.createElement('a');a.href=location.pathname+'?download=1';a.download='${chrome.filename}';
      document.body.appendChild(a);a.click();a.remove();return
    }
    try{
      var r=await fetch(location.pathname+'?download=1');
      var b=await r.blob();
      var f=new File([b],'${chrome.filename}',{type:'text/html'});
      if(navigator.canShare&&navigator.canShare({files:[f]})){await navigator.share({files:[f],title:document.title});return}
    }catch(e){if(e&&e.name==='AbortError')return}
    try{await navigator.share({title:document.title,url:location.href});return}catch(e){if(e&&e.name==='AbortError')return}
    try{await navigator.clipboard.writeText(location.href);btn.textContent='✓';await new Promise(function(s){setTimeout(s,1500)})}catch(e){}
  }finally{btn.disabled=false;btn.textContent='${t(locale, 'dmgShare')}'}
}
</script>`
}

export function baseDoc(
  locale: Locale,
  title: string,
  body: string,
  sessionId: string,
  sha256: string | null | undefined,
  chrome: ReportChrome | null,
): string {
  const chromeHtml = chrome ? reportChromeHtml(locale, chrome) : ''
  return `<!DOCTYPE html><html lang="${locale}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="only light"><title>${esc(title)}</title>
<style>
  :root { color-scheme: only light; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  /* В приложении на iPhone WebView тянется под статус-бар и «остров» (contentInset: never):
     без viewport-fit=cover и safe-area шапка акта пряталась под часы (25.10, iPhone 18 Pro Max). */
  body { font-family: -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #000; background: #fff; padding: 28px; padding-top: max(28px, calc(env(safe-area-inset-top) + 16px)); padding-bottom: calc(28px + env(safe-area-inset-bottom)); max-width: 800px; margin: 0 auto; font-size: 14px; }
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
  .noprint { position: fixed; right: 16px; bottom: max(16px, env(safe-area-inset-bottom)); }
  .noprint button { border: 0; border-radius: 12px; background: #2563eb; color: #fff; font-size: 14px; font-weight: 600; padding: 11px 16px; cursor: pointer; box-shadow: 0 4px 14px rgba(37,99,235,.35); }
  @media print { body { padding: 0; } .noprint { display: none; } }
</style></head><body>${body}
<footer>KEPwise · ${esc(title)} · ID ${esc(sessionId)}${sha256 ? ` · SHA-256 ${esc(sha256)}` : ''}</footer>${chromeHtml}</body></html>`
}

export function sketchBlocks(locale: Locale, marks: DamageMark[], plate?: string | null): string {
  const numbered = marks.map((mark, i) => ({ mark, num: i + 1 }))
  return ALL_VIEWS.filter((v) => marks.some((m) => m.view === v))
    .map(
      (v) =>
        `<div class="sketch"><p>${esc(t(locale, VIEW_LABEL_KEYS[v]))}</p>${renderSketchSvg(v, numbered, plate)}</div>`,
    )
    .join('')
}

export function marksTable(locale: Locale, marks: DamageMark[], extraHeader = '', extraCell?: (i: number) => string): string {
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

export interface ReportBuildOptions {
  /** Онлайн-просмотр: добавить кнопки «Поделиться»/«←». Файл для отправки/снапшота — без них. */
  interactive?: boolean
}

export function buildInspectionReportFile(
  locale: Locale,
  d: InspectionReportFile,
  opts: ReportBuildOptions = {},
): { filename: string; html: string } {
  const roleLabel: Record<SignatureRole, string> = {
    driver: t(locale, 'roleDriver'),
    inspector: t(locale, 'roleInspector'),
    witness: t(locale, 'roleWitness'),
  }
  const body =
    `<h1>${t(locale, 'dmgMailInspectionTitle')} — ${esc(d.vehicleLabel)}</h1>` +
    `<div class="sub">${esc(d.orgName)} · ${esc(d.dateStr)}</div>` +
    `<div class="kv"><b>${t(locale, 'roleInspector')}:</b> ${esc(d.inspectorName)}</div>` +
    (d.responsibleName !== undefined
      ? `<div class="kv"><b>${t(locale, 'authorResponsible')}:</b> ${esc(d.responsibleName || '—')}</div>`
      : '') +
    `<div class="kv"><b>${t(locale, 'dmgStepCulprit')}:</b> ${esc(d.culpritName ?? t(locale, 'dmgCulpritUnknown'))}${d.culpritNote ? ` — ${esc(d.culpritNote)}${trNote(locale, d.culpritNoteTr)}` : ''}</div>` +
    `<div class="kv"><b>${t(locale, 'dmgEstimateLabel')}:</b> ${d.estimate != null ? `${d.estimate} €` : '—'}${d.estimateNote ? ` (${esc(d.estimateNote)})${trNote(locale, d.estimateNoteTr)}` : ''}</div>` +
    `<h2>${t(locale, 'damagesLabel')} (${d.marks.length})</h2>` +
    marksTable(locale, d.marks) +
    sketchBlocks(locale, d.marks, d.vehicleLabel) +
    `<h2>${t(locale, 'dmgStepSignatures')}</h2>` +
    d.signatures
      .map(
        (s) =>
          `<div class="sig">${s.dataUrl ? `<img src="${esc(s.dataUrl)}" alt="">` : ''}<span>${esc(roleLabel[s.role])} — ${esc(s.name)} · ${esc(s.signedAtStr)}</span></div>`,
      )
      .join('') +
    photosBlock(locale, d.photos)
  const filename = reportFilename('damage', d.vehicleLabel, d.dateStr)
  const html = baseDoc(
    locale,
    `${t(locale, 'dmgMailInspectionTitle')} — ${d.vehicleLabel} — ${d.dateStr}`,
    body,
    d.sessionId,
    d.sha256,
    opts.interactive ? { filename } : null,
  )
  return { filename, html }
}

export function buildRepairReportFile(
  locale: Locale,
  d: RepairReportFile,
  opts: ReportBuildOptions = {},
): { filename: string; html: string } {
  const marks = d.items.map((i) => i.mark)
  const body =
    `<h1>${t(locale, 'dmgMailRepairTitle')} — ${esc(d.vehicleLabel)}</h1>` +
    `<div class="sub">${esc(d.orgName)} · ${esc(d.dateStr)}</div>` +
    `<div class="kv"><b>${t(locale, 'dmgRepairedByLabel')}:</b> ${esc(d.performedBy)}</div>` +
    `<div class="kv"><b>${t(locale, 'dmgActualCostLabel')}:</b> ${d.actualCost != null ? `${d.actualCost} €` : '—'}</div>` +
    (d.note ? `<div class="kv"><b>${t(locale, 'comment')}:</b> ${esc(d.note)}${trNote(locale, d.noteTr)}</div>` : '') +
    `<h2>${t(locale, 'dmgBodyRepair')} (${d.items.length})</h2>` +
    marksTable(locale, marks, `<th>${t(locale, 'dmgColStatus')}</th>`, (i) => esc(d.items[i].resolutionLabel)) +
    sketchBlocks(locale, marks, d.vehicleLabel) +
    photosBlock(locale, d.photos)
  const filename = reportFilename('repair', d.vehicleLabel, d.dateStr)
  const html = baseDoc(
    locale,
    `${t(locale, 'dmgMailRepairTitle')} — ${d.vehicleLabel} — ${d.dateStr}`,
    body,
    d.sessionId,
    d.sha256,
    opts.interactive ? { filename } : null,
  )
  return { filename, html }
}
