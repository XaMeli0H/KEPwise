"use server";

import { MAX_ODOMETER } from "@/lib/fleet/odometer-point";
import {
  actOdometerUnchanged,
  trackerConfirmsUnchanged,
  unchangedReasonOk,
  ACT_UNCHANGED_REASON_MAX,
  type LastOdometerPoint,
} from "@/lib/fleet/odometer-rules";
import { writeOdometerTrace } from "@/lib/fleet/odometer-trace-server";
import { verifySnapshot } from "@/lib/telematics/odometer-snapshot";
import { loadOdometerPrefills } from "@/lib/telematics/odometer-prefill-server";
import type { OdometerPrefill, TraceSource } from "@/lib/telematics/odometer-prefill";
import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSessionContext, canEditModule, editRefusalCode } from "@/lib/auth/session";
import { HANDOVER_MAX_PHOTOS, replacementLegs, requiredHandoverSignatureRole } from "@/lib/fleet/handover";
import { parseSignatureDataUrl } from "@/lib/fleet/damage-sessions";
import { getOpenVehicleDamageMarks, getOpenVehicleDamageMarksForReport } from "@/lib/fleet/damage-view";
import { isValidMark } from "@/lib/fleet/damage-marks";
import { followVehicleAssignment } from "@/lib/fleet/assignment-server";
import { recomputeQuietly } from "@/lib/fuel-audit/recompute-server";
import { halvesForDates, recomputeFindingsQuietly } from "@/lib/fuel-audit/findings-server";
import { todayIn } from "@/lib/i18n/datetime";
import { explainDbError } from "@/lib/actions/explain-error";
import { photoDataUrls } from "@/lib/report/photo-data-urls";
import { orgDateStr } from "@/lib/report/report-date";
import { statusWasHeld } from "@/lib/fleet/status-hold";
import { buildHandoverReportFile } from "@/lib/report/handover-report-html";
import { REPORT_LOCALE } from "@/lib/report/report-locale";
import { tFormat } from "@/lib/i18n/messages";
import type {
  HandoverPhotoInput,
  HandoverReason,
  HandoverVehicleLegInput,
  HandoverVehiclePayload,
  HandoverVehicleResult,
  ReplaceDriverVehiclePayload,
  ReplaceDriverVehicleResult,
} from "@/types/vehicle-handover";

type Supabase = Awaited<ReturnType<typeof createClient>>;

const MAX_NOTE = 2000;
const MAX_NEW_MARKS = 30;
const MAX_REASON_NOTE = 500;
const REASONS = new Set<HandoverReason>([
  "breakdown",
  "accident",
  "scheduled",
  "reassignment",
  "archive_replacement",
  "other",
]);

function noteOk(v: string | null | undefined): boolean {
  return v == null || (typeof v === "string" && v.length <= MAX_NOTE);
}

/**
 * Подпись из формы: имя и картинка. Длину имени режем так же, как замена, —
 * оно попадает в акт и в базу, а не ограниченное поле однажды приезжало
 * мегабайтом текста.
 */
function signatureOk(sig: { name?: unknown; dataUrl?: unknown } | null | undefined): boolean {
  if (!sig) return false;
  if (typeof sig.name !== "string" || !sig.name.trim() || sig.name.length > 200) return false;
  return typeof sig.dataUrl === "string" && sig.dataUrl.length > 0;
}

/**
 * Что не так с ногой передачи — код, а не «нет». Отдельный код — у отказов, которые
 * человек может исправить сам: показание одометра и число фото. Остальное («подделали форму») человеку объяснить нечем,
 * и оно остаётся общим `invalid_payload`.
 */
type LegProblem = "odometer_zero" | "odometer_too_high" | "handover_too_many_photos" | "invalid_payload";

function legProblem(orgId: string, leg: HandoverVehicleLegInput | null): LegProblem | null {
  if (!leg) return null;
  // Ноль — это НЕ измерение, а незаполненное поле. Акт пишет точку журнала
  // (`source = 'handover'` ниже), и «0 км» становится показанием месяца: интервал до
  // следующей точки — весь пробег машины, расход посчитать нельзя, экран месяца говорит
  // «0 км» на машине с 143 644 км на карточке. Одно пустое поле убивало месяц учёта
  // топлива тихо, без единой ошибки (найдено на проде 21.09). В базе тот же запрет
  // стоит check-констрейнтом (169), здесь — чтобы человек услышал причину.
  // Округляем до целого, как и сама запись: 0,4 км тоже станет нулём.
  const km = Math.round(leg.odometerKm);
  if (!Number.isFinite(leg.odometerKm) || km <= 0) return "odometer_zero";
  // Потолок — общий для всех путей показания (`MAX_ODOMETER`, обход, импорт, месячная
  // строка). Раньше здесь стояло 5 000 000 и общее «invalid_payload»: опечатка
  // «2 500 000» в подписанном акте ложилась неснимаемой точкой (решение 31) и навсегда
  // поднимала пробег машины (ночной аудит 27.09). Код свой — человек слышит причину.
  if (km > MAX_ODOMETER) return "odometer_too_high";
  if (!noteOk(leg.note)) return "invalid_payload";
  const photos = leg.photos ?? [];
  // Свой код (QA 05.10, U1): мастер сам не пускает больше, но если всё же пришло —
  // человек слышит «слишком много фото», а не «Ошибка».
  if (photos.length > HANDOVER_MAX_PHOTOS) return "handover_too_many_photos";
  if (
    !photos.every(
      (p) =>
        typeof p.photoPath === "string" &&
        p.photoPath.length <= 300 &&
        p.photoPath.startsWith(`${orgId}/`) &&
        (p.note == null || (typeof p.note === "string" && p.note.length <= MAX_NOTE)),
    )
  ) {
    return "invalid_payload";
  }
  const newMarks = leg.newMarks ?? [];
  if (newMarks.length > MAX_NEW_MARKS || !newMarks.every(isValidMark)) return "invalid_payload";
  return null;
}

/**
 * Точка, с которой сверяем акт: наибольшее живое показание машины (это и есть пробег в
 * карточке — триггер 157 держит `current_odometer` максимумом), а среди равных — самая
 * поздняя. Не «последняя по времени»: после записи «ниже текущего» (галочка в акте)
 * последней стоит меньшее число, и ввод прежнего пробега прошёл бы без вопроса.
 * Сбой чтения — null: проверка — страховка данных, и из-за неё акт не должен вставать.
 */
async function lastOdometerPoint(supabase: Supabase, vehicleId: string): Promise<LastOdometerPoint | null> {
  try {
    // Точек «0 км» среди живых нет: с 169 их не принимает таблица, прежние аннулированы.
    const { data, error } = await supabase
      .from("vehicle_odometer_entries")
      .select("odometer, recorded_at")
      .eq("vehicle_id", vehicleId)
      .is("voided_at", null)
      .order("odometer", { ascending: false })
      .order("recorded_at", { ascending: false })
      .limit(1);
    if (error) {
      console.error("lastOdometerPoint:", error.message);
      return null;
    }
    const row = data?.[0];
    return row && Number(row.odometer) > 0
      ? { odometer: Number(row.odometer), recordedAt: row.recorded_at as string }
      : null;
  } catch (e) {
    console.error("lastOdometerPoint:", e);
    return null;
  }
}

/**
 * Машину СДАЁТ водитель, а пробег тот же, что и больше суток назад (05.11, прод: KW BL 76
 * и KW BL 89 — мастер подставлял прежнее число, его подтверждали не глядя, и октябрьский
 * пробег водителей пропал). Проверяем ДО первого акта: журнал append-only, и отказ
 * второй ноги замены после проведённой первой оставил бы её висеть.
 *
 * Возвращает код отказа или null. Причина, если она нужна и есть, остаётся в ноге —
 * `createHandoverLeg` пишет её в комментарий точки и в заметку акта.
 */
async function unchangedOdometerProblem(
  supabase: Supabase,
  legs: { vehicleId: string; leg: HandoverVehicleLegInput }[],
): Promise<"odometer_unchanged" | null> {
  const points = await Promise.all(legs.map((l) => lastOdometerPoint(supabase, l.vehicleId)));
  const now = Date.now();
  for (let i = 0; i < legs.length; i++) {
    const { vehicleId, leg } = legs[i];
    // Свежий подписанный снимок трекера с тем же числом — простой подтвердил прибор.
    const unchanged =
      actOdometerUnchanged(leg.odometerKm, points[i], now) &&
      !trackerConfirmsUnchanged(leg.odometerKm, verifySnapshot(leg.trackerToken, vehicleId, now), now);
    if (unchanged && !unchangedReasonOk(leg.unchangedReason)) return "odometer_unchanged";
    // Причину сохраняем только там, где она нужна: на изменившемся числе она была бы
    // объяснением того, чего не случилось.
    leg.unchangedReason = unchanged ? (leg.unchangedReason ?? "").trim().slice(0, ACT_UNCHANGED_REASON_MAX) : null;
    leg.unchangedGrowthKm = unchanged && points[i] ? Math.round(leg.odometerKm) - Math.round(points[i]!.odometer) : null;
  }
  return null;
}

/**
 * Заметка акта вместе с причиной «пробег не изменился»: причина живёт в самом акте (и в
 * его PDF, и в пересобранном позже), а не только в журнале пробега. Акт — немецкий
 * документ (REPORT_LOCALE), поэтому и подпись к причине немецкая.
 */
function actNote(leg: HandoverVehicleLegInput): string | null {
  const parts = [leg.note?.trim() || null];
  // Вырос на 1–19 км — «почти не изменился», а не «не изменился» (решение владельца №608).
  const grown = leg.unchangedGrowthKm ?? 0;
  if (leg.unchangedReason)
    parts.push(
      grown > 0
        ? tFormat(REPORT_LOCALE, "handoverOdoBarelyChangedNote", { km: String(grown), reason: leg.unchangedReason })
        : tFormat(REPORT_LOCALE, "handoverOdoUnchangedNote", { reason: leg.unchangedReason }),
    );
  return parts.filter(Boolean).join("\n") || null;
}

// Снимок отчёта в бакет reports + SHA-256 в append-only журнал, под каждым из
// переданных id (обе ноги замены делят один и тот же документ). Ошибка не
// роняет фиксацию основной операции — журнал лишь усиливает доказательство,
// источник правды в БД — но она обязана быть видна (console.error) и не
// должна тихо оставить ссылку на несуществующий отчёт: без записи хэша
// vehicle-history-section её не покажет (см. src/lib/fleet/history.ts).
async function storeReportSnapshotForAll(
  supabase: Supabase,
  orgId: string,
  handoverIds: string[],
  html: string,
): Promise<void> {
  const sha256 = createHash("sha256").update(html, "utf8").digest("hex");
  const body = Buffer.from(html, "utf8");
  for (const id of handoverIds) {
    try {
      const path = `${orgId}/${id}.html`;
      // Снимок кладёт сервер сервисным ключом: с миграции 287 у людей нет права
      // вставки в бакет `reports`. Иначе любой с правом записи в автопарк клал туда
      // свой HTML под именем акта, и роут акта отдавал его как страницу kepwise.de
      // (проверка безопасности 12.11). Путь собран здесь из организации сессии и id
      // акта, который только что записан под RLS, — от клиента в нём ничего нет.
      const reports = createAdminClient().storage.from("reports");
      let upErr = (
        await reports.upload(path, body, { contentType: "text/html; charset=utf-8", upsert: false })
      ).error;
      if (upErr) {
        // Один повтор — сбой заливки может быть кратковременным (сеть/лимит).
        upErr = (
          await reports.upload(path, body, { contentType: "text/html; charset=utf-8", upsert: true })
        ).error;
      }
      if (upErr) {
        console.error(`storeReportSnapshotForAll: upload failed for handover ${id}`, upErr);
        continue;
      }
      const { error: hashError } = await supabase.from("vehicle_handover_report_hashes").insert({
        organization_id: orgId,
        handover_id: id,
        report_html_sha256: sha256,
      });
      if (hashError) {
        console.error(`storeReportSnapshotForAll: hash insert failed for handover ${id}`, hashError);
      }
    } catch (e) {
      console.error(`storeReportSnapshotForAll: unexpected error for handover ${id}`, e);
    }
  }
}

/**
 * Вернуть водителя на машину после сорванной замены (best-effort): откат уже
 * проведённой ноги по её акту (rpc vehicle_revert_handover, 265). Акт остаётся в
 * журнале (append-only); база вернёт «от кого» акта, только если машина всё ещё за
 * «кому» — иначе её уже кто-то поменял, и перетирать нельзя.
 */
async function restoreDriver(supabase: Supabase, handoverId: string | undefined): Promise<void> {
  if (!handoverId) return;
  const { error } = await supabase.rpc("vehicle_revert_handover", { p_handover: handoverId });
  if (error) console.error("restoreDriver: водитель не возвращён", handoverId, error.message);
}

interface CreateLegParams {
  orgId: string;
  vehicleId: string;
  fromEmployeeId: string | null;
  toEmployeeId: string | null;
  leg: HandoverVehicleLegInput;
  reason: HandoverReason;
  reasonNote: string | null;
  signerEmployeeId: string;
  signatureName: string;
  signatureDataUrl: string;
  createdBy: string;
  /** Автоматически перевести машину в статус "в работе" (выход из простоя/архива). */
  activate: boolean;
  /**
   * Куда поставить машину после операции. Возврат отправляет её на базу: иначе
   * ничья машина осталась бы «в работе» и попала в подбор свободных как занятая.
   */
  statusAfter?: "active" | "at_base";
  /** Подпись представителя фирмы, если он был при передаче. */
  companySignature?: { name: string; dataUrl: string } | null;
  /**
   * false — акт без подписи водителя: сдача машины прежним водителем при замене (05.10),
   * его на месте нет. Тогда обязательна подпись фирмы, а осмотра (новых меток) у ноги нет.
   */
  driverSigns?: boolean;
  /** false — точку журнала пробега пишет другая нога той же замены (не задваивать). */
  recordOdometer?: boolean;
}

// Одна нога замены: draft → подпись (PNG в Storage) → фото → назначение
// водителя + история → пробег (source='handover') → submitted. Одна и та же
// подпись водителя А накладывается на обе ноги, каждая — своей ролью.
async function createHandoverLeg(
  supabase: Supabase,
  p: CreateLegParams,
): Promise<{ id: string; statusHeld?: boolean; repairsClosed?: number; trace?: TraceSource } | { error: string }> {
  const role = requiredHandoverSignatureRole(p.toEmployeeId);
  const driverSigns = p.driverSigns !== false;
  // Акт без подписи водителя держится только на подписи фирмы, и осмотра у него нет:
  // подпись под осмотром — та же подпись водителя.
  if (!driverSigns && (!p.companySignature || (p.leg.newMarks ?? []).length)) return { error: "invalid_payload" };
  const png = driverSigns ? parseSignatureDataUrl(p.signatureDataUrl) : null;
  if (driverSigns && !png) return { error: "invalid_signature_image" };

  const { data: handover, error: handoverError } = await supabase
    .from("vehicle_handovers")
    .insert({
      organization_id: p.orgId,
      vehicle_id: p.vehicleId,
      from_employee_id: p.fromEmployeeId,
      to_employee_id: p.toEmployeeId,
      odometer_km: Math.round(p.leg.odometerKm),
      note: actNote(p.leg),
      reason: p.reason,
      reason_note: p.reasonNote,
      created_by: p.createdBy,
      status: "draft",
    })
    .select("id")
    .single();
  if (handoverError || !handover) return { error: handoverError?.message ?? "save_failed" };

  let inspectionId: string | null = null;
  // Что уже успели сделать к моменту сбоя — то и откатываем. Раньше откат
  // сносил только акт: машина оставалась переписанной на нового владельца, а
  // человеку сообщали, что операция не удалась.
  const uploaded: string[] = [];
  // false — машину ещё не переписывали, откатывать нечего.
  let assigned = false;
  const rollback = async () => {
    // Порядок важен (265): сначала машина, потом строки, и только потом файлы.
    // 1) Машина и история возвращаются одной транзакцией по акту, пока он ещё есть.
    //    Акт с действующим (не откаченным) назначением база удалить не даст — тогда он
    //    остаётся в журнале вместе со своими подписями, и файлы трогать нельзя.
    if (assigned) {
      const { error: revertError } = await supabase.rpc("vehicle_revert_handover", { p_handover: handover.id });
      if (revertError) console.error("createHandoverLeg: машина при откате не вернулась", revertError.message);
    }
    const actPrefix = `${p.orgId}/handover/${handover.id}/`;
    const inspectionFiles = uploaded.filter((f) => !f.startsWith(actPrefix));
    const actFiles = uploaded.filter((f) => f.startsWith(actPrefix));
    if (inspectionId) {
      // Как и с актом ниже: осмотр мог стать submitted, а политика удаляет
      // только черновики. Возвращаем в draft и проверяем результат.
      await supabase
        .from("vehicle_damage_inspections")
        .update({ status: "draft" })
        .eq("id", inspectionId)
        .eq("organization_id", p.orgId);
      const { data: removedInspection } = await supabase
        .from("vehicle_damage_inspections")
        .delete()
        .eq("id", inspectionId)
        .eq("organization_id", p.orgId)
        .select("id");
      if (!removedInspection?.length) console.error("createHandoverLeg: осмотр не удалился", inspectionId);
      // Подпись под осмотром — персональные данные: без строки осмотра её не найдёт
      // никакая логика удаления, поэтому убираем, но только вместе со строкой.
      else if (inspectionFiles.length) await supabase.storage.from("signatures").remove(inspectionFiles);
    } else if (inspectionFiles.length) {
      await supabase.storage.from("signatures").remove(inspectionFiles);
    }
    // Акт мог успеть стать submitted, а политика удаления пускает только
    // черновики. Возвращаем в draft, иначе строка молча останется висеть.
    await supabase
      .from("vehicle_handovers")
      .update({ status: "draft", submitted_at: null })
      .eq("id", handover.id)
      .eq("organization_id", p.orgId);
    const { data: removedAct, error: delError } = await supabase
      .from("vehicle_handovers")
      .delete()
      .eq("id", handover.id)
      .select("id");
    if (delError || !removedAct?.length) {
      // Акт остался (отказ стража 265 — назначение не откатилось, или политика): его
      // подписи остаются при нём, иначе в журнале был бы акт без подписей.
      console.error("createHandoverLeg: откат не удалился", delError?.message ?? "0 rows");
      return;
    }
    if (actFiles.length) {
      // Строки акта нет — его подписи больше никто не найдёт: убираем сразу.
      await supabase.storage.from("signatures").remove(actFiles);
    }
  };

  if (driverSigns && png) {
    const path = `${p.orgId}/handover/${handover.id}/${role}.png`;
    const { error: uploadError } = await supabase.storage
      .from("signatures")
      .upload(path, png, { contentType: "image/png", upsert: false });
    if (uploadError) {
      await rollback();
      return { error: uploadError.message };
    }
    uploaded.push(path);
    const { error: sigError } = await supabase.from("vehicle_handover_signatures").insert({
      organization_id: p.orgId,
      handover_id: handover.id,
      role,
      signer_employee_id: p.signerEmployeeId,
      signer_name: p.signatureName.trim(),
      signature_path: path,
    });
    if (sigError) {
      await rollback();
      return { error: sigError.message };
    }
  }

  // Подпись представителя фирмы — второй строкой на том же акте. Своего
  // сотрудника у неё может не быть (подписал владелец, которого нет в штате),
  // поэтому signer_employee_id остаётся пустым, а имя пишем как есть.
  if (p.companySignature) {
    const companyPng = parseSignatureDataUrl(p.companySignature.dataUrl);
    if (!companyPng) {
      await rollback();
      return { error: "invalid_signature_image" };
    }
    const companyPath = `${p.orgId}/handover/${handover.id}/company.png`;
    const { error: companyUploadError } = await supabase.storage
      .from("signatures")
      .upload(companyPath, companyPng, { contentType: "image/png", upsert: false });
    if (companyUploadError) {
      await rollback();
      return { error: companyUploadError.message };
    }
    uploaded.push(companyPath);
    const { error: companySigError } = await supabase.from("vehicle_handover_signatures").insert({
      organization_id: p.orgId,
      handover_id: handover.id,
      role: "company",
      signer_employee_id: null,
      signer_name: p.companySignature.name.trim(),
      signature_path: companyPath,
    });
    if (companySigError) {
      await rollback();
      return { error: companySigError.message };
    }
  }

  const photos = p.leg.photos ?? [];
  if (photos.length) {
    const { error: photosError } = await supabase.from("vehicle_handover_photos").insert(
      photos.map((photo) => ({
        organization_id: p.orgId,
        handover_id: handover.id,
        photo_path: photo.photoPath,
        note: photo.note?.trim() || null,
      })),
    );
    if (photosError) {
      await rollback();
      return { error: photosError.message };
    }
  }

  // Водитель машины меняется только по акту (265): база проверяет, что акт — свой
  // черновик с подписью и что машина сейчас за «от кого» акта, и пишет машину и
  // историю закреплений одной транзакцией (раньше — два запроса, и сбой между ними
  // оставлял машину переписанной без строки истории, IS6).
  const requestedStatus = p.statusAfter ?? (p.activate ? "active" : undefined);
  const { data: assignData, error: assignError } = await supabase.rpc("vehicle_assign_by_handover", {
    p_handover: handover.id,
    p_status: requestedStatus ?? null,
  });
  if (assignError || !assignData) {
    if (assignError) console.error("createHandoverLeg: назначение по акту не прошло", assignError.message);
    await rollback();
    return { error: assignError ? explainDbError(assignError) : "error" };
  }
  assigned = true;
  // Открытый ремонт держит статус (248, спек § 3.7): акт проводится, статус остаётся. Событие
  // статуса пишет сама функция базы (291, №524) — и только когда статус реально сменился,
  // сравнивая «до» и «после», поэтому удержанный ремонтом статус события не даёт. Экран
  // должен знать, что «На базе»/«В работе» не наступило, и не обещать этого.
  const statusHeld = statusWasHeld(requestedStatus, (assignData as { status?: unknown }).status);
  // Акт выдачи закрыл открытые ремонты машины (292, решения владельца 08.12, №573): экран
  // говорит об этом, иначе ремонт «пропадёт» из мастерской без объяснения.
  const closedRaw = (assignData as { repairs_closed?: unknown }).repairs_closed;
  const repairsClosed = typeof closedRaw === "number" && closedRaw > 0 ? closedRaw : 0;

  // Показание из акта — точка журнала. `update vehicles.current_odometer` отсюда
  // убран: счётчик держит триггер 157 по живым точкам и только вверх. Ручная
  // правка спорила с ним — передача машины с показанием ниже уже записанного
  // (обход одометра прошёл позже) роняла пробег назад, и `km_until_service`
  // вместе с напоминанием о ТО прыгали без видимой причины.
  // `.select("id")`: отказ RLS на insert — ноль строк без ошибки, и без проверки
  // акт подписывался бы с показанием, которого в журнале нет.
  // Ноль сюда не доезжает: его отсекает `legProblem` выше, а с 169 не примет и сама
  // таблица (`check (odometer > 0)`) — точка «0 км» ломала расчёт расхода за месяц.
  // Акт сдачи донора при замене точку не пишет (`recordOdometer: false`): то же показание
  // в тот же момент запишет акт приёма, и журнал не получит дубль.
  const { data: odoRows, error: odoError } =
    p.recordOdometer === false
      ? { data: [{ id: "skipped" }], error: null }
      : await supabase
          .from("vehicle_odometer_entries")
          .insert({
            organization_id: p.orgId,
            vehicle_id: p.vehicleId,
            odometer: Math.round(p.leg.odometerKm),
            recorded_by: p.createdBy,
            source: "handover",
            // Причина «машина не ездила» (05.11) — видна прямо в журнале пробега.
            comment: p.leg.unchangedReason ?? "",
            // Связь точки с актом (221): по ней акт исправляют на самом акте, а история и
            // досье показывают «~~неверное~~ → верное». Без неё связь пришлось бы угадывать
            // по машине и времени.
            handover_id: handover.id,
          })
          .select("id");
  if (odoError || !odoRows?.length) {
    await rollback();
    return { error: odoError?.message ?? "odometer_entry_failed" };
  }

  const newMarks = p.leg.newMarks ?? [];
  if (newMarks.length) {
    const { data: inspection, error: inspectionError } = await supabase
      .from("vehicle_damage_inspections")
      .insert({
        organization_id: p.orgId,
        vehicle_id: p.vehicleId,
        created_by: p.createdBy,
        status: "draft",
      })
      .select("id")
      .single();
    if (inspectionError || !inspection) {
      await rollback();
      return { error: inspectionError?.message ?? "save_failed" };
    }
    inspectionId = inspection.id;

    const { error: marksError } = await supabase.from("vehicle_damage_marks").insert(
      newMarks.map((m) => ({
        organization_id: p.orgId,
        inspection_id: inspection.id,
        view: m.view,
        zone_id: m.zoneId,
        label: m.label,
        damage_type: m.damageType ?? null,
        mark_kind: m.markKind,
        points: m.points ?? null,
        source: "manual",
      })),
    );
    if (marksError) {
      await rollback();
      return { error: marksError.message };
    }

    const inspectionSigPath = `${p.orgId}/${inspection.id}/driver.png`;
    const { error: inspectionSigUploadError } = await supabase.storage
      .from("signatures")
      .upload(inspectionSigPath, png!, { contentType: "image/png", upsert: false });
    if (inspectionSigUploadError) {
      await rollback();
      return { error: inspectionSigUploadError.message };
    }
    uploaded.push(inspectionSigPath);
    const { error: inspectionSigError } = await supabase.from("vehicle_damage_signatures").insert({
      organization_id: p.orgId,
      inspection_id: inspection.id,
      role: "driver",
      signer_employee_id: p.signerEmployeeId,
      signer_name: p.signatureName.trim(),
      signature_path: inspectionSigPath,
    });
    if (inspectionSigError) {
      await rollback();
      return { error: inspectionSigError.message };
    }

    const { data: inspectionSubmitRows, error: inspectionSubmitError } = await supabase
      .from("vehicle_damage_inspections")
      .update({ status: "submitted", submitted_at: new Date().toISOString() })
      .eq("id", inspection.id)
      .eq("status", "draft")
      .select("id");
    if (inspectionSubmitError || !inspectionSubmitRows?.length) {
      await rollback();
      return { error: inspectionSubmitError?.message ?? "inspection_submit_failed" };
    }
  }

  const { data: submitRows, error: submitError } = await supabase
    .from("vehicle_handovers")
    .update({ status: "submitted", submitted_at: new Date().toISOString() })
    .eq("id", handover.id)
    .eq("status", "draft")
    .select("id");
  if (submitError || !submitRows?.length) {
    await rollback();
    return { error: submitError?.message ?? "submit_failed" };
  }

  // След источника пробега — только после того, как акт проведён; сбой записи следа
  // акт не ломает (writeOdometerTrace не бросает).
  const trace = await writeOdometerTrace({
    orgId: p.orgId,
    vehicleId: p.vehicleId,
    process: "handover",
    recordId: handover.id,
    odometer: p.leg.odometerKm,
    token: p.leg.trackerToken,
    filled: p.leg.trackerFilled,
    recordedBy: p.createdBy,
  });

  if (repairsClosed > 0) revalidatePath("/workshop", "layout");
  return {
    id: handover.id,
    ...(statusHeld ? { statusHeld: true } : {}),
    ...(repairsClosed > 0 ? { repairsClosed } : {}),
    ...(trace ? { trace } : {}),
  };
}

/** Марка и модель под госномером в акте; пусто — акт называет машину одним госномером. */
function vehicleDisplayName(v: { make: string | null; model: string | null }): string | null {
  return [v.make, v.model].filter(Boolean).join(" ").trim() || null;
}

async function legReportPhotos(supabase: Supabase, photos: HandoverPhotoInput[] | undefined) {
  return photoDataUrls(supabase, (photos ?? []).map((p, i) => ({ num: i + 1, path: p.photoPath })));
}

/**
 * Замена автомобиля водителю одним действием: возвращает старую машину (если
 * была — обязательно ПЕРВОЙ, иначе новую не назначить из-за уникального
 * индекса "один водитель — одна активная машина"), затем занимает новую.
 * Прежний водитель новой машины (донор), если был, сдаёт её отдельным актом — с
 * пробегом и подписью фирмы, без своей подписи (05.10; до этого снимался молча), и
 * только после явного согласия в мастере (`donorConfirmed`). Одна подпись водителя А покрывает обе
 * ноги; один комбинированный HTML-отчёт сохраняется под обоими id.
 */
export async function replaceDriverVehicle(
  employeeId: string,
  payload: ReplaceDriverVehiclePayload,
): Promise<ReplaceDriverVehicleResult> {
  const session = await getSessionContext();
  if (!session?.organization) return { success: false, error: "unauthorized" };
  if (!canEditModule(session, "fleet")) return { success: false, error: editRefusalCode(session, "forbidden") };

  const { reason, newVehicleId, oldVehicle, newVehicle, signature, companySignature, archivedVehicleId } = payload;
  if (!REASONS.has(reason)) return { success: false, error: "invalid_payload" };
  if (typeof newVehicleId !== "string" || !newVehicleId) return { success: false, error: "invalid_payload" };
  // Две подписи: водитель и тот, кто машину выдал (запрос фирмы 25.09). Без
  // второй акт отвергаем, а не сохраняем «пока с одной»: журнал append-only,
  // дособрать подпись задним числом некуда.
  if (!signatureOk(signature) || !signatureOk(companySignature)) {
    return { success: false, error: "errSignaturesRequired" };
  }
  const orgId = session.organization.id;
  // Первая же беда любой из двух ног — с её собственным кодом: «Ошибка» в ответ на
  // пустой одометр человек чинит перезаходом в мастер, а не вводом числа.
  const legIssue = legProblem(orgId, oldVehicle) ?? legProblem(orgId, newVehicle);
  if (legIssue) return { success: false, error: legIssue };
  if (reason === "archive_replacement" && !archivedVehicleId) return { success: false, error: "invalid_payload" };
  const reasonNote = payload.reasonNote?.trim() || null;
  if (reason === "other" && !reasonNote) return { success: false, error: "invalid_payload" };
  if (reasonNote && reasonNote.length > MAX_REASON_NOTE) return { success: false, error: "invalid_payload" };

  const supabase = await createClient();

  const { data: employee } = await supabase
    .from("employees")
    .select("id, full_name")
    .eq("id", employeeId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!employee) return { success: false, error: "employee_not_found" };

  // Архивная машина из адреса обязана быть архивной и своей (L5, 27.09) — ДО
  // актов: иначе подделанный `archived=` снимал бы водителя и флаг замены с
  // живой машины, а отказ после подписанных актов оставил бы их висеть.
  if (reason === "archive_replacement" && archivedVehicleId) {
    const { data: archivedRow } = await supabase
      .from("vehicles")
      .select("id, is_archived")
      .eq("id", archivedVehicleId)
      .eq("organization_id", orgId)
      .maybeSingle();
    if (!archivedRow) return { success: false, error: "vehicle_not_found" };
    if (!archivedRow.is_archived) return { success: false, error: "not_archived" };
  }

  const { data: currentVehicle } = await supabase
    .from("vehicles")
    .select("id, plate_number, make, model")
    .eq("organization_id", orgId)
    .eq("assigned_employee_id", employeeId)
    .eq("is_archived", false)
    .maybeSingle();

  const { data: targetVehicle } = await supabase
    .from("vehicles")
    .select("id, plate_number, make, model, assigned_employee_id, is_archived")
    .eq("id", newVehicleId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!targetVehicle || targetVehicle.is_archived) return { success: false, error: "vehicle_not_found" };
  if (currentVehicle?.id === targetVehicle.id) return { success: false, error: "invalid_payload" };

  const donorId = (targetVehicle.assigned_employee_id as string | null) ?? null;
  // Снять прежнего водителя — только после явного согласия в мастере (05.10): машину
  // могли занять, пока мастер был открыт, и человек снял бы того, о ком не знал.
  if (donorId && payload.donorConfirmed !== true) return { success: false, error: "donor_not_confirmed" };
  let donorName: string | null = null;
  if (donorId) {
    const { data: donor } = await supabase.from("employees").select("full_name").eq("id", donorId).maybeSingle();
    donorName = donor?.full_name ?? null;
  }
  // Порядок и правила ног — чистая функция (тест: handover.test.ts).
  const plan = replacementLegs({ employeeId, currentVehicleId: currentVehicle?.id ?? null, targetVehicleId: targetVehicle.id, donorId });
  const donorLeg = plan.find((l) => l.kind === "donor_return");
  const receiveLeg = plan.find((l) => l.kind === "receive")!;

  // Ноги, где машину сдаёт водитель: свою старую — сам водитель, новую — её прежний
  // водитель (донор). Выдача с базы не проверяется: машина стояла на площадке.
  const fromDriver: { vehicleId: string; leg: HandoverVehicleLegInput }[] = [];
  if (currentVehicle && oldVehicle) fromDriver.push({ vehicleId: currentVehicle.id, leg: oldVehicle });
  // Донор сдаёт новую машину своей ногой без записи пробега — число берётся из приёмки.
  if (donorLeg) fromDriver.push({ vehicleId: targetVehicle.id, leg: newVehicle });
  else {
    newVehicle.unchangedReason = null;
    newVehicle.unchangedGrowthKm = null;
  }
  const unchanged = await unchangedOdometerProblem(supabase, fromDriver);
  if (unchanged) return { success: false, error: unchanged };

  let oldHandoverId: string | undefined;
  let oldTrace: TraceSource | undefined;
  if (currentVehicle && oldVehicle) {
    const result = await createHandoverLeg(supabase, {
      orgId,
      vehicleId: currentVehicle.id,
      fromEmployeeId: employeeId,
      toEmployeeId: null,
      leg: oldVehicle,
      reason,
      reasonNote,
      signerEmployeeId: employeeId,
      signatureName: signature.name,
      signatureDataUrl: signature.dataUrl,
      createdBy: session.userId,
      activate: false,
      companySignature,
    });
    if ("error" in result) return { success: false, error: result.error };
    oldHandoverId = result.id;
    oldTrace = result.trace;
  }

  // Прежний водитель сдаёт машину отдельным актом (05.10): с пробегом приёма и подписью
  // фирмы, без своей подписи — его на месте нет. До этого он снимался молча, и ни в его
  // истории, ни в «Передачах» машины не было ни строки о сдаче.
  let donorHandoverId: string | undefined;
  if (donorLeg && donorId) {
    const donorResult = await createHandoverLeg(supabase, {
      orgId,
      vehicleId: donorLeg.vehicleId,
      fromEmployeeId: donorId,
      toEmployeeId: null,
      leg: {
        odometerKm: newVehicle.odometerKm,
        note: null,
        photos: [],
        newMarks: [],
        trackerToken: newVehicle.trackerToken,
        trackerFilled: newVehicle.trackerFilled,
      },
      reason,
      reasonNote,
      signerEmployeeId: employeeId,
      signatureName: signature.name,
      signatureDataUrl: signature.dataUrl,
      createdBy: session.userId,
      activate: false,
      companySignature,
      driverSigns: donorLeg.driverSigns,
      recordOdometer: donorLeg.recordOdometer,
    });
    if ("error" in donorResult) {
      await restoreDriver(supabase, oldHandoverId);
      return { success: false, error: donorResult.error };
    }
    donorHandoverId = donorResult.id;
  }

  const newResult = await createHandoverLeg(supabase, {
    orgId,
    vehicleId: targetVehicle.id,
    fromEmployeeId: receiveLeg.from,
    toEmployeeId: employeeId,
    leg: newVehicle,
    reason,
    reasonNote,
    signerEmployeeId: employeeId,
    signatureName: signature.name,
    signatureDataUrl: signature.dataUrl,
    createdBy: session.userId,
    activate: reason === "breakdown" || reason === "accident" || reason === "archive_replacement",
    companySignature,
  });
  if ("error" in newResult) {
    // Старая машина уже отдана, донор уже сдал новую — best-effort вернуть обоих на свои
    // машины, чтобы никто не остался без машины (настоящей транзакции между vehicles-
    // апдейтами нет). Акты сдачи остаются в журнале: он append-only.
    await restoreDriver(supabase, oldHandoverId);
    await restoreDriver(supabase, donorHandoverId);
    return { success: false, error: newResult.error };
  }

  if (reason === "archive_replacement" && archivedVehicleId) {
    const { data: cleared, error: clearError } = await supabase
      .from("vehicles")
      .update({ replacement_suggested_vehicle_id: null, assigned_employee_id: null })
      .eq("id", archivedVehicleId)
      .eq("organization_id", orgId)
      .eq("is_archived", true)
      .select("id");
    // Ноль строк без ошибки — отказ политики/гонка, а не «уже снято»: молчать
    // нельзя, иначе архивная машина осталась бы висеть на водителе, которого
    // только что пересадили на новую, и флаг замены не снялся бы (спек § 6.5).
    if (clearError) {
      // Сырой текст Postgres клиенту не отдаём (SG1): в лог — сервером, наружу — ключ словаря.
      console.error("replaceDriverVehicle: архивная машина не освобождена", clearError.message);
      return { success: false, error: explainDbError(clearError) };
    }
    if (!cleared?.length) return { success: false, error: "vehicle_not_found" };
    // Водитель уже пересажен на новую машину (createHandoverLeg выше) — здесь
    // только закрываем открытую строку истории старой машины: история догоняет
    // машину (265). Интерактивное действие: отказ бросает ActionError, как и
    // остальные шаги функции.
    await followVehicleAssignment(supabase, orgId, archivedVehicleId);
  }

  // Замена — до трёх смен закрепления за одно действие человека (отдал старую, взял
  // новую, освободили архивную). Пересчёт заправок один на всё действие, в конце, и
  // только по затронутым водителям и машинам (спек § 5.1; полный проход — за кнопкой
  // «Пересчитать», см. RecomputeScope).
  await recomputeQuietly(orgId, session.organization.timezone, "handover", {
    scope: {
      employeeIds: [employeeId, donorId],
      vehicleIds: [targetVehicle.id, currentVehicle?.id, archivedVehicleId],
    },
  });
  // Закрепления сменились СЕЙЧАС (`vehicleAt` матчит по интервалу assigned_at/released_at) —
  // резолюция меняется только для заправок с сегодняшней датой, прошлые не тронуты.
  await recomputeFindingsQuietly(orgId, session.organization.timezone, "handover", {
    halves: halvesForDates([todayIn(session.organization.timezone)]),
  });

  {
    // Акты — всегда по-немецки (REPORT_LOCALE), и на каждую ногу замены — СВОЙ документ
    // (решение владельца 23.10): возврат прежней машины, сдача донором, выдача новой.
    // До этого один общий снимок лежал под id всех ног, и водитель получал акт, где его
    // сдача и приём стояли вперемешку.
    const locale = REPORT_LOCALE;
    const { data: org } = await supabase.from("organizations").select("timezone").eq("id", orgId).maybeSingle();
    const stamp = orgDateStr(locale, org?.timezone ?? null);
    const common = {
      orgName: session.organization.name,
      dateStr: stamp,
      performedByName: session.profile?.full_name || "—",
      reason,
      reasonNote,
    };
    const driverSig = { name: signature.name.trim(), dataUrl: signature.dataUrl, signedAtStr: stamp, roleKey: "handoverRoleDriver" };
    const companySig = {
      name: companySignature.name.trim(),
      dataUrl: companySignature.dataUrl,
      signedAtStr: stamp,
      roleKey: "handoverRoleCompany",
    };
    // Строка «часть замены» связывает два отдельных акта — только когда ног две.
    const replacement =
      currentVehicle && oldHandoverId ? { fromPlate: currentVehicle.plate_number, toPlate: targetVehicle.plate_number } : null;

    if (currentVehicle && oldVehicle && oldHandoverId) {
      const [openMarks, photos] = await Promise.all([
        getOpenVehicleDamageMarksForReport(orgId, currentVehicle.id),
        legReportPhotos(supabase, oldVehicle.photos),
      ]);
      const file = buildHandoverReportFile(locale, {
        ...common,
        kind: "return",
        plate: currentVehicle.plate_number,
        vehicleName: vehicleDisplayName(currentVehicle),
        driverName: employee.full_name,
        odometerKm: Math.round(oldVehicle.odometerKm),
        odometerTrace: oldTrace,
        note: actNote(oldVehicle),
        openMarks,
        photos,
        replacement,
        signatures: [driverSig, companySig],
        sessionId: oldHandoverId,
      });
      await storeReportSnapshotForAll(supabase, orgId, [oldHandoverId], file.html);
    }

    const [openMarksNew, photosNew] = await Promise.all([
      getOpenVehicleDamageMarksForReport(orgId, targetVehicle.id),
      legReportPhotos(supabase, newVehicle.photos),
    ]);

    // Прежний водитель занятой машины сдаёт её своим актом: его на месте нет, поэтому
    // подпись одна — фирмы, и акт говорит об этом прямо, а не выглядит недоподписанным.
    if (donorHandoverId) {
      const file = buildHandoverReportFile(locale, {
        ...common,
        kind: "return",
        plate: targetVehicle.plate_number,
        vehicleName: vehicleDisplayName(targetVehicle),
        driverName: donorName ?? "—",
        odometerKm: Math.round(newVehicle.odometerKm),
        note: null,
        openMarks: openMarksNew,
        photos: [],
        replacement: null,
        driverAbsent: true,
        signatures: [companySig],
        sessionId: donorHandoverId,
      });
      await storeReportSnapshotForAll(supabase, orgId, [donorHandoverId], file.html);
    }

    const file = buildHandoverReportFile(locale, {
      ...common,
      kind: "issue",
      plate: targetVehicle.plate_number,
      vehicleName: vehicleDisplayName(targetVehicle),
      driverName: employee.full_name,
      odometerKm: Math.round(newVehicle.odometerKm),
      odometerTrace: newResult.trace,
      note: actNote(newVehicle),
      openMarks: openMarksNew,
      photos: photosNew,
      replacement,
      signatures: [driverSig, companySig],
      sessionId: newResult.id,
    });
    await storeReportSnapshotForAll(supabase, orgId, [newResult.id], file.html);
  }

  revalidatePath("/fleet");
  revalidatePath(`/fleet/${targetVehicle.id}`);
  if (currentVehicle) revalidatePath(`/fleet/${currentVehicle.id}`);
  revalidatePath(`/employees/${employeeId}`);
  if (donorId) revalidatePath(`/employees/${donorId}`);

  const dfzActive = await readDfzActive(supabase, orgId, targetVehicle.id);
  return {
    success: true,
    oldHandoverId,
    newHandoverId: newResult.id,
    ...(newResult.statusHeld ? { statusHeld: true } : {}),
    ...(newResult.repairsClosed ? { repairsClosed: newResult.repairsClosed } : {}),
    ...(dfzActive === undefined ? {} : { dfzActive }),
  };
}

/**
 * Выдача или возврат одной машины — половина замены, но со своим смыслом.
 * Отдельное действие, а не режим замены: у выдачи нет «старой» машины, у
 * возврата — «новой», и правила занятости у них зеркальные.
 *
 * Проверяем занятость прежде, чем что-то писать: уникальный индекс «один
 * водитель — одна активная машина» иначе отдал бы сырую ошибку базы вместо
 * понятного ответа.
 */
export async function handOverVehicle(
  payload: HandoverVehiclePayload,
): Promise<HandoverVehicleResult> {
  const session = await getSessionContext();
  if (!session?.organization || !canEditModule(session, "fleet")) {
    return { success: false, error: editRefusalCode(session, "forbidden") };
  }
  const orgId = session.organization.id;
  const supabase = await createClient();

  const { mode, employeeId, vehicleId, leg, driverSignature, companySignature } = payload;
  if (mode !== "issue" && mode !== "return") return { success: false, error: "invalid_payload" };
  if (!employeeId || !vehicleId) return { success: false, error: "invalid_payload" };
  // Причину не подменяем на «прочее», а отвергаем: акт — юридически значимый
  // документ, и выдуманное в нём основание хуже отказа. Так же поступает замена.
  const reason = payload.reason;
  if (!REASONS.has(reason)) return { success: false, error: "invalid_payload" };
  const reasonNote = payload.reasonNote?.trim() || null;
  if (reasonNote && reasonNote.length > MAX_REASON_NOTE) {
    return { success: false, error: "invalid_payload" };
  }
  if (reason === "other" && !reasonNote) return { success: false, error: "invalid_payload" };
  const legIssue = legProblem(orgId, leg);
  if (legIssue) return { success: false, error: legIssue };
  // Обе подписи обязательны (25.09): водитель и тот, кто выдал или принял.
  if (!signatureOk(driverSignature) || !signatureOk(companySignature)) {
    return { success: false, error: "errSignaturesRequired" };
  }

  const { data: employee } = await supabase
    .from("employees")
    .select("id, full_name")
    .eq("id", employeeId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!employee) return { success: false, error: "employee_not_found" };

  const { data: vehicle } = await supabase
    .from("vehicles")
    .select("id, plate_number, make, model, assigned_employee_id, is_archived")
    .eq("id", vehicleId)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!vehicle) return { success: false, error: "vehicle_not_found" };

  if (mode === "issue") {
    // Архивную машину не выдаём: она выведена из работы. Забрать её обратно
    // можно всегда — иначе она навсегда осталась бы за уволенным человеком.
    if (vehicle.is_archived) return { success: false, error: "vehicle_archived" };
    if (vehicle.assigned_employee_id) return { success: false, error: "vehicle_occupied" };
    const { data: busy } = await supabase
      .from("vehicles")
      .select("id")
      .eq("organization_id", orgId)
      .eq("assigned_employee_id", employeeId)
      .eq("is_archived", false)
      .maybeSingle();
    if (busy) return { success: false, error: "driver_has_vehicle" };
  } else if (vehicle.assigned_employee_id !== employeeId) {
    // Забрать можно только у того, за кем машина числится: иначе подпись
    // стояла бы под чужой передачей.
    return { success: false, error: "invalid_payload" };
  }

  // Возврат: машину сдаёт водитель — тот же пробег спустя сутки без причины не принимаем
  // (05.11). Выдача с базы — честный ноль, причину там не храним.
  if (mode === "return") {
    const unchanged = await unchangedOdometerProblem(supabase, [{ vehicleId: vehicle.id, leg }]);
    if (unchanged) return { success: false, error: unchanged };
  } else {
    leg.unchangedReason = null;
    leg.unchangedGrowthKm = null;
  }

  const result = await createHandoverLeg(supabase, {
    orgId,
    vehicleId: vehicle.id,
    fromEmployeeId: mode === "issue" ? null : employeeId,
    toEmployeeId: mode === "issue" ? employeeId : null,
    leg,
    reason,
    reasonNote: reason === "other" ? reasonNote : null,
    signerEmployeeId: employeeId,
    signatureName: driverSignature.name,
    signatureDataUrl: driverSignature.dataUrl,
    createdBy: session.userId,
    activate: mode === "issue",
    statusAfter: mode === "issue" ? "active" : "at_base",
    companySignature,
  });
  if ("error" in result) return { success: false, error: result.error };

  // Машину выдали или забрали — заправки этого водителя обязаны догнать смену
  // (спек § 5.1). Один раз на действие, только по этому водителю и этой машине,
  // провал только в лог.
  await recomputeQuietly(orgId, session.organization.timezone, "handover", {
    scope: { employeeIds: [employeeId], vehicleIds: [vehicle.id] },
  });
  // Та же граница интервала, что у замены выше: выдача/возврат меняет резолюцию только
  // для заправок с сегодняшней датой и позже.
  await recomputeFindingsQuietly(orgId, session.organization.timezone, "handover", {
    halves: halvesForDates([todayIn(session.organization.timezone)]),
  });

  {
    // Акт всегда по-немецки (REPORT_LOCALE): это документ для немецкого рынка, а не экран.
    const locale = REPORT_LOCALE;
    const { data: org } = await supabase
      .from("organizations")
      .select("timezone")
      .eq("id", orgId)
      .maybeSingle();
    const stamp = orgDateStr(locale, org?.timezone ?? null);
    const [openMarks, photos] = await Promise.all([
      getOpenVehicleDamageMarksForReport(orgId, vehicle.id),
      legReportPhotos(supabase, leg.photos),
    ]);
    const file = buildHandoverReportFile(locale, {
      orgName: session.organization.name,
      dateStr: stamp,
      kind: mode === "issue" ? "issue" : "return",
      plate: vehicle.plate_number,
      vehicleName: vehicleDisplayName(vehicle),
      driverName: employee.full_name,
      performedByName: session.profile?.full_name || "—",
      reason,
      reasonNote: reason === "other" ? reasonNote : null,
      odometerKm: Math.round(leg.odometerKm),
      odometerTrace: result.trace,
      note: actNote(leg),
      openMarks,
      photos,
      replacement: null,
      signatures: [
        {
          name: driverSignature.name.trim(),
          dataUrl: driverSignature.dataUrl,
          signedAtStr: stamp,
          roleKey: "handoverRoleDriver",
        },
        {
          name: companySignature.name.trim(),
          dataUrl: companySignature.dataUrl,
          signedAtStr: stamp,
          roleKey: "handoverRoleCompany",
        },
      ],
      sessionId: result.id,
    });
    await storeReportSnapshotForAll(supabase, orgId, [result.id], file.html);
  }

  revalidatePath("/fleet");
  revalidatePath(`/fleet/${vehicle.id}`);
  revalidatePath(`/employees/${employeeId}`);
  const dfzActive = await readDfzActive(supabase, orgId, vehicle.id);
  return {
    success: true,
    handoverId: result.id,
    ...(result.statusHeld ? { statusHeld: true } : {}),
    ...(result.repairsClosed ? { repairsClosed: result.repairsClosed } : {}),
    ...(dfzActive === undefined ? {} : { dfzActive }),
  };
}

/**
 * Активен ли у машины Digitaler Fahrzeugschein. Ошибка чтения — undefined: акт уже
 * проведён, из-за подсказки куда вести он падать не должен.
 */
async function readDfzActive(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  vehicleId: string,
): Promise<boolean | undefined> {
  try {
    const { data, error } = await supabase
      .from("vehicle_dfz")
      .select("state")
      .eq("organization_id", orgId)
      .eq("vehicle_id", vehicleId)
      .maybeSingle();
    if (error) {
      console.error("[handover] dfz state:", error.message);
      return undefined;
    }
    return data?.state === "active";
  } catch (e) {
    console.error("[handover] dfz state:", e instanceof Error ? e.message : e);
    return undefined;
  }
}

export interface EmployeeCurrentVehicleInfo {
  vehicle: { id: string; plate_number: string; current_odometer: number } | null;
  prefill?: OdometerPrefill;
  /** Последняя живая точка пробега — подсказка у поля и сверка «пробег не менялся» (05.11). */
  lastOdometer?: LastOdometerPoint | null;
  openMarks: Awaited<ReturnType<typeof getOpenVehicleDamageMarks>>;
}

/** Текущая машина водителя (если есть) — подгружается на шаге 1 мастера «Замена авто». */
export async function getEmployeeCurrentVehicle(employeeId: string): Promise<EmployeeCurrentVehicleInfo> {
  const session = await getSessionContext();
  if (!session?.organization || !canEditModule(session, "fleet")) return { vehicle: null, openMarks: [] };
  const orgId = session.organization.id;
  const supabase = await createClient();

  const { data: vehicle } = await supabase
    .from("vehicles")
    .select("id, plate_number, current_odometer")
    .eq("organization_id", orgId)
    .eq("assigned_employee_id", employeeId)
    .eq("is_archived", false)
    .maybeSingle();
  if (!vehicle) return { vehicle: null, openMarks: [] };

  const [openMarks, prefills, lastOdometer] = await Promise.all([
    getOpenVehicleDamageMarks(orgId, vehicle.id),
    loadOdometerPrefills(session.organization, [{ id: vehicle.id, currentOdometer: vehicle.current_odometer }]),
    lastOdometerPoint(supabase, vehicle.id),
  ]);
  return { vehicle, openMarks, prefill: prefills[vehicle.id], lastOdometer };
}

export interface VehicleReplaceInfo {
  vehicle: { id: string; plate_number: string; current_odometer: number } | null;
  occupantName: string | null;
  openMarks: Awaited<ReturnType<typeof getOpenVehicleDamageMarks>>;
  prefill?: OdometerPrefill;
  /** Последняя живая точка пробега — для возврата и для машины донора (05.11). */
  lastOdometer?: LastOdometerPoint | null;
}

/** Состояние целевой машины (текущий пробег/занятость/повреждения) — шаг 3. */
export async function getVehicleReplaceInfo(vehicleId: string): Promise<VehicleReplaceInfo> {
  const session = await getSessionContext();
  if (!session?.organization || !canEditModule(session, "fleet")) {
    return { vehicle: null, occupantName: null, openMarks: [] };
  }
  const orgId = session.organization.id;
  const supabase = await createClient();

  const { data: vehicle } = await supabase
    .from("vehicles")
    .select("id, plate_number, current_odometer, assigned_employee_id")
    .eq("id", vehicleId)
    .eq("organization_id", orgId)
    .eq("is_archived", false)
    .maybeSingle();
  if (!vehicle) return { vehicle: null, occupantName: null, openMarks: [] };

  let occupantName: string | null = null;
  if (vehicle.assigned_employee_id) {
    const { data: occupant } = await supabase
      .from("employees")
      .select("full_name")
      .eq("id", vehicle.assigned_employee_id)
      .maybeSingle();
    occupantName = occupant?.full_name ?? null;
  }

  const [openMarks, prefills, lastOdometer] = await Promise.all([
    getOpenVehicleDamageMarks(orgId, vehicle.id),
    loadOdometerPrefills(session.organization, [{ id: vehicle.id, currentOdometer: vehicle.current_odometer }]),
    lastOdometerPoint(supabase, vehicle.id),
  ]);
  return {
    prefill: prefills[vehicle.id],
    lastOdometer,
    vehicle: {
      id: vehicle.id,
      plate_number: vehicle.plate_number,
      current_odometer: vehicle.current_odometer,
    },
    occupantName,
    openMarks,
  };
}
