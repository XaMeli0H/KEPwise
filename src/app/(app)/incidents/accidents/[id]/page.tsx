import { AuthorLine } from "@/components/ui/author-line";
import { authorNames } from "@/lib/auth/authors";
import Link from "next/link";
import { AccidentMoment } from "@/components/incidents/accident-moment";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { readEntityEvents } from "@/lib/audit/entity-events";
import { canEditModule, getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t, tFormat, type Locale } from "@/lib/i18n/messages";
import { dateIn, formatDate, formatDateTime, formatNumber, todayIn } from "@/lib/i18n/datetime";
import { fileCompanyLabel } from "@/lib/export/file-name";
import { unfallberichtDownloadName } from "@/lib/reports/unfallbericht/file-name";
import { setAccidentDriver, suggestAccidentDriver } from "@/lib/actions/accidents";
import {
  incidentsDamageActs,
  incidentsLookup,
  incidentsOpenMarkIds,
  incidentsPhotoUrls,
  incidentsFileUrls,
  incidentsPolicies,
} from "@/lib/incidents/lookup-server";
import { accidentStatus } from "@/lib/incidents/accident-status";
import { trackerPlaceEnabled } from "@/lib/incidents/tracker-access-server";
import { accidentDeadlines } from "@/lib/incidents/accident-deadlines";
import {
  damageStepDone,
  reportReadiness,
  signStepReason,
  type DamageStep,
  type PhotoStep,
  type SignatureLite,
} from "@/lib/incidents/accident-signatures";
import { MAX_PHOTOS_PER_ACCIDENT, photoDeletable } from "@/lib/incidents/accident-photos";
import { suggestAccidentPolicy } from "@/lib/incidents/insurer";
import { ACCIDENT_FAULT_KEY, ACCIDENT_STATUS_KEY } from "@/lib/incidents/accident-labels";
import { insuranceKindInfo } from "@/lib/insurance/kinds";
import { DAMAGE_TYPE_LABEL_KEYS, VIEW_LABEL_KEYS, zoneLabelKey } from "@/lib/fleet/damage-marks";
import type { DamageType, VehicleView } from "@/types/vehicle-inspection";
import { DriverSuggestion } from "@/components/incidents/driver-suggestion";
import { AccidentSteps, type AccidentSignatureView } from "@/components/incidents/accident-steps";
import { DamageActsLink } from "@/components/incidents/damage-acts-link";
import { InsurerBlock, type PolicyOption } from "@/components/incidents/insurer-block";
import { AccidentReportBlock } from "@/components/incidents/accident-report-block";
import { AccidentPhotosStep, type AccidentPhotoView } from "@/components/incidents/accident-photos-step";
import { AccidentUnvoidButton, AccidentVoidDialog } from "@/components/incidents/accident-void-dialog";
import type { Accident, AccidentPhoto, AccidentSignature } from "@/types/database";

/**
 * Карточка ДТП: шапка и водитель — сверху, дальше поблочный поток шагов
 * (`AccidentSteps`), в него слотами уходят «повреждения» и «Unfallbericht».
 *
 * ПОРЯДОК ШАГОВ ЖИВЁТ В КОМПОНЕНТЕ, а не здесь: ссылка `?step=party` из формы
 * «на месте» и из письма коллеге обязана подсвечивать один и тот же блок в
 * любом месте продукта. «Страховая и деньги» приезжает ВМЕСТЕ с повреждениями
 * (слот `damageBlock`) — так она встаёт между повреждениями и подписями, как
 * решено спеком, не ломая нумерацию самих шагов.
 *
 * ЧТЕНИЕ ПОЛИСОВ И АКТОВ — только служебными функциями `incidents*`: политики
 * `insurance_policies` и `vehicle_damage_inspections` права «ДТП и штрафы» не
 * знают, и обычным клиентом человек с одним `incidents` увидел бы пустоту без
 * единой ошибки на экране.
 */

const ACCIDENT_COLUMNS =
  "id, vehicle_id, occurred_at, driver_id, driver_source, location_text, lat, lng, description, " +
  "police_called, police_case_number, other_name, other_address, other_insurer, " +
  "other_policy_number, other_make, other_plate, witnesses, fault, policy_id, deductible, " +
  "insurer_amount, company_amount, insurer_reported_on, settled_on, report_path, report_built_at, " +
  "no_own_damage_at, no_own_damage_by, no_photos_at, no_photos_by, no_photos_reason, voided_at, void_reason, note, " +
  // Ответственный — тот, кто завёл ДТП; отменивший — отдельной строкой (05.10).
  "created_by, created_at, voided_by";

type AccidentRow = Omit<Accident, "organization_id" | "updated_at">;
type SignatureRow = Pick<AccidentSignature, "id" | "role" | "signer_name" | "signature_path" | "signed_at">;
type PhotoRow = Pick<AccidentPhoto, "id" | "file_path" | "kind" | "taken_at" | "in_report_at" | "created_at">;
type EventRow = { id: string; action: string; created_at: string; payload: Record<string, unknown> };

/**
 * Что человек увидит в истории. Персональных данных второй стороны и свидетелей
 * в журнале НЕТ по построению (`accidents.ts`): историю ДТП читает любой, у кого
 * право `incidents` (197), поэтому событие говорит только о факте правки.
 */
const EVENT_KEY: Record<string, string> = {
  accident_party_changed: "accEvtPartyChanged",
  accident_date_cleared: "accEvtDateCleared",
  accident_voided: "accEvtVoided",
  accident_unvoided: "accEvtUnvoided",
  accident_no_own_damage: "accEvtNoOwnDamage",
  accident_no_photos: "accEvtNoPhotos",
  accident_photo_added: "accEvtPhotoAdded",
  accident_photo_deleted: "accEvtPhotoDeleted",
};

/**
 * Момент ДТП обратно в вид поля `datetime-local` — в поясе ФИРМЫ.
 * Через `new Date(...).toISOString()` берлинские 23:50 уехали бы на сутки, и
 * подсказка водителя спрашивала бы про следующий день.
 */
function momentInTz(iso: string, tz: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

function eventText(e: EventRow, locale: Locale): string {
  const key = EVENT_KEY[e.action];
  return key ? t(locale, key) : e.action;
}

/** Потолок функции `audit_entity_events` (197) — больше одним вызовом не отдаёт. */
const ACCIDENT_HISTORY_LIMIT = 200;

export default async function AccidentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ step?: string }>;
}) {
  const { id } = await params;
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "incidents")) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);
  const tz = session.organization.timezone;
  const orgId = session.organization.id;
  // Без `isAdmin ||`: canEditModule уже включает админа И гейт подписки — иначе
  // в режиме только чтения кнопки оставались бы живыми и отказывали на нажатии.
  const canEdit = canEditModule(session, "incidents");
  const supabase = await createClient();
  const sp = await searchParams;

  // Первая волна: сама строка, подписи, справочник и журнал независимы.
  const [accRes, sigRes, lookup, eventsRes, photoRes] = await Promise.all([
    supabase.from("accidents").select(ACCIDENT_COLUMNS).eq("id", id).eq("organization_id", orgId).maybeSingle(),
    supabase
      .from("accident_signatures")
      .select("id, role, signer_name, signature_path, signed_at")
      .eq("accident_id", id)
      .eq("organization_id", orgId)
      .order("signed_at")
      .range(0, 99),
    incidentsLookup(session),
    // История одного ДТП целиком — до потолка функции базы (197: 200 событий).
    // Раньше читались последние 50, и у долгого дела (страховая, ремонт, правки)
    // начало пропадало молча (T7, /qa 28.09). Упёрлись в потолок — экран говорит,
    // что показаны последние N. Через функцию базы: `audit_log` читают только админы.
    readEntityEvents(supabase, orgId, { entityType: "accident", entityId: id }, ACCIDENT_HISTORY_LIMIT),
    // Снимки ДТП (185) — пользовательским клиентом: RLS модуля incidents и есть
    // граница. Потолок снимков у ДТП задан действием, он же и граница выборки.
    supabase
      .from("accident_photos")
      .select("id, file_path, kind, taken_at, in_report_at, created_at")
      .eq("accident_id", id)
      .eq("organization_id", orgId)
      .order("created_at")
      .order("id")
      .range(0, MAX_PHOTOS_PER_ACCIDENT - 1),
  ]);

  if (!accRes.data) notFound();
  const acc = accRes.data as unknown as AccidentRow;
  const signatures = (sigRes.data as SignatureRow[] | null) ?? [];
  const events = (eventsRes.data as EventRow[] | null) ?? [];
  // Сбой чтения снимков — не «снимков нет»: иначе шаг показал бы «не закрыт»
  // и человек пошёл бы снимать заново то, что уже в деле.
  if (photoRes.error) throw new Error(photoRes.error.message);
  const photoRows = (photoRes.data as PhotoRow[] | null) ?? [];

  // Вторая волна: и полисы, и акты, и ссылка на собранный бланк зависят от
  // машины ДТП — раньше её было не узнать, но между собой они независимы.
  const [policies, acts, openMarkIds, reportUrls, photoUrls, trackerOn, authors] = await Promise.all([
    incidentsPolicies(session),
    incidentsDamageActs(session, acc.vehicle_id, acc.id),
    // Открытые отметки связанных актов: «Завести ремонт» показываем, только
    // когда чинить есть что — иначе кнопка обещает работу, которой нет.
    incidentsOpenMarkIds(session, acc.id),
    // Служебным ключом после гарда (M6): после переезда машины бланк лежит под
    // префиксом старого депо, и пользовательская подпись ссылки не давала.
    incidentsFileUrls(session, "accidents", acc.id, acc.report_path ? [acc.report_path] : []),
    incidentsPhotoUrls(session, acc.id, photoRows.map((p) => p.file_path)),
    trackerPlaceEnabled(session, acc.vehicle_id),
    // Ответственный (кто завёл) и отменивший — имена коллег по RLS профилей (05.10).
    authorNames(supabase, [acc.created_by, acc.voided_by]),
  ]);

  const vehicle = lookup.vehicles.find((v) => v.id === acc.vehicle_id) ?? null;
  const plate = vehicle?.plate_number ?? "—";
  const today = todayIn(tz);
  const status = accidentStatus(acc);
  const due = accidentDeadlines(
    {
      occurredDay: dateIn(acc.occurred_at, tz),
      insurer_reported_on: acc.insurer_reported_on,
      voided_at: acc.voided_at,
    },
    today,
  );
  const voided = Boolean(acc.voided_at);
  // Ошибочное ДТП больше не правят: оно остаётся следом, а не записью, с
  // которой продолжают работать. Экшены отказывают по той же причине.
  const editable = canEdit && !voided;

  // Полисы этой машины: флотские и её собственные. Полисы фирмы (Cyber, D&O)
  // машину не покрывают и в выбор не попадают.
  const forVehicle = policies.filter(
    (p) => p.scope === "fleet" || p.vehicle_id === acc.vehicle_id,
  );
  const policyLabel = (p: (typeof policies)[number]) => {
    const kind = insuranceKindInfo(p.kind);
    return [kind ? t(locale, kind.labelKey) : p.kind, p.insurer, p.policy_number]
      .filter(Boolean)
      .join(" · ");
  };
  // Метка «вся панель» (mark_kind='zone') словами: схема кузова её не рисует
  // (нет геометрии), а карточка ДТП обязана назвать повреждение из акта, а не
  // промолчать о нём (решение владельца 20.09). Те же словари, что у эскиза и
  // мастера ремонта — вторую копию названий панелей заводить нельзя.
  const zoneMarkLabel = (zm: { view: string; zoneId: string; damageType: string | null }): string => {
    const viewKey = VIEW_LABEL_KEYS[zm.view as VehicleView];
    const zoneKey = zoneLabelKey(zm.view as VehicleView, zm.zoneId);
    const typeKey = zm.damageType ? DAMAGE_TYPE_LABEL_KEYS[zm.damageType as DamageType] : null;
    return [
      viewKey ? t(locale, viewKey) : zm.view,
      zoneKey ? t(locale, zoneKey) : zm.zoneId,
      typeKey ? t(locale, typeKey) : null,
    ]
      .filter(Boolean)
      .join(" · ");
  };
  // Франшиза едет в выбор вместе с подписью: смена полиса в списке подставляет
  // ЕГО Selbstbeteiligung, а не оставляет снимок прежнего.
  const options: PolicyOption[] = forVehicle.map((p) => ({
    id: p.id,
    label: policyLabel(p),
    deductible: p.deductible,
  }));
  const suggested = suggestAccidentPolicy(forVehicle, acc.vehicle_id, acc.fault, today);
  const chosenPolicy = acc.policy_id ? (forVehicle.find((p) => p.id === acc.policy_id) ?? null) : null;
  // Selbstbeteiligung в деле — снимок; если полис с тех пор изменили, показываем
  // и сегодняшнюю сумму, но НЕ вместо снимка: платили по той, что действовала.
  const deductibleNow =
    chosenPolicy && chosenPolicy.deductible != null && chosenPolicy.deductible !== acc.deductible
      ? chosenPolicy.deductible
      : null;

  const signatureViews: AccidentSignatureView[] = signatures.map((s) => ({
    role: s.role,
    signerName: s.signer_name,
    signedAtLabel: formatDateTime(s.signed_at, tz, locale),
  }));
  // Шаг «Повреждения» обязателен: он закрыт привязанным актом ИЛИ отметкой
  // «своих повреждений нет», и до тех пор бланк не собирается. Правило одно —
  // `damageStepDone`, чтобы экран и сервер не разошлись.
  const damage: DamageStep = {
    linkedActs: acts.filter((a) => a.linked).length,
    noOwnDamage: Boolean(acc.no_own_damage_at),
  };
  // Подпись держит только шаг «Повреждения» (решение владельца 26.09): фото
  // держат лишь сборку бланка — вторая сторона не ждёт, пока снимки догрузятся.
  const stepsReason = signStepReason(damage);
  // Шаг «Фото» закрыт снимком ИЛИ отметкой «Фото нет» с причиной (185).
  const photoStep: PhotoStep = { photos: photoRows.length, noPhotos: Boolean(acc.no_photos_at) };
  const damageDone = damageStepDone(damage);
  // «Оценка ремонта по актам» — не поле, а сумма того, что уже оценено на схеме
  // кузова. Ни один привязанный акт не оценён — строки нет вовсе: «0 €» рядом с
  // выплатой страховой прочли бы как «чинить нечего».
  const linkedEstimates = acts.filter((a) => a.linked && a.repairCostEstimate != null);
  const estimateTotal = linkedEstimates.length
    ? linkedEstimates.reduce((sum, a) => sum + (a.repairCostEstimate ?? 0), 0)
    : null;
  const readiness = reportReadiness(signatures as SignatureLite[], damage, photoStep);
  const photoViews: AccidentPhotoView[] = photoRows.map((p) => ({
    id: p.id,
    url: photoUrls.get(p.file_path) ?? null,
    kind: p.kind,
    // Время съёмки из EXIF — «снято»; его нет — «загружено»: выдать загрузку
    // за съёмку значило бы соврать (находка прогулки A2).
    timeLabel: p.taken_at
      ? tFormat(locale, "accPhotoTaken", { date: formatDateTime(p.taken_at, tz, locale) })
      : tFormat(locale, "accPhotoUploaded", { date: formatDateTime(p.created_at, tz, locale) }),
    inReport: !photoDeletable(p.in_report_at),
  }));

  // Схема кузова проверяет ровно эти права (`/fleet/[id]/damage`), и ссылка без
  // них молча выкинула бы человека на домашний экран.
  // Схема кузова по СВОЕМУ ДТП открыта и роли «ДТП и штрафы» (решение 20.09): иначе
  // водитель без автопарка закрывал бы обязательный шаг только ложным «повреждений нет».
  const canSketch =
    canEditModule(session, "inspection") || canEditModule(session, "fleet") || canEditModule(session, "incidents");
  // Ремонт — дело мастерской: только автопарк или осмотры.
  const canRepair = canEditModule(session, "inspection") || canEditModule(session, "fleet");

  const facts: { label: string; value: string }[] = [
    { label: t(locale, "accFault"), value: t(locale, ACCIDENT_FAULT_KEY[acc.fault]) },
    {
      label: t(locale, "accPlace"),
      value: acc.location_text || t(locale, "accNoPlace"),
    },
    ...(acc.police_case_number
      ? [{ label: t(locale, "accPoliceCase"), value: acc.police_case_number }]
      : []),
  ];

  return (
    <div className="space-y-3">
      <Link href="/incidents/accidents" className="text-xs text-muted-foreground hover:underline">
        ‹ {t(locale, "incAccidents")}
      </Link>

      {voided && (
        <p className="rounded-xl border border-danger/40 bg-danger/10 p-2 text-xs text-danger">
          {tFormat(locale, "accVoidedBanner", { reason: acc.void_reason ?? "" })}
          {/* Пометка — не приговор: в тексте баннера сразу сказано, что её
              снимают, иначе человек ищет выход там, где его нет. */}{" "}
          {t(locale, "accVoidedRevertHint")}
          <span className="mt-1 block">
            {t(locale, "authorVoided")}: {(acc.voided_by && authors.get(acc.voided_by)) || "—"}
            {acc.voided_at ? ` · ${formatDateTime(acc.voided_at, tz, locale)}` : ""}
          </span>
        </p>
      )}

      <section className={`rounded-2xl bg-card p-4 shadow-sm ${voided ? "opacity-60" : ""}`}>
        <div className="mb-2 flex items-start justify-between gap-2">
          <div>
            <h1 className="text-lg font-semibold">{plate}</h1>
            <AccidentMoment
              accidentId={acc.id}
              label={formatDateTime(acc.occurred_at, tz, locale)}
              value={momentInTz(acc.occurred_at, tz)}
              // Момент правится, пока по ДТП ничего не ушло наружу (M3, 27.09):
              // ни подписи, ни собранного бланка. Сервер держит то же правило.
              canEdit={editable && !acc.report_built_at && signatures.length === 0}
              lockedHint={editable && (acc.report_built_at || signatures.length > 0) ? t(locale, "accMomentLocked") : null}
            />
            {/* Ответственный — тот, кто завёл ДТП (решение владельца 05.10). */}
            <AuthorLine
              label={t(locale, "authorResponsible")}
              name={acc.created_by ? authors.get(acc.created_by) : null}
              date={formatDate(acc.created_at, tz, locale)}
              className="mt-1"
            />
          </div>
          <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
            {t(locale, ACCIDENT_STATUS_KEY[status])}
          </span>
        </div>

        {due.map((d) => (
          <p
            key={d.kind}
            className={`mb-1 text-xs ${d.severity === "red" ? "text-danger" : "text-warning"}`}
          >
            {t(locale, "accInsurerDue")} {formatDate(d.date, tz, locale)} ·{" "}
            {d.daysLeft < 0
              ? tFormat(locale, "fineOverdueDays", { n: -d.daysLeft })
              : d.daysLeft === 0
                ? t(locale, "fineDueToday")
                : tFormat(locale, "fineDaysLeft", { n: d.daysLeft })}
          </p>
        ))}

        <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
          {facts.map((f) => (
            <div key={f.label}>
              <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">{f.label}</dt>
              <dd className="font-medium">{f.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      {/* Водитель с пометкой источника: имя без объяснения выглядит увереннее,
          чем оно есть, а по этому имени идёт разговор со страховой. Исхода
          «водитель не установлен» у ДТП нет — кто-то же вёл машину. */}
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-3 text-sm font-semibold">{t(locale, "driver")}</p>
        <DriverSuggestion
          entityId={acc.id}
          people={lookup.people.map((p) => ({
            id: p.id,
            label: p.full_name,
            archived: Boolean(p.archived_at),
          }))}
          vehicleId={acc.vehicle_id}
          occurredAt={momentInTz(acc.occurred_at, tz)}
          initial={{ driverId: acc.driver_id, source: acc.driver_source, unresolved: false }}
          disabled={!editable}
          suggest={suggestAccidentDriver}
          save={setAccidentDriver}
          allowUnresolved={false}
        />
      </section>

      <AccidentSteps
        accident={{
          id: acc.id,
          locationText: acc.location_text,
          lat: acc.lat,
          lng: acc.lng,
          otherName: acc.other_name,
          otherAddress: acc.other_address,
          otherInsurer: acc.other_insurer,
          otherPolicyNumber: acc.other_policy_number,
          otherMake: acc.other_make,
          otherPlate: acc.other_plate,
          witnesses: acc.witnesses ?? [],
          description: acc.description,
          policeCalled: acc.police_called,
          policeCaseNumber: acc.police_case_number,
        }}
        signatures={signatureViews}
        step={sp.step}
        canEdit={editable}
        tracker={{ enabled: trackerOn && editable, vehicleId: acc.vehicle_id, momentIso: acc.occurred_at, timezone: tz }}
        // Пока шаг «Повреждения» открыт, подпись не берут — и человек видит
        // причину рядом с кнопкой, а не после нажатия. Фото подпись не держат.
        signaturesDisabledReason={stepsReason}
        // Ключи у слотов (26.09): слот, чей клиентский модуль ещё грузится,
        // приходит из RSC ленивой обёрткой. Статический список детей в
        // AccidentSteps помечает проверенной обёртку, а не сам элемент, и
        // когда модуль догружается после этого, React видит элемент без key
        // в списке детей: «Each child in a list… passed a child from
        // AccidentPage» — не на каждой загрузке, а когда чанк опоздал. Явный
        // key снимает проверку при любом порядке загрузки.
        photosBlock={
          <AccidentPhotosStep
            key="photos"
            accidentId={acc.id}
            orgId={orgId}
            photos={photoViews}
            canEdit={editable}
            active={sp.step === "photos"}
            noPhotos={
              acc.no_photos_at
                ? {
                    dateLabel: formatDateTime(acc.no_photos_at, tz, locale),
                    reason: acc.no_photos_reason ?? "",
                  }
                : null
            }
          />
        }
        damageBlock={
          // Один <div>, а не фрагмент: слот уезжает в клиентский компонент
          // через RSC-поток, и там дети фрагмента приходят обычным массивом —
          // React на каждой загрузке жалуется на отсутствие key. Отступ между
          // блоками тот же, что у остальных шагов.
          <div key="damage" className="space-y-3">
            <DamageActsLink
              accidentId={acc.id}
              acts={acts.map((a) => ({
                id: a.id,
                dateLabel: formatDate(a.submitted_at ?? a.created_at, tz, locale),
                markCount: a.markCount,
                linked: a.linked,
                // Сумму форматирует сервер: словарь шести локалей в браузер не
                // уезжает, а формат числа у евро свой на каждой локали.
                estimateLabel:
                  a.repairCostEstimate == null
                    ? null
                    : `${formatNumber(a.repairCostEstimate, locale, 2)} €`,
                estimateNote: a.estimateNote,
                zoneMarkLabels: a.zoneMarks.map(zoneMarkLabel),
              }))}
              canEdit={editable}
              canRepair={canRepair}
              openMarks={openMarkIds.length}
              active={sp.step === "damage"}
              // Возврат к этому ДТП несёт сам адрес: заведённый акт прицепится
              // к нему на той стороне, и человеку не придётся возвращаться сюда
              // и вспоминать, какой из актов он только что завёл.
              markHref={canSketch ? `/fleet/${acc.vehicle_id}/damage?accident=${acc.id}` : null}
              noOwnDamage={Boolean(acc.no_own_damage_at)}
              noOwnDamageLabel={
                acc.no_own_damage_at ? formatDateTime(acc.no_own_damage_at, tz, locale) : null
              }
              stepDone={damageDone}
            />
            <InsurerBlock
              accidentId={acc.id}
              canEdit={editable}
              fault={acc.fault}
              policyId={acc.policy_id}
              deductible={acc.deductible}
              insurerAmount={acc.insurer_amount}
              companyAmount={acc.company_amount}
              insurerReportedOn={acc.insurer_reported_on}
              settledOn={acc.settled_on}
              options={options}
              suggestion={
                suggested
                  ? { id: suggested.id, label: policyLabel(suggested), deductible: suggested.deductible }
                  : null
              }
              policyDeductibleNow={deductibleNow}
              estimateTotalLabel={
                estimateTotal == null ? null : `${formatNumber(estimateTotal, locale, 2)} €`
              }
              insuranceHref={hasModuleAccess(session, "insurance") ? "/insurance" : null}
            />
          </div>
        }
        reportBlock={
          <AccidentReportBlock
            key="report"
            accidentId={acc.id}
            canEdit={editable}
            active={sp.step === "report"}
            ready={readiness.ready}
            reasonKey={readiness.reasonKey}
            reportUrl={acc.report_path ? (reportUrls.get(acc.report_path) ?? null) : null}
            builtAtLabel={acc.report_built_at ? formatDateTime(acc.report_built_at, tz, locale) : null}
            reportFileName={
              acc.report_built_at
                ? unfallberichtDownloadName({
                    what: t("de", "accReport"),
                    plate: vehicle?.plate_number ?? null,
                    company: fileCompanyLabel(session),
                    date: dateIn(acc.report_built_at, tz),
                  })
                : null
            }
          />
        }
      />

      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-3 text-sm font-semibold">{t(locale, "dmgHistory")}</p>
        {events.length >= ACCIDENT_HISTORY_LIMIT && (
          <p className="mb-2 text-xs text-muted-foreground">
            {tFormat(locale, "historyShownLatest", { n: ACCIDENT_HISTORY_LIMIT })}
          </p>
        )}
        {events.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t(locale, "historyNone")}</p>
        ) : (
          <ul className="space-y-1.5 text-sm">
            {events.map((e) => (
              <li key={e.id} className="flex flex-wrap items-baseline gap-2">
                <span className="text-xs text-muted-foreground">
                  {formatDateTime(e.created_at, tz, locale)}
                </span>
                <span>
                  {e.action === "accident_moment_changed" && typeof e.payload?.previous === "string"
                    ? tFormat(locale, "accEvtMomentChanged", { from: formatDateTime(e.payload.previous, tz, locale) })
                    : eventText(e, locale)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {canEdit && !voided && <AccidentVoidDialog accidentId={acc.id} />}
      {/* Обратный путь у пометки: ошиблись, пометив ошибочным, — вернуть в работу. */}
      {canEdit && voided && <AccidentUnvoidButton accidentId={acc.id} />}
    </div>
  );
}
