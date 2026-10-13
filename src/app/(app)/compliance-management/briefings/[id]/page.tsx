// Карточка инструктажа (§ 7.3 спека): шапка записи, ведомость и все обратные
// пути — обход, закрытие, пересбор состава, аннулирование, удаление черновика.
//
// Кнопки показываются по состоянию записи, а не всегда: закрытую ведомость не
// правят (стражи 153 откажут), и интерфейс не должен обещать того, чего не даст.
import { ScanLink } from "@/components/briefings/scan-link";
import { localizedBriefingTitle, standardBriefingContent } from "@/lib/briefings/title-i18n";
import { notFound, redirect } from "next/navigation";
import {
  getSessionContext,
  hasModuleAccess,
  hasModuleEditRight,
  isAdmin,
  canEditModule,
} from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { createClient } from "@/lib/supabase/server";
import { getSignedUrls } from "@/lib/storage/client";
import { readAll } from "@/lib/supabase/paged";
import { resolveLocale, t, tFormat, type Locale } from "@/lib/i18n/messages";
import { formatDate, formatDateTime, todayIn } from "@/lib/i18n/datetime";
import { getBriefing, getRoundList } from "@/lib/briefings/query";
import { listTemplates } from "@/lib/briefings/template-copy-server";
import { pickTemplate } from "@/lib/briefings/template-library";
import { BriefingCardActions } from "@/components/briefings/card-actions";
import { ParticipantRemoveButton } from "@/components/briefings/participant-remove";
import { PaperSheetUpload } from "@/components/briefings/paper-sheet-upload";
import { isPaperSignaturePath, isSheetScanPath, paperSourcePath } from "@/lib/briefings/paper-scan";
import {
  BRIEFING_CATEGORY_KEY as CATEGORY_KEY,
  BRIEFING_PARTICIPANT_STATUS_KEY as PARTICIPANT_STATUS_KEY,
  BRIEFING_STATUS_KEY,
} from "@/lib/briefings/labels";
import { JOB_ROLE_KEY } from "@/lib/personnel/job-roles";

export default async function BriefingCardPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ close?: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "compliance")) {
    redirect(homePath(session));
  }
  const { id } = await params;
  const locale: Locale = resolveLocale(session.profile?.locale);
  const canEdit = canEditModule(session, "compliance");
  const supabase = await createClient();
  const orgId = session.organization.id;
  // Пояс организации берём здесь: внутри разметки TypeScript уже не видит
  // проверку на null выше.
  const tz = session.organization.timezone;

  const [briefing, roster] = await Promise.all([
    getBriefing(supabase, orgId, id),
    getRoundList(supabase, orgId, id),
  ]);
  if (!briefing) notFound();

  const alive = roster.filter((r) => r.status !== "voided");
  const done = alive.filter((r) => r.status === "signed" || r.status === "paper").length;
  const pendingCount = alive.filter((r) => r.status === "pending").length;
  const minors = alive.filter((r) => r.cycle_months === 6).length;
  const hasSignatures = roster.some((r) => r.status !== "pending");

  // Ссылка на материал (спек § 7.3 и порядок работы: презентацию раздаёт сам
  // менеджер, ссылкой из программы). Без неё загруженный файл недостижим — его
  // имя печаталось в Nachweis, а открыть было нечем.
  // Отдельным запросом, а не общей волной: путь известен только ПОСЛЕ чтения
  // записи. Запрос уходит лишь когда материал есть, и через getSignedUrls —
  // он не бросает исключение на испорченном пути, то есть один плохой путь не
  // уронит всю карточку.
  const materialUrl = briefing.material_path
    ? (await getSignedUrls("documents", [briefing.material_path])).get(briefing.material_path)
    : undefined;

  // Ссылки на бумажные сканы — тем же приёмом. Пометка в Nachweis велит
  // «показать файл отдельно», значит путь к файлу обязан быть хоть на одном
  // экране: собранная как улика бумага, которую нельзя открыть, доказательством
  // не является. Пачкой: у ведомости таких строк может быть много.
  // Откуда взят материал (166). Запрос уходит ТОЛЬКО когда след редакции есть:
  // у своего файла спрашивать нечего. Заодно смотрим, не вышла ли с тех пор
  // редакция новее — это тихая пометка, а не подмена: закрытая ведомость
  // неизменяема, и материал в ней остаётся тем, по которому учили.
  const templates = briefing.material_template_id ? await listTemplates(supabase) : [];
  const usedTemplate = templates.find((x) => x.id === briefing.material_template_id) ?? null;
  const hasNewerEdition = Boolean(
    usedTemplate &&
      pickTemplate(templates, {
        category: usedTemplate.category,
        variant: usedTemplate.variant,
        locale: usedTemplate.locale,
      })?.id !== usedTemplate.id,
  );

  // Скан на одного — ссылкой в его строке; скан ЛИСТА на всю ведомость (200) —
  // одной ссылкой над списком, а не сорок раз одним и тем же файлом.
  // У фото только подписи (13.10) ссылка ведёт на ИСХОДНЫЙ кадр: вырезку и так
  // видно в документе, а лист, с которого она снята, больше нигде не показан.
  const isPdfPath = (p: string) => /\.pdf$/i.test(p);
  const scanFile = (p: string) => (isPaperSignaturePath(p) ? paperSourcePath(p) : p);
  const scanPaths = alive
    .map((r) => r.signature_path)
    .filter((p): p is string => Boolean(p?.includes("/paper-")))
    .map(scanFile);
  const sheetPaths = [
    ...new Set(
      alive
        .filter((r) => r.status === "paper")
        .map((r) => r.signature_path)
        .filter((p): p is string => isSheetScanPath(p)),
    ),
  ];
  // Когда лист загрузили — время отметки строк «на бумаге» (ставит база при
  // отметке). Это служебная пометка, а не момент инструктажа (DT2).
  const sheetUploadedOn = new Map<string, string>();
  for (const r of alive) {
    if (r.status === "paper" && r.signature_path && isSheetScanPath(r.signature_path) && r.signed_at) {
      if (!sheetUploadedOn.has(r.signature_path)) sheetUploadedOn.set(r.signature_path, r.signed_at);
    }
  }
  const allScanPaths = [...scanPaths, ...sheetPaths];
  const scanUrls =
    allScanPaths.length > 0 ? await getSignedUrls("signatures", allScanPaths) : new Map<string, string>();
  const isPeople = briefing.participant_mode === "people";

  // Отсутствие даты рождения по строке ведомости не видно: в ней лежит уже
  // посчитанный цикл, и 12 месяцев у человека без даты неотличимы от 12 у
  // совершеннолетнего. Поэтому — отдельный короткий запрос, иначе подсказка
  // была бы ложной.
  const employeeIds = alive.map((r) => r.employee_id);
  // Считаем чанками по 200: `in (…)` на тысячу идентификаторов даёт URL в
  // десятки килобайт, и Kong отвечает 414 — подсказка исчезла бы именно у
  // большой компании, которой она нужнее всего.
  // И различаем «таких нет» (0) от «не смогли проверить» (null): показывать
  // ноль при сбое значит тихо снять предупреждение.
  let noBirthDate: number | null = 0;
  for (let i = 0; i < employeeIds.length; i += 200) {
    const chunk = employeeIds.slice(i, i + 200);
    const withoutBirth = await readAll<{ id: string }>((a, b) =>
      supabase
        .from("employees")
        .select("id")
        .eq("organization_id", orgId)
        .in("id", chunk)
        .is("birth_date", null)
        .order("id")
        .range(a, b),
    );
    if (withoutBirth.error) {
      console.error("BriefingCardPage: проверка дат рождения не удалась", withoutBirth.error.message);
      noBirthDate = null;
      break;
    }
    noBirthDate = (noBirthDate ?? 0) + withoutBirth.data.length;
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h1 className="page-title">{localizedBriefingTitle(briefing.title, locale)}</h1>
        <p className="text-sm text-muted-foreground">
          {t(locale, CATEGORY_KEY[briefing.category])} ·{" "}
          <span className="tabular-nums">{formatDate(briefing.briefing_date, "UTC", locale)}</span>
          {/* Продолжительность необязательна (156): без значения не печатаем ни
              число, ни слово «мин» — иначе в шапке повисает «· мин» без цифры. */}
          {briefing.duration_minutes ? (
            <>
              {" · "}
              <span className="tabular-nums">{briefing.duration_minutes}</span>{" "}
              {t(locale, "minutesShort")}
            </>
          ) : null}
        </p>
        <p className="text-sm text-muted-foreground">
          {t(locale, "briefingFormInstructor")}: {briefing.instructor_name}
          {briefing.instructor_role ? ` · ${briefing.instructor_role}` : ""}
        </p>
        {/* Бумажный лист (DT2): когда инструктаж прошёл — момент, который
            поставил проводивший при закрытии, — и когда он подписал закрытие. */}
        {briefing.held_at && (
          <p className="text-sm tabular-nums">
            {tFormat(locale, "briefingHeldAtLabel", { date: formatDateTime(briefing.held_at, tz, locale) })}
          </p>
        )}
        {briefing.instructor_signed_at && (
          <p className="text-xs tabular-nums text-muted-foreground">
            {t(locale, "briefingInstructorSign")} ·{" "}
            {tFormat(locale, "briefingNachweisInstructorSigned", {
              date: formatDateTime(briefing.instructor_signed_at, tz, locale),
            })}
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          {briefing.job_roles.map((r) => t(locale, JOB_ROLE_KEY[r])).join(" · ")}
        </p>
        <p className="text-sm font-medium tabular-nums">
          {tFormat(locale, "briefingSignedOf", { done, total: alive.length })} ·{" "}
          {t(locale, BRIEFING_STATUS_KEY[briefing.status])}
        </p>
      </div>

      {/* Почему кнопок нет (BS7): без причины «только просмотр» выглядит как
          поломка. Право есть, а подписка только для чтения — другая причина. */}
      {!canEdit && briefing.status === "draft" && (
        <p className="rounded-2xl border border-dashed border-border p-3 text-sm text-muted-foreground">
          {t(locale, hasModuleEditRight(session, "compliance") ? "briefingSubReadOnly" : "briefingViewOnly")}
        </p>
      )}

      {briefing.status === "annulled" && briefing.annul_reason && (
        <p className="rounded-2xl border border-danger/40 bg-danger/10 p-3 text-sm text-danger">
          {t(locale, "briefingStatusAnnulled")}: {briefing.annul_reason}
        </p>
      )}

      {briefing.content_summary && (
        <p className="whitespace-pre-line rounded-2xl bg-card p-4 text-sm shadow-sm">
          {standardBriefingContent(briefing.content_summary, locale) ?? briefing.content_summary}
        </p>
      )}

      {/* Материал: обычной ссылкой <a> на подписанный адрес хранилища — это не
          страница приложения, клиентская навигация тут не при чём. Файл есть, а
          ссылка не подписалась — говорим это, а не показываем пустоту. */}
      {briefing.material_name && (
        <div className="space-y-1 rounded-2xl bg-card p-4 text-sm shadow-sm">
          <p>
            <span className="text-muted-foreground">{t(locale, "briefingCardMaterial")}: </span>
            {materialUrl ? (
              <a href={materialUrl} target="_blank" rel="noopener noreferrer" className="underline">
                {briefing.material_name}
              </a>
            ) : (
              <span>
                {briefing.material_name} · {t(locale, "briefingMaterialUnavailable")}
              </span>
            )}
          </p>
          {usedTemplate && (
            <p className="text-xs tabular-nums text-muted-foreground">
              {tFormat(locale, "briefingCardTemplate", {
                date: formatDate(usedTemplate.edition_date, "UTC", locale),
                version: usedTemplate.version_label,
              })}
              {hasNewerEdition ? ` · ${t(locale, "briefingCardTemplateNewer")}` : ""}
            </p>
          )}
        </div>
      )}

      {(minors > 0 || noBirthDate === null || (noBirthDate ?? 0) > 0) && (
        <div className="space-y-1 rounded-2xl border border-dashed border-border p-3">
          {minors > 0 && (
            <p className="text-xs tabular-nums text-muted-foreground">
              {tFormat(locale, "briefingCardMinors", { n: minors })}
            </p>
          )}
          {noBirthDate !== null && noBirthDate > 0 && (
            <p className="text-xs tabular-nums text-muted-foreground">
              {tFormat(locale, "briefingCardNoBirthDate", { n: noBirthDate })}
            </p>
          )}
          {/* Проверка не прошла — говорим об этом, а не показываем ноль:
              тихо снятое предупреждение хуже отсутствующего. */}
          {noBirthDate === null && (
            <p className="text-xs text-muted-foreground">{t(locale, "briefingCardBirthCheckFailed")}</p>
          )}
        </div>
      )}

      <BriefingCardActions
        openClose={(await searchParams).close === "1"}
        briefingId={briefing.id}
        status={briefing.status}
        // Тема нужна шагу закрытия: «опасные вещества» закрываются только очно
        // (§ 14 Abs. 2 GefStoffV), и человек должен узнать это ДО отправки, а не
        // от отказа базы.
        category={briefing.category}
        canEdit={canEdit}
        // Приёмная (на одного) и поимённая (200) ведомости не пересобираются
        // по должностям — действие откажет, и кнопку показывать нельзя.
        isHire={Boolean(briefing.hire_employee_id) || isPeople}
        pendingCount={pendingCount}
        aliveCount={alive.length}
        hasSignatures={hasSignatures}
        paperSheet={sheetPaths.length > 0}
        instructorName={briefing.instructor_name}
        briefingDate={briefing.briefing_date}
        today={todayIn(tz)}
        labels={{
          round: t(locale, "briefingCardRoundBtn"),
          close: t(locale, "briefingCardClose"),
          exportNachweis: t(locale, "briefingCardExport"),
          exporting: t(locale, "briefingExporting"),
          recompose: t(locale, "briefingCardRecompose"),
          annul: t(locale, "briefingCardAnnul"),
          annulReason: t(locale, "briefingAnnulReason"),
          delete: t(locale, "delete"),
          more: t(locale, "more"),
          confirm: t(locale, "confirm"),
          cancel: t(locale, "cancel"),
          closeDialog: {
            title: t(locale, "briefingCloseTitle"),
            mode: t(locale, "briefingCloseMode"),
            modePraesenz: t(locale, "briefingModePraesenz"),
            modeVideoLive: t(locale, "briefingModeVideoLive"),
            modeMaterialTalk: t(locale, "briefingModeMaterialTalk"),
            comprehension: t(locale, "briefingCloseComprehension"),
            questions: t(locale, "briefingCloseQuestions"),
            note: t(locale, "briefingCloseNote"),
            pendingLeftTemplate: t(locale, "briefingClosePendingLeft"),
            markRest: t(locale, "briefingCloseMarkRest"),
            reasonPlaceholder: t(locale, "briefingReasonPlaceholder"),
            submit: t(locale, "briefingCardClose"),
            immutableHint: t(locale, "briefingClosedImmutable"),
            cancel: t(locale, "cancel"),
            heldTitle: t(locale, "briefingHeldTitle"),
            heldHint: t(locale, "briefingHeldHint"),
            heldDate: t(locale, "briefingFormDate"),
            heldTime: t(locale, "briefingHeldTime"),
            instructorSign: t(locale, "briefingInstructorSign"),
            instructorSignHint: t(locale, "briefingInstructorSignHint"),
            heldRequired: t(locale, "briefingHeldRequired"),
          },
        }}
      />

      {/* Один скан бумажного листа на всю ведомость (200): только черновику,
          только с правом записи и пока есть кого отмечать. */}
      {canEdit && briefing.status === "draft" && pendingCount > 0 && (
        <PaperSheetUpload
          orgId={orgId}
          briefingId={briefing.id}
          pending={alive.filter((r) => r.status === "pending").map((r) => ({ id: r.id, name: r.employee_name }))}
          labels={{
            title: t(locale, "briefingSheetTitle"),
            hint: t(locale, "briefingSheetHint"),
            file: t(locale, "briefingSheetFile"),
            fileHint: t(locale, "briefingSheetFileHint"),
            submit: t(locale, "briefingSheetSubmit"),
            done: t(locale, "briefingSheetDone"),
            pick: t(locale, "briefingSheetPick"),
            all: t(locale, "briefingSheetAll"),
            pickRequired: t(locale, "briefingSheetPickRequired"),
          }}
        />
      )}

      {sheetPaths.length > 0 && (
        <p className="rounded-2xl bg-card p-4 text-sm shadow-sm">
          <span className="text-muted-foreground">{t(locale, "briefingSheetScans")}: </span>
          {sheetPaths.map((path, i) => (
            <span key={path}>
              {i > 0 ? " · " : ""}
              {scanUrls.get(path) ? (
                <ScanLink url={scanUrls.get(path)!} pdf={isPdfPath(path)} name={`scan-${i + 1}.pdf`}>
                  {t(locale, "briefingCardScan")} {sheetPaths.length > 1 ? i + 1 : ""}
                </ScanLink>
              ) : (
                <span>{t(locale, "briefingMaterialUnavailable")}</span>
              )}
              {/* День загрузки — служебная пометка (DT2), не день инструктажа. */}
              {sheetUploadedOn.get(path) ? (
                <span className="text-xs tabular-nums text-muted-foreground">
                  {" "}
                  ({tFormat(locale, "briefingSheetUploadedOn", {
                    date: formatDate(sheetUploadedOn.get(path)!, tz, locale),
                  })})
                </span>
              ) : null}
            </span>
          ))}
        </p>
      )}

      <section className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          {/* «Участники», а не «Должности»: ниже — люди, а не должности (29.09). */}
          {t(locale, "briefingStepPeople")} · {alive.length}
        </p>
        {alive.map((row) => (
          <div key={row.id} className="flex items-center justify-between gap-2 rounded-2xl bg-card p-3 shadow-sm">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{row.employee_name}</p>
              <p className="text-xs text-muted-foreground">
                {t(locale, JOB_ROLE_KEY[row.job_role])}
                {row.cycle_months === 6 ? " · 6" : ""}
                {/* Причина — только у отсутствовавшего. Она печаталась у любого
                    статуса, и человек, подписавший позже, выглядел как
                    «Подписал · krank». */}
                {row.status === "absent" && row.absent_reason ? ` · ${row.absent_reason}` : ""}
              </p>
            </div>
            <span className="shrink-0 text-xs text-muted-foreground">
              {t(locale, PARTICIPANT_STATUS_KEY[row.status])}
              {/* Дата — в поясе организации, как в документе. Нарезка ISO давала
                  UTC, и подпись после 01:00 по Берлину показывалась вчерашней —
                  карточка спорила с Nachweis. */}
              {/* Подпись на бумажном листе получает момент, когда инструктаж
                  прошёл (DT2); день загрузки скана — над списком служебной
                  пометкой. */}
              {row.status === "paper" && isSheetScanPath(row.signature_path) && briefing.held_at
                ? ` · ${formatDate(briefing.held_at, tz, locale)}`
                : row.signed_at
                  ? ` · ${formatDate(row.signed_at, tz, locale)}`
                  : ""}
              {/* Бумажный скан открывается ссылкой: собранная как улика бумага,
                  до которой нет пути, доказательством не является — а пометка в
                  Nachweis прямо велит показать этот файл. */}
              {row.signature_path && !isSheetScanPath(row.signature_path) && scanUrls.get(scanFile(row.signature_path)) ? (
                <>
                  {" · "}
                  <ScanLink
                    url={scanUrls.get(scanFile(row.signature_path))!}
                    pdf={isPdfPath(row.signature_path)}
                    name="scan.pdf"
                  >
                    {t(locale, isPaperSignaturePath(row.signature_path) ? "briefingCardSignaturePhoto" : "briefingCardScan")}
                  </ScanLink>
                </>
              ) : null}
            </span>
            {/* Поимённая ведомость: лишнего человека убирают по одному (F7). */}
            {canEdit && isPeople && briefing.status === "draft" && row.status === "pending" && (
              <ParticipantRemoveButton
                briefingId={briefing.id}
                participantId={row.id}
                name={row.employee_name}
                label={t(locale, "briefingParticipantRemove")}
                confirmText={t(locale, "briefingParticipantRemoveConfirm")}
              />
            )}
          </div>
        ))}
      </section>
    </div>
  );
}
