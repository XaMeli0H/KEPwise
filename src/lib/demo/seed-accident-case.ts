// src/lib/demo/seed-accident-case.ts — витринное ДТП публичного демо.
//
// Первое ДТП демо (B-DT 2008, чужая вина, полиция на месте) раньше лежало с
// отметкой «Fotos liegen beim Versicherer», без подписей и без акта
// повреждений — карточка читалась как полупустое дело. Здесь оно становится
// полным: три снимка (место, наша машина, машина второй стороны), подписи
// водителя и второй стороны, свидетель, акт повреждений с двумя метками слева,
// дозаполнение «чужая вина» и закрывший метки ремонт. Всё закрыто и зелёное:
// страховой сообщено, урегулировано, ремонт сделан.
//
// Соглашения приложения, которым следует засев:
//   • снимки — бакет documents, `<org>/incidents/accidents/<id>/photos/<файл>.jpg`
//     (accidentPhotoPrefix, check accident_photos_path_own, 185), вид — из
//     ACCIDENT_PHOTO_KINDS; Unfallbericht не собирается, in_report_at пуст;
//   • подписи ДТП — бакет signatures, `<org>/accidents/<id>/<role>-<ms>.png`
//     (signAccident), роли driver / other_party;
//   • подписи акта — `<org>/<inspection>/<role>.png`, как у акта в seed.ts;
//   • связь ДТП ↔ акт — accident_damage_inspections (linkDamageAct).
//
// Второе ДТП демо остаётся с «Фото нет» — оно показывает это состояние.
import type { SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { DEMO_OWNER_NAME } from "./constants";
import { todayIn } from "@/lib/i18n/datetime";
import { addDaysIso } from "@/lib/marktzugang/dates";
import { accidentPhotoPrefix } from "@/lib/incidents/accident-photos";
import type { AccidentPhotoKind } from "@/types/database";
import { uploadSignatures } from "./signatures";

export interface DemoAccidentCaseOptions {
  orgId: string;
  accidentId: string;
  vehicleId: string;
  driverId: string;
  driverName: string;
  ownerUserId: string;
  /** Имя владельца в подписи осмотра; без него — заглушка публичного демо. */
  ownerName?: string;
  now: Date;
  /** Сколько дней назад было ДТП — тот же `back`, что в засеве самого ДТП. */
  back: number;
  /** Пояс демо-компании (DEMO_TIMEZONE). */
  timezone: string;
}

type Row = Record<string, unknown>;

async function must<T>(p: PromiseLike<{ data: T; error: { message: string } | null }>, what: string): Promise<T> {
  const { data, error } = await p;
  if (error) throw new Error(`demo accident case — ${what}: ${error.message}`);
  return data;
}

/** Вторая сторона и свидетель — выдуманные люди; почта в зарезервированном домене. */
const OTHER_PARTY = {
  name: "Jens Krüger",
  address: "Musterstraße 12, 14052 Berlin",
  insurer: "DEVK",
  policy: "KH 7731-0452",
  make: "VW Golf",
  plate: "B-KL 4412",
};
const WITNESS = { name: "Sabine Hartmann", contact: "s.hartmann@example.com" };

// ── Снимки ───────────────────────────────────────────────────────────────────

interface PhotoSpec {
  kind: AccidentPhotoKind;
  label: string;
  sub: string;
  from: string;
  to: string;
  art: string;
}

const PHOTOS: PhotoSpec[] = [
  {
    kind: "scene",
    label: "Unfallstelle",
    sub: "Heerstraße / Am Postfenn",
    from: "#c9d6e3",
    to: "#6b7684",
    // Перекрёсток: проезжая часть, разметка, знак.
    art:
      `<path d="M0 560 L1200 520 L1200 1000 L0 1000 Z" fill="#4a525c"/>` +
      `<path d="M520 520 L700 520 L940 1000 L260 1000 Z" fill="#535b66"/>` +
      `<path d="M0 700 L1200 660" stroke="#f2f2f2" stroke-width="10" stroke-dasharray="60 40"/>` +
      `<rect x="930" y="300" width="12" height="260" fill="#8d96a0"/>` +
      `<circle cx="936" cy="290" r="54" fill="#ffffff" stroke="#c8352e" stroke-width="16"/>` +
      `<path d="M300 560 L420 556 M780 548 L900 544" stroke="#e9e9e9" stroke-width="8"/>`,
  },
  {
    kind: "own_vehicle",
    label: "Unser Fahrzeug",
    sub: "B-DT 2008 · Spiegel und Kotflügel links",
    from: "#dfe9f3",
    to: "#9fb4c8",
    // Фургон сбоку, повреждение у переднего крыла.
    art:
      `<path d="M0 700 L1200 700 L1200 1000 L0 1000 Z" fill="#7f8a95"/>` +
      `<path d="M170 640 L170 470 Q172 430 220 420 L330 410 L420 300 Q440 280 480 280 L1010 280 Q1050 280 1052 320 L1056 640 Z" fill="#f4f6f8" stroke="#3a4552" stroke-width="6"/>` +
      `<path d="M350 410 L430 318 L520 318 L520 410 Z" fill="#9ab3c9" stroke="#3a4552" stroke-width="4"/>` +
      `<circle cx="320" cy="650" r="62" fill="#2b3138"/><circle cx="320" cy="650" r="26" fill="#9aa3ad"/>` +
      `<circle cx="900" cy="650" r="62" fill="#2b3138"/><circle cx="900" cy="650" r="26" fill="#9aa3ad"/>` +
      `<path d="M200 470 Q240 500 230 540 Q260 520 300 560" stroke="#c8352e" stroke-width="7" fill="none"/>` +
      `<circle cx="250" cy="520" r="70" fill="none" stroke="#e4a33a" stroke-width="6" stroke-dasharray="14 10"/>`,
  },
  {
    kind: "other_vehicle",
    label: "Fahrzeug Gegenseite",
    sub: "B-KL 4412 · VW Golf",
    from: "#f3e6d8",
    to: "#c3a68a",
    // Легковая машина второй стороны, вмятина спереди справа.
    art:
      `<path d="M0 700 L1200 700 L1200 1000 L0 1000 Z" fill="#8a8178"/>` +
      `<path d="M220 640 L220 520 Q225 490 270 480 L400 460 L500 370 Q520 352 560 352 L780 352 Q815 352 840 380 L920 470 L990 486 Q1020 494 1020 530 L1020 640 Z" fill="#5a7da6" stroke="#2c3b4d" stroke-width="6"/>` +
      `<path d="M520 390 L560 372 L660 372 L660 460 L450 460 Z M690 372 L780 372 Q800 372 815 390 L880 460 L690 460 Z" fill="#c5d6e6" stroke="#2c3b4d" stroke-width="4"/>` +
      `<circle cx="360" cy="650" r="58" fill="#2b3138"/><circle cx="360" cy="650" r="24" fill="#9aa3ad"/>` +
      `<circle cx="870" cy="650" r="58" fill="#2b3138"/><circle cx="870" cy="650" r="24" fill="#9aa3ad"/>` +
      `<circle cx="975" cy="540" r="62" fill="none" stroke="#e4a33a" stroke-width="6" stroke-dasharray="14 10"/>`,
  },
];

const escapeXml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Заглушка снимка: мягкий градиент, простой рисунок и подпись по-немецки. */
function photoJpeg(p: PhotoSpec): Promise<Buffer> {
  const font = "DejaVu Sans, Helvetica, Arial, sans-serif";
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="0.4" y2="1">` +
    `<stop offset="0" stop-color="${p.from}"/><stop offset="1" stop-color="${p.to}"/></linearGradient></defs>` +
    `<rect width="1200" height="900" fill="url(#g)"/>` +
    // Рисунок чуть выше центра: низ кадра занимает подпись.
    `<g transform="translate(0,-70)">${p.art}</g>` +
    `<rect x="36" y="690" rx="22" width="${Math.min(1128, Math.max(40 * p.label.length, 21 * p.sub.length) + 90)}" height="174" fill="#000" fill-opacity="0.55"/>` +
    `<text x="76" y="776" font-family="${font}" font-size="72" font-weight="700" fill="#fff">${escapeXml(p.label)}</text>` +
    `<text x="76" y="834" font-family="${font}" font-size="38" fill="#e8e8e8">${escapeXml(p.sub)}</text>` +
    `<text x="1160" y="70" text-anchor="end" font-family="${font}" font-size="34" fill="#fff" fill-opacity="0.85">Demo-Foto</text>` +
    `</svg>`;
  return sharp(Buffer.from(svg)).jpeg({ quality: 72 }).toBuffer();
}

// ── Главная функция ──────────────────────────────────────────────────────────

/**
 * Достраивает ДТП `accidentId` до полного дела. Само ДТП уже вставлено засевом
 * (с explicit id); здесь — детали второй стороны и свидетель, снимки, подписи,
 * акт повреждений со связью и закрывший его ремонт.
 */
export async function seedDemoAccidentCase(admin: SupabaseClient, o: DemoAccidentCaseOptions): Promise<void> {
  const today = todayIn(o.timezone, o.now);
  const D = (n: number) => addDaysIso(today, n);
  const T = (n: number, hourUtc = 8) => `${D(n)}T${String(hourUtc).padStart(2, "0")}:00:00Z`;
  const day = -o.back;

  // Вторая сторона и свидетель. «Фото нет» снимается: у этого дела снимки есть
  // (засев ставит отметку только второму ДТП, здесь — на случай пересева).
  await must(
    admin
      .from("accidents")
      .update({
        other_name: OTHER_PARTY.name,
        other_address: OTHER_PARTY.address,
        other_insurer: OTHER_PARTY.insurer,
        other_policy_number: OTHER_PARTY.policy,
        other_make: OTHER_PARTY.make,
        other_plate: OTHER_PARTY.plate,
        witnesses: [WITNESS],
        no_photos_at: null,
        no_photos_by: null,
        no_photos_reason: null,
      })
      .eq("id", o.accidentId)
      .eq("organization_id", o.orgId),
    "accident details",
  );

  // Снимки: загружены через час после ДТП, EXIF-времени нет («hochgeladen …»).
  // Строки — до любой отметки бланка: снимок во вшитом бланке уже улика.
  const prefix = accidentPhotoPrefix(o.orgId, o.accidentId);
  const photos = PHOTOS.map((p, i) => ({ ...p, path: `${prefix}demo-${i + 1}-${p.kind}.jpg` }));
  await Promise.all(
    photos.map(async (p) => {
      const { error } = await admin.storage
        .from("documents")
        .upload(p.path, await photoJpeg(p), { contentType: "image/jpeg", upsert: true });
      if (error) throw new Error(`demo accident case — photo upload ${p.path}: ${error.message}`);
    }),
  );
  await must(
    admin.from("accident_photos").insert(
      photos.map((p, i): Row => ({
        organization_id: o.orgId,
        accident_id: o.accidentId,
        file_path: p.path,
        kind: p.kind,
        note: "",
        taken_at: null,
        created_by: o.ownerUserId,
        // Порядок в карточке — по created_at: место, наша машина, вторая сторона.
        created_at: new Date(Date.parse(T(day, 11)) + i * 60_000).toISOString(),
      })),
    ),
    "accident photos",
  );

  // Акт повреждений того же дня: две метки слева, вина чужая.
  const inspectionId = randomUUID();
  await must(
    admin.from("vehicle_damage_inspections").insert({
      id: inspectionId,
      organization_id: o.orgId,
      vehicle_id: o.vehicleId,
      created_by: o.ownerUserId,
      status: "submitted",
      created_at: T(day, 12),
      submitted_at: T(day, 12),
      culprit_employee_id: null,
      culprit_note: null,
      repair_cost_estimate: null,
      estimate_note: null,
    }),
    "accident damage inspection",
  );
  const marks = [
    { id: randomUUID(), view: "front", zone_id: "mirror-left", label: "Außenspiegel links", damage_type: "other", severity: "medium", comment: "Spiegelgehäuse abgerissen", points: [{ x: 195, y: 112 }], resolution: "replaced" },
    { id: randomUUID(), view: "left", zone_id: "fender-front", label: "Kotflügel vorn links", damage_type: "dent", severity: "medium", comment: "Eingedrückt, Lack abgeplatzt", points: [{ x: 100, y: 180 }], resolution: "repaired" },
  ];
  await must(
    admin.from("vehicle_damage_marks").insert(
      marks.map((m) => ({
        id: m.id,
        organization_id: o.orgId,
        inspection_id: inspectionId,
        view: m.view,
        zone_id: m.zone_id,
        label: m.label,
        damage_type: m.damage_type,
        severity: m.severity,
        comment: m.comment,
        points: m.points,
        mark_kind: "point",
        source: "manual",
        created_at: T(day, 12),
      })),
    ),
    "accident damage marks",
  );
  // Дозаполнение акта: чужая вина и вторая сторона — так же, как пишет
  // completeDamageInspection; своего виновника при чужой вине нет.
  await must(
    admin.from("vehicle_damage_inspection_completions").insert({
      organization_id: o.orgId,
      inspection_id: inspectionId,
      fault: "third_party",
      other_party_name: OTHER_PARTY.name,
      other_party_plate: OTHER_PARTY.plate,
      other_party_insurer: OTHER_PARTY.insurer,
      culprit_employee_id: null,
      culprit_note: "Fremdverschulden — siehe Unfallbericht",
      repair_cost_estimate: 1450,
      estimate_note: "Kostenvoranschlag Werkstatt: Außenspiegel ersetzen, Kotflügel ausbeulen und lackieren.",
      created_by: o.ownerUserId,
      created_at: T(day + 1, 9),
    }),
    "accident damage completion",
  );

  // Подписи: водитель и вторая сторона под ДТП, водитель и проверяющий под актом.
  const sigFiles = [
    { path: `${o.orgId}/accidents/${o.accidentId}/driver-${Date.parse(T(day, 11))}.png`, wave: 1 },
    { path: `${o.orgId}/accidents/${o.accidentId}/other_party-${Date.parse(T(day, 11)) + 60_000}.png`, wave: 2 },
    { path: `${o.orgId}/${inspectionId}/driver.png`, wave: 3 },
    { path: `${o.orgId}/${inspectionId}/inspector.png`, wave: 0 },
  ];
  await uploadSignatures(admin, sigFiles);
  await must(
    admin.from("accident_signatures").insert([
      {
        organization_id: o.orgId,
        accident_id: o.accidentId,
        role: "driver",
        signer_name: o.driverName,
        signature_path: sigFiles[0].path,
        signed_at: T(day, 11),
        created_by: o.ownerUserId,
      },
      {
        organization_id: o.orgId,
        accident_id: o.accidentId,
        role: "other_party",
        signer_name: OTHER_PARTY.name,
        signature_path: sigFiles[1].path,
        signed_at: new Date(Date.parse(T(day, 11)) + 60_000).toISOString(),
        created_by: o.ownerUserId,
      },
    ]),
    "accident signatures",
  );
  await must(
    admin.from("vehicle_damage_signatures").insert([
      {
        organization_id: o.orgId,
        inspection_id: inspectionId,
        role: "driver",
        signer_employee_id: o.driverId,
        signer_user_id: null,
        signer_name: o.driverName,
        signature_path: sigFiles[2].path,
        signed_at: T(day, 12),
      },
      {
        organization_id: o.orgId,
        inspection_id: inspectionId,
        role: "inspector",
        signer_employee_id: null,
        signer_user_id: o.ownerUserId,
        signer_name: o.ownerName ?? DEMO_OWNER_NAME,
        signature_path: sigFiles[3].path,
        signed_at: T(day, 12),
      },
    ]),
    "accident damage signatures",
  );

  // Связь ДТП ↔ акт — как linkDamageAct (триггер accident_link_same_org сверяет фирму).
  await must(
    admin.from("accident_damage_inspections").insert({
      organization_id: o.orgId,
      accident_id: o.accidentId,
      inspection_id: inspectionId,
      linked_by: o.ownerUserId,
      linked_at: T(day, 12),
    }),
    "accident damage link",
  );

  // Ремонт закрыл обе метки за три недели до урегулирования — открытых
  // повреждений у машины нет, «Завести ремонт» в карточке не горит.
  const repairId = randomUUID();
  await must(
    admin.from("vehicle_damage_repairs").insert({
      id: repairId,
      organization_id: o.orgId,
      vehicle_id: o.vehicleId,
      created_by: o.ownerUserId,
      note: "Außenspiegel ersetzt, Kotflügel instand gesetzt — Kosten trägt die Versicherung der Gegenseite.",
      repaired_at: D(day + 12),
      actual_cost: 1450,
      created_at: T(day + 12, 14),
    }),
    "accident damage repair",
  );
  await must(
    admin.from("vehicle_damage_repair_items").insert(
      marks.map((m) => ({
        organization_id: o.orgId,
        repair_id: repairId,
        mark_id: m.id,
        resolution: m.resolution,
        created_at: T(day + 12, 14),
      })),
    ),
    "accident damage repair items",
  );
}
