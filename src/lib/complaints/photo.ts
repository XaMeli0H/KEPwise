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
