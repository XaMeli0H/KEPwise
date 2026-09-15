import { redirect, notFound } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { damageAiConfigured } from "@/lib/ai/damage-vision";
import { t, resolveLocale } from "@/lib/i18n/messages";
import { AppIcon } from "@/components/ui/app-icon";
import { pickNoteTranslation, type NoteTranslations } from "@/lib/i18n/note-translations";
import {
  backfillInspectionNoteTranslations,
  backfillRepairNoteTranslation,
} from "@/lib/fleet/note-backfill";
import {
  DamageHub,
  type HubHistoryEntry,
  type HubInspection,
  type HubMark,
  type HubRepair,
} from "@/components/fleet/damage-hub";
import { intlLocale } from "@/lib/i18n/datetime";
import type {
  DamageResolution,
  DamageType,
  MarkKind,
  SignatureRole,
  SketchPoint,
  VehicleView,
} from "@/types/vehicle-inspection";

export default async function VehicleDamagePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ add?: string }>;
}) {
  const { id } = await params;
  const { add } = await searchParams;
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!canEditModule(session, "inspection") && !canEditModule(session, "fleet")) {
    redirect(homePath(session));
  }
  const orgId = session.organization.id;
  const supabase = await createClient();

  const { data: vehicle } = await supabase
    .from("vehicles")
    .select("id, fleet_number, plate_number, make, model, assigned_employee_id")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!vehicle) notFound();

  const locale = resolveLocale(session.profile?.locale);
  const dateStr = (iso: string) =>
    new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "short", timeStyle: "short" }).format(new Date(iso));

  interface InspRow {
    id: string;
    submitted_at: string | null;
    created_at: string;
    culprit_note: string | null;
    culprit_note_i18n: NoteTranslations | null;
    repair_cost_estimate: number | string | null;
    estimate_note: string | null;
    estimate_note_i18n: NoteTranslations | null;
    culprit: { full_name: string } | null;
    marks: {
      id: string;
      view: string;
      zone_id: string;
      label: string;
      damage_type: string | null;
      mark_kind: string;
      points: SketchPoint[] | null;
      photo_url: string | null;
    }[];
    signatures: { role: string; signer_name: string; signer_employee_id: string | null; signature_path: string }[];
    // Дозаполнение «лёгкого» осмотра из мастера замены авто (см. 077) — не
    // более одной записи на осмотр (unique constraint инспекции → объект, не массив).
    completion: {
      culprit_note: string | null;
      culprit_note_i18n: NoteTranslations | null;
      repair_cost_estimate: number | string | null;
      estimate_note: string | null;
      estimate_note_i18n: NoteTranslations | null;
      fault: string | null;
      other_party_name: string | null;
      other_party_plate: string | null;
      other_party_insurer: string | null;
      culprit: { full_name: string } | null;
    } | null;
  }

  const [{ data: inspectionsRaw }, { data: drivers }] = await Promise.all([
    supabase
      .from("vehicle_damage_inspections")
      .select(
        "id, submitted_at, created_at, culprit_note, culprit_note_i18n, repair_cost_estimate, estimate_note, estimate_note_i18n, " +
          "culprit:employees(full_name), " +
          "marks:vehicle_damage_marks(id, view, zone_id, label, damage_type, mark_kind, points, photo_url), " +
          "signatures:vehicle_damage_signatures(role, signer_name, signer_employee_id, signature_path), " +
          "completion:vehicle_damage_inspection_completions(culprit_note, culprit_note_i18n, repair_cost_estimate, estimate_note, estimate_note_i18n, fault, other_party_name, other_party_plate, other_party_insurer, culprit:employees(full_name))",
      )
      .eq("vehicle_id", id)
      .eq("organization_id", orgId)
      .eq("status", "submitted")
      .order("submitted_at", { ascending: false }),
    supabase
      .from("employees")
      .select("id, full_name")
      .eq("organization_id", orgId)
      // Любой сотрудник, не только водитель: машину и карту получает и управляющий (14.09).
      .is("archived_at", null)
      .order("full_name"),
  ]);

  const inspections = (inspectionsRaw ?? []) as unknown as InspRow[];

  const { data: repairsRaw } = await supabase
    .from("vehicle_damage_repairs")
    .select("id, created_at, note, note_i18n, actual_cost, items:vehicle_damage_repair_items(mark_id, resolution)")
    .eq("vehicle_id", id)
    .eq("organization_id", orgId)
    .order("created_at", { ascending: false });

  const repairs = (repairsRaw ?? []) as unknown as {
    id: string;
    created_at: string;
    note: string | null;
    note_i18n: NoteTranslations | null;
    actual_cost: number | string | null;
    items: { mark_id: string; resolution: string }[];
  }[];

  const toHubMark = (m: {
    id: string;
    view: string;
    zone_id: string;
    label: string;
    damage_type: string | null;
    mark_kind: string;
    points: SketchPoint[] | null;
  }): HubMark => ({
    id: m.id,
    view: m.view as VehicleView,
    zoneId: m.zone_id,
    label: m.label,
    damageType: (m.damage_type as DamageType | null) ?? null,
    markKind: m.mark_kind as MarkKind,
    points: m.points,
  });

  const marksById = new Map<string, HubMark>();
  const hubInspections: HubInspection[] = [];
  for (const insp of inspections) {
    const marks = await Promise.all(
      (insp.marks ?? []).map(async (m) => {
        const mark = toHubMark(m);
        if (m.photo_url) {
          const { data: signed } = await supabase.storage
            .from("damage-photos")
            .createSignedUrl(m.photo_url, 60 * 60);
          mark.photoUrl = signed?.signedUrl ?? null;
        }
        return mark;
      }),
    );
    marks.forEach((m) => marksById.set(m.id, m));
    // Старые сессии без кэша перевода — дозаполняем лениво (только пустой кэш).
    const noteI18n = await backfillInspectionNoteTranslations(supabase, insp);
    const signatures = await Promise.all(
      (insp.signatures ?? []).map(async (s) => {
        const { data: signedUrl } = await supabase.storage
          .from("signatures")
          .createSignedUrl(s.signature_path, 60 * 60);
        return {
          role: s.role as SignatureRole,
          name: s.signer_name,
          employeeId: s.signer_employee_id,
          url: signedUrl?.signedUrl ?? null,
        };
      }),
    );
    // «Лёгкий» осмотр из мастера замены авто дозаполняется отдельной append-only
    // записью (077) — сама submitted-строка не редактируется. Раз дозаполнена,
    // на неё же переносится подпись «проверяющего» в vehicle_damage_signatures.
    const completion = insp.completion ?? null;
    const needsCompletion = !signatures.some((s) => s.role === "inspector");
    hubInspections.push({
      id: insp.id,
      dateStr: dateStr(insp.submitted_at ?? insp.created_at),
      culpritName: insp.culprit?.full_name ?? completion?.culprit?.full_name ?? null,
      // Вина живёт на дозаполнении (144). Осмотры до 14.09 — «не установлена»,
      // и это честно: про них мы действительно не знаем.
      fault: (completion?.fault as "ours" | "third_party" | "unknown" | undefined) ?? "unknown",
      otherParty: completion?.other_party_name || completion?.other_party_plate || completion?.other_party_insurer
        ? {
            name: completion?.other_party_name ?? "",
            plate: completion?.other_party_plate ?? "",
            insurer: completion?.other_party_insurer ?? "",
          }
        : null,
      culpritNote: insp.culprit_note ?? completion?.culprit_note ?? null,
      culpritNoteTr: insp.culprit_note
        ? pickNoteTranslation(noteI18n.culprit, locale, insp.culprit_note)
        : completion?.culprit_note
          ? pickNoteTranslation(completion.culprit_note_i18n, locale, completion.culprit_note)
          : null,
      estimate:
        insp.repair_cost_estimate != null
          ? Number(insp.repair_cost_estimate)
          : completion?.repair_cost_estimate != null
            ? Number(completion.repair_cost_estimate)
            : null,
      estimateNote: insp.estimate_note ?? completion?.estimate_note ?? null,
      estimateNoteTr: insp.estimate_note
        ? pickNoteTranslation(noteI18n.estimate, locale, insp.estimate_note)
        : completion?.estimate_note
          ? pickNoteTranslation(completion.estimate_note_i18n, locale, completion.estimate_note)
          : null,
      marks,
      signatures,
      needsCompletion,
    });
  }

  const closedMarkIds = new Set<string>();
  const hubRepairs: HubRepair[] = await Promise.all(
    repairs.map(async (r) => {
      const items = (r.items ?? [])
        .map((it) => {
          closedMarkIds.add(it.mark_id);
          const mark = marksById.get(it.mark_id);
          return mark ? { mark, resolution: it.resolution as DamageResolution } : null;
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);
      const noteI18n = await backfillRepairNoteTranslation(supabase, r);
      return {
        id: r.id,
        dateStr: dateStr(r.created_at),
        note: r.note,
        noteTr: pickNoteTranslation(noteI18n, locale, r.note),
        actualCost: r.actual_cost != null ? Number(r.actual_cost) : null,
        items,
      };
    }),
  );

  const openMarks = hubInspections
    .flatMap((i) => i.marks)
    .filter((m) => !closedMarkIds.has(m.id));

  const history: HubHistoryEntry[] = [
    ...hubInspections.map((i, idx) => ({
      kind: "inspection" as const,
      date: inspections[idx]?.submitted_at ?? "",
      inspection: i,
    })),
    ...hubRepairs.map((r, idx) => ({
      kind: "repair" as const,
      date: repairs[idx]?.created_at ?? "",
      repair: r,
    })),
  ].sort((a, b) => b.date.localeCompare(a.date));

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">
        <AppIcon name="wrench" className="inline size-5 -translate-y-px" /> {t(locale, "damageInspection")} — {vehicle.fleet_number} · {vehicle.plate_number}
      </h1>
      <DamageHub
        vehicleId={id}
        orgId={orgId}
        openMarks={openMarks}
        history={history}
        drivers={drivers ?? []}
        currentDriverId={vehicle.assigned_employee_id}
        inspectorName={session.profile?.full_name ?? "—"}
        aiEnabled={await damageAiConfigured(orgId)}
        initialScreen={add === "1" ? "inspect" : "hub"}
      />
    </div>
  );
}
