// Досье машины целиком (спек § 5.2, § 6.2): сводка всегда, разделы — отмеченные, в
// порядке реестра VEHICLE_SECTIONS. Картинки собираются со всех разделов, включая
// хронологию, и отдаются одним списком без повторов ключей.
import type { ReportDocument, ReportSection } from "@/lib/reports/document";
import { VEHICLE_SECTIONS, type DossierParams, type VehicleSectionId } from "./params";
import type { VehicleDossierData } from "./data";
import type { BuildContext, ImageRequest } from "./context";
import { buildSummary } from "./build-summary";
import { buildDrivers } from "./build-drivers";
import { buildDamage } from "./build-damage";
import { buildOdometer } from "./build-odometer";
import { buildRepairs } from "./build-repairs";
import { buildServicePlan } from "./build-service-plan";
import { buildFuel } from "./build-fuel";
import { buildDocuments } from "./build-documents";
import { buildInsurance } from "./build-insurance";
import { buildChecks } from "./build-checks";
import { buildStatuses } from "./build-statuses";
import { buildDfz } from "./build-dfz";
import { buildTimeline } from "./build-timeline";
import { buildAccidents, buildFines } from "./build-incidents";

export function buildVehicleDossier(data: VehicleDossierData, params: DossierParams, ctx: BuildContext): { document: ReportDocument; images: ImageRequest[] } {
  const images: ImageRequest[] = [];
  const withImages = (r: { section: ReportSection; images: ImageRequest[] }) => {
    images.push(...r.images);
    return r.section;
  };
  const bySection: Record<VehicleSectionId, () => ReportSection> = {
    timeline: () => buildTimeline(data, params, ctx),
    drivers: () => withImages(buildDrivers(data, params, ctx)),
    damage: () => withImages(buildDamage(data, params, ctx)),
    accidents: () => buildAccidents(data, params, ctx),
    fines: () => buildFines(data, params, ctx),
    odometer: () => buildOdometer(data, params, ctx),
    repairs: () => buildRepairs(data, params, ctx),
    service_plan: () => buildServicePlan(data, params, ctx),
    fuel: () => buildFuel(data, params, ctx),
    documents: () => buildDocuments(data, params, ctx),
    insurance: () => buildInsurance(data, params, ctx),
    inspections: () => buildChecks(data, params, ctx),
    statuses: () => buildStatuses(data, params, ctx),
    dfz: () => buildDfz(data, params, ctx),
  };
  // Сводка печатается первой — и строится первой: «Водитель N» нумеруется по первому
  // появлению в документе, а createPeople выдаёт номер при первом вызове name().
  const summary = buildSummary(data, params, ctx);
  // Разделы строятся строго в порядке документа (map по реестру) по той же причине.
  const sections = VEHICLE_SECTIONS.filter((s) => params.sections.includes(s.id)).map((s) => ({
    ...bySection[s.id](),
    id: s.id,
    title: ctx.tr(s.titleKey),
    internal: s.internal,
    personal: s.personal,
  }));
  // Хронология только ставит ключи — запрос на загрузку собирается по данным здесь.
  for (const sec of sections) {
    for (const b of sec.blocks) {
      if (b.kind !== "timeline") continue;
      for (const it of b.items) {
        for (const ref of [...(it.images ?? []), ...(it.signature ? [it.signature] : [])]) {
          const req = requestFor(ref.key, data);
          if (req) images.push(req);
        }
      }
    }
  }

  const v = data.vehicle;
  // Машину называет госномер (23.10): внутренний номер парка в досье не печатаем.
  const subject = [v.make, v.model, v.plate_number].filter(Boolean).join(" · ");
  // Шапка страниц разделов: только госномер, без марки и модели.
  const subjectShort = v.plate_number || subject;
  const firstDate = [v.created_at, ...data.assignments.map((a) => a.assigned_at)].sort((a, b) => Date.parse(a) - Date.parse(b))[0];
  const p = params.period;
  const document: ReportDocument = {
    locale: params.locale,
    title: ctx.tr("rptVehicleDossier"),
    subject,
    subjectShort,
    period: p.from || p.to
      ? `${ctx.date(p.from ?? firstDate)} – ${ctx.date(p.to ?? ctx.today)}`
      : ctx.tr("rptWholeHistory", { from: ctx.date(firstDate), to: ctx.date(ctx.today) }),
    generatedAt: ctx.tr("rptGeneratedAt", { date: ctx.date(ctx.today) }),
    company: data.company.name,
    summary,
    summaryTitle: ctx.tr("rptSummary"),
    factsTitle: ctx.tr("rptFactsTitle"),
    contentsTitle: ctx.tr("rptContents"),
    internalMark: ctx.tr("rptInternalMark"),
    internalShort: ctx.tr("rptInternalShort"),
    timelineColumns: [ctx.tr("rptColDate"), ctx.tr("rptColType"), ctx.tr("rptColText")],
    photoUnavailable: ctx.tr("rptPhotoUnavailable"),
    pageLabel: ctx.tr("rptPageOf"),
    sections,
  };
  return { document, images: dedupe(images) };
}

/** Ключ картинки → что загрузить. Ключи ставят построители разделов (drivers, damage, timeline). */
export function requestFor(key: string, data: VehicleDossierData): ImageRequest | null {
  const [kind, id, view] = key.split(":");
  switch (kind) {
    case "photo": {
      const m = data.marks.find((x) => x.id === id);
      return m?.photo_url ? { kind: "photo", bucket: "damage-photos", key, path: m.photo_url } : null;
    }
    case "hphoto": {
      const ph = data.handoverPhotos.find((x) => x.id === id);
      return ph ? { kind: "photo", bucket: "damage-photos", key, path: ph.photo_path } : null;
    }
    case "hsig": {
      const s = data.handoverSignatures.find((x) => x.id === id);
      return s ? { kind: "signature", bucket: "signatures", key, path: s.signature_path } : null;
    }
    case "sig": {
      const s = data.damageSignatures.find((x) => x.id === id);
      return s ? { kind: "signature", bucket: "signatures", key, path: s.signature_path } : null;
    }
    case "sketch": {
      const markIds = data.marks.filter((m) => m.inspection_id === id && m.view === view).map((m) => m.id);
      return markIds.length ? { kind: "sketch", key, view, markIds, plate: data.vehicle.plate_number } : null;
    }
    default:
      return null;
  }
}

function dedupe(list: ImageRequest[]): ImageRequest[] {
  const seen = new Set<string>();
  return list.filter((r) => (seen.has(r.key) ? false : (seen.add(r.key), true)));
}
