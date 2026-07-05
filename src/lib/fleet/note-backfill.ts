// Ленивое дозаполнение кэша переводов у старых (уже зафиксированных) сессий:
// при просмотре, если у заметки нет кэша, переводим DeepL'ом и дописываем
// ТОЛЬКО пустую кэш-колонку через security definer RPC (миграция 048).
// Без ключа DeepL или при сбое — тихо возвращаем как есть.

import type { createClient } from '@/lib/supabase/server'
import { translateNote } from '@/lib/i18n/deepl'
import type { NoteTranslations } from '@/lib/i18n/note-translations'

type Supabase = Awaited<ReturnType<typeof createClient>>

export async function backfillInspectionNoteTranslations(
  supabase: Supabase,
  insp: {
    id: string
    culprit_note: string | null
    culprit_note_i18n: NoteTranslations | null
    estimate_note: string | null
    estimate_note_i18n: NoteTranslations | null
  },
): Promise<{ culprit: NoteTranslations | null; estimate: NoteTranslations | null }> {
  const needCulprit = Boolean(insp.culprit_note?.trim()) && !insp.culprit_note_i18n
  const needEstimate = Boolean(insp.estimate_note?.trim()) && !insp.estimate_note_i18n
  if (!needCulprit && !needEstimate) {
    return { culprit: insp.culprit_note_i18n, estimate: insp.estimate_note_i18n }
  }
  const [culprit, estimate] = await Promise.all([
    needCulprit ? translateNote(insp.culprit_note) : Promise.resolve(null),
    needEstimate ? translateNote(insp.estimate_note) : Promise.resolve(null),
  ])
  if (culprit || estimate) {
    await supabase.rpc('backfill_inspection_note_translations', {
      p_inspection_id: insp.id,
      p_culprit_i18n: culprit,
      p_estimate_i18n: estimate,
    })
  }
  return {
    culprit: insp.culprit_note_i18n ?? culprit,
    estimate: insp.estimate_note_i18n ?? estimate,
  }
}

export async function backfillRepairNoteTranslation(
  supabase: Supabase,
  repair: { id: string; note: string | null; note_i18n: NoteTranslations | null },
): Promise<NoteTranslations | null> {
  if (!repair.note?.trim() || repair.note_i18n) return repair.note_i18n
  const noteI18n = await translateNote(repair.note)
  if (noteI18n) {
    await supabase.rpc('backfill_repair_note_translation', {
      p_repair_id: repair.id,
      p_note_i18n: noteI18n,
    })
  }
  return noteI18n
}
