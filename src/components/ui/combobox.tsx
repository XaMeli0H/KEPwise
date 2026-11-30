'use client'

// Комбинированное поле поиск+выбор: печатаешь текст — тут же под полем список
// совпадений, клик выбирает. Не полагаемся на нативный <datalist> — на iOS
// Safari его подсказки показываются нестабильно.

import { useEffect, useRef, useState } from 'react'
import { useI18n } from '@/lib/i18n/context'

export interface ComboboxOption {
  value: string
  label: string
  /** Строка для поиска (в нижнем регистре) — обычно шире, чем label. */
  searchText: string
  hint?: string
}

const MAX_VISIBLE = 30

export function Combobox({
  options,
  value,
  onChange,
  placeholder,
  id,
  maxVisible = MAX_VISIBLE,
}: {
  options: ComboboxOption[]
  value: string
  onChange: (value: string) => void
  placeholder?: string
  /** Для <Label htmlFor>. */
  id?: string
  /** Сколько строк показать; весь парк в 35 машин не должен обрезаться на 30-й. */
  maxVisible?: number
}) {
  const { t } = useI18n()
  const containerRef = useRef<HTMLDivElement>(null)
  const selected = options.find((o) => o.value === value) ?? null
  const [query, setQuery] = useState(selected?.label ?? '')
  const [open, setOpen] = useState(false)

  // Синхронизируем текст поля, только когда value меняется СНАРУЖИ (например,
  // сброс формы) — не на каждое нажатие клавиши. Правка состояния прямо в теле
  // рендера (не в эффекте) — стандартный React-паттерн подгонки state под prop.
  const [prevValue, setPrevValue] = useState(value)
  if (value !== prevValue) {
    setPrevValue(value)
    setQuery(selected?.label ?? '')
  }

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
        setQuery(selected?.label ?? '')
      }
    }
    document.addEventListener('mousedown', onClickOutside)
    return () => document.removeEventListener('mousedown', onClickOutside)
  }, [selected])

  const q = query.trim().toLowerCase()
  // «kw bl124» и «kwbl 124» тоже находят: запрос без пробелов и дефисов сверяем со
  // сжатой частью searchText (номера машин, `plateSearchText`).
  const qCompact = q.replace(/[\s-]+/g, '')
  const filtered = (
    q ? options.filter((o) => o.searchText.includes(q) || (qCompact !== q && o.searchText.includes(qCompact))) : options
  ).slice(0, maxVisible)

  function pick(o: ComboboxOption) {
    onChange(o.value)
    setQuery(o.label)
    setOpen(false)
  }

  return (
    <div ref={containerRef} className="relative">
      <input
        id={id}
        type="text"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setOpen(true)
          if (value) onChange('')
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setOpen(false)
            setQuery(selected?.label ?? '')
          } else if (e.key === 'Enter') {
            // Enter в поле поиска не отправляет форму: иначе при нескольких
            // совпадениях форма уходила бы с пустым выбором (машина отвязана).
            e.preventDefault()
            if (filtered.length === 1) pick(filtered[0])
          }
        }}
        placeholder={placeholder}
        className="w-full rounded-lg border border-border bg-card px-3 py-2.5 text-sm"
      />
      {open && (
        <div className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-lg border border-border bg-[var(--card)] shadow-lg">
          {filtered.length === 0 ? (
            <p className="px-3 py-2 text-sm text-muted-foreground">{t('nothingFound')}</p>
          ) : (
            filtered.map((o) => (
              <button
                type="button"
                key={o.value}
                onClick={() => pick(o)}
                className="block w-full border-b border-border px-3 py-2.5 text-left text-sm last:border-0 hover:bg-muted"
              >
                {o.label}
                {o.hint && <span className="text-muted-foreground"> — {o.hint}</span>}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  )
}
