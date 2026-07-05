import { describe, expect, it } from 'vitest'
import { pickNoteTranslation, type NoteTranslations } from './note-translations'

const i18n: NoteTranslations = { src: 'ru', de: 'Kratzer an der Tür', en: 'Scratch on the door' }

describe('pickNoteTranslation', () => {
  it('возвращает перевод для локали зрителя', () => {
    expect(pickNoteTranslation(i18n, 'de', 'Царапина на двери')).toBe('Kratzer an der Tür')
  })

  it('null без кэша или без оригинала', () => {
    expect(pickNoteTranslation(null, 'de', 'текст')).toBeNull()
    expect(pickNoteTranslation(undefined, 'de', 'текст')).toBeNull()
    expect(pickNoteTranslation(i18n, 'de', null)).toBeNull()
    expect(pickNoteTranslation(i18n, 'de', '  ')).toBeNull()
  })

  it('null когда язык зрителя = язык оригинала', () => {
    expect(pickNoteTranslation(i18n, 'ru', 'Царапина на двери')).toBeNull()
  })

  it('null когда перевода для локали нет', () => {
    expect(pickNoteTranslation(i18n, 'pl', 'Царапина на двери')).toBeNull()
  })

  it('null когда перевод совпадает с оригиналом', () => {
    expect(pickNoteTranslation({ de: 'OK' }, 'de', 'OK')).toBeNull()
  })
})
