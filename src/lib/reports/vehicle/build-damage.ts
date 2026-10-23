// Раздел «ДТП и повреждения» (спек § 6.3, § 7). По каждому осмотру: когда, чья вина,
// метки, ремонт повреждения и SHA-256 актов. Картинки не грузятся здесь — построитель
// только перечисляет, что нужно (ImageRequest), и ставит ключи в секцию.
import { DAMAGE_TYPE_LABEL_KEYS, VIEW_LABEL_KEYS, zoneLabelKey } from "@/lib/fleet/damage-marks";
import type { ImageRef, KeyValue, ReportBlock, ReportSection } from "@/lib/reports/document";
import { FAULT_KEY } from "@/lib/reports/labels";
import { eventInPeriod } from "@/lib/reports/period";
import type { DamageType, VehicleView } from "@/types/vehicle-inspection";
import { emptyBlock, emptyReason, sectionShell, type BuildContext, type ImageRequest } from "./context";
import type { DamageInspectionRow, DamageMarkRow, DamageRepairRow, VehicleDossierData } from "./data";
import type { DossierParams } from "./params";
import { markNumbers } from "./mark-numbers";

export type { ImageRequest } from "./context";

const SEVERITY_KEY: Record<string, string> = {
  light: "rptSeverityLight",
  medium: "rptSeverityMedium",
  severe: "rptSeveritySevere",
};

/** Момент осмотра — когда его завершили; у незавершённого — когда начали. */
export const inspectionMoment = (i: DamageInspectionRow): string => i.submitted_at ?? i.created_at;

/** День осмотра в календаре компании. */
export function inspectionDay(i: DamageInspectionRow, ctx: BuildContext): string | null {
  return ctx.day(inspectionMoment(i));
}

export function inspectionsInPeriod(data: VehicleDossierData, params: DossierParams, ctx: BuildContext): DamageInspectionRow[] {
  return data.inspections
    .filter((i) => i.status !== "draft" && eventInPeriod(inspectionDay(i, ctx), params.period))
    .sort((a, b) => Date.parse(a.submitted_at ?? a.created_at) - Date.parse(b.submitted_at ?? b.created_at));
}

const viewLabel = (ctx: BuildContext, view: string) => {
  const key = VIEW_LABEL_KEYS[view as VehicleView];
  return key ? ctx.tr(key) : view;
};

function zoneText(ctx: BuildContext, m: DamageMarkRow): string {
  const key = m.zone_id ? zoneLabelKey(m.view as VehicleView, m.zone_id) : null;
  if (key) return ctx.tr(key);
  // Легаси-зона или точечная метка — снимок подписи, как её видел автор.
  return m.label || "—";
}

// Деньги (оценка и фактическая стоимость) — только при отмеченном разделе «Ремонты и
// расходы»: иначе цены уехали бы получателю через раздел, который цен не обещает.
function repairKv(ctx: BuildContext, r: DamageRepairRow, hashes: VehicleDossierData["damageHashes"], showMoney: boolean): ReportBlock {
  const rows: KeyValue[] = [{ label: ctx.tr("dmgBodyRepair"), value: ctx.date(r.repaired_at) }];
  if (showMoney) {
    rows.push({ label: ctx.tr("rptColCost"), value: r.actual_cost === null ? ctx.tr("rptNotRecorded") : ctx.money(r.actual_cost) });
  }
  if (r.note) rows.push({ label: ctx.tr("rptColComment"), value: r.note });
  const hash = hashes.filter((h) => h.repair_id === r.id).at(-1);
  if (hash) rows.push({ label: ctx.tr("rptColHash"), value: hash.sha256 });
  return { kind: "kv", rows };
}

export function buildDamage(data: VehicleDossierData, params: DossierParams, ctx: BuildContext): { section: ReportSection; images: ImageRequest[] } {
  const section = sectionShell("damage", ctx);
  const images: ImageRequest[] = [];
  const all = data.inspections.filter((i) => i.status !== "draft");
  const shown = inspectionsInPeriod(data, params, ctx);
  const shownMarkIds = new Set(data.marks.filter((m) => shown.some((i) => i.id === m.inspection_id)).map((m) => m.id));
  // Ремонт в периоде, чей осмотр был раньше, не теряется: печатается после осмотров.
  const orphanRepairs = data.damageRepairs
    .filter((r) => eventInPeriod(ctx.day(r.repaired_at), params.period) && !r.mark_ids.some((id) => shownMarkIds.has(id)))
    .sort((a, b) => a.repaired_at.localeCompare(b.repaired_at));

  const reason = emptyReason(all.length + data.damageRepairs.length, shown.length + orphanRepairs.length);
  if (reason) {
    section.blocks = [emptyBlock(ctx, reason)];
    return { section, images };
  }

  const nr = ctx.tr("rptNotRecorded");
  const showMoney = params.sections.includes("repairs");
  const printedRepairs = new Set<string>();
  // Номер строки = номер метки на эскизе (одно правило — markNumbers).
  const numbers = markNumbers(data.marks);
  const blocks: ReportBlock[] = [];
  for (const insp of shown) {
    const done = data.completions.find((c) => c.inspection_id === insp.id);
    // Снимок передачи из связанной фирмы (237) — не акт: ни вины, ни оценки, ни подписей.
    // В досье он остаётся — его отметки и есть повреждения машины на день передачи.
    const carried = insp.origin === "transfer";
    // У осмотров до 14.09 завершения нет — вина «не установлена», а не «наша».
    const rows: KeyValue[] = carried
      ? [
          { label: ctx.tr("dmgInspectionSession"), value: ctx.date(insp.submitted_at ?? insp.created_at) },
          {
            label: ctx.tr("lnkPastTitle"),
            value: insp.carried_from ? ctx.tr("lnkDmgCarried", { name: insp.carried_from }) : ctx.tr("lnkDmgCarriedUnknown"),
          },
        ]
      : [
          { label: ctx.tr("dmgInspectionSession"), value: ctx.date(insp.submitted_at ?? insp.created_at) },
          { label: ctx.tr("dmgFault"), value: ctx.tr(FAULT_KEY[done?.fault ?? "unknown"]) },
        ];
    if (!carried && done?.culprit_employee_id) rows.push({ label: ctx.tr("dmgStepCulprit"), value: ctx.people.name(done.culprit_employee_id) });
    if (showMoney && !carried) {
      rows.push({ label: ctx.tr("rptEstimate"), value: done?.repair_cost_estimate == null ? nr : ctx.money(done.repair_cost_estimate) });
    }
    if (params.showNames && done) {
      if (done.other_party_name) rows.push({ label: ctx.tr("dmgOtherParty"), value: done.other_party_name });
      if (done.other_party_plate) rows.push({ label: ctx.tr("dmgOtherPlate"), value: done.other_party_plate });
      if (done.other_party_insurer) rows.push({ label: ctx.tr("dmgOtherInsurer"), value: done.other_party_insurer });
    }
    const hash = data.damageHashes.filter((h) => h.inspection_id === insp.id).at(-1);
    if (hash) rows.push({ label: ctx.tr("rptColHash"), value: hash.sha256 });
    blocks.push({ kind: "kv", rows });

    const marks = data.marks.filter((m) => m.inspection_id === insp.id);
    if (marks.length) {
      blocks.push({
        kind: "table",
        columns: ["rptColMarkNo", "rptColView", "rptColZone", "rptColDamageType", "rptColSeverity", "rptColComment"].map((k) => ctx.tr(k)),
        // «Nr.» — вправо и табличными цифрами, как числа в остальных таблицах досье.
        numeric: [true, false, false, false, false, false],
        rows: marks.map((m) => [
          String(numbers.get(m.id) ?? ""),
          viewLabel(ctx, m.view),
          zoneText(ctx, m),
          m.damage_type && DAMAGE_TYPE_LABEL_KEYS[m.damage_type as DamageType] ? ctx.tr(DAMAGE_TYPE_LABEL_KEYS[m.damage_type as DamageType]) : "—",
          m.severity && SEVERITY_KEY[m.severity] ? ctx.tr(SEVERITY_KEY[m.severity]) : "—",
          m.comment ?? "",
        ]),
      });
    }

    if (params.attachments !== "none") {
      const sketches: ImageRef[] = [];
      for (const view of [...new Set(marks.map((m) => m.view))]) {
        const key = `sketch:${insp.id}:${view}`;
        images.push({ kind: "sketch", key, view, markIds: marks.filter((m) => m.view === view).map((m) => m.id), plate: data.vehicle.plate_number });
        sketches.push({ key, caption: viewLabel(ctx, view) });
      }
      if (sketches.length) blocks.push({ kind: "images", images: sketches });
      if (params.attachments === "all") {
        const photos: ImageRef[] = [];
        for (const m of marks) {
          if (!m.photo_url) continue;
          const key = `photo:${m.id}`;
          images.push({ kind: "photo", bucket: "damage-photos", key, path: m.photo_url });
          photos.push({ key, caption: m.label || viewLabel(ctx, m.view) });
        }
        if (photos.length) blocks.push({ kind: "images", title: ctx.tr("dmgPhoto"), images: photos });
      }
      // Подписи — только с галочкой имён, и никогда — удалённого по ст. 17.
      if (params.showNames) {
        const sigs: ImageRef[] = [];
        for (const s of data.damageSignatures) {
          if (s.parent_id !== insp.id || ctx.people.isDeleted(s.signer_employee_id)) continue;
          const key = `sig:${s.id}`;
          images.push({ kind: "signature", bucket: "signatures", key, path: s.signature_path });
          sigs.push(s.signer_employee_id ? { key, caption: ctx.people.name(s.signer_employee_id) } : { key });
        }
        if (sigs.length) blocks.push({ kind: "images", title: ctx.tr("dmgStepSignatures"), images: sigs });
      }
    }

    const markIds = new Set(marks.map((m) => m.id));
    // Один ремонт может закрыть метки нескольких осмотров — печатается один раз, под первым.
    for (const r of data.damageRepairs.filter((x) => x.mark_ids.some((id) => markIds.has(id)))) {
      if (printedRepairs.has(r.id)) continue;
      printedRepairs.add(r.id);
      blocks.push(repairKv(ctx, r, data.damageHashes, showMoney));
    }
  }
  for (const r of orphanRepairs) blocks.push(repairKv(ctx, r, data.damageHashes, showMoney));
  section.blocks = blocks;
  return { section, images };
}
