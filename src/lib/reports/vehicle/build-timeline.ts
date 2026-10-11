// Раздел «Хронология» (спек § 6.3): все события машины одной лентой по возрастанию.
// Внутренние события (ремонты, топливо) — только при отмеченном разделе; деньги не
// печатаются никогда. Имена — только через ctx.people. Без дублей: показание пробега
// от передачи уже есть в самой передаче, телематика — последняя за месяц.
import { eventInPeriod } from "@/lib/reports/period";
import type { ImageRef, ReportSection, TimelineItem } from "@/lib/reports/document";
import { FAULT_KEY, HANDOVER_REASON_KEY, insuranceKindKey } from "@/lib/reports/labels";
import { sourceLabelKey } from "@/lib/fuel-audit/odometer-journal";
import { actKmLine, emptyBlock, emptyReason, kmText, sectionShell, type BuildContext } from "./context";
import { conditionText } from "./build-checks";
import { inspectionMoment } from "./build-damage";
import { docTypeText } from "./build-documents";
import { handoverSignerLabel } from "./build-drivers";
import { productLabelKey } from "@/lib/fuel-audit/labels";
import { mainProductOf } from "@/lib/fuel-audit/monthly-fuel";
import { fuelAmount } from "./build-fuel";
import { fleetPolicyCoversDay, isVehiclePolicy, locationSpans } from "./build-insurance";
import { repairStatusText } from "./build-repairs";
import { statusLines } from "./build-statuses";
import type { OdometerRow, VehicleDossierData } from "./data";
import type { DossierParams } from "./params";

// Текст события строится лениво: имена («Водитель N») выдаются только событиям,
// прошедшим фильтр периода и сортировку, — иначе июньское досье начиналось бы с
// «Водителя 4», а пропуски в номерах выдавали бы скрытых водителей.
type Built = Omit<TimelineItem, "date" | "tone"> & { tone?: TimelineItem["tone"] };
type Event = { day: string | null; at: string; build: () => Built };

export function buildTimeline(data: VehicleDossierData, params: DossierParams, ctx: BuildContext): ReportSection {
  const section = sectionShell("timeline", ctx);
  const events: Event[] = [];
  const add = (at: string, build: () => Built) => events.push({ day: ctx.day(at), at, build });
  const join = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" · ");

  // Передача и смена закрепления в ту же минуту — одно событие: печатается передача.
  const minute = (iso: string) => Math.floor(Date.parse(iso) / 60_000);
  const submitted = data.handovers.filter((h) => h.submitted_at !== null);
  const coveredByHandover = (employeeId: string, at: string) =>
    submitted.some((h) => minute(h.submitted_at!) === minute(at) && (h.from_employee_id === employeeId || h.to_employee_id === employeeId));

  // Закрепления: начало или конец без записи — не событие (дата неизвестна).
  for (const a of data.assignments) {
    if (a.start_known && !coveredByHandover(a.employee_id, a.assigned_at)) {
      add(a.assigned_at, () => ({ kindLabel: ctx.tr("rptEvAssigned"), text: ctx.people.name(a.employee_id) }));
    }
    if (a.released_at && a.end_known && !coveredByHandover(a.employee_id, a.released_at)) {
      add(a.released_at, () => ({ kindLabel: ctx.tr("rptEvReleased"), text: ctx.people.name(a.employee_id) }));
    }
  }

  // Передачи: с хешем акта; подпись — с галочкой имён и вложениями, не удалённого.
  const hashes = new Map(data.handoverHashes.map((h) => [h.handover_id, h.report_html_sha256]));
  for (const h of submitted) {
    add(h.submitted_at!, () => {
      const who = (id: string | null) => (id ? ctx.people.name(id) : ctx.tr("replaceReturnToBase"));
      const item: Built = {
        kindLabel: ctx.tr("handoverHistoryEntry"),
        text: join(`${who(h.from_employee_id)} → ${who(h.to_employee_id)}`, actKmLine(ctx, h.odometer_km, h.odometer_fix), ctx.tr(HANDOVER_REASON_KEY[h.reason] ?? "replaceReasonOther")),
      };
      const hash = hashes.get(h.id);
      if (hash) item.hash = hash;
      if (params.showNames && params.attachments !== "none") {
        // В хронологии место под одну подпись — водителя: событие про него. Подпись
        // фирмы идёт, только если водитель не расписался, и тогда с ролью, а не
        // голой картинкой (все подписи акта — в разделе «Водители и передачи»).
        const sigs = data.handoverSignatures.filter((x) => x.parent_id === h.id && !ctx.people.isDeleted(x.signer_employee_id));
        const sig = sigs.find((x) => x.role !== "company") ?? sigs[0];
        if (sig) {
          const caption = handoverSignerLabel(ctx, sig);
          item.signature = caption ? { key: `hsig:${sig.id}`, caption } : { key: `hsig:${sig.id}` };
        }
      }
      return item;
    });
  }

  // Осмотры повреждений: картинки по уровню вложений — те же ключи, что в разделе.
  for (const insp of data.inspections) {
    if (insp.status === "draft") continue;
    const marks = data.marks.filter((m) => m.inspection_id === insp.id);
    const fault = data.completions.find((c) => c.inspection_id === insp.id)?.fault ?? "unknown";
    const images: ImageRef[] = [];
    if (params.attachments !== "none") {
      for (const view of [...new Set(marks.map((m) => m.view))]) images.push({ key: `sketch:${insp.id}:${view}` });
      if (params.attachments === "all") for (const m of marks) if (m.photo_url) images.push({ key: `photo:${m.id}` });
    }
    const hash = data.damageHashes.filter((x) => x.inspection_id === insp.id).at(-1);
    // Одна метка на день, сортировку и печать — та же, что у inspectionDay раздела повреждений.
    // Снимок передачи из связанной фирмы (237) — не осмотр: ни вины, ни красного,
    // подписан фирмой, откуда приехали отметки.
    const carried = insp.origin === "transfer";
    add(inspectionMoment(insp), () => {
      const item: Built = carried
        ? {
            kindLabel: insp.carried_from
              ? ctx.tr("lnkDmgCarried", { name: insp.carried_from })
              : ctx.tr("lnkDmgCarriedUnknown"),
            tone: "default",
            text: ctx.tr("historyDamageCount", { count: marks.length }),
          }
        : {
            kindLabel: ctx.tr("damageInspection"),
            tone: "alert",
            text: join(ctx.tr(FAULT_KEY[fault]), ctx.tr("historyDamageCount", { count: marks.length })),
          };
      if (images.length) item.images = images;
      if (hash) item.hash = hash.sha256;
      return item;
    });
  }

  // Ремонт повреждения — часть раздела повреждений, не внутренний; суммы нет.
  for (const r of data.damageRepairs) {
    const hash = data.damageHashes.filter((x) => x.repair_id === r.id).at(-1);
    add(r.repaired_at, () => (hash ? { kindLabel: ctx.tr("dmgBodyRepair"), tone: "repair", text: r.note ?? "", hash: hash.sha256 } : { kindLabel: ctx.tr("dmgBodyRepair"), tone: "repair", text: r.note ?? "" }));
  }

  if (params.sections.includes("repairs")) {
    for (const r of data.repairs) {
      add(r.occurred_on, () => ({ kindLabel: ctx.tr("maintenance"), tone: "repair", text: join(r.description, r.kind === "recorded" ? ctx.tr("repairKindRecorded") : null, r.odometer ? kmText(ctx, r.odometer) : null, repairStatusText(ctx, r.status)) }));
    }
  }

  // Пробег: ручные — все; от передачи — уже в передаче; телематика — последняя за месяц.
  const lastTelematics = new Map<string, OdometerRow>();
  for (const r of [...data.odometer].sort((a, b) => Date.parse(a.recorded_at) - Date.parse(b.recorded_at))) {
    if (r.source === "telematics") lastTelematics.set((ctx.day(r.recorded_at) ?? "").slice(0, 7), r);
  }
  const keepTelematics = new Set(lastTelematics.values());
  for (const r of data.odometer) {
    if (r.source === "handover" || (r.source === "telematics" && !keepTelematics.has(r))) continue;
    // Источник — через общую `sourceLabelKey`, а не через свою карту: см. build-odometer.
    add(r.recorded_at, () => ({ kindLabel: ctx.tr("odometer"), text: join(kmText(ctx, r.odometer), ctx.tr(sourceLabelKey(r.source))) }));
  }

  if (params.sections.includes("fuel")) {
    const unit = ctx.tr(data.vehicle.fuel_type === "electric" ? "fuelKwh" : "fuelLitersUnit");
    const mainProduct = mainProductOf(data.vehicle.fuel_type);
    for (const f of data.fuel) {
      const other = f.product !== mainProduct ? `${ctx.tr(productLabelKey(f.product))} ` : "";
      add(f.period_month, () => ({ kindLabel: ctx.tr("rptEvFuelMonth"), text: join(`${ctx.month(f.period_month)}: ${other}${fuelAmount(ctx, f.liters)} ${other ? ctx.tr("fuelLitersUnit") : unit}`, f.odometer ? kmText(ctx, f.odometer) : null) }));
    }
  }

  // Истечение в будущем — ещё не событие.
  for (const d of data.documents) {
    const text = join(docTypeText(ctx, d.doc_type), d.number);
    if (d.issued_on) add(d.issued_on, () => ({ kindLabel: ctx.tr("rptEvDocIssued"), text }));
    if (d.expires_on && d.expires_on <= ctx.today) add(d.expires_on, () => ({ kindLabel: ctx.tr("rptEvDocExpired"), text }));
  }

  // Полисы: машины — все; парка — только дни, когда машина была в его локации.
  const spans = locationSpans(data, ctx);
  for (const p of data.policies) {
    const own = isVehiclePolicy(p, data.vehicle.id);
    if (!own && p.scope !== "fleet") continue;
    const covers = (day: string) => own || fleetPolicyCoversDay(p, spans, day);
    const text = join(ctx.tr(insuranceKindKey(p.kind)), p.insurer, own ? null : ctx.tr("rptFleetPolicy"));
    if (p.starts_on && covers(p.starts_on)) add(p.starts_on, () => ({ kindLabel: ctx.tr("rptEvPolicyStarted"), text }));
    if (p.expires_on && p.expires_on <= ctx.today && covers(p.expires_on)) add(p.expires_on, () => ({ kindLabel: ctx.tr("rptEvPolicyExpired"), text }));
  }

  for (const c of data.checks) {
    add(c.inspected_on, () => ({ kindLabel: ctx.tr("walkaround"), text: join(c.odometer ? kmText(ctx, c.odometer) : null, c.condition === null ? null : conditionText(c.condition), c.notes) }));
  }

  for (const l of statusLines(data, ctx)) add(l.at, () => ({ kindLabel: l.kind, text: l.text }));

  const shown = events
    .filter((e) => eventInPeriod(e.day, params.period))
    // День компании первым: дата без времени и метка времени одного дня стоят рядом.
    .sort((a, b) => (a.day ?? "").localeCompare(b.day ?? "") || Date.parse(a.at) - Date.parse(b.at));
  const reason = emptyReason(events.length, shown.length);
  if (reason) {
    section.blocks = [emptyBlock(ctx, reason)];
    return section;
  }
  section.blocks = [{
    kind: "timeline",
    // Имена выдаются здесь — по порядку печати.
    items: shown.map((e) => {
      const item = e.build();
      return { ...item, tone: item.tone ?? "default", date: ctx.date(e.at) };
    }),
  }];
  return section;
}
