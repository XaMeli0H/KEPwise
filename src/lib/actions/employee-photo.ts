"use server";

import sharp from "sharp";
import { ActionError } from "@/lib/actions/action-error";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { canEditModule, getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";

async function requireEmployeeAccess() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  const ok =
    canEditModule(session, "fleet") ||
    canEditModule(session, "hr");
  if (!ok) throw new ActionError("Forbidden");
  return session;
}

/** HEIC/HEIF (айфоновские фото) → JPEG, чтобы sharp смог их прочитать. */
async function heicToJpeg(buf: Buffer): Promise<Buffer> {
  const heicConvert = (await import("heic-convert")).default;
  return Buffer.from(await heicConvert({ buffer: buf, format: "JPEG", quality: 0.92 }));
}

const clampPct = (v: number) => (Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 50);

/**
 * Любое фото (вкл. iPhone HEIC, PNG, JPEG, WebP) → квадрат 400×400 WebP.
 * focusX/focusY (0..100) — точка кадрирования: куда «сдвинуть» квадрат по горизонтали
 * (0=влево, 100=вправо) и вертикали (0=вверх, 100=вниз). Совпадает с object-position
 * в превью на клиенте.
 */
async function compressPhoto(file: File, focusX = 50, focusY = 50): Promise<Buffer> {
  const raw = Buffer.from(await file.arrayBuffer());
  const looksHeic = /heic|heif/i.test(file.type) || /\.hei[cf]$/i.test(file.name);
  const fx = clampPct(focusX) / 100;
  const fy = clampPct(focusY) / 100;

  const toWebp = async (input: Buffer) => {
    // Запекаем EXIF-ориентацию в пиксели, чтобы размеры были «как видно».
    const { data, info } = await sharp(input).rotate().toBuffer({ resolveWithObject: true });
    const side = Math.min(info.width, info.height);
    const left = Math.round((info.width - side) * fx);
    const top = Math.round((info.height - side) * fy);
    return sharp(data)
      .extract({ left, top, width: side, height: side })
      .resize(400, 400, { fit: "cover" })
      .webp({ quality: 80 })
      .toBuffer();
  };

  if (looksHeic) return toWebp(await heicToJpeg(raw));
  try {
    return await toWebp(raw);
  } catch (err) {
    // Вдруг это HEIC без явного типа/расширения — последняя попытка через конвертер.
    try {
      return await toWebp(await heicToJpeg(raw));
    } catch {
      throw err;
    }
  }
}

/** Загрузить фото сотрудника: ужать до 400×400 WebP и положить в приватный bucket. */
export async function setEmployeePhoto(formData: FormData) {
  const session = await requireEmployeeAccess();
  const employeeId = String(formData.get("employee_id") ?? "").trim();
  const file = formData.get("photo");
  if (!employeeId || !(file instanceof File) || file.size === 0) return;

  const orgId = session.organization!.id;
  const supabase = await createClient();

  const focusX = Number(formData.get("focus_x"));
  const focusY = Number(formData.get("focus_y"));
  const webp = await compressPhoto(file, focusX, focusY);

  const path = `${orgId}/employees/${employeeId}/photo-${Date.now()}.webp`;
  const { error } = await supabase.storage
    .from(STORAGE_BUCKETS.documents)
    .upload(path, webp, { contentType: "image/webp", upsert: false });
  if (error) throw new Error(`photo upload failed: ${error.message}`);

  // Старый файл — на удаление (политика delete = admin; для остальных просто осиротеет).
  const { data: prev } = await supabase
    .from("employees")
    .select("photo_path")
    .eq("id", employeeId)
    .eq("organization_id", orgId)
    .single();

  await supabase
    .from("employees")
    .update({ photo_path: path })
    .eq("id", employeeId)
    .eq("organization_id", orgId);

  if (prev?.photo_path && prev.photo_path !== path) {
    await supabase.storage.from(STORAGE_BUCKETS.documents).remove([prev.photo_path]);
  }

  revalidatePath(`/employees/${employeeId}`);
  revalidatePath("/employees");
}

/** Убрать фото: обнулить ссылку и попытаться удалить файл. */
export async function removeEmployeePhoto(formData: FormData) {
  const session = await requireEmployeeAccess();
  const employeeId = String(formData.get("employee_id") ?? "").trim();
  if (!employeeId) return;
  const orgId = session.organization!.id;
  const supabase = await createClient();

  const { data: prev } = await supabase
    .from("employees")
    .select("photo_path")
    .eq("id", employeeId)
    .eq("organization_id", orgId)
    .single();

  await supabase
    .from("employees")
    .update({ photo_path: null })
    .eq("id", employeeId)
    .eq("organization_id", orgId);

  if (prev?.photo_path) {
    await supabase.storage.from(STORAGE_BUCKETS.documents).remove([prev.photo_path]);
  }

  revalidatePath(`/employees/${employeeId}`);
  revalidatePath("/employees");
}
