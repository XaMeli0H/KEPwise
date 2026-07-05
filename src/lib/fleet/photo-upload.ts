'use client'

// Загрузка фото повреждения: сжатие на клиенте (телефонные фото 3–8 МБ →
// ~200–400 КБ JPEG) и прямая загрузка в приватный бакет damage-photos.
// Путь начинается с organization_id — изоляция per-org обеспечивается
// политиками Storage (см. 008_storage_buckets.sql).

import { createClient } from '@/lib/supabase/client'

const MAX_DIM = 1600
const TARGET_BYTES = 500 * 1024
const QUALITIES = [0.82, 0.7, 0.58, 0.45]

async function toBitmap(file: File): Promise<ImageBitmap> {
  const isHeic = /hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name)
  if (!isHeic) {
    try {
      return await createImageBitmap(file)
    } catch {
      // возможно всё-таки HEIC без mime — пробуем конвертер ниже
    }
  }
  // Chrome не декодирует HEIC — конвертируем на клиенте (чанк грузится по требованию)
  const { default: heic2any } = await import('heic2any')
  const jpeg = (await heic2any({ blob: file, toType: 'image/jpeg', quality: 0.85 })) as Blob
  return createImageBitmap(jpeg)
}

export async function compressImage(file: File): Promise<Blob> {
  const bitmap = await toBitmap(file)
  const scale = Math.min(1, MAX_DIM / Math.max(bitmap.width, bitmap.height))
  const w = Math.round(bitmap.width * scale)
  const h = Math.round(bitmap.height * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, w, h)
  bitmap.close()
  let blob: Blob | null = null
  for (const q of QUALITIES) {
    blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', q))
    if (blob && blob.size <= TARGET_BYTES) break
  }
  if (!blob) throw new Error('compress_failed')
  return blob
}

/** Загружает уже сжатый JPEG-blob; возвращает путь в бакете damage-photos. */
export async function uploadDamageBlob(orgId: string, blob: Blob): Promise<string> {
  const path = `${orgId}/damage-marks/${crypto.randomUUID()}.jpg`
  const supabase = createClient()
  const { error } = await supabase.storage
    .from('damage-photos')
    .upload(path, blob, { contentType: 'image/jpeg', upsert: false })
  if (error) throw new Error(error.message)
  return path
}

/** Сжимает и загружает фото; возвращает путь в бакете damage-photos. */
export async function uploadDamagePhoto(orgId: string, file: File): Promise<string> {
  return uploadDamageBlob(orgId, await compressImage(file))
}
