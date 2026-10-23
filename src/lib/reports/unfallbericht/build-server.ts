// src/lib/reports/unfallbericht/build-server.ts — сборка Europäischer Unfallbericht.
//
// Данные → PDF → файл в documents → report_path.
//
// Порядок fail-closed: гард (в экшене) → чтение → готовность подписей →
// картинки → рендер → загрузка → запись пути. Путь пишется ПОСЛЕДНИМ (его
// пишет сам экшен, см. accidents.ts): файл без строки — мусор, который уберут;
// строка без файла — ссылка в никуда, по которой человек отдаст страховой 404.
//
// Серверная (I/O), но НЕ "use server": вызывается из экшена, у которого гард
// уже есть. Свой гард здесь не дублируется — служебные чтения идут через
// lookup-server (у него свой последний рубеж), а узкие запросы ниже всегда
// несут organization_id сессии.
//
// ПЕРСОНАЛЬНЫЕ ДАННЫЕ ТРЕТЬИХ ЛИЦ. Имя, адрес и страховая второй стороны и
// свидетели идут В PDF — в этом и есть смысл бланка (ст. 6(1)(f) DSGVO,
// Schadensregulierung). В audit_log и в trackAction они не попадают никогда:
// готовый файл лежит в приватном бакете под политикой модуля `incidents` (162),
// а журнал читает любой член фирмы (116:141-144).
import { renderToBuffer, type DocumentProps } from "@react-pdf/renderer";
import React from "react";
import { ActionError } from "@/lib/actions/action-error";
import type { OrgSessionContext } from "@/lib/auth/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { STORAGE_BUCKETS } from "@/lib/storage/paths";
import { DAMAGE_TYPE_LABEL_KEYS, VIEW_LABEL_KEYS, zoneLabelKey } from "@/lib/fleet/damage-marks";
import { renderSketchSvg } from "@/lib/report/sketch-svg";
import {
  downscalePhoto,
  isCompanyStoragePath,
  signaturePng,
  svgToPng,
  takePhotosWithinBudget,
} from "@/lib/reports/image-prep";
import { prepareReportFonts } from "@/lib/reports/render/fonts";
import { sketchMarks } from "@/lib/reports/vehicle/sketch-marks";
import type { DamageMarkRow } from "@/lib/reports/vehicle/data";
import { incidentsCompanyOrgIds, incidentsOpenMarkIds, incidentsPolicies } from "@/lib/incidents/lookup-server";
import { latestSignatures, reportReadiness, type SignatureLite } from "@/lib/incidents/accident-signatures";
import {
  isAccidentPhotoPath,
  photoCaption,
  MAX_PHOTOS_PER_ACCIDENT,
  MAX_REPORT_PHOTO_BYTES,
  pickReportPhotos,
} from "@/lib/incidents/accident-photos";
import { formatDate, formatDateTime, formatNumber, formatTime } from "@/lib/i18n/datetime";
import { t } from "@/lib/i18n/messages";
import type { AccidentFault, AccidentPhotoKind, Witness } from "@/types/database";
import type { VehicleView } from "@/types/vehicle-inspection";
import {
  UnfallberichtPdf,
  type UnfallberichtData,
  type UnfallberichtPhoto,
  type UnfallberichtSide,
  type UnfallberichtSketch,
} from "./document";
import { unfallberichtFileName } from "./file-name";

/** Ширина PNG эскиза — с запасом для A4 при печати (как в досье). */
const SKETCH_WIDTH = 900;
/** Снимки качаются по несколько сразу: быстрее, но без лавины запросов к Storage. */
const PHOTO_CONCURRENCY = 4;
/** Порядок видов кузова в бланке — тот же, что на экране осмотра. */
const VIEWS: VehicleView[] = ["front", "rear", "left", "right", "top"];

export interface BuiltUnfallbericht {
  /** Путь в бакете `documents` — его экшен и пишет в accidents.report_path. */
  path: string;
  /** Момент сборки (UTC ISO) — в accidents.report_built_at. */
  builtAt: string;
  /**
   * Снимки, реально вшитые в PDF (185). Экшен отмечает их `in_report_at` —
   * с этого момента они улика и не удаляются. Не вошедшие (сверх потолка,
   * не скачались) остаются удаляемыми: в бланке их нет.
   */
  photoIds: string[];
}

interface PhotoRow {
  id: string;
  file_path: string;
  kind: AccidentPhotoKind | null;
  taken_at: string | null;
  created_at: string;
}


/** Строка ДТП ровно в тех колонках, которые печатает бланк. Никаких select("*"). */
const ACCIDENT_COLUMNS =
  "id, vehicle_id, occurred_at, driver_id, location_text, lat, lng, description, " +
  "police_called, police_case_number, other_name, other_address, other_insurer, " +
  "other_policy_number, other_make, other_plate, witnesses, fault, policy_id, " +
  "deductible, note, voided_at, no_own_damage_at, no_photos_at, no_photos_reason";

interface AccidentRow {
  id: string;
  vehicle_id: string;
  occurred_at: string;
  driver_id: string | null;
  location_text: string;
  lat: number | null;
  lng: number | null;
  description: string;
  police_called: boolean;
  police_case_number: string;
  other_name: string;
  other_address: string;
  other_insurer: string;
  other_policy_number: string;
  other_make: string;
  other_plate: string;
  witnesses: Witness[];
  fault: AccidentFault;
  policy_id: string | null;
  deductible: number | null;
  note: string;
  voided_at: string | null;
  no_own_damage_at: string | null;
  no_photos_at: string | null;
  no_photos_reason: string | null;
}

/**
 * Момент «сейчас» в поясе ФИРМЫ с секундами: `2026-09-20 14:32:07`. en-CA даёт
 * дату, но не время, а sv-SE — ровно ISO-подобный вид, который читает
 * unfallberichtFileName. Пояс здесь не украшение: на Vercel пояс процесса UTC,
 * и берлинский вечер уехал бы в имя следующих суток.
 */
function localMoment(tz: string, now: Date): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(now);
}

/** Selbstbeteiligung в бланк: «500,00 €» по-немецки, как её читает страховая. */
function euro(value: number | null): string | null {
  return value === null ? null : `${formatNumber(value, "de", 2)} €`;
}

/**
 * Подпись панели и типа отметки по-немецки. Берём ключи существующих словарей
 * (`zoneLabelKey`, `DAMAGE_TYPE_LABEL_KEYS`) и печатаем немецкое значение: это
 * НАЗВАНИЯ ДАННЫХ, а не текст бланка, и второй копии этих названий в продукте
 * быть не должно. Локаль — всегда «de»: документ читает страховая.
 */
function damagePointText(mark: DamageMarkRow): string {
  const zoneKey = mark.zone_id ? zoneLabelKey(mark.view as VehicleView, mark.zone_id) : null;
  const zone = zoneKey ? t("de", zoneKey) : mark.label || "—";
  const typeKey = mark.damage_type ? DAMAGE_TYPE_LABEL_KEYS[mark.damage_type as keyof typeof DAMAGE_TYPE_LABEL_KEYS] : null;
  const type = typeKey ? t("de", typeKey) : null;
  const view = VIEW_LABEL_KEYS[mark.view as VehicleView];
  const parts = [zone, type, view ? t("de", view) : null].filter(Boolean);
  return parts.join(" · ");
}

/**
 * Строка «вся панель» под эскизом (раздел 13, `ZONE_MARKS_LABEL` в document.tsx):
 * `mark_kind = 'zone'` — легаси-метка без геометрии (points = null), схема
 * кузова (`renderSketchSvg`) её не рисует, а вид без единой ТОЧЕЧНОЙ метки в
 * `sketches` вовсе не попадёт — эскиз выглядел бы пустым, хотя раздел 10/11
 * (`damagePointText`) повреждение уже назвал. Те же словари, другой порядок
 * (Ansicht · Bauteil · Schaden — решение владельца 20.09), потому что это не
 * повтор строки 10/11, а подпись к конкретному месту на кузове.
 */
function zoneMarkText(mark: DamageMarkRow): string {
  const viewKey = VIEW_LABEL_KEYS[mark.view as VehicleView];
  const view = viewKey ? t("de", viewKey) : mark.view;
  const zoneKey = mark.zone_id ? zoneLabelKey(mark.view as VehicleView, mark.zone_id) : null;
  const zone = zoneKey ? t("de", zoneKey) : mark.label || "—";
  const typeKey = mark.damage_type ? DAMAGE_TYPE_LABEL_KEYS[mark.damage_type as keyof typeof DAMAGE_TYPE_LABEL_KEYS] : null;
  const type = typeKey ? t("de", typeKey) : null;
  return [view, zone, type].filter(Boolean).join(" · ");
}

/** Подпись из бакета `signatures` — служебным ключом: бакет приватный (044/060). */
async function loadSignature(
  orgIds: string[],
  sig: SignatureLite | null,
  tz: string,
): Promise<UnfallberichtSide["signature"]> {
  if (!sig) return null;
  // Граница служебного ключа: качаем только путь под локацией своей компании.
  // До 26.09 здесь стояла одна организация сессии, и пересборка после переезда
  // машины молча теряла подписи, взятые в старом депо.
  if (!isCompanyStoragePath(sig.signature_path, orgIds)) return null;
  const { data, error } = await createAdminClient()
    .storage.from(STORAGE_BUCKETS.signatures)
    .download(sig.signature_path);
  if (error || !data) {
    // Документ собирается дальше: подпись, которая не скачалась, — повод
    // напечатать бланк без неё, а не оставить человека без бланка вовсе.
    console.error("[unfallbericht] signature not loaded:", sig.role);
    return null;
  }
  return {
    png: await signaturePng(Buffer.from(await data.arrayBuffer())),
    signerName: sig.signer_name,
    signedAt: formatDateTime(sig.signed_at, tz, "de"),
  };
}

/**
 * Сбор данных, картинок и рендер. Файл кладётся ПОЛЬЗОВАТЕЛЬСКИМ клиентом:
 * право `incidents: edit` политика загрузки 162 и проверяет, а служебный ключ
 * здесь расширил бы доступ без нужды. Второй сегмент пути — `incidents`:
 * именно его политика 162 (`162:214-222`) и смотрит, отдельной политики не надо.
 *
 * Старый файл НЕ удаляется (спек § 5.3): он мог уже уйти страховой.
 */
export async function buildUnfallberichtFile(
  session: OrgSessionContext,
  accidentId: string,
  now: Date = new Date(),
): Promise<BuiltUnfallbericht> {
  const orgId = session.organization.id;
  const tz = session.organization.timezone;
  const supabase = await createClient();

  // ── Чтение ────────────────────────────────────────────────────────────────
  const [accRes, sigRes, photoRes] = await Promise.all([
    supabase
      .from("accidents")
      .select(ACCIDENT_COLUMNS)
      .eq("id", accidentId)
      .eq("organization_id", orgId)
      .maybeSingle(),
    supabase
      .from("accident_signatures")
      .select("role, signature_path, signer_name, signed_at")
      .eq("organization_id", orgId)
      .eq("accident_id", accidentId),
    // Снимки ДТП (185) — пользовательским клиентом: право incidents их и
    // открывает. Граница явная: снимков у ДТП не больше потолка действия.
    supabase
      .from("accident_photos")
      .select("id, file_path, kind, taken_at, created_at")
      .eq("organization_id", orgId)
      .eq("accident_id", accidentId)
      .order("created_at")
      .order("id")
      .range(0, MAX_PHOTOS_PER_ACCIDENT - 1),
  ]);
  if (!accRes.data) throw new ActionError("accident_not_found");
  const acc = accRes.data as unknown as AccidentRow;
  if (acc.voided_at) throw new ActionError("accident_voided");
  if (sigRes.error) throw new ActionError("lookupFailed");
  // Сбой чтения снимков — не «снимков нет»: отказ выглядел бы пустотой.
  if (photoRes.error) throw new ActionError("lookupFailed");
  const photoRows = (photoRes.data ?? []) as unknown as PhotoRow[];

  // ── Готовность подписей ───────────────────────────────────────────────────
  // Бланк собирается БЕЗ подписи второй стороны (решение владельца 20.09), но
  // без подписи водителя — нет: это не бланк, а черновик.
  const rows = (sigRes.data ?? []) as unknown as SignatureLite[];
  // Шаг «Повреждения» обязателен: без акта или явного «своих повреждений нет»
  // бланк не собирается — разделы 10/11/13 вышли бы пустыми молча.
  const linksRes = await supabase
    .from("accident_damage_inspections")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", orgId)
    .eq("accident_id", accidentId);
  // Сбой чтения связей — не «шаг не закрыт»: отказ показался бы как пустота.
  if (linksRes.error) throw new ActionError("lookupFailed");
  // Шаг «Фото» обязателен (185): бланк без единого снимка и без отметки
  // «Фото нет» с причиной не собирается.
  const readiness = reportReadiness(
    rows,
    { linkedActs: linksRes.count ?? 0, noOwnDamage: Boolean(acc.no_own_damage_at) },
    { photos: photoRows.length, noPhotos: Boolean(acc.no_photos_at) },
  );
  if (!readiness.ready) throw new ActionError(readiness.reasonKey ?? "accNeedDriverSignature");
  const latest = latestSignatures(rows);

  // Машина, водитель и отметки актов — СЛУЖЕБНЫМ клиентом после гарда: политики
  // `vehicles select` и `employees select` права `incidents` не знают (та же
  // находка A1, что в lookup-server), и обычным клиентом бланк вышел бы с
  // пустой маркой и пустым водителем — без единой ошибки на экране.
  const db = createAdminClient();
  // Локации компании — граница служебного ключа и для водителя: машина с ДТП
  // переезжает в другое депо вместе с карточкой (185), а водитель остаётся в
  // своей организации. Чтение по одной текущей оставило бы «Fahrer» пустым.
  const orgIdsP = incidentsCompanyOrgIds(session);
  const [vehicleRes, driverRes, policies, openIds, orgIds] = await Promise.all([
    db
      .from("vehicles")
      .select("id, plate_number, make, model")
      .eq("id", acc.vehicle_id)
      .eq("organization_id", orgId)
      .maybeSingle(),
    acc.driver_id
      ? orgIdsP.then((ids) =>
          db
            .from("employees")
            .select("id, full_name")
            .eq("id", acc.driver_id!)
            .in("organization_id", ids)
            .maybeSingle(),
        )
      : Promise.resolve({ data: null }),
    incidentsPolicies(session),
    incidentsOpenMarkIds(session, accidentId),
    orgIdsP,
  ]);
  const vehicle = (vehicleRes.data ?? null) as { plate_number: string; make: string; model: string } | null;
  const driverName = ((driverRes.data as { full_name?: string } | null)?.full_name ?? "").trim();
  const policy = acc.policy_id ? policies.find((p) => p.id === acc.policy_id) ?? null : null;

  // Отметки связанных актов: `all` — ВСЕ отметки этих актов, иначе номера на
  // эскизе съедут относительно номеров акта (sketchMarks считает по всему списку).
  // Открытых отметок нет — и читать нечего: бланк выйдет без эскиза.
  let marks: DamageMarkRow[] = [];
  if (openIds.length > 0) {
    const inspectionIds = await inspectionIdsOf(db, orgId, accidentId);
    const marksRes = await db
      .from("vehicle_damage_marks")
      .select("id, inspection_id, view, zone_id, label, severity, comment, photo_url, damage_type, mark_kind, points")
      .eq("organization_id", orgId)
      .in("inspection_id", inspectionIds);
    if (marksRes.error) throw new ActionError("lookupFailed");
    marks = (marksRes.data ?? []) as unknown as DamageMarkRow[];
  }
  const openSet = new Set(openIds);
  const openMarks = marks.filter((m) => openSet.has(m.id));

  // ── Картинки ──────────────────────────────────────────────────────────────
  // Метки «вся панель» (mark_kind='zone') не идут в sketchMarks вовсе: у них
  // нет points, рисовать контур не по чему. Печатаются отдельной строкой под
  // эскизом (см. zoneMarkText) — иначе вид без единой точечной метки пропал бы
  // из sketches, и эскиз выглядел бы пустым при уже названном повреждении.
  const zoneMarks = openMarks.filter((m) => m.mark_kind === "zone").map(zoneMarkText);
  const numbered = sketchMarks(marks, openIds);
  const sketches: UnfallberichtSketch[] = [];
  for (const view of VIEWS) {
    if (!numbered.some((m) => m.mark.view === view)) continue;
    sketches.push({
      label: t("de", VIEW_LABEL_KEYS[view]),
      // Госномер на табличке схемы (23.10) — как в актах и на экране.
      png: await svgToPng(renderSketchSvg(view, numbered, vehicle?.plate_number ?? null), SKETCH_WIDTH),
    });
  }
  const [driverSig, otherSig] = await Promise.all([
    loadSignature(orgIds, latest.driver, tz),
    loadSignature(orgIds, latest.other_party, tz),
  ]);

  // Снимки ДТП — приложением после раздела 15 (185). Потолок по числу и по
  // байтам, как у досье: бланк держится в памяти функции и кладётся в Storage.
  // Не вошедшие называются числом — молча обрезать нельзя.
  const { picked } = pickReportPhotos(photoRows);
  const { taken } = await takePhotosWithinBudget(
    picked,
    PHOTO_CONCURRENCY,
    MAX_REPORT_PHOTO_BYTES,
    async (p) => {
      // Граница служебного ключа: папка этого ДТП под локацией своей компании.
      if (!isAccidentPhotoPath(p.file_path, accidentId) || !isCompanyStoragePath(p.file_path, orgIds)) {
        return null;
      }
      const { data: blob, error } = await db.storage.from(STORAGE_BUCKETS.documents).download(p.file_path);
      if (error || !blob) {
        console.error("[unfallbericht] photo not loaded:", p.id);
        return null;
      }
      return { data: await downscalePhoto(Buffer.from(await blob.arrayBuffer())) };
    },
  );
  const embedded = taken.filter((x) => x.image !== null);
  const photos: UnfallberichtPhoto[] = embedded.map((x) => ({
    jpeg: x.image!.data,
    caption: photoCaption(x.item, tz),
  }));

  // ── Рендер ────────────────────────────────────────────────────────────────
  const a: UnfallberichtSide = {
    title: "Fahrzeug A",
    // Адреса организации в базе нет — честный прочерк, а не выдуманная строка.
    holderName: session.organization.name,
    holderAddress: "",
    vehicleMakeModel: [vehicle?.make, vehicle?.model].filter(Boolean).join(" "),
    vehiclePlate: vehicle?.plate_number ?? "",
    insurer: policy?.insurer ?? "",
    policyNumber: policy?.policy_number ?? "",
    deductible: euro(acc.deductible),
    driverName,
    damagePoints: openMarks.map(damagePointText),
    signature: driverSig,
  };
  const b: UnfallberichtSide = {
    title: "Fahrzeug B",
    holderName: acc.other_name,
    holderAddress: acc.other_address,
    vehicleMakeModel: acc.other_make,
    vehiclePlate: acc.other_plate,
    insurer: acc.other_insurer,
    policyNumber: acc.other_policy_number,
    // Чужая франшиза — не наше дело и не наш снимок: строки в бланке нет вовсе.
    deductible: null,
    driverName: acc.other_name,
    damagePoints: [],
    signature: otherSig,
  };

  const data: UnfallberichtData = {
    plate: vehicle?.plate_number ?? "",
    occurredDate: formatDate(acc.occurred_at, tz, "de"),
    occurredTime: formatTime(acc.occurred_at, tz, "de"),
    locationText: acc.location_text,
    coords: acc.lat !== null && acc.lng !== null ? `${acc.lat.toFixed(5)}, ${acc.lng.toFixed(5)}` : null,
    witnesses: Array.isArray(acc.witnesses) ? acc.witnesses : [],
    description: acc.description,
    fault: acc.fault,
    sketches,
    zoneMarks,
    photos,
    photosOmitted: photoRows.length - photos.length,
    // Причина печатается, только когда снимков нет вовсе: снимок, присланный
    // после отметки, отметку не снимает, но и объяснять тогда нечего.
    noPhotosReason: photoRows.length === 0 && acc.no_photos_at ? (acc.no_photos_reason ?? "").trim() : null,
    policeCalled: acc.police_called,
    policeCaseNumber: acc.police_case_number,
    note: acc.note,
    a,
    b,
    company: session.organization.name,
    builtAt: formatDateTime(now.toISOString(), tz, "de"),
  };

  // Шрифты — до рендера: без Noto Sans в PDF нет умлаутов («Straße», «Schäden»).
  await prepareReportFonts();
  // createElement, а не JSX: файл сборки — .ts по плану, и заводить ради одного
  // узла .tsx незачем. Приведение типа — цена этого выбора: renderToBuffer ждёт
  // элемент с DocumentProps, а createElement выводит пропсы самого компонента.
  const element = React.createElement(UnfallberichtPdf, { data }) as React.ReactElement<DocumentProps>;
  const file = await renderToBuffer(element);

  // ── Загрузка ──────────────────────────────────────────────────────────────
  const fileName = unfallberichtFileName(localMoment(tz, now));
  const path = `${orgId}/incidents/accidents/${accidentId}/${fileName}`;
  const { error: upErr } = await supabase.storage
    .from(STORAGE_BUCKETS.documents)
    .upload(path, file, { contentType: "application/pdf", upsert: false });
  if (upErr) throw new Error(upErr.message);

  return { path, builtAt: now.toISOString(), photoIds: embedded.map((x) => x.item.id) };
}

/** id связанных актов — отдельным узким запросом, org фильтруется своим полем. */
async function inspectionIdsOf(
  db: ReturnType<typeof createAdminClient>,
  orgId: string,
  accidentId: string,
): Promise<string[]> {
  const { data, error } = await db
    .from("accident_damage_inspections")
    .select("inspection_id")
    .eq("organization_id", orgId)
    .eq("accident_id", accidentId);
  if (error) throw new ActionError("lookupFailed");
  return (data ?? []).map((r) => r.inspection_id as string);
}
