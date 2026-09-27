// POST /api/platform/briefing-templates — новая редакция общего материала
// инструктажа (библиотека, миграция 166). Три шага одним маршрутом, тело — JSON
// с полем `step`:
//   prepare  — проверить описание редакции и выдать подписанную ссылку на
//              загрузку (`createSignedUploadUrl`) ровно в её путь;
//   register — файл уже в бакете: сверить, что он там и какой он, и записать
//              строку реестра;
//   discard  — загрузка или запись сорвалась: убрать объект без строки.
//
// Почему файл не идёт через этот маршрут: бланк весит до 20 МБ, а тело запроса
// к функции Vercel ограничено 4,5 МБ (у server actions — 2 МБ,
// `serverActions.bodySizeLimit`), и большие бланки падали с 413 до нашего кода.
// Поэтому браузер кладёт файл в бакет сам — по подписанной ссылке. Клиентских
// политик у бакета briefing-templates по-прежнему НЕТ (его защита): ссылку
// выдаёт только сервисный ключ после платформенного гарда, на один путь, и путь
// строит сервер из описания редакции, а не из запроса.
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

type Meta = {
  category: BriefingCategory;
  variant: BriefingTemplateVariant;
  locale: Locale;
  editionDate: string;
  versionLabel: string;
  storagePath: string;
};

/**
 * Описание редакции из тела запроса → путь в бакете. Путь строится ТОЛЬКО
 * здесь: и ссылка на загрузку, и запись, и уборка получают его из описания.
 */
function parseMeta(body: Record<string, unknown>): Meta | { error: string } {
  const category = String(body.category ?? "") as BriefingCategory;
  const variant = String(body.variant ?? "") as BriefingTemplateVariant;
  const locale = String(body.locale ?? "") as Locale;
  const editionDate = String(body.edition_date ?? "");
  const versionLabel = String(body.version_label ?? "").trim();

  // Тема + вариант обязаны быть из библиотеки: редакция без карточки была бы
  // файлом, которого никто никогда не увидит.
  if (!topicFor(category, variant)) return { error: "briefTplErrTopic" };
  if (!LOCALES.includes(locale)) return { error: "briefTplErrTopic" };
  // Языки библиотеки — только четыре: на tr и pl бланков нет, и приложение
  // предлагает таким сотрудникам немецкий оригинал. Редакция на пятом языке
  // легла бы в базу, но не показалась бы НИ НА ОДНОМ экране (таблица кабинета,
  // мастер и приём перебирают TEMPLATE_LOCALES) — тихий файл, о котором никто
  // не узнает. Поэтому отказываем словами.
  if (!TEMPLATE_LOCALES.includes(locale as TemplateLocale)) return { error: "briefTplErrLocale" };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(editionDate)) return { error: "briefTplErrTopic" };
  if (!versionLabel || versionLabel.length > 20) return { error: "briefTplErrTopic" };

  // Метка версии попадает в имя объекта — оставляем только безопасные знаки.
  const label = versionLabel.replace(/[^A-Za-z0-9._-]/g, "_");
  const storagePath = `${category}/${variant || "-"}/${locale}/${editionDate}-v${label}.pdf`;
  return { category, variant, locale, editionDate, versionLabel, storagePath };
}

export async function POST(request: Request) {
  const session = await getSessionContext();
  if (!session?.isPlatformAdmin) return fail("forbidden", 403);
  const admin = adminHost();
  if (admin && !isAdminHost(requestHost(request.headers), admin)) return fail("forbidden", 403);

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return fail("briefTplErrTopic");
  const meta = parseMeta(body);
  if ("error" in meta) return fail(meta.error);
  const { storagePath } = meta;

  let db;
  try {
    db = createAdminClient();
  } catch {
    return fail("serviceKeyMissing", 500);
  }
  const bucket = db.storage.from("briefing-templates");

  // Редакция не перезаписывается НИКОГДА, даже своей же копией: под одним
  // номером редакции у двух фирм оказались бы разные тексты, и в базе об этом
  // не осталось бы следа. Исправить бланк в тот же день можно — новой датой
  // или новой версией, то есть новой строкой рядом со старой.
  const { data: taken, error: takenErr } = await db
    .from("briefing_templates")
    .select("id")
    .eq("storage_path", storagePath)
    .maybeSingle();
  if (takenErr) return fail("briefTplErrSave", 500);

  const step = String(body.step ?? "");

  if (step === "prepare") {
    if (taken) return fail("briefTplErrExists", 409);
    const fileName = String(body.file_name ?? "");
    const fileSize = Number(body.file_size ?? 0);
    if (!fileName.toLowerCase().endsWith(".pdf") || !(fileSize > 0)) return fail("briefTplErrFile");
    if (fileSize > MAX_BYTES) return fail("briefTplErrTooBig");
    // Объект без строки — след прошлой сорвавшейся попытки: строки на него
    // нет, ни одна ведомость на него не ссылается. Убираем, иначе путь занят
    // навсегда и эту редакцию уже не выложить.
    const { data: orphan } = await bucket.exists(storagePath);
    if (orphan) await bucket.remove([storagePath]);
    const { data, error } = await bucket.createSignedUploadUrl(storagePath);
    if (error || !data) {
      console.error("briefing-templates: ссылка на загрузку не выдана", storagePath, error?.message);
      return fail("briefTplErrSave", 500);
    }
    return NextResponse.json({ path: data.path, token: data.token });
  }

  if (step === "discard") {
    // Строка есть — это выложенная редакция, её не трогаем ни при каких условиях.
    if (!taken) await bucket.remove([storagePath]);
    return NextResponse.json({ ok: true });
  }

  if (step !== "register") return fail("briefTplErrTopic");
  if (taken) return fail("briefTplErrExists", 409);

  // Файл обязан быть в бакете и быть тем, что обещано: PDF до 20 МБ. Бакет
  // сам держит тип и потолок (166), но проверяем и здесь — отказ должен
  // прийти словами, а не пустой строкой реестра на битый объект.
  const { data: info, error: infoErr } = await bucket.info(storagePath);
  if (infoErr || !info) return fail("briefTplErrSave", 400);
  const size = Number(info.size ?? 0);
  const type = String(info.contentType ?? "").split(";")[0].trim();
  if (type !== "application/pdf" || size <= 0 || size > MAX_BYTES) {
    await bucket.remove([storagePath]);
    return fail(size > MAX_BYTES ? "briefTplErrTooBig" : "briefTplErrFile");
  }

  const topic = topicFor(meta.category, meta.variant)!;
  const { error: rowErr } = await db.from("briefing_templates").insert({
    category: meta.category,
    variant: meta.variant,
    locale: meta.locale,
    edition_date: meta.editionDate,
    version_label: meta.versionLabel,
    storage_path: storagePath,
    file_name: safeFileName(String(body.file_name ?? "")),
    law_note: topic.lawNote,
    created_by: session.userId,
  });
  if (rowErr) {
    // Строка не легла — файл в бакете остался бы сиротой, которого не видно
    // ни на одном экране и который потом займёт путь у настоящей редакции.
    await bucket.remove([storagePath]);
    const duplicate = rowErr.code === "23505";
    return fail(duplicate ? "briefTplErrExists" : "briefTplErrSave", duplicate ? 409 : 500);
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
