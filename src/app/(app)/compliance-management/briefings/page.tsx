// Обзор раздела «Инструктажи» (спек 28.09, § 4.1). Первым экраном — две крупные
// кнопки групп: «Einarbeitung» (при приёме) и «Jährliche Unterweisung»
// (ежегодно), у каждой одна строка-счётчик из той же карты покрытия, что и
// долги ниже. Дальше, как раньше: что горит (долги) → кто чем не закрыт (карта
// покрытия) → «Свой инструктаж» → список ведомостей (он про прошлое).
//
// Кнопки групп видны и праву «просмотр»: внутри групп есть «Скачать».
// Библиотека отдельной ссылкой ушла — всё, что она давала, теперь в группах
// (маршрут /library отвечает редиректом).
import { localizedBriefingTitle } from "@/lib/briefings/title-i18n";
import { Fragment } from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin, canEditModule, canOpenEmployeeCard } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { createClient } from "@/lib/supabase/server";
import { readAll } from "@/lib/supabase/paged";
import { todayIn, formatDate } from "@/lib/i18n/datetime";
import { resolveLocale, t, tFormat, type Locale } from "@/lib/i18n/messages";
import { getCoverage, listBriefings, type BriefingListRow } from "@/lib/briefings/query";
import {
  coverageMap,
  COVERAGE_BUCKET_ORDER,
  type CoverageBucket,
  type CoverageCell,
  type CoverageRowOut,
} from "@/lib/briefings/coverage";
import { MANDATORY_CATEGORIES } from "@/lib/briefings/presets";
import { BRIEFING_CATEGORY_KEY as CATEGORY_KEY, BRIEFING_STATUS_KEY as STATUS_KEY } from "@/lib/briefings/labels";
import { groupCounters } from "@/lib/briefings/group-status";
import { BriefingGroupTiles } from "@/components/briefings/group-tiles";

/** Короткие имена колонок карты покрытия — полные названия тем не влезают. */
const COLUMN_KEY: Partial<Record<string, string>> = {
  gesamtunterweisung: "briefingColGesamt",
  datenschutz: "briefingColDatenschutz",
  gleichbehandlung: "briefingColAgg",
  ausweispflicht: "briefingColAusweis",
  fahrer_jahresunterweisung: "briefingColFahrerJahr",
};
import { JOB_ROLE_KEY } from "@/lib/personnel/job-roles";
import type { JobRole } from "@/types/database";

/** Даты в карте — днями без времени, поэтому формат считается в UTC. */
const DAY_TZ = "UTC";

const BUCKET_KEY: Record<CoverageBucket, string> = {
  driver: "briefingCoverageGroupDriver",
  workshop: "briefingCoverageGroupWorkshop",
  office: "briefingCoverageGroupOffice",
};

/** Подпись состояния клетки — теми же словами, что и в карточке сотрудника. */
const CELL_LABEL_KEY: Record<CoverageCell["status"], string> = {
  ok: "briefingCoverageOk",
  due_soon: "empBriefingDueSoon",
  overdue: "empBriefingOverdue",
  never: "empBriefingNotDone",
  n_a: "briefingCoverageNa",
};

// Цвета — общие для всего приложения: красный «надо сейчас», жёлтый «скоро»,
// зелёный «закрыто». «Никогда» красное наравне с просроченным: § 12 ArbSchG
// требует инструктаж ДО начала работы, отсрочки у него нет.
const CELL_TONE: Record<CoverageCell["status"], string> = {
  ok: "bg-success/15 text-success",
  due_soon: "bg-warning/15 text-warning",
  overdue: "bg-danger/15 text-danger",
  never: "bg-danger/15 text-danger",
  // Тема этому человеку не положена (тема 8 у не-водителя): тихий прочерк.
  n_a: "text-muted-foreground",
};

function rolesLine(roles: JobRole[], locale: Locale): string {
  return roles.map((r) => t(locale, JOB_ROLE_KEY[r])).join(" · ");
}

/**
 * Ссылка клетки: годовую тему проводят общей ведомостью, разовые три
 * оформляются приёмным потоком в карточке человека — это разные экраны, и
 * отправить «защиту данных» в общую форму значило бы завести ведомость, которую
 * потом придётся аннулировать.
 */
function cellHref(cell: CoverageCell, employeeId: string): string {
  return cell.action === "run"
    ? `/compliance-management/briefings/new?category=${cell.category}&employee=${employeeId}`
    : `/employees/${employeeId}?add=briefing`;
}

function CellBody({ cell, locale }: { cell: CoverageCell; locale: Locale }) {
  // Вторая строка — то, что человек на самом деле спрашивает у клетки: у
  // годовой темы «до какого числа действует», у разовой — «когда подписал».
  const day = cell.nextDueOn ?? cell.lastOn;
  // Подпись под бланком другой должности (DT3) — своими словами, красным как
  // годовой долг; тема 8 в первый год (DT5) — спокойное «провести до» без
  // цвета, пока до срока больше 30 дней.
  const label = cell.otherForm
    ? "briefingOtherForm"
    : (cell.status === "due_soon" && !cell.lastOn) || cell.firstDue
      ? "briefingFirstDue"
      : CELL_LABEL_KEY[cell.status];
  const tone = cell.firstDue ? "bg-muted text-muted-foreground" : CELL_TONE[cell.status];
  return (
    <>
      <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${tone}`}>{t(locale, label)}</span>
      {day && (
        <span className="mt-0.5 block text-[11px] tabular-nums text-muted-foreground">
          {formatDate(day, DAY_TZ, locale)}
        </span>
      )}
    </>
  );
}

function Cell({
  cell,
  employeeId,
  locale,
  canEdit,
  canCard,
}: {
  cell: CoverageCell;
  employeeId: string;
  locale: Locale;
  canEdit: boolean;
  /** Открывается ли карточка сотрудника этому человеку (`canOpenEmployeeCard`). */
  canCard: boolean;
}) {
  // Без права на изменение клетка остаётся видимой, но не кликается: обещать
  // кнопку, которая откажет, хуже, чем её не показывать. Разовые темы оформляются
  // только в карточке сотрудника, а в раздел «Инструктажи» её право не входит
  // (17.11.2026: клик молча уводил на домашний экран) — без карточки это тоже текст.
  if (!canEdit || (cell.action !== "run" && !canCard) || (cell.status === "ok" && !cell.firstDue) || cell.status === "n_a") {
    return (
      <span className="block">
        <CellBody cell={cell} locale={locale} />
      </span>
    );
  }
  return (
    <Link
      href={cellHref(cell, employeeId)}
      className="block rounded-lg outline-offset-2"
      title={t(locale, cell.action === "run" ? "briefingCoverageRun" : "briefingCoverageHireCell")}
    >
      <CellBody cell={cell} locale={locale} />
    </Link>
  );
}

function BriefingRow({ row, locale }: { row: BriefingListRow; locale: Locale }) {
  const done = row.counts.signed + row.counts.paper;
  const total = done + row.counts.pending + row.counts.absent;
  const tone =
    row.status === "annulled"
      ? "bg-muted text-muted-foreground"
      : row.status === "closed"
        ? "bg-success/15 text-success"
        : "bg-warning/15 text-warning";

  return (
    <Link prefetch={false}
      href={`/compliance-management/briefings/${row.id}`}
      className="flex items-center justify-between gap-3 rounded-2xl bg-card p-4 shadow-sm"
    >
      <div className="min-w-0">
        <p className="truncate font-medium">{localizedBriefingTitle(row.title, locale)}</p>
        <p className="text-xs text-muted-foreground">
          {t(locale, CATEGORY_KEY[row.category])} · <span className="tabular-nums">{formatDate(row.briefing_date, DAY_TZ, locale)}</span>
          {row.job_roles.length > 0 ? ` · ${rolesLine(row.job_roles, locale)}` : ""}
        </p>
        <p className="mt-0.5 text-xs tabular-nums text-muted-foreground">
          {tFormat(locale, "briefingSignedOf", { done, total })}
        </p>
      </div>
      <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${tone}`}>
        {t(locale, STATUS_KEY[row.status])}
      </span>
    </Link>
  );
}

export default async function BriefingsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "compliance")) {
    redirect(homePath(session));
  }
  const locale = resolveLocale(session.profile?.locale);
  const canEdit = canEditModule(session, "compliance");
  // Карточка закрыта для «только Compliance»: имена в карте покрытия тогда текстом.
  const canCard = canOpenEmployeeCard(session);
  const supabase = await createClient();
  const orgId = session.organization.id;
  const today = todayIn(session.organization.timezone);

  // Три независимые выборки — одной волной, не ступенями. Имена читаются
  // отдельно: `getCoverage` отдаёт штат в форме правил (без ФИО), а карте нужно
  // показать человека, а не uuid.
  const [rows, coverage, names] = await Promise.all([
    listBriefings(supabase, orgId),
    getCoverage(supabase, orgId, today),
    readAll<{ id: string; full_name: string }>((a, b) =>
      supabase.from("employees").select("id, full_name").eq("organization_id", orgId).order("id").range(a, b),
    ),
  ]);
  if (names.error) console.error("BriefingsPage: имена сотрудников не прочитаны", names.error.message);
  const nameOf = new Map(names.data.map((e) => [e.id, e.full_name]));

  const { never, overdue, dueSoon, uncoveredRoles } = coverage.gaps;
  // Один человек может дать пробел сразу в нескольких обязательных темах — считаем
  // людей, а не строк, иначе цифра на свёрнутом заголовке разойдётся с долгами выше.
  const gapCount = new Set([...never, ...overdue, ...dueSoon]).size;
  const map = coverageMap(coverage.employees, coverage.rows, today);
  const counters = groupCounters(map);
  const groups = COVERAGE_BUCKET_ORDER.map(
    (bucket) => [bucket, map.rows.filter((r) => r.bucket === bucket)] as const,
  ).filter(([, list]) => list.length > 0);

  // Приёмных ведомостей по четыре на каждого новичка: при тридцати приёмах за
  // год их сто двадцать против десятка настоящих годовых. В общем списке они
  // похоронили бы именно то, что спрашивает проверка, поэтому стоят отдельной
  // свёрнутой группой — не спрятаны, но и не мешают.
  // Поимённые ведомости на одного человека (DT8) — такие же «одиночки», как
  // приёмные: сворачиваются в свою группу, иначе похоронили бы общие.
  const isSingle = (r: BriefingListRow) =>
    r.participant_mode === "people" && r.counts.pending + r.counts.signed + r.counts.paper + r.counts.absent === 1;
  // В основном списке — только проведённые (решение владельца 28.09: незаконченное
  // там не нужно). Черновики и аннулированные — своими свёрнутыми группами внизу:
  // черновик надо уметь найти, чтобы довести, удалить или аннулировать.
  const done = rows.filter((r) => r.status === "closed");
  const drafts = rows.filter((r) => r.status === "draft");
  const annulled = rows.filter((r) => r.status === "annulled");
  const ordinary = done.filter((r) => !r.hire_employee_id && !isSingle(r));
  const hire = done.filter((r) => r.hire_employee_id);
  const single = done.filter((r) => !r.hire_employee_id && isSingle(r));
  const hasDebts =
    never.length > 0 || overdue.length > 0 || dueSoon.length > 0 || uncoveredRoles.length > 0;

  const nameFor = (row: CoverageRowOut) => nameOf.get(row.employeeId) ?? "—";

  return (
    <div className="space-y-4">
      <h1 className="page-title">{t(locale, "briefingsSection")}</h1>

      {/* Две группы — первым экраном, две колонки даже на 390 px. Строка под
          названием — из той же карты покрытия, что долги ниже. */}
      <BriefingGroupTiles locale={locale} counters={counters} />

      {hasDebts && (
        <section className="space-y-1 rounded-2xl border border-border bg-card p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t(locale, "briefingDebtsTitle")}
          </p>
          {overdue.length > 0 && (
            <p className="text-sm tabular-nums text-danger">
              {tFormat(locale, "briefingDebtOverdue", { n: overdue.length })}
            </p>
          )}
          {never.length > 0 && (
            <p className="text-sm tabular-nums text-danger">
              {tFormat(locale, "briefingDebtNever", { n: never.length })}
            </p>
          )}
          {dueSoon.length > 0 && (
            <p className="text-sm tabular-nums text-warning">
              {tFormat(locale, "briefingDebtDueSoon", { n: dueSoon.length })}
            </p>
          )}
          {/* Должности, по которым нет ни одного инструктажа: напоминания о них
              молчат по построению (иначе новая компания краснеет в первый день),
              и это единственное место, где о них скажут. */}
          {uncoveredRoles.length > 0 && (
            <p className="text-sm text-muted-foreground">
              {tFormat(locale, "briefingUncoveredRoles", { roles: rolesLine(uncoveredRoles, locale) })}
            </p>
          )}
        </section>
      )}

      {/* Карта покрытия: строки — работающие сотрудники по группам должностей,
          колонки — четыре обязательные темы. На телефоне таблица из пяти колонок
          нечитаема, поэтому там те же данные идут карточками. Свёрнута по умолчанию
          (решение владельца 21.09): с порога пугает размером, а долги — уже выше,
          в отдельном блоке. Свёрнутый заголовок всё равно называет число людей с
          пробелом, чтобы «свёрнуто» не значило «неизвестно». */}
      <details className="space-y-3 rounded-2xl border border-border bg-card p-4 shadow-sm">
        <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          <span>{t(locale, "briefingCoverageTitle")}</span>
          <span className="normal-case tabular-nums text-muted-foreground">
            {tFormat(locale, "briefingCoverageGapsCount", { n: gapCount })}
          </span>
        </summary>

        {map.rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t(locale, "briefingCoverageEmpty")}</p>
        ) : (
          <>
            <div className="hidden overflow-x-auto sm:block">
              {/* Оболочка приложения шириной max-w-lg — таблица из пяти колонок в
                  неё впритык не входит, поэтому она в своём `overflow-x-auto`
                  (так же сделана таблица штрафов по водителям). Ширину держим
                  минимально возможной, чтобы прокрутка была в пару десятков
                  пикселей, а не в полтаблицы. */}
              <table className="w-full min-w-[520px] text-sm">
                <thead className="text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="p-2 font-medium">{t(locale, "employees")}</th>
                    {MANDATORY_CATEGORIES.map((category) => (
                      <th key={category} className="p-2 font-medium">
                        {/* Короткие имена колонок: полное название годовой темы —
                            шесть строк, и четвёртая колонка уезжала за край. */}
                        {t(locale, COLUMN_KEY[category] ?? CATEGORY_KEY[category])}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {groups.map(([bucket, list]) => (
                    <Fragment key={bucket}>
                      <tr className="border-t border-border bg-muted/40">
                        <td colSpan={MANDATORY_CATEGORIES.length + 1} className="p-2 text-[11px] uppercase tracking-wide text-muted-foreground">
                          {t(locale, BUCKET_KEY[bucket])}
                        </td>
                      </tr>
                      {list.map((row) => (
                        <tr key={row.employeeId} className="border-t border-border align-top">
                          <td className="p-2">
                            {canCard ? (
                              <Link prefetch={false} href={`/employees/${row.employeeId}`} className="font-medium">
                                {nameFor(row)}
                              </Link>
                            ) : (
                              <span className="font-medium">{nameFor(row)}</span>
                            )}
                            <span className="mt-0.5 block text-[11px] text-muted-foreground">
                              {t(locale, JOB_ROLE_KEY[row.jobRole])}
                            </span>
                          </td>
                          {row.cells.map((cell) => (
                            <td key={cell.category} className="p-2">
                              <Cell cell={cell} employeeId={row.employeeId} locale={locale} canEdit={canEdit} canCard={canCard} />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="space-y-3 sm:hidden">
              {groups.map(([bucket, list]) => (
                <div key={bucket} className="space-y-2">
                  <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
                    {t(locale, BUCKET_KEY[bucket])}
                  </p>
                  {list.map((row) => (
                    <div key={row.employeeId} className="rounded-xl border border-border p-3">
                      {canCard ? (
                        <Link prefetch={false} href={`/employees/${row.employeeId}`} className="block font-medium">
                          {nameFor(row)}
                        </Link>
                      ) : (
                        <span className="block font-medium">{nameFor(row)}</span>
                      )}
                      <p className="text-[11px] text-muted-foreground">{t(locale, JOB_ROLE_KEY[row.jobRole])}</p>
                      <div className="mt-2 space-y-1.5">
                        {row.cells.map((cell) => (
                          <div key={cell.category} className="flex items-start justify-between gap-2">
                            <span className="min-w-0 text-xs text-muted-foreground">
                              {t(locale, CATEGORY_KEY[cell.category])}
                            </span>
                            <span className="shrink-0 text-right">
                              <Cell cell={cell} employeeId={row.employeeId} locale={locale} canEdit={canEdit} canCard={canCard} />
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </>
        )}
      </details>

      {rows.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border p-4 text-sm text-muted-foreground">
          {t(locale, "briefingsEmptyHint")}
        </p>
      ) : (
        <div className="space-y-2">
          {ordinary.map((row) => (
            <BriefingRow key={row.id} row={row} locale={locale} />
          ))}

          {single.length > 0 && (
            <details className="rounded-2xl border border-border bg-card p-4 shadow-sm">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold">
                <span>{t(locale, "briefingsSingleGroup")}</span>
                <span className="text-xs tabular-nums text-muted-foreground">{single.length}</span>
              </summary>
              <div className="mt-3 space-y-2">
                {single.map((row) => (
                  <BriefingRow key={row.id} row={row} locale={locale} />
                ))}
              </div>
            </details>
          )}

          {hire.length > 0 && (
            <details className="rounded-2xl border border-border bg-card p-4 shadow-sm">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold">
                <span>{t(locale, "briefingsHireGroup")}</span>
                <span className="text-xs tabular-nums text-muted-foreground">{hire.length}</span>
              </summary>
              <div className="mt-3 space-y-2">
                {hire.map((row) => (
                  <BriefingRow key={row.id} row={row} locale={locale} />
                ))}
              </div>
            </details>
          )}

          {([["briefingsDraftsGroup", drafts], ["briefingsAnnulledGroup", annulled]] as const).map(
            ([key, list]) =>
              list.length > 0 && (
                <details key={key} className="rounded-2xl border border-border bg-card p-4 shadow-sm">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold">
                    <span>{t(locale, key)}</span>
                    <span className="text-xs tabular-nums text-muted-foreground">{list.length}</span>
                  </summary>
                  <div className="mt-3 space-y-2">
                    {list.map((row) => (
                      <BriefingRow key={row.id} row={row} locale={locale} />
                    ))}
                  </div>
                </details>
              ),
          )}
        </div>
      )}
    </div>
  );
}
