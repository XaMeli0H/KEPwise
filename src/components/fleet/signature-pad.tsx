'use client'

// Подпись пальцем/мышью на канвасе. Поле всегда «как бумага»: белый фон,
// чёрные чернила — одинаково в обеих темах, на экране и в файле/отчёте.
// Кнопка ⤢ разворачивает холст на весь экран; в портрете телефона холст
// поворачивается на 90°, чтобы подписывать вдоль длинной стороны.

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { useI18n } from '@/lib/i18n/context'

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

interface SignaturePadProps {
  /** Уже сохранённая подпись (data URL) — рисуется при монтировании. */
  value: string | null
  onChange: (dataUrl: string | null) => void
}

export function SignaturePad({ value, onChange }: SignaturePadProps) {
  const { t } = useI18n()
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
    const r = canvasRef.current!.getBoundingClientRect()
    return [e.clientX - r.left, e.clientY - r.top]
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

  return (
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
      <div className="absolute right-1.5 top-1.5 flex gap-1">
        <button
          type="button"
          onClick={() => setExpanded(true)}
          aria-label="⤢"
          className="rounded-lg px-2 py-1 text-xs"
          style={{ backgroundColor: '#f0f1f4', color: '#5b6472' }}
        >
          ⤢
        </button>
        <button
          type="button"
          onClick={clear}
          className="rounded-lg px-2 py-1 text-xs"
          style={{ backgroundColor: '#f0f1f4', color: '#5b6472' }}
        >
          {t('dmgClearSignature')}
        </button>
      </div>
      {expanded && (
        <FullscreenSignature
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
// Полноэкранная подпись. В портрете холст повёрнут на 90° (подпись вдоль
// длинной стороны телефона), в ландшафте — без поворота.
// ---------------------------------------------------------------------------

function FullscreenSignature({
  onDone,
  onCancel,
}: {
  onDone: (dataUrl: string | null) => void
  onCancel: () => void
}) {
  const { t } = useI18n()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drawingRef = useRef(false)
  const inkedRef = useRef(false)
  const portraitRef = useRef(false)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const vw = window.innerWidth
    const vh = window.innerHeight
    const portrait = vh > vw
    portraitRef.current = portrait
    // логический холст: длинная сторона экрана × короткая (минус место под кнопки)
    const L = (portrait ? vh : vw) - 24
    const S = (portrait ? vw : vh) - 88
    canvas.width = L
    canvas.height = S
    canvas.style.width = `${L}px`
    canvas.style.height = `${S}px`
    if (portrait) {
      canvas.style.transform = 'rotate(90deg)'
      canvas.style.transformOrigin = 'center'
    }
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = PAPER
    ctx.fillRect(0, 0, L, S)
    ctx.lineWidth = 3
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = INK
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = ''
    }
  }, [])

  const pos = (e: ReactPointerEvent<HTMLCanvasElement>): [number, number] => {
    const rect = canvasRef.current!.getBoundingClientRect()
    if (portraitRef.current) {
      // холст повёрнут на 90° по часовой: localX = вниз по экрану, localY = влево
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
      className="fixed inset-0 z-[100] flex items-center justify-center overflow-hidden"
      style={{ backgroundColor: PAPER }}
    >
      <canvas
        ref={canvasRef}
        style={{ touchAction: 'none' }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      />
      <div className="absolute left-0 right-0 top-0 flex items-center justify-between gap-2 px-3 py-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg px-3 py-1.5 text-sm"
          style={{ backgroundColor: '#f0f1f4', color: '#5b6472' }}
        >
          ✕
        </button>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={clearFull}
            className="rounded-lg px-3 py-1.5 text-sm"
            style={{ backgroundColor: '#f0f1f4', color: '#5b6472' }}
          >
            {t('dmgClearSignature')}
          </button>
          <button
            type="button"
            onClick={() => onDone(inkedRef.current ? canvasRef.current!.toDataURL('image/png') : null)}
            className="rounded-lg px-4 py-1.5 text-sm font-semibold text-white"
            style={{ backgroundColor: '#2563eb' }}
          >
            {t('save')} ✓
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
