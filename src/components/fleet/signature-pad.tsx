'use client'

// Подпись пальцем/мышью на канвасе. На экране чернила контрастны теме
// (светлые в тёмной, тёмные в светлой); наружу (onChange → Storage/отчёт)
// всегда уходит нормализованный PNG: тёмно-синие чернила на белом фоне.

import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react'
import { useI18n } from '@/lib/i18n/context'

const PAD_HEIGHT = 130
/** Цвет чернил в сохранённом файле (всегда). */
const INK_STORED: [number, number, number] = [26, 43, 109] // #1a2b6d
const INK_LIGHT_THEME = '#1a2b6d'
const INK_DARK_THEME = '#e8ecf5'

function isDarkTheme(): boolean {
  return typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
}

/** Перекраска всех непрозрачных/нефоновых пикселей в цвет rgb (альфа сохраняется). */
function recolor(ctx: CanvasRenderingContext2D, w: number, h: number, rgb: [number, number, number]) {
  const img = ctx.getImageData(0, 0, w, h)
  const d = img.data
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue
    // белый/почти белый фон нормализованного PNG считаем прозрачным
    if (d[i] > 235 && d[i + 1] > 235 && d[i + 2] > 235) {
      d[i + 3] = 0
      continue
    }
    d[i] = rgb[0]
    d[i + 1] = rgb[1]
    d[i + 2] = rgb[2]
  }
  ctx.putImageData(img, 0, 0)
}

interface SignaturePadProps {
  /** Уже сохранённая подпись (нормализованный data URL) — рисуется при монтировании. */
  value: string | null
  onChange: (dataUrl: string | null) => void
}

export function SignaturePad({ value, onChange }: SignaturePadProps) {
  const { t } = useI18n()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const drawingRef = useRef(false)
  const inkedRef = useRef(false)
  const displayInkRef = useRef(INK_LIGHT_THEME)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = window.devicePixelRatio || 1
    const width = canvas.parentElement?.clientWidth ?? 300
    canvas.width = width * dpr
    canvas.height = PAD_HEIGHT * dpr
    const ctx = canvas.getContext('2d')!
    ctx.scale(dpr, dpr)
    displayInkRef.current = isDarkTheme() ? INK_DARK_THEME : INK_LIGHT_THEME
    ctx.lineWidth = 2.5
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = displayInkRef.current
    if (value) {
      const img = new Image()
      img.onload = () => {
        // нормализованный файл → экранные чернила текущей темы
        ctx.drawImage(img, 0, 0, width, PAD_HEIGHT)
        const hex = displayInkRef.current
        const rgb: [number, number, number] = [
          parseInt(hex.slice(1, 3), 16),
          parseInt(hex.slice(3, 5), 16),
          parseInt(hex.slice(5, 7), 16),
        ]
        ctx.save()
        ctx.setTransform(1, 0, 0, 1, 0, 0)
        recolor(ctx, canvas.width, canvas.height, rgb)
        ctx.restore()
      }
      img.src = value
      inkedRef.current = true
    }
    // Инициализация только при монтировании: value меняется самим канвасом.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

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

  function up() {
    if (!drawingRef.current) return
    drawingRef.current = false
    if (!inkedRef.current) return
    // нормализация: тёмные чернила на белом, независимо от темы экрана
    const src = canvasRef.current!
    const out = document.createElement('canvas')
    out.width = src.width
    out.height = src.height
    const octx = out.getContext('2d')!
    octx.drawImage(src, 0, 0)
    recolor(octx, out.width, out.height, INK_STORED)
    const final = document.createElement('canvas')
    final.width = src.width
    final.height = src.height
    const fctx = final.getContext('2d')!
    fctx.fillStyle = '#ffffff'
    fctx.fillRect(0, 0, final.width, final.height)
    fctx.drawImage(out, 0, 0)
    onChange(final.toDataURL('image/png'))
  }

  function clear() {
    const canvas = canvasRef.current!
    const ctx = canvas.getContext('2d')!
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.restore()
    inkedRef.current = false
    onChange(null)
  }

  return (
    <div
      className={
        'relative rounded-xl border-[1.5px] bg-card/50 ' +
        (value ? 'border-solid border-success' : 'border-dashed border-border')
      }
    >
      <canvas
        ref={canvasRef}
        className="block w-full rounded-xl"
        style={{ height: PAD_HEIGHT, touchAction: 'none' }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      />
      <button
        type="button"
        onClick={clear}
        className="absolute right-1.5 top-1.5 rounded-lg bg-muted px-2 py-1 text-xs text-muted-foreground"
      >
        {t('dmgClearSignature')}
      </button>
    </div>
  )
}
