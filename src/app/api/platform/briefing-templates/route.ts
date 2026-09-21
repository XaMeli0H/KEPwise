// POST /api/platform/briefing-templates — новая редакция общего материала
// инструктажа (библиотека, миграция 166).
//
// Почему маршрут, а не server action: бланк весит до 20 МБ, а у server actions
// тело ограничено 2 МБ (`serverActions.bodySizeLimit` в next.config.ts).
// Поднять лимит ради одной формы значило бы поднять его всему приложению.
// Обычный путь «загрузить из браузера прямо в бакет» тоже закрыт: у бакета
// briefing-templates нет НИ ОДНОЙ клиентской политики, и это его защита —
// писать может только сервисный ключ после платформенного гарда.
//
// Гард тот же, что у requirePlatform() в actions/platform.ts: платформенная
// роль И админский хост. Повторён здесь, а не импортирован, потому что тот
// модуль — "use server", и из него экспортируются только действия.
import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { adminHost, isAdminHost, requestHost } from "@/lib/auth/admin-host";
import { topicFor, TEMPLATE_LOCALES, type TemplateLocale } from "@/lib/briefings/template-library";
import { LOCALES, type Locale } from "@/lib/i18n/messages";
import type { BriefingCategory, BriefingTemplateVariant } from "@/types/database";

export const runtime = "nodejs";

/** 20 МБ — столько же, сколько у бакета: отказ должен прийти от нас, а не от Storage. */
const MAX_BYTES = 20 * 1024 * 1024;

function fail(code: string, status = 400) {
  return NextResponse.json({ error: code }, { status });
}

/**
 * Имя файла при скачивании: только безопасные знаки, но умляуты сначала
 * раскрываются по-немецки.
 *
 * Прямая замена «всё лишнее на подчёркивание» превращала
 * `Bürotätigkeiten.pdf` в `B_rot_tigkeiten.pdf` — человек скачивает бланк и
 * видит ломаное слово. Правило раскрытия то же, что у немецкой типографики:
 * ä → ae, ö → oe, ü → ue, ß → ss.
 */
function safeFileName(raw: string): string {
  const unfolded = raw
    .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue")
    .replace(/Ä/g, "Ae").replace(/Ö/g, "Oe").replace(/Ü/g, "Ue")
    .replace(/ß/g, "ss");
  return unfolded.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 120) || "Vorlage.pdf";
}

export async function POST(request: Request) {
  const session = await getSessionContext();
  if (!session?.isPlatformAdmin) return fail("forbidden", 403);
  const admin = adminHost();
  if (admin && !isAdminHost(requestHost(request.headers), admin)) return fail("forbidden", 403);

  const form = await request.formData();
  const category = String(form.get("category") ?? "") as BriefingCategory;
  const variant = String(form.get("variant") ?? "") as BriefingTemplateVariant;
  const locale = String(form.get("locale") ?? "") as Locale;
  const editionDate = String(form.get("edition_date") ?? "");
  const versionLabel = String(form.get("version_label") ?? "").trim();

  // Тема + вариант обязаны быть из библиотеки: редакция без карточки была бы
  // файлом, которого никто никогда не увидит.
  if (!topicFor(category, variant)) return fail("briefTplErrTopic");
  if (!LOCALES.includes(locale)) return fail("briefTplErrTopic");
  // Языки библиотеки — только четыре: на tr и pl бланков нет, и приложение
  // предлагает таким сотрудникам немецкий оригинал. Редакция на пятом языке
  // легла бы в базу, но не показалась бы НИ НА ОДНОМ экране (таблица кабинета,
  // мастер и приём перебирают TEMPLATE_LOCALES) — тихий файл, о котором никто
  // не узнает. Поэтому отказываем словами.
  if (!TEMPLATE_LOCALES.includes(locale as TemplateLocale)) return fail("briefTplErrLocale");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(editionDate)) return fail("briefTplErrTopic");
  if (!versionLabel || versionLabel.length > 20) return fail("briefTplErrTopic");

  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return fail("briefTplErrFile");
  if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
    return fail("briefTplErrFile");
  }
  if (file.size > MAX_BYTES) return fail("briefTplErrTooBig");

  let db;
  try {
    db = createAdminClient();
  } catch {
    return fail("serviceKeyMissing", 500);
  }

  // Метка версии попадает в имя объекта — оставляем только безопасные знаки.
  const label = versionLabel.replace(/[^A-Za-z0-9._-]/g, "_");
  const storagePath = `${category}/${variant || "-"}/${locale}/${editionDate}-v${label}.pdf`;

  // Редакция не перезаписывается НИКОГДА, даже своей же копией: под одним
  // номером редакции у двух фирм оказались бы разные тексты, и в базе об этом
  // не осталось бы следа. Исправить бланк в тот же день можно — новой датой
  // или новой версией, то есть новой строкой рядом со старой.
  const { data: taken } = await db
    .from("briefing_templates")
    .select("id")
    .eq("storage_path", storagePath)
    .maybeSingle();
  if (taken) return fail("briefTplErrExists", 409);

  const { error: upErr } = await db.storage
    .from("briefing-templates")
    .upload(storagePath, Buffer.from(await file.arrayBuffer()), {
      contentType: "application/pdf",
      upsert: false,
    });
  if (upErr) {
    // «Занято» и «не сохранилось» — разные беды, и человеку нужен разный
    // ответ: в первом случае менять версию, во втором звать разработчика.
    // Раньше любой отказ Storage (кончилось место, отвалился сервис, слетел
    // ключ) объявлялся дублем, и платформенный админ искал несуществующую
    // редакцию.
    const status = (upErr as { statusCode?: string | number }).statusCode;
    const duplicate = String(status) === "409" || /exist|duplicate/i.test(upErr.message ?? "");
    if (duplicate) return fail("briefTplErrExists", 409);
    console.error("briefing-templates: файл не записался", storagePath, upErr.message);
    return fail("briefTplErrSave", 500);
  }

  const topic = topicFor(category, variant)!;
  const { error: rowErr } = await db.from("briefing_templates").insert({
    category,
    variant,
    locale,
    edition_date: editionDate,
    version_label: versionLabel,
    storage_path: storagePath,
    file_name: safeFileName(file.name),
    law_note: topic.lawNote,
    created_by: session.userId,
  });
  if (rowErr) {
    // Строка не легла — файл в бакете остался бы сиротой, которого не видно
    // ни на одном экране и который потом займёт путь у настоящей редакции.
    await db.storage.from("briefing-templates").remove([storagePath]);
    return fail("briefTplErrSave", 500);
  }

  // Журнал платформенных действий: организации у действия нет — материал общий.
  // trackAction здесь не годится, он считает работу КЛИЕНТОВ и платформенного
  // админа пропускает намеренно.
  await db.from("platform_access_log").insert({
    admin_user_id: session.userId,
    organization_id: null,
    action: "upload_briefing_template",
  });

  revalidatePath("/platform");
  return NextResponse.json({ ok: true, storagePath });
}
