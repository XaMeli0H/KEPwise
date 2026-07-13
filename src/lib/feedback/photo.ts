'use client'

// Фото для «Поддержки»: сжатие на клиенте + прямая загрузка в приватный bucket
// `documents` по пути <org_id>/feedback/<uuid>.jpg. Файлы НЕ гоняем через server
// action (лимит тела 1–2 МБ) — в action уходят только storage-пути. Изоляция
// per-org — политиками Storage (008_storage_buckets.sql, первый сегмент = org_id).
import { createClient } from '@/lib/supabase/client'
import { compressImage } from '@/lib/fleet/photo-upload'

export async function uploadFeedbackPhoto(orgId: string, file: File): Promise<string> {
  const blob = await compressImage(file)
  const path = `${orgId}/feedback/${crypto.randomUUID()}.jpg`
  const supabase = createClient()
  const { error } = await supabase.storage
    .from('documents')
    .upload(path, blob, { contentType: blob.type || 'image/jpeg', upsert: false })
  if (error) throw new Error(`storage: ${error.message}`)
  return path
}
