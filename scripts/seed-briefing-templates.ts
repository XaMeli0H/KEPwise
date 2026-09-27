/**
 * Материалы инструктажей в библиотеку: 28 бланков из scripts/assets в бакет
 * `briefing-templates` и реестр `briefing_templates` (миграция 166).
 * Usage: npm run seed:briefing-templates
 *
 * Отдельно от seed-pilot намеренно: это не демо-данные фирмы, а общий для всех
 * фирм справочник образцов, который в облаке наливают один раз и потом
 * пополняют из платформенного кабинета. Скрипт идемпотентен: объект кладётся с
 * upsert, строка реестра — по уникальному storage_path, так что повторный
 * прогон ничего не дублирует и ничего не теряет.
 *
 * Требует SUPABASE_SERVICE_ROLE_KEY и NEXT_PUBLIC_SUPABASE_URL в .env.local:
 * у бакета нет ни одной клиентской политики, писать может только сервисный ключ.
 */
import { createClient } from "@supabase/supabase-js";
import { readFileSync, existsSync, readdirSync, statSync } from "fs";
import { join, resolve } from "path";
import { LIBRARY_TOPICS, TEMPLATE_LOCALES } from "../src/lib/briefings/template-library";
import type { BriefingCategory, BriefingTemplateVariant } from "../src/types/database";

function loadEnv() {
  const envPath = resolve(process.cwd(), ".env.local");
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m) process.env[m[1].trim()] = m[2].trim().replace(/^["']|["']$/g, "");
  }
}

loadEnv();

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!url || !serviceKey) {
  console.error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local");
  process.exit(1);
}

const supabase = createClient(url, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const BUCKET = "briefing-templates";
const ASSETS = resolve(process.cwd(), "scripts/assets/briefing-templates");

/** Редакция, которую дал владелец 20.09: первые 24 файла (шесть тем). */
const EDITION_DATE = "2026-09-20";
const VERSION_LABEL = "2026.1";

/**
 * Своя дата редакции у темы, выложенной позже. Тема 8 (ежегодный инструктаж
 * водителя доставки) пришла 27.09 — поставить ей 20.09 значило бы напечатать в
 * карточке и в имени объекта дату чужой редакции (спек 28.09, § 3.3). В облако
 * эти файлы загружают из платформенного кабинета — там дата ставится днём
 * загрузки сама.
 */
const EDITION: Record<string, string> = {
  "fahrer_jahresunterweisung:driver": "2026-09-27",
  // Бланк офиса с фото (владелец, 28.09): заменил текстовый от 20.09.
  "gesamtunterweisung:office": "2026-09-28",
};

/**
 * Имя файла при скачивании — по-немецки, как его ждёт человек на печати.
 * Без умляутов и пробелов: имя уезжает в Content-Disposition и в почту.
 */
const FILE_STEM: Record<string, string> = {
  "gesamtunterweisung:driver": "Unterweisung_Paketzustellung",
  "gesamtunterweisung:workshop": "Unterweisung_Werkstatt",
  "gesamtunterweisung:office": "Unterweisung_Buerotaetigkeiten",
  "datenschutz:": "Datenschutzvereinbarung",
  "gleichbehandlung:": "Gleichbehandlung_AGG",
  "ausweispflicht:": "Unterweisung_Ausweispflicht",
  "fahrer_jahresunterweisung:driver": "Jahresunterweisung_Paketzusteller",
};

interface Asset {
  category: BriefingCategory;
  variant: BriefingTemplateVariant;
  locale: string;
  localPath: string;
  storagePath: string;
  fileName: string;
  lawNote: string;
  editionDate: string;
}

/**
 * Обход папки ассетов: <category>/[<variant>/]<locale>.pdf. Вариант в пути
 * хранилища становится «-», когда его нет: пустой сегмент дал бы двойной слэш
 * и путь, который потом не найти глазами в Dashboard.
 */
function collect(): Asset[] {
  const out: Asset[] = [];
  for (const category of readdirSync(ASSETS)) {
    const catDir = join(ASSETS, category);
    if (!statSync(catDir).isDirectory()) continue;
    for (const entry of readdirSync(catDir)) {
      const full = join(catDir, entry);
      if (statSync(full).isDirectory()) {
        for (const file of readdirSync(full)) {
          if (file.endsWith(".pdf")) out.push(asset(category, entry, file.replace(/\.pdf$/, ""), join(full, file)));
        }
      } else if (entry.endsWith(".pdf")) {
        out.push(asset(category, "", entry.replace(/\.pdf$/, ""), full));
      }
    }
  }
  return out.sort((a, b) => a.storagePath.localeCompare(b.storagePath));
}

function asset(category: string, variant: string, locale: string, localPath: string): Asset {
  const key = `${category}:${variant}`;
  const stem = FILE_STEM[key];
  const topic = LIBRARY_TOPICS.find((x) => x.category === category && x.variant === variant);
  if (!stem || !topic) throw new Error(`Неизвестная тема библиотеки: ${key}`);
  if (!TEMPLATE_LOCALES.includes(locale as (typeof TEMPLATE_LOCALES)[number])) {
    throw new Error(`Бланк на языке без поддержки: ${key}/${locale}`);
  }
  const editionDate = EDITION[key] ?? EDITION_DATE;
  return {
    category: topic.category,
    variant: topic.variant,
    locale,
    localPath,
    storagePath: `${category}/${variant || "-"}/${locale}/${editionDate}-v${VERSION_LABEL}.pdf`,
    fileName: `${stem}_2026_${locale.toUpperCase()}_KEPwise.pdf`,
    // Основание — своё у каждой темы (у темы 8 — из слайда «Rechtsrahmen»).
    lawNote: topic.lawNote,
    editionDate,
  };
}

async function main() {
  if (!existsSync(ASSETS)) {
    console.error(`Нет папки с материалами: ${ASSETS}`);
    process.exit(1);
  }

  const assets = collect();
  console.log(`Материалов найдено: ${assets.length}`);

  let uploaded = 0;
  for (const a of assets) {
    const { error } = await supabase.storage
      .from(BUCKET)
      .upload(a.storagePath, readFileSync(a.localPath), {
        contentType: "application/pdf",
        upsert: true,
      });
    if (error) throw new Error(`upload ${a.storagePath}: ${error.message}`);
    uploaded += 1;
  }
  console.log(`Загружено в бакет ${BUCKET}: ${uploaded}`);

  // Строки реестра однородны (одинаковый набор ключей), поэтому пакетный
  // upsert безопасен: NULL вместо умолчания подставляется только там, где у
  // одной строки ключа нет, а у другой есть.
  const { error: rowsErr } = await supabase.from("briefing_templates").upsert(
    assets.map((a) => ({
      category: a.category,
      variant: a.variant,
      locale: a.locale,
      edition_date: a.editionDate,
      version_label: VERSION_LABEL,
      storage_path: a.storagePath,
      file_name: a.fileName,
      law_note: a.lawNote,
    })),
    { onConflict: "storage_path" },
  );
  if (rowsErr) throw new Error(`registry upsert: ${rowsErr.message}`);

  const { count } = await supabase
    .from("briefing_templates")
    .select("*", { count: "exact", head: true });
  console.log(`Строк в реестре briefing_templates: ${count}`);
  console.log("\nБиблиотека материалов готова.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
