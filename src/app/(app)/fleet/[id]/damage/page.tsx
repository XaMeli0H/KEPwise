import { authorNames } from "@/lib/auth/authors";
import { redirect, notFound } from "next/navigation";
import { damageDateStr } from "@/lib/fleet/damage-date";
import { homePath } from "@/lib/auth/home";
import { getSessionContext, canEditModule, canWrite, hasModuleAccess, hasModuleEditRight } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { signCompanyFiles } from "@/lib/storage/moved-files-server";
import { createAdminClient } from "@/lib/supabase/admin";
import { damageAiConfigured } from "@/lib/ai/damage-vision";
import { t, resolveLocale } from "@/lib/i18n/messages";
import { interpolate } from "@/lib/i18n/interpolate";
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
import { formatDate } from "@/lib/i18n/datetime";
import { incidentsOpenMarkIds } from "@/lib/incidents/lookup-server";
import { carriedFromName, damageNeedsCompletion } from "@/lib/fleet/damage-origin";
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
  searchParams: Promise<{ add?: string; accident?: string; repair?: string }>;
}) {
  const { id } = await params;
  const { add, accident, repair } = await searchParams;
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const orgId = session.organization.id;
  // Право на сам экран. Обычное — осмотры или автопарк.
  // Держать в согласии с canRecordVehicleDamage (кнопка в карточке машины);
  // литералами, а не вызовом — по ним qa:map видит модули экрана.
  const canFleet = canEditModule(session, "inspection") || canEditModule(session, "fleet");
  // Просмотр (решение владельца 28.09): акты и их PDF видят все с просмотром
  // автопарка или осмотров; заводят и подписывают — только с правом изменять.
  // Литералами, как и строка выше: по ним qa:map видит модули экрана.
  const canView = hasModuleAccess(session, "inspection") || hasModuleAccess(session, "fleet");
  // Право связать акт с ДТП — отдельное и живёт у другого модуля: служебную
  // связь ставит только `incidents: edit` (см. submitVehicleInspection).
  const canIncidents = canEditModule(session, "incidents");
  // Второй вход — из карточки ДТП. Шаг «Повреждения» обязателен (решение
  // владельца 20.09) и делается ВНУТРИ оформления ДТП, а у того, кто оформляет
  // ДТП на дороге, права на автопарк может не быть вовсе. Без этой ветки он не
  // мог бы закрыть собственный обязательный шаг честно. `?repair=` сюда НЕ
  // входит: ремонт — дело мастерской.
  if (!canFleet && !canView && !(accident && canIncidents)) {
    redirect(homePath(session));
  }

  const locale = resolveLocale(session.profile?.locale);
  // Пояс фирмы, не сервера (M7, 27.09): на Vercel сервер живёт в UTC.
  const dateStr = (iso: string) => damageDateStr(iso, locale, session.organization!.timezone);

  // Пришли из карточки ДТП: мастер осмотра должен знать, к чему привязывать акт.
  //
  // Читаем СЛУЖЕБНЫМ клиентом, а не клиентом пользователя. Политика
  // `accidents select` (164) требует права `incidents`, и у механика с одним
  // `fleet` строка не читалась — плашки не было, а сервер акт к ДТП всё равно
  // не привязывал (право связи — у `incidents`). Экран молчал там, где сервер
  // отказывал: человек оформлял акт по пересланной ссылке и был уверен, что
  // закрыл шаг ДТП. Теперь экран и сервер говорят одно и то же.
  //
  // Запрос узкий и держит границы сам: организация сессии, ЭТА машина, не
  // помеченное ошибочным — и всего две колонки, ничего о второй стороне.
  // Оправдание то же, что у `src/lib/incidents/lookup-server.ts`.
  let accidentLink: { id: string; dateStr: string } | null = null;
  if (accident) {
    const { data: acc } = await createAdminClient()
      .from("accidents")
      .select("id, occurred_at")
      .eq("id", accident)
      .eq("organization_id", orgId)
      .eq("vehicle_id", id)
      .is("voided_at", null)
      .maybeSingle();
    if (acc) {
      accidentLink = {
        id: acc.id as string,
        // День ДТП — в поясе фирмы: столкновение в 23:50 по Берлину в UTC
        // уехало бы в следующие сутки, и человек не узнал бы своё ДТП.
        dateStr: formatDate(acc.occurred_at as string, session.organization.timezone, locale),
      };
    }
  }
  // Пустил на экран только `?accident=`, а ДТП оказалось чужим, другой машины
  // или ошибочным — делать здесь нечего. Проверка ПОСЛЕ чтения намеренно:
  // раньше её негде было сделать, и битый параметр открыл бы человеку без прав
  // на автопарк весь экран повреждений машины.
  if (!canFleet && !canView && !accidentLink) redirect(homePath(session));
  // Только смотреть: нет права изменять и не пришёл оформлять шаг своего ДТП.
  const readOnly = !canFleet && !(accidentLink && canIncidents);

  const supabase = await createClient();
  // Вход «с дороги»: права на автопарк нет, но ДТП своё, этой машины и не
  // помеченное ошибочным — обе проверки выше уже пройдены. Ровно в этом режиме
  // экран читает данные СЛУЖЕБНЫМ клиентом.
  //
  // ПОЧЕМУ. Политики чтения перечисляют модули поимённо, и `incidents` среди них
  // нет: `vehicles select` (116/115), `employees select` (116:210, 215), `damage
  // inspections select` / `damage marks select` (116:662-664, 116:678-680),
  // ремонты — там же. Клиентом пользователя человек получил бы «машина не
  // найдена», пустой выбор виновника и — самое опасное — ПУСТОЙ бледный слой
  // старых отметок. Шаг «Повреждения» обязателен и весь стоит на правиле
  // «отмечай только новое»: без старых отметок человек заново обведёт вчерашние
  // царапины, и они уедут в страховой случай как последствия этого ДТП. Ни одной
  // ошибки на экране при этом нет.
  //
  // Границы те же, что у `src/lib/incidents/lookup-server.ts`: гард — потом
  // узкий запрос. Каждый запрос несёт `organization_id` сессии и эту машину,
  // колонки те же, что и в обычном режиме; чужой организации сюда не видно.
  // Зритель с просмотром читает своим клиентом: политики чтения повреждений
  // открывают `fleet`/`inspection` и на уровне view.
  const viaAccident = !canFleet && !canView;
  const db = viaAccident
    ? (createAdminClient() as unknown as typeof supabase)
    : supabase;
  // Машина. Запрос один и тот же, различается только клиент.
  const { data: vehicle } = await db
    .from("vehicles")
    .select("id, plate_number, make, model, assigned_employee_id")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!vehicle) notFound();

  // Пришли из карточки ДТП по кнопке «Завести ремонт»: открываем мастер ремонта
  // сразу и отмечаем в нём отметки ЭТОГО ДТП — человек пришёл чинить его
  // последствия, а не всё открытое на машине. Здесь клиент ОБЫЧНЫЙ, в отличие
  // от `?accident` выше: ремонт заводит мастерская, и в этот путь входят только
  // те, у кого право `incidents` и так есть, — служебному ключу тут нечего
  // чинить. Чужая машина и «ошибочное» ДТП — молча мимо.
  let repairLink: { id: string; dateStr: string } | null = null;
  let preselectMarkIds: string[] = [];
  if (repair) {
    const { data: acc } = await supabase
      .from("accidents")
      .select("id, vehicle_id, occurred_at, voided_at")
      .eq("id", repair)
      .eq("organization_id", orgId)
      .maybeSingle();
    if (acc && acc.vehicle_id === id && !acc.voided_at) {
      repairLink = {
        id: acc.id as string,
        dateStr: formatDate(acc.occurred_at as string, session.organization.timezone, locale),
      };
      // Служебное чтение требует права `incidents` (`requireIncidents`) и бросает
      // `Forbidden` без него. Ловим и просто не предвыбираем: экран повреждений
      // принадлежит другому модулю и падать из-за чужого параметра не должен.
      try {
        preselectMarkIds = await incidentsOpenMarkIds(session, repairLink.id);
      } catch {
        preselectMarkIds = [];
      }
    }
  }

  interface InspRow {
    id: string;
    /** 'transfer' — снимок открытых отметок, перенесённый передачей из связанной фирмы (237). */
    origin: "inspection" | "transfer";
    submitted_at: string | null;
    created_at: string;
    /** Ответственный — тот, кто провёл осмотр (решение владельца 05.10). */
    created_by: string | null;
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
    db
      .from("vehicle_damage_inspections")
      .select(
        "id, origin, submitted_at, created_at, created_by, culprit_note, culprit_note_i18n, repair_cost_estimate, estimate_note, estimate_note_i18n, " +
          "culprit:employees(full_name), " +
          "marks:vehicle_damage_marks(id, view, zone_id, label, damage_type, mark_kind, points, photo_url), " +
          "signatures:vehicle_damage_signatures(role, signer_name, signer_employee_id, signature_path), " +
          "completion:vehicle_damage_inspection_completions(culprit_note, culprit_note_i18n, repair_cost_estimate, estimate_note, estimate_note_i18n, fault, other_party_name, other_party_plate, other_party_insurer, culprit:employees(full_name))",
      )
      .eq("vehicle_id", id)
      .eq("organization_id", orgId)
      .eq("status", "submitted")
      .order("submitted_at", { ascending: false }),
    db
      .from("employees")
      .select("id, full_name, employee_code")
      .eq("organization_id", orgId)
      // Любой сотрудник, не только водитель: машину и карту получает и управляющий (14.09).
      // Только имя и табельный номер (для поиска виновника, 16.10) — как в `incidentsLookup`:
      // ни IBAN, ни налогового номера, ни страховой в этот путь не попадает по построению.
      .is("archived_at", null)
      .order("full_name"),
  ]);

  const inspections = (inspectionsRaw ?? []) as unknown as InspRow[];
  // Ответственный за осмотр — тот, кто его провёл (05.10): имена коллег по RLS профилей.
  // Снимок передачи (237): откуда он — по журналу передач, где машина получатель. Только
  // если снимок есть (редкость), и той же волной, что имена. Журнал читает «Автопарк»;
  // без права — подпись без названия фирмы.
  const isCarried = (i: InspRow) => i.origin === "transfer";
  const hasCarried = inspections.some(isCarried);
  const [inspectionAuthors, { data: carriedJournal }] = await Promise.all([
    authorNames(supabase, inspections.map((i) => i.created_by)),
    hasCarried && !viaAccident
      ? supabase
          .from("company_transfers")
          .select("transferred_at, source_name")
          .eq("kind", "vehicle")
          .eq("target_id", id)
          .order("transferred_at", { ascending: false })
          .limit(100)
      : Promise.resolve({ data: [] as { transferred_at: string; source_name: string }[] }),
  ]);

  // Ремонты нужны не сами по себе, а чтобы вычеркнуть закрытые отметки из
  // бледного слоя: без них человеку из потока ДТП показали бы как «открытые» уже
  // починенные вчера царапины — та же ложь, только с другой стороны.
  const { data: repairsRaw } = await db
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

  // Ссылки на фото и подписи — двумя пакетами на весь экран, а не запросом на
  // каждую метку (M9, 27.09): у машины с десятком актов это были десятки кругов.
  const signMany = async (bucket: string, paths: string[]): Promise<Map<string, string>> => {
    const map = new Map<string, string>();
    const unique = [...new Set(paths.filter(Boolean))];
    if (!unique.length) return map;
    const { data } = await supabase.storage.from(bucket).createSignedUrls(unique, 60 * 60);
    for (const item of data ?? []) if (item.path && item.signedUrl) map.set(item.path, item.signedUrl);
    return map;
  };
  const inspectionIds = new Set(inspections.map((i) => i.id));
  const [photoUrlByPath, signatureUrlByPath] = await Promise.all([
    signMany("damage-photos", inspections.flatMap((i) => (i.marks ?? []).map((m) => m.photo_url ?? ""))),
    // Подписи осмотра лежат в `<локация>/<id осмотра>/…`; после переезда машины — под
    // старой локацией, где у человека права может не быть (moved-files-server.ts).
    signCompanyFiles(
      session,
      "signatures",
      inspections.flatMap((i) => (i.signatures ?? []).map((sg) => sg.signature_path ?? "")),
      (rest) => rest.length === 2 && inspectionIds.has(rest[0]),
      60 * 60,
    ),
  ]);

  const marksById = new Map<string, HubMark>();
  const hubInspections: HubInspection[] = [];
  for (const insp of inspections) {
    const marks = (insp.marks ?? []).map((m) => {
      const mark = toHubMark(m);
      if (m.photo_url) mark.photoUrl = photoUrlByPath.get(m.photo_url) ?? null;
      return mark;
    });
    marks.forEach((m) => marksById.set(m.id, m));
    // Старые сессии без кэша перевода — дозаполняем лениво (только пустой кэш).
    // В режиме ДТП не дозаполняем вовсе: RPC (048) требует правки `inspection`
    // или `fleet` и отказала бы — а перевод DeepL к тому моменту уже оплачен, и
    // так на каждом открытии экрана. Показываем, что в кэше есть.
    // Зрителю (только просмотр) — тоже: у него RPC откажет так же.
    const noteI18n = viaAccident || readOnly
      ? { culprit: insp.culprit_note_i18n, estimate: insp.estimate_note_i18n }
      : await backfillInspectionNoteTranslations(supabase, insp);
    const signatures = (insp.signatures ?? []).map((s) => ({
      role: s.role as SignatureRole,
      name: s.signer_name,
      employeeId: s.signer_employee_id,
      url: signatureUrlByPath.get(s.signature_path) ?? null,
    }));
    // «Лёгкий» осмотр из мастера замены авто дозаполняется отдельной append-only
    // записью (077) — сама submitted-строка не редактируется. Раз дозаполнена,
    // на неё же переносится подпись «проверяющего» в vehicle_damage_signatures.
    const completion = insp.completion ?? null;
    // Снимок передачи (237) подписей не имеет по замыслу — дозаполнять в нём нечего.
    const needsCompletion = damageNeedsCompletion({ origin: insp.origin, signatures });
    hubInspections.push({
      id: insp.id,
      carried:
        isCarried(insp)
          ? { fromName: carriedFromName(insp.submitted_at ?? insp.created_at, carriedJournal ?? []) }
          : null,
      dateStr: dateStr(insp.submitted_at ?? insp.created_at),
      culpritName: insp.culprit?.full_name ?? completion?.culprit?.full_name ?? null,
      responsibleName: insp.created_by ? (inspectionAuthors.get(insp.created_by) ?? null) : null,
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
      // То же, что у осмотров: в режиме ДТП дозаполнять нечем и некому.
      const noteI18n = viaAccident || readOnly ? r.note_i18n : await backfillRepairNoteTranslation(supabase, r);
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
      <h1 className="split-lead page-title">
        <AppIcon name="wrench" className="inline size-5 -translate-y-px" /> {t(locale, "damageInspection")} — {vehicle.plate_number}
      </h1>
      {accidentLink && canIncidents && (
        // Человек пришёл сюда из ДТП и должен видеть это на каждом шаге: акт
        // уедет в страховой случай, а не «просто в историю машины».
        <div className="rounded-2xl border border-accent/40 bg-accent/10 px-4 py-3 text-sm">
          <p className="font-medium">
            <AppIcon name="warn" className="inline size-4 -translate-y-px" />{" "}
            {interpolate(t(locale, "dmgForAccident"), { date: accidentLink.dateStr })}
          </p>
          <p className="mt-1 text-muted-foreground">{t(locale, "dmgAccidentHint")}</p>
          <a
            href={`/incidents/accidents/${accidentLink.id}?step=damage`}
            className="mt-1 inline-block underline"
          >
            ← {t(locale, "dmgBackToAccident")}
          </a>
        </div>
      )}
      {accidentLink && !canIncidents && (
        // Ссылку переслали механику, а права «ДТП и штрафы» у него нет: связь
        // ставит только оно (submitVehicleInspection), и акт к ДТП НЕ привяжется.
        // Говорим это ДО работы, а не после — и в карточку ДТП не зовём: она
        // ему всё равно закрыта.
        <div className="rounded-2xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm">
          <p className="leading-snug">
            <AppIcon name="warn" className="inline size-4 -translate-y-px" />{" "}
            {interpolate(t(locale, "dmgAccidentNoRight"), { date: accidentLink.dateStr })}
          </p>
        </div>
      )}
      {repairLink && (
        // Ремонт из ДТП: человек должен видеть, последствия чего он закрывает,
        // и иметь дорогу назад — шаг «Повреждения» ждёт его в карточке ДТП.
        <div className="rounded-2xl border border-accent/40 bg-accent/10 px-4 py-3 text-sm">
          <p className="font-medium">
            <AppIcon name="wrench" className="inline size-4 -translate-y-px" />{" "}
            {interpolate(t(locale, "dmgRepairForAccident"), { date: repairLink.dateStr })}
          </p>
          <p className="mt-1 text-muted-foreground">{t(locale, "dmgRepairAccidentHint")}</p>
          <a
            href={`/incidents/accidents/${repairLink.id}?step=damage`}
            className="mt-1 inline-block underline"
          >
            ← {t(locale, "dmgBackToAccident")}
          </a>
        </div>
      )}
      {/* `accidentId` уходит в мастер только с правом связи: без него акт к ДТП
          не привяжется, и обещать связь, чтобы потом показать `linkFailed`
          после подписей, — худший из возможных порядков. */}
      <DamageHub
        plateNumber={vehicle.plate_number}
        vehicleId={id}
        orgId={orgId}
        openMarks={openMarks}
        history={history}
        drivers={drivers ?? []}
        currentDriverId={vehicle.assigned_employee_id}
        inspectorName={session.profile?.full_name ?? "—"}
        aiEnabled={await damageAiConfigured(orgId)}
        accidentId={canIncidents ? (accidentLink?.id ?? null) : null}
        repairAccidentId={repairLink?.id ?? null}
        preselectMarkIds={preselectMarkIds}
        initialScreen={readOnly ? "hub" : accidentLink || add === "1" ? "inspect" : repairLink ? "repair" : "hub"}
        readOnly={readOnly}
        // Право «изменять» есть, запись закрыла подписка (R3): текст про подписку, а не про право.
        readOnlyReason={
          readOnly && !canWrite(session) &&
          (hasModuleEditRight(session, "inspection") || hasModuleEditRight(session, "fleet") ||
            (Boolean(accidentLink) && hasModuleEditRight(session, "incidents")))
            ? "subscription"
            : "rights"
        }
      />
    </div>
  );
}
