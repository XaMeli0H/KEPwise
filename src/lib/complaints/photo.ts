'use client'

// Фото бумаги жалобы: уже сжатый Blob → приватный bucket `documents`
// по пути <org_id>/complaints/<uuid>.<ext>. Изоляция per-org — политиками
// Storage (008_storage_buckets.sql, первый сегмент пути = organization_id).
import { createClient } from '@/lib/supabase/client'

export async function uploadComplaintPhoto(orgId: string, blob: Blob): Promise<string> {
  const ext = blob.type === 'application/pdf' ? 'pdf' : 'jpg'
  const path = `${orgId}/complaints/${crypto.randomUUID()}.${ext}`
  const supabase = createClient()
  const { error } = await supabase.storage
    .from('documents')
    .upload(path, blob, { contentType: blob.type || 'image/jpeg', upsert: false })
  if (error) throw new Error(`storage: ${error.message}`)
  return path
}

/**
 * Файлы ленты (комментарий, «Ответ дан», «Закрыть»): фото сжимаем, PDF — как есть.
 * Путь тот же `<org>/complaints/…`: иначе триггер в базе отклонит комментарий.
 */
export async function uploadComplaintFiles(
  orgId: string,
  files: readonly File[],
  /** Сюда складываются пути по мере загрузки — чтобы при сбое на середине убрать уже загруженные. */
  paths: string[] = [],
): Promise<string[]> {
  const { compressImage } = await import('@/lib/fleet/photo-upload')
  for (const file of files) {
    const blob: Blob = file.type.startsWith('image/') ? await compressImage(file) : file
    paths.push(await uploadComplaintPhoto(orgId, blob))
  }
  return paths
}
