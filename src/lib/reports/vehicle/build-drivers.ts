// Раздел «Водители и передачи» (спек § 6.3). Главный источник — закрепления, акты
// передач дополняют. Имена — только через ctx.people: правило имён и ст. 17 там.
import type { ImageRef, ReportBlock, ReportSection } from "@/lib/reports/document";
import { HANDOVER_REASON_KEY } from "@/lib/reports/labels";
import { eventInPeriod, stateIntersects } from "@/lib/reports/period";
import { actKmCell, emptyBlock, emptyReason, numCell, sectionShell, type BuildContext, type ImageRequest } from "./context";
import type { AssignmentRow, SignatureRow, VehicleDossierData } from "./data";
import type { DossierParams } from "./params";

/**
 * Подпись под подписью в акте передачи: водитель — именем, представитель фирмы —
 * ролью («Übergeber») и именем, если он есть в списке сотрудников. Без роли
 * подпись фирмы печаталась голой картинкой, и в досье было не понять, чья она.
 */
export function handoverSignerLabel(ctx: BuildContext, sg: Pick<SignatureRow, "role" | "signer_employee_id">): string | null {
  const name = sg.signer_employee_id ? ctx.people.name(sg.signer_employee_id) : null;
  if (sg.role === "company") return name ? `${ctx.tr("handoverRoleCompany")}: ${name}` : ctx.tr("handoverRoleCompany");
  return name;
}

/**
 * Текущий водитель машины без открытого закрепления (старые данные до § 6.5):
 * печатается «закреплён, начало не записано». Только если период доходит до сегодня.
 */
export function currentDriverWithoutAssignment(data: VehicleDossierData, params: DossierParams, ctx: BuildContext): string | null {
  const id = data.vehicle.assigned_employee_id;
  if (!id) return null;
  if (params.period.to !== null && params.period.to < ctx.today) return null;
  const open = data.assignments.some((a) => a.employee_id === id && a.released_at === null);
  return open ? null : id;
}

export function assignmentsInPeriod(data: VehicleDossierData, params: DossierParams, ctx: BuildContext): AssignmentRow[] {
  return data.assignments
    // Начало не записано — неизвестно, а не «с даты записи»: assigned_at у такой строки —
    // момент заплаты истории, и закрепление иначе выпало бы из периода до неё.
    // Конец не записан (end_known = false, чистка 150) — всё равно жёсткая верхняя
    // граница: чистка закрывает строку, только если водитель на момент миграции уже не
    // за машиной. Точный день неизвестен, поэтому меняется лишь подпись, не период.
    .filter((a) => stateIntersects(a.start_known ? ctx.day(a.assigned_at) : null, ctx.day(a.released_at), params.period))
    .sort((a, b) => Date.parse(a.assigned_at) - Date.parse(b.assigned_at));
}

export function handoversInPeriod(data: VehicleDossierData, params: DossierParams, ctx: BuildContext) {
  return data.handovers
    .filter((h) => h.submitted_at !== null && eventInPeriod(ctx.day(h.submitted_at), params.period))
    .sort((a, b) => Date.parse(a.submitted_at!) - Date.parse(b.submitted_at!));
}

const bounds = (a: AssignmentRow) => [Date.parse(a.assigned_at), a.released_at ? Date.parse(a.released_at) : Infinity] as const;

export function buildDrivers(data: VehicleDossierData, params: DossierParams, ctx: BuildContext): { section: ReportSection; images: ImageRequest[] } {
  const section = sectionShell("drivers", ctx);
  const images: ImageRequest[] = [];
  const rows = assignmentsInPeriod(data, params, ctx);
  const virtualId = currentDriverWithoutAssignment(data, params, ctx);

  // Пересечение — строго: снятие и новое закрепление в ту же минуту — смена, а не наложение.
  const overlaps = rows.map((a, i) => {
    const [as, ae] = bounds(a);
    return rows.some((b, j) => {
      if (i === j) return false;
      const [bs, be] = bounds(b);
      return as < be && bs < ae;
    });
  });
  const assignmentRows: string[][] = rows.map((a, i) => [
    ctx.people.name(a.employee_id),
    a.start_known ? ctx.date(a.assigned_at) : ctx.tr("rptStartNotRecorded"),
    a.released_at ? (a.end_known ? ctx.date(a.released_at) : ctx.tr("rptEndNotRecorded")) : ctx.tr("ongoing"),
    overlaps[i] ? ctx.tr("rptOverlap") : "",
  ]);
  if (virtualId) assignmentRows.push([ctx.people.name(virtualId), ctx.tr("rptStartNotRecorded"), ctx.tr("ongoing"), ""]);
  const assignReason = emptyReason(data.assignments.length + (virtualId ? 1 : 0), assignmentRows.length);

  const submitted = data.handovers.filter((h) => h.submitted_at !== null);
  const handovers = handoversInPeriod(data, params, ctx);
  const handoverReason = emptyReason(submitted.length, handovers.length);

  // Ни закреплений, ни передач за всё время — один честный текст на весь раздел.
  if (assignReason === "not_recorded" && handoverReason === "not_recorded") {
    section.blocks = [emptyBlock(ctx, "not_recorded")];
    return { section, images };
  }

  const blocks: ReportBlock[] = [];
  blocks.push(
    assignReason
      ? emptyBlock(ctx, assignReason, ctx.tr("rptPartAssignments"))
      : { kind: "table", title: ctx.tr("rptTableAssignments"), columns: ["rptColDriver", "rptColFrom", "rptColTo", "rptColNote"].map((k) => ctx.tr(k)), rows: assignmentRows },
  );
  if (handoverReason) {
    blocks.push(emptyBlock(ctx, handoverReason, ctx.tr("rptPartHandovers")));
  } else {
    const hash = new Map(data.handoverHashes.map((h) => [h.handover_id, h.report_html_sha256]));
    blocks.push({
      kind: "table",
      title: ctx.tr("rptTableHandovers"),
      columns: ["rptColDate", "rptColFrom", "rptColTo", "rptColOdometer", "rptColReason", "rptColFuel", "rptColHash"].map((k) => ctx.tr(k)),
      numeric: [false, false, false, true, false, true, false],
      rows: handovers.map((h) => {
        const reason = ctx.tr(HANDOVER_REASON_KEY[h.reason] ?? "replaceReasonOther");
        return [
          ctx.date(h.submitted_at),
          ctx.people.name(h.from_employee_id),
          ctx.people.name(h.to_employee_id),
          actKmCell(ctx, h.odometer_km, h.odometer_fix),
          h.reason_note ? `${reason} — ${h.reason_note}` : reason,
          numCell(h.fuel_percent, h.fuel_percent === null ? "—" : `${ctx.number(h.fuel_percent)} %`, "percent"),
          hash.get(h.id) ?? "—",
        ];
      }),
    });
    // Вложения актов — после таблицы, подпись картинки = дата акта (строка таблицы).
    // Фото — только на уровне «Схемы и фото»; подписи — с галочкой имён, при любом
    // уровне кроме «без», и никогда — удалённого по ст. 17 (как у осмотров).
    if (params.attachments !== "none") {
      const photos: ImageRef[] = [];
      const sigs: ImageRef[] = [];
      for (const h of handovers) {
        const when = ctx.date(h.submitted_at);
        if (params.attachments === "all") {
          for (const ph of data.handoverPhotos.filter((x) => x.handover_id === h.id)) {
            const key = `hphoto:${ph.id}`;
            images.push({ kind: "photo", bucket: "damage-photos", key, path: ph.photo_path });
            photos.push({ key, caption: ph.note ? `${when} — ${ph.note}` : when });
          }
        }
        if (params.showNames) {
          for (const sg of data.handoverSignatures.filter((x) => x.parent_id === h.id)) {
            if (ctx.people.isDeleted(sg.signer_employee_id)) continue;
            const key = `hsig:${sg.id}`;
            images.push({ kind: "signature", bucket: "signatures", key, path: sg.signature_path });
            const who = handoverSignerLabel(ctx, sg);
            sigs.push({ key, caption: who ? `${when} — ${who}` : when });
          }
        }
      }
      if (photos.length) blocks.push({ kind: "images", title: ctx.tr("dmgPhoto"), images: photos });
      if (sigs.length) blocks.push({ kind: "images", title: ctx.tr("dmgStepSignatures"), images: sigs });
    }
  }
  section.blocks = blocks;
  return { section, images };
}
