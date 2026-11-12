'use client'

// Строка «Курьеры без тура (FLEX)» на экране «Туры»: одна примерная норма
// километров в день на локацию. Это настройка, а не тур — поэтому нет ни
// «В архив», ни «Изменить», и в доске планирования, подборе, импорте и отчётах
// по турам её нет.
//
// Ведёт себя как сосед — таблица норм в TourManager: тот же стиль поля
// (type="text", а не "number": разряды пишут пробелом и точкой), то же
// охраняемое от двойного нажатия сохранение, тот же `router.refresh()` после
// записи и те же тексты отказов через `tError`.
//
// Единица «км» уже в подписи «Норма, км»: второй раз её не пишем.
//
// Пустое поле НЕ стирает норму (это «не трогал»): снимается она отдельной
// кнопкой «Убрать норму», которая шлёт `{ clear: true }`.

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { FLEX_ROW_ANCHOR } from '@/lib/tours/flex-norm-link'
import { saveFlexNorm } from '@/lib/actions/scheduling'
import { useI18n } from '@/lib/i18n/context'
import { interpolate } from '@/lib/i18n/interpolate'
import { errorCode } from '@/lib/i18n/action-errors'
import { useGuardedSubmit } from '@/lib/hooks/use-guarded-submit'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

export function FlexNormRow({
  norm,
  locationName,
  canEdit,
  unreadable = false,
}: {
  /** Сохранённая норма локации; null — не задана. */
  norm: number | null
  locationName: string
  canEdit: boolean
  /** Чтение нормы сорвалось: «не задана» было бы враньём, поле тоже не показываем. */
  unreadable?: boolean
}) {
  const { t, tError } = useI18n()
  const router = useRouter()
  const saved = norm != null ? String(norm) : ''
  const [text, setText] = useState(saved)
  // После router.refresh() приходит новая норма — поле подтягиваем к ней, но
  // только когда она изменилась, чтобы не стирать набираемое при чужом обновлении.
  const [seen, setSeen] = useState(norm)
  if (seen !== norm) {
    setSeen(norm)
    setText(saved)
  }
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [pending, run] = useGuardedSubmit()

  function send(input: { kmNorm: string } | { clear: true }) {
    setError(null)
    setStatus(null)
    run(async () => {
      try {
        const res = await saveFlexNorm(input)
        if (res.ok) {
          setStatus(t('toursFlexSaved'))
          router.refresh()
          return
        }
        // Текст набранного остаётся: человек поправит число, а не наберёт заново.
        setError(tError(res.error))
      } catch (e) {
        setError(tError(errorCode(e)))
      }
    })
  }

  // Пришли по ссылке «норму меняют в „Операции → Туры“» из находки о пробеге: строка стоит в
  // самом низу экрана, под списком туров, и сама в поле зрения не попадёт. Клиентский переход
  // к якорю не прокручивает — прокручиваем сами; второй заход — если адрес обновился позже.
  useEffect(() => {
    const show = () => {
      if (window.location.hash !== `#${FLEX_ROW_ANCHOR}`) return
      document.getElementById(FLEX_ROW_ANCHOR)?.scrollIntoView({ block: 'center' })
    }
    const frame = requestAnimationFrame(show)
    const later = window.setTimeout(show, 400)
    return () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(later)
    }
  }, [])

  const dirty = text.trim() !== '' && text.trim() !== saved

  return (
    <section id={FLEX_ROW_ANCHOR} className="scroll-mt-24 space-y-2 rounded-2xl bg-card p-3 shadow-sm">
      <div className="min-w-0">
        <p className="text-sm font-semibold">{t('toursFlexRowTitle')}</p>
        <p className="mt-0.5 text-xs leading-snug text-muted-foreground">
          {interpolate(t('toursFlexRowHint'), { name: locationName })}
          {/* Что сохранение меняет в другом разделе — тому, кто сохраняет. Отдельной строкой:
              подсказка кончается названием локации без точки, и фразы слипались бы. */}
          {canEdit && !unreadable && <span className="mt-0.5 block">{t('toursFlexRowRecalc')}</span>}
        </p>
      </div>

      {unreadable ? (
        <p role="alert" className="text-xs text-warning">
          {t('toursFlexUnreadable')}
        </p>
      ) : canEdit ? (
        <div className="flex items-center gap-2">
          <label htmlFor="flex-norm" className="shrink-0 text-xs text-muted-foreground">
            {t('tourNorm')}
          </label>
          <Input
            id="flex-norm"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              // Начал набирать снова — «Норма сохранена» про прошлое сохранение.
              setStatus(null)
            }}
            placeholder={norm == null ? t('tourNormNone') : ''}
            className="min-w-0 tabular-nums"
          />
        </div>
      ) : (
        <p className="text-xs text-muted-foreground tabular-nums">
          {t('tourNorm')}: {norm != null ? norm : t('tourNormNone')}
        </p>
      )}

      {canEdit && !unreadable && (
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => send({ kmNorm: text.trim() })} loading={pending} disabled={pending || !dirty}>
            {t('save')}
          </Button>
          {norm != null && (
            <button
              type="button"
              disabled={pending}
              onClick={() => send({ clear: true })}
              className="min-h-11 rounded-lg px-2 text-xs text-muted-foreground hover:bg-muted disabled:opacity-50"
            >
              {t('tourNormClear')}
            </button>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {status && (
        <p role="status" className="text-sm text-muted-foreground">
          {status}
        </p>
      )}
    </section>
  )
}
