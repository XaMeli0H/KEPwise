import { AuthorLine } from "@/components/ui/author-line";
import { authorNames } from "@/lib/auth/authors";
import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { readEntityEvents } from "@/lib/audit/entity-events";
import { canEditModule, getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t, tFormat, type Locale } from "@/lib/i18n/messages";
import { formatDate, formatDateTime, formatNumber, todayIn } from "@/lib/i18n/datetime";
import { setFineCharge, setFineHistory } from "@/lib/actions/fines";
import { incidentsFileUrls, incidentsLookup } from "@/lib/incidents/lookup-server";
import { fineStatus } from "@/lib/incidents/fine-status";
import { fineDeadlines } from "@/lib/incidents/fine-deadlines";
import { FINE_KIND_KEY, FINE_STATUS_KEY } from "@/lib/incidents/fine-labels";
import { DriverSuggestion } from "@/components/incidents/driver-suggestion";
import { StatusDateButtons } from "@/components/incidents/status-date-buttons";
import { FineFiles } from "@/components/incidents/fine-files";
import { DeleteFineButton, UnvoidFineButton, VoidDialog } from "@/components/incidents/void-dialog";
import { FineForm } from "@/components/incidents/fine-form";
import { SubmitButton } from "@/components/ui/submit-button";
import { Input, Label } from "@/components/ui/input";
import type { Fine, FineFile } from "@/types/database";

/**
 * Карточка штрафа.
 *
 * Кроме самих полей она отвечает на два вопроса, которые задают чаще всего:
 * «почему водитель подставился не тот» — рядом с именем стоит, на чём построен
 * вывод; и «почему штраф не удаляется» — потому что у него есть файлы или
 * исход, и тогда он помечается ошибочным, а не стирается.
 */

const FINE_COLUMNS =
  "id, vehicle_id, plate_text, driver_name, location, speed_excess_kmh, secondary_kind, estimated_dates, import_run_id, is_history, occurred_at, kind, amount, authority, case_number, received_on, hearing_due_on, " +
  "payment_due_on, driver_id, driver_source, driver_unresolved, forwarded_on, paid_on, appealed_on, " +
  "charged_to_driver, charged_amount, voided_at, void_reason, note, " +
  // Ответственный — тот, кто завёл штраф; отменивший — отдельной строкой (05.10).
  "created_by, created_at, voided_by";

type FineRow = Omit<Fine, "organization_id" | "updated_at">;
type FileRow = Pick<FineFile, "id" | "file_path" | "title">;
type EventRow = { id: string; action: string; created_at: string; payload: Record<string, unknown> };

/** Что человек увидит в истории. Сумм и имён в журнале нет — его читает вся фирма. */
const EVENT_KEY: Record<string, string> = {
  fine_amount_changed: "fineEvtAmountChanged",
  fine_status_cleared: "fineEvtStatusCleared",
  fine_voided: "fineEvtVoided",
  fine_unvoided: "fineEvtUnvoided",
  fine_history_on: "fineEvtHistoryOn",
  fine_history_off: "fineEvtHistoryOff",
};

/**
 * Момент нарушения обратно в вид поля `datetime-local` — в поясе ФИРМЫ.
 * Через `new Date(...).toISOString()` берлинские 23:50 уехали бы на сутки, и
 * правка формы молча переносила бы нарушение на следующий день.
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
  if (!key) return e.action;
  if (e.action === "fine_amount_changed") {
    const before = e.payload?.amount_before;
    return tFormat(locale, key, { amount: before == null ? "—" : String(before) });
  }
  return t(locale, key);
}

export default async function FinePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ scanNotSaved?: string }>;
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

  // Одна волна: штраф, его файлы, справочник и журнал независимы друг от друга.
  const [fineRes, filesRes, lookup, eventsRes] = await Promise.all([
    supabase.from("fines").select(FINE_COLUMNS).eq("id", id).eq("organization_id", orgId).maybeSingle(),
    supabase
      .from("fine_files")
      .select("id, file_path, title")
      .eq("fine_id", id)
      .eq("organization_id", orgId)
      .order("created_at")
      .range(0, 199),
    incidentsLookup(session),
    // Последние полсотни событий одного штрафа — это и вся его история. Через
    // функцию базы (197): сам `audit_log` с 28.09 читают только админы.
    readEntityEvents(supabase, orgId, { entityType: "fine", entityId: id }, 50),
  ]);

  if (!fineRes.data) notFound();
  const fine = fineRes.data as unknown as FineRow;
  const files = (filesRes.data as FileRow[] | null) ?? [];
  const events = (eventsRes.data as EventRow[] | null) ?? [];
  // Служебным ключом после гарда (M6, 27.09): после переезда машины файлы штрафа
  // остаются под префиксом старого депо, и пользовательская подпись ссылки не давала.
  const [fileUrls, authors] = await Promise.all([
    incidentsFileUrls(
      session,
      "fines",
      fine.id,
      files.map((f) => f.file_path),
    ),
    // Ответственный (кто завёл) и отменивший — имена коллег по RLS профилей (05.10).
    authorNames(supabase, [fine.created_by, fine.voided_by]),
  ]);

  // Машины нет в парке (импорт истории) — номер из письма, с пометкой.
  const plate =
    (fine.vehicle_id ? lookup.vehicles.find((v) => v.id === fine.vehicle_id)?.plate_number : null) ??
    (fine.plate_text || "—");

  const status = fineStatus(fine);
  const due = fineDeadlines(fine, todayIn(tz));
  const euro = (n: number) => `${formatNumber(n, locale, 2)} €`;
  const voided = Boolean(fine.voided_at);
  // Ошибочный штраф больше не правят: он остаётся как след, а не как запись, с
  // которой продолжают работать. Экшены отказывают по той же причине.
  const editable = canEdit && !voided;

  const facts: { label: string; value: string }[] = [
    { label: t(locale, "fineKind"), value: t(locale, FINE_KIND_KEY[fine.kind]) },
    ...(fine.secondary_kind
      ? [{ label: t(locale, "fineSecondaryKind"), value: t(locale, FINE_KIND_KEY[fine.secondary_kind]) }]
      : []),
    ...(fine.speed_excess_kmh != null
      ? [{ label: t(locale, "fineSpeedExcess"), value: String(fine.speed_excess_kmh) }]
      : []),
    ...(fine.location ? [{ label: t(locale, "fineLocation"), value: fine.location }] : []),
    ...(fine.amount != null ? [{ label: t(locale, "chargeAmount"), value: euro(fine.amount) }] : []),
    ...(fine.authority ? [{ label: t(locale, "fineAuthority"), value: fine.authority }] : []),
    ...(fine.case_number ? [{ label: t(locale, "fineCaseNumber"), value: fine.case_number }] : []),
    ...(fine.received_on
      ? [{ label: t(locale, "fineReceivedOn"), value: formatDate(fine.received_on, tz, locale) }]
      : []),
    ...(fine.hearing_due_on
      ? [{ label: t(locale, "fineHearingDue"), value: formatDate(fine.hearing_due_on, tz, locale) }]
      : []),
    ...(fine.payment_due_on
      ? [{ label: t(locale, "finePaymentDue"), value: formatDate(fine.payment_due_on, tz, locale) }]
      : []),
  ];

  return (
    <div className="space-y-3">
      {sp.scanNotSaved === "1" && (
        <p className="rounded-xl border border-warning/40 bg-warning/10 p-2 text-xs text-warning">
          {t(locale, "fineScanNotSaved")}
        </p>
      )}

      {voided && (
        <p className="rounded-xl border border-danger/40 bg-danger/10 p-2 text-xs text-danger">
          {tFormat(locale, "fineVoidedBanner", { reason: fine.void_reason ?? "" })}
          {/* Пометка — не приговор: в тексте баннера сразу сказано, что её
              снимают, иначе человек ищет выход там, где его нет. */}{" "}
          {t(locale, "fineVoidedRevertHint")}
          <span className="mt-1 block">
            {t(locale, "authorVoided")}: {(fine.voided_by && authors.get(fine.voided_by)) || "—"}
            {fine.voided_at ? ` · ${formatDateTime(fine.voided_at, tz, locale)}` : ""}
          </span>
        </p>
      )}

      {/* История (276): перенесённое дело — вне рабочего списка и напоминаний.
          Говорим это сразу, иначе «переотправлен» без срока читается как долг. */}
      {fine.is_history && (
        <p className="rounded-xl bg-muted p-2 text-xs text-muted-foreground">
          <span className="font-medium">{t(locale, "fineChipHistory")}</span> · {t(locale, "fineHistoryHint")}
        </p>
      )}

      <section className={`rounded-2xl bg-card p-4 shadow-sm ${voided ? "opacity-60" : ""}`}>
        <div className="mb-2 flex items-start justify-between gap-2">
          <div>
            <h1 className="text-lg font-semibold">
              {plate}
              {!fine.vehicle_id && (
                <span className="ml-2 rounded-full bg-muted px-2 py-0.5 align-middle text-[11px] font-medium text-muted-foreground">
                  {t(locale, "fineVehicleNotInFleet")}
                </span>
              )}
            </h1>
            <p className="text-xs text-muted-foreground">{formatDateTime(fine.occurred_at, tz, locale)}</p>
            {/* Ответственный — тот, кто завёл штраф (решение владельца 05.10). */}
            <AuthorLine
              label={t(locale, "authorResponsible")}
              name={fine.created_by ? authors.get(fine.created_by) : null}
              date={formatDate(fine.created_at, tz, locale)}
              className="mt-1"
            />
          </div>
          <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
            {t(locale, FINE_STATUS_KEY[status])}
          </span>
        </div>

        {due.map((d) => (
          <p
            key={d.kind}
            className={`mb-1 text-xs ${d.severity === "red" ? "text-danger" : "text-warning"}`}
          >
            {t(locale, d.kind === "hearing" ? "fineHearingDue" : "finePaymentDue")}{" "}
            {formatDate(d.date, tz, locale)} ·{" "}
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

        {fine.import_run_id && (
          <p className="mt-3 text-xs text-muted-foreground">
            {tFormat(locale, "fineImportedLine", { date: formatDate(fine.created_at, tz, locale) })}
          </p>
        )}

        {fine.note && <p className="mt-3 text-sm text-muted-foreground">{fine.note}</p>}
      </section>

      {/* Водитель с пометкой источника: имя без объяснения выглядит увереннее,
          чем оно есть, и по этому имени идёт удержание из зарплаты. */}
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-3 text-sm font-semibold">{t(locale, "driver")}</p>
        <DriverSuggestion
          entityId={fine.id}
          people={lookup.people.map((p) => ({
            id: p.id,
            label: p.full_name,
            archived: Boolean(p.archived_at),
          }))}
          vehicleId={fine.vehicle_id}
          occurredAt={momentInTz(fine.occurred_at, tz)}
          initial={{
            driverId: fine.driver_id,
            source: fine.driver_source,
            unresolved: fine.driver_unresolved,
          }}
          disabled={!editable}
        />
        {!fine.driver_id && !fine.driver_unresolved && fine.driver_name && (
          <p className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">{fine.driver_name}</span>
            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
              {t(locale, "fineDriverNotInList")}
            </span>
          </p>
        )}
      </section>

      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-3 text-sm font-semibold">{t(locale, "fineOutcomes")}</p>
        <StatusDateButtons
          fineId={fine.id}
          values={{
            forwarded_on: fine.forwarded_on,
            paid_on: fine.paid_on,
            appealed_on: fine.appealed_on,
          }}
          canEdit={editable}
          amountMissing={fine.amount == null}
          // Даты исходов, проставленные при переносе из таблицы датой импорта, а не письма.
          estimated={fine.estimated_dates ?? []}
        />
      </section>

      {/* Сумма удержания живёт только вместе с самой отметкой: снятая галочка
          обнуляет её, и «взыскано 0 €» без взыскания не появится. */}
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-3 text-sm font-semibold">{t(locale, "fineChargedToDriver")}</p>
        {editable ? (
          <form
            action={async (formData: FormData) => {
              "use server";
              await setFineCharge(fine.id, formData);
            }}
            className="space-y-2"
          >
            <label className="flex min-h-11 items-center gap-3 text-sm">
              <input
                type="checkbox"
                name="charged_to_driver"
                value="1"
                defaultChecked={fine.charged_to_driver}
                className="size-5 rounded"
              />
              {t(locale, "fineChargedToDriver")}
            </label>
            <div>
              <Label htmlFor="charged_amount">{t(locale, "fineChargedAmount")} (€)</Label>
              <Input
                id="charged_amount"
                name="charged_amount"
                inputMode="decimal"
                defaultValue={fine.charged_amount == null ? "" : String(fine.charged_amount)}
              />
            </div>
            <SubmitButton variant="secondary" className="w-full">
              {t(locale, "save")}
            </SubmitButton>
          </form>
        ) : (
          <p className="text-sm text-muted-foreground">
            {fine.charged_to_driver
              ? fine.charged_amount != null
                ? euro(fine.charged_amount)
                : t(locale, "fineChargedToDriver")
              : "—"}
          </p>
        )}
      </section>

      <FineFiles orgId={orgId} fineId={fine.id} files={files} urls={fileUrls} locale={locale} canEdit={editable} />

      {/* Правка свёрнута: карточку открывают, чтобы посмотреть штраф, а не
          переписывать его. Развернул — та же форма, что и при заведении. */}
      {editable && (
        <details className="rounded-2xl bg-card shadow-sm">
          <summary className="cursor-pointer list-none p-4 text-sm font-semibold">
            {t(locale, "fineEdit")}
          </summary>
          <div className="px-1 pb-1">
            <FineForm
              vehicles={lookup.vehicles.map((v) => ({
                id: v.id,
                label: v.plate_number,
                archived: v.is_archived,
              }))}
              people={lookup.people.map((p) => ({
                id: p.id,
                label: p.full_name,
                archived: Boolean(p.archived_at),
              }))}
              fine={{
                id: fine.id,
                vehicle_id: fine.vehicle_id ?? "",
                plate_text: fine.plate_text,
                location: fine.location,
                speed_excess_kmh: fine.speed_excess_kmh,
                secondary_kind: fine.secondary_kind,
                occurred_at: momentInTz(fine.occurred_at, tz),
                kind: fine.kind,
                amount: fine.amount,
                authority: fine.authority,
                case_number: fine.case_number,
                received_on: fine.received_on,
                hearing_due_on: fine.hearing_due_on,
                payment_due_on: fine.payment_due_on,
                note: fine.note,
              }}
            />
          </div>
        </details>
      )}

      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <p className="mb-3 text-sm font-semibold">{t(locale, "dmgHistory")}</p>
        {events.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t(locale, "historyNone")}</p>
        ) : (
          <ul className="space-y-1.5 text-sm">
            {events.map((e) => (
              <li key={e.id} className="flex flex-wrap items-baseline gap-2">
                <span className="text-xs text-muted-foreground">
                  {formatDateTime(e.created_at, tz, locale)}
                </span>
                <span>{eventText(e, locale)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Ошибочный штраф помечается, а не стирается. Удаление — узкая дверь:
          только запись без файлов и без единой даты исхода (страж в базе). */}
      {/* Обратный путь у пометки: ошиблись, пометив ошибочным, — вернуть в работу. */}
      {canEdit && voided && (
        <section className="rounded-2xl bg-card p-4 shadow-sm">
          <UnvoidFineButton fineId={fine.id} />
        </section>
      )}

      {canEdit && !voided && (
        <section className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
          {/* Обратный путь у истории: старый долг возвращают в работу, случайно
              заведённое руками — убирают в историю. */}
          <form
            action={async () => {
              "use server";
              await setFineHistory(fine.id, !fine.is_history);
            }}
          >
            <SubmitButton variant="secondary" className="w-full">
              {t(locale, fine.is_history ? "fineHistoryToWork" : "fineHistoryToHistory")}
            </SubmitButton>
          </form>
          <VoidDialog fineId={fine.id} />
          {files.length === 0 && !fine.forwarded_on && !fine.paid_on && !fine.appealed_on && (
            <DeleteFineButton fineId={fine.id} />
          )}
        </section>
      )}
    </div>
  );
}
