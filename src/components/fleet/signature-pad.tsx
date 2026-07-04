'use client'

// Подпись пальцем/мышью на канвасе. Отдаёт PNG data URL после каждого штриха.

import { useEffect, useRef, type PointerEvent as ReactPointerEvent } from 'react'
import { useI18n } from '@/lib/i18n/context'

const PAD_HEIGHT = 130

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

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = window.devicePixelRatio || 1
    const width = canvas.parentElement?.clientWidth ?? 300
    canvas.width = width * dpr
    canvas.height = PAD_HEIGHT * dpr
    const ctx = canvas.getContext('2d')!
    ctx.scale(dpr, dpr)
    ctx.lineWidth = 2.5
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = '#1a2b6d'
    if (value) {
      const img = new Image()
      img.onload = () => ctx.drawImage(img, 0, 0, width, PAD_HEIGHT)
      img.src = value
      inkedRef.current = true
    }
    // Перерисовываем только при монтировании: value меняется самим канвасом.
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
    if (inkedRef.current) onChange(canvasRef.current!.toDataURL('image/png'))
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
