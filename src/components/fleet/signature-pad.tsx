'use client'

// Подпись пальцем/мышью на канвасе. Поле всегда «как бумага»: белый фон,
// чёрные чернила — одинаково в обеих темах, на экране и в файле/отчёте.
// Кнопка ⤢ разворачивает холст на весь экран; в портрете телефона холст
// поворачивается на 90°, чтобы подписывать вдоль длинной стороны.

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '@/lib/i18n/context'
import { CONTROLS_H, dimsChanged, fullscreenDims } from './signature-dims'

const PAD_HEIGHT = 130
const INK = '#111111'
const PAPER = '#ffffff'

/** Вписать сохранённую картинку в канвас с сохранением пропорций. */
function drawFitted(ctx: CanvasRenderingContext2D, img: HTMLImageElement, w: number, h: number) {
  const scale = Math.min(w / img.width, h / img.height)
  const dw = img.width * scale
  const dh = img.height * scale
  ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh)
}

/**
 * Пока палец на холсте, текст страницы не выделяется (05.10, владелец: на iPhone во время
 * подписи выделялись соседние строки и всплывало меню «Скопировать»). Палец съезжает с
 * холста или задерживается — и Safari начинает выделение там, куда он попал. Снимаем
 * выделение целиком на время штриха и возвращаем, когда палец отпущен.
 */
function lockTextSelection(locked: boolean) {
  const style = document.body.style as CSSStyleDeclaration & { webkitUserSelect?: string; webkitTouchCallout?: string }
  style.userSelect = locked ? 'none' : ''
  style.webkitUserSelect = locked ? 'none' : ''
  style.webkitTouchCallout = locked ? 'none' : ''
  if (locked) window.getSelection()?.removeAllRanges()
}

/** Сам блок подписи не выделяется никогда — ни холст, ни кнопки под ним. */
const NO_SELECT = { userSelect: 'none', WebkitUserSelect: 'none', WebkitTouchCallout: 'none' } as const

interface SignaturePadProps {
  /** Уже сохранённая подпись (data URL) — рисуется при монтировании. */
  value: string | null
  onChange: (dataUrl: string | null) => void
  /**
   * Подписи кнопок на языке ТОГО, КТО ПОДПИСЫВАЕТ, а не смотрящего.
   * По умолчанию берутся из локали сессии — так работают акты передачи, где
   * подписывают в языке компании. У годового инструктажа иначе: обход идёт в
   * локали менеджера, а подписывает румын или турок, и § 12 ArbSchG требует
   * понятности — поэтому лист подтверждения передаёт свои тексты.
   */
  labels?: { clear: string; save: string; fullscreen?: string }
}

export function SignaturePad({ value, onChange, labels }: SignaturePadProps) {
  const { t } = useI18n()
  const clearLabel = labels?.clear ?? t('dmgClearSignature')
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drawingRef = useRef(false)
  const inkedRef = useRef(false)
  const lastOwnValueRef = useRef<string | null>(null)
  const [expanded, setExpanded] = useState(false)

  function resetAndDraw(dataUrl: string | null) {
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = window.devicePixelRatio || 1
    const width = canvas.parentElement?.clientWidth ?? 300
    canvas.width = width * dpr
    canvas.height = PAD_HEIGHT * dpr
    const ctx = canvas.getContext('2d')!
    ctx.scale(dpr, dpr)
    ctx.fillStyle = PAPER
    ctx.fillRect(0, 0, width, PAD_HEIGHT)
    ctx.lineWidth = 2.5
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = INK
    if (dataUrl) {
      const img = new Image()
      img.onload = () => drawFitted(ctx, img, width, PAD_HEIGHT)
      img.src = dataUrl
      inkedRef.current = true
    } else {
      inkedRef.current = false
    }
  }

  const mountedRef = useRef(false)
  useEffect(() => {
    // Первичная инициализация всегда; дальше перерисовываем, только если
    // значение пришло извне (полноэкранный режим), а не от штрихов этого канваса.
    if (!mountedRef.current || value !== lastOwnValueRef.current) {
      mountedRef.current = true
      lastOwnValueRef.current = value
      resetAndDraw(value)
    }

  }, [value])

  const pos = (e: ReactPointerEvent<HTMLCanvasElement>): [number, number] => {
    const canvas = canvasRef.current!
    const r = canvas.getBoundingClientRect()
    // Холст размечен по ширине на момент открытия, а показан во всю ширину блока. После
    // поворота планшета или смены окна ширины расходятся — без пересчёта штрих уезжал от пальца.
    const dpr = window.devicePixelRatio || 1
    const kx = r.width ? canvas.width / dpr / r.width : 1
    const ky = r.height ? canvas.height / dpr / r.height : 1
    return [(e.clientX - r.left) * kx, (e.clientY - r.top) * ky]
  }

  function down(e: ReactPointerEvent<HTMLCanvasElement>) {
    e.preventDefault()
    const canvas = canvasRef.current!
    try {
      canvas.setPointerCapture(e.pointerId)
    } catch {
      // указатель мог уже быть отпущен
    }
    drawingRef.current = true
    lockTextSelection(true)
    const ctx = canvas.getContext('2d')!
    ctx.beginPath()
    ctx.moveTo(...pos(e))
  }

  function move(e: ReactPointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return
    const ctx = canvasRef.current!.getContext('2d')!
    ctx.lineTo(...pos(e))
    ctx.stroke()
    inkedRef.current = true
  }

  function emit(dataUrl: string | null) {
    lastOwnValueRef.current = dataUrl
    onChange(dataUrl)
  }

  function up() {
    if (!drawingRef.current) return
    drawingRef.current = false
    lockTextSelection(false)
    if (inkedRef.current) emit(canvasRef.current!.toDataURL('image/png'))
  }

  function clear() {
    const canvas = canvasRef.current!
    const ctx = canvas.getContext('2d')!
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.fillStyle = PAPER
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.restore()
    inkedRef.current = false
    emit(null)
  }

  // Кнопки — рядом под холстом, а не мелко в его углу (29.09, владелец: «трудно
  // попасть, особенно с небольшого телефона»): по 44 px высотой, половина ширины.
  const tool = 'flex min-h-11 items-center justify-center gap-1.5 rounded-xl border border-border text-sm font-medium'
  // Ушли со страницы посреди штриха — выделение не должно остаться выключенным.
  useEffect(() => () => lockTextSelection(false), [])

  return (
    <div className="select-none space-y-2" style={NO_SELECT}>
    <div
      className={
        'relative overflow-hidden rounded-xl border-[1.5px] ' +
        (value ? 'border-solid border-success' : 'border-dashed border-border')
      }
      style={{ backgroundColor: PAPER }}
    >
      <canvas
        ref={canvasRef}
        className="block w-full"
        style={{ height: PAD_HEIGHT, touchAction: 'none' }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      />
    </div>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={() => setExpanded(true)} className={tool}>
          <span aria-hidden className="text-base leading-none">⤢</span>
          {labels?.fullscreen ?? t('signatureFullscreen')}
        </button>
        <button type="button" onClick={clear} className={tool}>
          {clearLabel}
        </button>
      </div>
      {expanded && (
        <FullscreenSignature
          labels={labels}
          onDone={(dataUrl) => {
            setExpanded(false)
            if (dataUrl) {
              onChange(dataUrl) // придёт извне → мини-канвас перерисуется
            }
          }}
          onCancel={() => setExpanded(false)}
        />
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Полноэкранная подпись. Вся раскладка (кнопки + холст) собрана «в ландшафте»
// и на телефоне в портрете поворачивается на 90° единым блоком — кнопки остаются
// над холстом в ориентации подписи и не дезориентируют. На планшете блок не
// поворачиваем: он поворачивается сам (правило — в signature-dims).
// ---------------------------------------------------------------------------

/** Строка состояния и полоска «Домой» в пикселях: CSS знает их как env(), JS — только через замер. */
function safeInsets(): { top: number; bottom: number } {
  const probe = document.createElement('div')
  probe.style.cssText =
    'position:fixed;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)'
  document.body.appendChild(probe)
  const cs = getComputedStyle(probe)
  const insets = { top: parseFloat(cs.paddingTop) || 0, bottom: parseFloat(cs.paddingBottom) || 0 }
  probe.remove()
  return insets
}

function FullscreenSignature({
  labels,
  onDone,
  onCancel,
}: {
  /** Подписи на языке подписывающего; без них — локаль сессии (акты передачи). */
  labels?: { clear: string; save: string; fullscreen?: string }
  onDone: (dataUrl: string | null) => void
  onCancel: () => void
}) {
  const { t } = useI18n()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drawingRef = useRef(false)
  const inkedRef = useRef(false)
  const [dims, setDims] = useState(() => fullscreenDims(window.innerWidth, window.innerHeight, safeInsets()))
  const dimsRef = useRef(dims)
  // Подпись, нарисованная до смены размера окна: у холста с новыми размерами она стирается.
  const keptRef = useRef<string | null>(null)

  useEffect(() => {
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = ''
      lockTextSelection(false)
    }
  }, [])

  // Планшет повернули под подпись или окно сжали — поле пересчитываем, нарисованное переносим.
  useEffect(() => {
    const onResize = () => {
      const next = fullscreenDims(window.innerWidth, window.innerHeight, safeInsets())
      if (!dimsChanged(dimsRef.current, next)) return
      const canvas = canvasRef.current
      keptRef.current = inkedRef.current && canvas ? canvas.toDataURL('image/png') : null
      drawingRef.current = false
      dimsRef.current = next
      setDims(next)
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = PAPER
    ctx.fillRect(0, 0, dims.L, dims.S)
    ctx.lineWidth = 3
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = INK
    const kept = keptRef.current
    keptRef.current = null
    if (!kept) return
    const img = new Image()
    img.onload = () => {
      // Прежняя подпись — целиком и без искажения пропорций, по центру нового поля.
      const k = Math.min(dims.L / img.width, dims.S / img.height)
      const w = img.width * k
      const h = img.height * k
      ctx.drawImage(img, (dims.L - w) / 2, (dims.S - h) / 2, w, h)
    }
    img.src = kept
  }, [dims])

  const pos = (e: ReactPointerEvent<HTMLCanvasElement>): [number, number] => {
    const rect = canvasRef.current!.getBoundingClientRect()
    if (dims.portrait) {
      // блок повёрнут на 90° по часовой: localX = вниз по экрану, localY = влево
      return [e.clientY - rect.top, rect.right - e.clientX]
    }
    return [e.clientX - rect.left, e.clientY - rect.top]
  }

  function down(e: ReactPointerEvent<HTMLCanvasElement>) {
    e.preventDefault()
    try {
      canvasRef.current!.setPointerCapture(e.pointerId)
    } catch {
      // указатель мог уже быть отпущен
    }
    drawingRef.current = true
    lockTextSelection(true)
    const ctx = canvasRef.current!.getContext('2d')!
    ctx.beginPath()
    ctx.moveTo(...pos(e))
  }

  function move(e: ReactPointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return
    const ctx = canvasRef.current!.getContext('2d')!
    ctx.lineTo(...pos(e))
    ctx.stroke()
    inkedRef.current = true
  }

  function up() {
    drawingRef.current = false
    lockTextSelection(false)
  }

  function clearFull() {
    const canvas = canvasRef.current!
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = PAPER
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    inkedRef.current = false
  }

  // портал: fixed внутри карточек ломается о backdrop-filter оболочки
  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex select-none items-center justify-center overflow-hidden"
      // Поля — строка состояния и полоска «Домой»: блок встаёт по центру того, что видно целиком.
      style={{ backgroundColor: PAPER, paddingTop: 'env(safe-area-inset-top, 0px)', paddingBottom: 'env(safe-area-inset-bottom, 0px)', ...NO_SELECT }}
    >
      {/* весь блок собран «в ландшафте»; в портрете поворачивается целиком */}
      <div style={dims.portrait ? { transform: 'rotate(90deg)' } : undefined}>
        <div
          className="flex items-center justify-between gap-2 pb-2"
          style={{ width: dims.L, height: CONTROLS_H }}
        >
          <button
            type="button"
            onClick={onCancel}
            className="min-h-11 min-w-11 rounded-xl px-4 text-lg"
            style={{ backgroundColor: '#f0f1f4', color: '#5b6472' }}
          >
            ✕
          </button>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={clearFull}
              className="min-h-11 rounded-xl px-5 text-base"
              style={{ backgroundColor: '#f0f1f4', color: '#5b6472' }}
            >
              {labels?.clear ?? t('dmgClearSignature')}
            </button>
            <button
              type="button"
              onClick={() => onDone(inkedRef.current ? canvasRef.current!.toDataURL('image/png') : null)}
              className="min-h-11 rounded-xl px-6 text-base font-semibold text-white"
              style={{ backgroundColor: '#2563eb' }}
            >
              {labels?.save ?? t('save')} ✓
            </button>
          </div>
        </div>
        <canvas
          ref={canvasRef}
          width={dims.L}
          height={dims.S}
          style={{
            width: dims.L,
            height: dims.S,
            touchAction: 'none',
            border: '1.5px dashed #c3c9d1',
            borderRadius: 12,
          }}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
        />
      </div>
    </div>,
    document.body,
  )
}
