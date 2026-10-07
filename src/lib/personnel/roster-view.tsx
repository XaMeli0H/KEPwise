// Список «Сотрудники» — общий загрузчик и строка-карточка (ПК 03.10, задача 4).
//
// До 03.10 всё это жило в `employees/page.tsx`. На ПК список стоит слева от
// карточки колонкой (`employees/@list/default.tsx`), а страница раздела
// показывает обзор — и обе берут строки отсюда. Строка колонки — ТА ЖЕ
// серверная карточка, что на телефоне (`card(e)`): паритет информации по
// построению, i18n в клиент не уезжает. `cache()` — на `/employees` страницу
// и слот зовут в одном запросе, и сотрудники читаются один раз.
//
// Логика запросов и порядка — без изменений относительно страницы до выноса:
// одна волна запросов, `orderRoster`, те же классы и бейджи у карточки.
import "server-only";

import { cache } from "react";
import Link from "next/link";
import { todayIn, formatDate } from "@/lib/i18n/datetime";
import { readAll } from "@/lib/supabase/paged";
import { createClient } from "@/lib/supabase/server";
import { ActionError } from "@/lib/actions/action-error";
import { createAdminClient } from "@/lib/supabase/admin";
import { hasModuleAccess, isAdmin, canWrite, moduleEditRightIgnoringScope } from "@/lib/auth/session";
import { applicableItems, progressFor, requiredItems } from "@/lib/personnel/onboarding-config";
import { getOnboardingGroupRoles, getOnboardingItems } from "@/lib/personnel/onboarding-query";
import { isIntern } from "@/lib/personnel/internship";
import { orderRoster } from "@/lib/personnel/roster-order";
import { compareFleetNumbers } from "@/lib/fleet/sort";
import { dueForArchive, isLeaving } from "@/lib/personnel/leaving";
import { anniversaryPeople, birthdayPeople, todayIso, yearsLabel } from "@/lib/personnel/celebrations";
import { DOCUMENT_EXPIRY_WARN_DAYS, documentStatus } from "@/lib/personnel/documents";
import { addDays } from "@/lib/tourenplanung/week";
import { absentEmployeesInRange, type AbsencePeriod } from "@/lib/scheduling/absence";
import { employeePhotoSignedUrls } from "@/lib/personnel/sick-notes-server";
import { t, tFormat, resolveLocale } from "@/lib/i18n/messages";
import { JOB_ROLE_KEY } from "@/lib/personnel/job-roles";
import { isMobileDevice } from "@/lib/layout/desktop";
import type { Employee, EmployeeDocument, SessionContext } from "@/types/database";
import type { EmployeeCard, EmployeeStatus } from "@/components/personnel/employee-search-list";
import { InitialsAvatar } from "@/components/ui/initials-avatar";

export type RosterStatus = EmployeeStatus;

/** Строка списка: карточка с тегами статуса — по ним фильтрует и страница, и колонка. */
export type RosterCard = EmployeeCard & { tags: RosterStatus[] };

export type EmployeeRoster = {
  /** Действующие сотрудники в порядке списка (именинники, годовщины, онбординг, остальные). */
  cards: RosterCard[];
  archivedCards: RosterCard[];
  /** Счётчики «сегодня»: у провайдера без «Больничного» (038, ст. 9 DSGVO). */
  summary: { n: number; key: string; cls: string; status: RosterStatus }[];
  /** Истекающие документы — для блока «Внимание». */
  docList: { id: string; full_name: string }[];
  /** Незавершённый онбординг — для блока «Внимание». */
  obList: { id: string; full_name: string }[];
  /** Массовый перевод между локациями: только админ с правом записи и двумя+ локациями. */
  bulk?: { labels: Record<string, string>; locations: SessionContext["depots"]; currentId: string };
  /** Есть именинник или юбиляр — конфетти на странице. */
  celebratingAny: boolean;
  orgToday: string;
};

/** Статус строки на сегодня: больничный важнее отпуска. */
export function rosterTags(id: string, onSick: ReadonlySet<string>, onVacation: ReadonlySet<string>): RosterStatus[] {
  return [onSick.has(id) ? "sick" : onVacation.has(id) ? "vacation" : "available"];
}

/** Право видеть список сотрудников — то же, что гард страницы `/employees`. */
export function employeesListRight(session: SessionContext): boolean {
  return isAdmin(session) || hasModuleAccess(session, "hr") || hasModuleAccess(session, "fleet");
}

/**
 * Показывается ли колонка списка на ПК: право на список И не телефон по
 * подсказке сервера. Страница и слот решают по ОДНОЙ функции, чтобы на экране
 * был ровно один список: слот с колонкой — страница свой список прячет.
 */
export function listColumnShown(session: SessionContext, h: { get(name: string): string | null }): boolean {
  return (
    employeesListRight(session) &&
    !isMobileDevice({ chUaMobile: h.get("sec-ch-ua-mobile"), userAgent: h.get("user-agent") })
  );
}

// Светофор: работает — зелёный, в отпуске — жёлтый, на больничном — красный.
const CHIP: Record<RosterStatus, { key: string; cls: string }> = {
  available: { key: "available", cls: "bg-success/15 text-success" },
  vacation: { key: "vacation", cls: "bg-warning/15 text-warning" },
  sick: { key: "onSick", cls: "bg-danger/15 text-danger" },
};

export const loadEmployeeRoster = cache(async (session: SessionContext): Promise<EmployeeRoster> => {
  const organization = session.organization;
  if (!organization) throw new Error("roster_without_organization");
  // Второй слой (M-1, 04.10): гард страницы и колонки — та же функция, но загрузчик не должен на них полагаться.
  if (!employeesListRight(session)) throw new ActionError("Forbidden");
  const supabase = await createClient();
  const orgId = organization.id;
  const tz = organization.timezone;
  const today = todayIn(tz);

  const [
    { data: employees },
    { data: documents },
    { data: leaves },
    { data: sick },
    { data: vehicles },
    onboardingItems,
    onboardingGroupRoles,
    { data: tours },
  ] = await Promise.all([
    supabase.from("employees").select("*").eq("organization_id", orgId).order("full_name"),
    // Фильтры по датам (T-4, 04.10): списку нужны только документы, что истекают
    // в окне предупреждения или истекли, и только отсутствия, захватывающие
    // сегодня, — а колонка на ПК перечитывает всё это каждые 10 минут. Результат
    // тот же, что без фильтра: `documentStatus` даёт expired/expiring ровно при
    // expires_on ≤ today + DOCUMENT_EXPIRY_WARN_DAYS (без срока — no_expiry, в
    // docWarn не попадает), а `absentEmployeesInRange(…, today, today)` берёт
    // ровно периоды с starts_on ≤ today и (ends_on ≥ today или без конца).
    // Страницы и `.range()` остаются — сторож растущих таблиц.
    readAll((from, to) =>
      supabase
        .from("employee_documents")
        .select("employee_id, expires_on")
        .eq("organization_id", orgId)
        .not("expires_on", "is", null)
        .lte("expires_on", addDays(today, DOCUMENT_EXPIRY_WARN_DAYS))
        .order("id")
        .range(from, to),
    ),
    readAll((from, to) =>
      supabase
        .from("leaves")
        .select("employee_id, starts_on, ends_on")
        .eq("organization_id", orgId)
        .lte("starts_on", today)
        .gte("ends_on", today)
        .order("id")
        .range(from, to),
    ),
    readAll((from, to) =>
      supabase
        .from("sick_leaves")
        .select("employee_id, starts_on, ends_on")
        .eq("organization_id", orgId)
        .lte("starts_on", today)
        .or(`ends_on.is.null,ends_on.gte.${today}`)
        .order("id")
        .range(from, to),
    ),
    // Госномер в подписи — сервисным ключом после гарда страницы, только пары
    // «номер — сотрудник» (qa 01.10): политика машин не пускает право «Сотрудники»,
    // и кадровик видел водителя с машиной как водителя без неё.
    createAdminClient().from("vehicles").select("plate_number, assigned_employee_id").eq("organization_id", orgId).eq("is_archived", false).not("assigned_employee_id", "is", null),
    // Пункты приёма не зависят от списка — в ту же волну (правило «волнами, не ступенями»).
    getOnboardingItems(orgId),
    getOnboardingGroupRoles(orgId),
    // Туры в подписи карточки (01.10): у человека их может быть несколько.
    supabase
      .from("tours")
      .select("tour_number, assigned_employee_id")
      .eq("organization_id", orgId)
      .eq("is_active", true)
      .not("assigned_employee_id", "is", null),
  ]);

  const locale = resolveLocale(session.profile?.locale);
  const all = (employees as Employee[] | null) ?? [];
  // Фото — служебным ключом после гарда страницы, по папке каждого сотрудника под
  // локациями компании: после переезда файл лежит под старой локацией, и подпись
  // пользовательским клиентом его не находила.
  const photoUrls = await employeePhotoSignedUrls(organization, all);
  const active = all.filter((e) => !e.archived_at);
  const archived = all.filter((e) => e.archived_at);

  // Who is absent today (separate vacation vs sick).
  const onVacation = absentEmployeesInRange((leaves as AbsencePeriod[] | null) ?? [], today, today);
  const onSick = absentEmployeesInRange((sick as AbsencePeriod[] | null) ?? [], today, today);
  const statusOf = (id: string): RosterStatus => rosterTags(id, onSick, onVacation)[0];

  // Employees with at least one expired/expiring document.
  type DocRow = Pick<EmployeeDocument, "employee_id" | "expires_on">;
  const docWarn = new Set<string>();
  for (const d of (documents as DocRow[] | null) ?? []) {
    const st = documentStatus(d.expires_on, today);
    if (st === "expired" || st === "expiring") docWarn.add(d.employee_id);
  }

  // Закреплённая машина — госномером (решение владельца 01.10): его знают все,
  // а внутренний номер в парке — только программа.
  const vehByEmp = new Map<string, string>();
  for (const v of (vehicles as { plate_number: string; assigned_employee_id: string | null }[] | null) ?? []) {
    if (v.assigned_employee_id) vehByEmp.set(v.assigned_employee_id, v.plate_number);
  }
  const toursByEmp = new Map<string, string[]>();
  for (const tr of (tours as { tour_number: string; assigned_employee_id: string }[] | null) ?? []) {
    toursByEmp.set(tr.assigned_employee_id, [...(toursByEmp.get(tr.assigned_employee_id) ?? []), tr.tour_number]);
  }
  const tourLabel = (id: string) => {
    const list = (toursByEmp.get(id) ?? []).sort(compareFleetNumbers);
    // Только номера туров, без слова «Тур» (решение владельца 01.10).
    return list.length ? list.join(", ") : null;
  };

  // Метка «стажёр» в списке: практика началась, контракт ещё не начался (12.09:
  // две даты в карточке вместо периодов).
  const interns = new Set(active.filter((e) => isIntern(e, today)).map((e) => e.id));

  // Уволенные с будущей датой остаются в списке — они работают до своего дня.
  // Дату видят все (диспетчеру она нужна, чтобы не ставить человека на туры после
  // ухода), а слово «увольняется» — только тот, кто вправе увольнять: письмо
  // человеку могут вручить вечером, и до этого факт не должен идти по фирме
  // (решение владельца 20.09). Это видимость, а не запись: в «Всех локациях»
  // правка закрыта, но кто вправе увольнять, метку видит и там.
  const canSeeDismissal = moduleEditRightIgnoringScope(session, "hr");
  const leavingUntil = new Map(
    active.filter((e) => isLeaving(e, today)).map((e) => [e.id, e.employed_until as string]),
  );
  // Дата ухода прошла, а человек всё ещё в штате: ночная задача не отработала.
  // Без этой метки он выглядит обычным сотрудником — метка «увольняется» гаснет
  // на следующий день после даты, — а машина, тур и карта числятся за ним
  // бессрочно, и узнать об этом можно было бы только из ответа крона.
  const pendingArchive = new Set(active.filter((e) => dueForArchive(e, today)).map((e) => e.id));

  let availN = 0, vacN = 0, sickN = 0;
  for (const e of active) {
    const s = statusOf(e.id);
    if (s === "sick") sickN++;
    else if (s === "vacation") vacN++;
    else availN++;
  }

  const docList = active.filter((e) => docWarn.has(e.id));
  // Считаем по пунктам КОМПАНИИ и должности, как карточка, а не по нашим восьми:
  // иначе список пугал «онбординг не завершён» у бухгалтера, которому положены
  // два пункта, и у фирмы, выключившей чек-лист вовсе. Ноль пунктов — не долг.
  const onboardingOf = (e: Employee) =>
    progressFor(
      e.onboarding,
      // Новые пункты — только для новых приёмов (204): оформленный раньше остаётся на 100 %.
      requiredItems(
        applicableItems(onboardingItems, e.job_role, onboardingGroupRoles),
        e.onboarding,
        e.onboarding_first_marks,
      ),
    );
  const obList = active.filter((e) => {
    const p = onboardingOf(e);
    return p.total > 0 && p.percent < 100;
  });

  // Провайдеру больничные закрыты самой базой (038, ст. 9 DSGVO): выборка
  // отдаёт ноль строк, и счётчик «0 Больничный» с фильтром «Пока нет
  // сотрудников» утверждали то, чего нет. Вместо счётчика — объяснение.
  const summary: EmployeeRoster["summary"] = [
    { n: availN, key: "available", cls: "text-success", status: "available" },
    { n: vacN, key: "vacation", cls: "text-warning", status: "vacation" },
    ...(session.isPlatformAdmin ? [] : [{ n: sickN, key: "onSick", cls: "text-danger", status: "sick" as RosterStatus }]),
  ];

  // Именинники — наверх списка: если человека поздравляют, он должен попасться
  // на глаза первым, а не потеряться на букву «Я».
  const orgToday = todayIso(organization.timezone);
  const celebrating = new Set(birthdayPeople(active, orgToday).map((e) => e.id));
  const tenure = new Map(
    anniversaryPeople(active, orgToday).map(({ person, years }) => [person.id, years]),
  );

  // Наверху — именинники, потом годовщины, потом незаполненные онбординги
  // (стажёры первыми), потом остальные по алфавиту (решения владельца 01.10).
  // Фильтр по статусу (`?status=`, чипы колонки) накладывается на этот порядок
  // уже по тегам строк: сортировка устойчивая, результат тот же, что сортировать
  // отфильтрованных.
  const obOpen = new Set(obList.map((e) => e.id));
  const shown = orderRoster(active, (e) => ({
    onboardingOpen: obOpen.has(e.id),
    intern: interns.has(e.id),
    birthday: celebrating.has(e.id),
    anniversary: tenure.has(e.id),
  }));

  function card(e: Employee) {
    const prog = onboardingOf(e);
    const chip = CHIP[statusOf(e.id)];
    const veh = vehByEmp.get(e.id);
    const birthday = celebrating.has(e.id);
    const years = tenure.get(e.id) ?? null;
    // Должность в подписи вместо прежнего «Водитель / ничего»: теперь по списку
    // видно и диспетчера, и бухгалтера, а не только тех, кто за рулём.
    // Должность, госномер и тур (решение владельца 01.10): табельный номер в
    // списке лишний — он в карточке, импорте и отчётах (и в поиске).
    const sub = [t(locale, JOB_ROLE_KEY[e.job_role]), veh, tourLabel(e.id)]
      .filter(Boolean)
      .join(" · ");
    return (
      <Link prefetch={false}
        key={e.id}
        href={`/employees/${e.id}`}
        className={
          // Праздничная карточка: у дня рождения тёплая рамка, у годовщины —
          // зелёная. Возраст не показываем нигде, стаж — наоборот, называем.
          birthday
            ? "relative flex items-center gap-3 overflow-hidden rounded-2xl border border-amber-400/40 bg-gradient-to-r from-amber-500/15 via-card to-fuchsia-500/10 p-3 shadow-sm"
            : years
              ? "relative flex items-center gap-3 overflow-hidden rounded-2xl border border-emerald-400/40 bg-gradient-to-r from-emerald-500/15 via-card to-sky-500/10 p-3 shadow-sm"
              : "flex items-center gap-3 rounded-2xl bg-card p-3 shadow-sm"
        }
      >
        {e.photo_path && photoUrls.get(e.photo_path) ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={photoUrls.get(e.photo_path)}
            alt={e.full_name}
            // Фото за экраном не качаются заранее (T-3): раскладку это не меняет.
            loading="lazy"
            decoding="async"
            className={`size-12 shrink-0 rounded-full object-cover ${birthday ? "ring-2 ring-amber-400/70" : ""}`}
          />
        ) : (
          <InitialsAvatar name={e.full_name} seed={e.id} size={48} />
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">
            {birthday && <span className="mr-1" aria-hidden>🎂</span>}
            {!birthday && years && <span className="mr-1" aria-hidden>🎉</span>}
            {e.full_name}
            {interns.has(e.id) && (
              <span className="ml-1.5 rounded-md bg-sky-100 px-1.5 py-0.5 align-middle text-[10px] font-medium text-sky-700">
                {t(locale, "employmentIntern")}
              </span>
            )}
            {pendingArchive.has(e.id) && (
              <span className="ml-1.5 rounded-md bg-danger/15 px-1.5 py-0.5 align-middle text-[10px] font-medium text-danger">
                {t(locale, "empArchivePendingBadge")}
              </span>
            )}
            {leavingUntil.has(e.id) && (
              <span className="ml-1.5 rounded-md bg-danger/15 px-1.5 py-0.5 align-middle text-[10px] font-medium text-danger">
                {tFormat(locale, canSeeDismissal ? "empLeavingBadge" : "empWorksUntilBadge", {
                  date: formatDate(leavingUntil.get(e.id)!, tz, locale),
                })}
              </span>
            )}
          </p>
          {sub && <p className="truncate text-xs text-muted-foreground">{sub}</p>}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          {/* Праздник не должен прятать статус: именинник может быть в отпуске
              или на больничном, и диспетчеру важнее это. Показываем оба. */}
          {birthday && (
            <span className="rounded-full bg-amber-400/20 px-2 py-0.5 text-[11px] font-medium text-amber-300">
              {t(locale, "birthdayToday")}
            </span>
          )}
          {years && (
            <span className="rounded-full bg-emerald-400/20 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
              {yearsLabel(years, locale)}
            </span>
          )}
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${chip.cls}`}>
            {t(locale, chip.key)}
          </span>
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            {docWarn.has(e.id) && (
              <span className="size-2 rounded-full bg-amber-500" title={t(locale, "docExpiring")} />
            )}
            {prog.percent < 100 && <span>{prog.percent}%</span>}
          </div>
        </div>
      </Link>
    );
  }

  // Поиск — по имени, должности, табельному номеру, машине и туру: по тому,
  // что человек видит в самой строке и с чем приходит («кто на B-12?»).
  const toCard = (e: Employee): RosterCard => ({
    key: e.id,
    haystack: [
      e.full_name,
      e.employee_code,
      t(locale, JOB_ROLE_KEY[e.job_role]),
      vehByEmp.get(e.id),
      ...(toursByEmp.get(e.id) ?? []),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase(),
    node: card(e),
    tags: rosterTags(e.id, onSick, onVacation),
  });

  const pick = (e: Employee) => ({ id: e.id, full_name: e.full_name });
  return {
    cards: shown.map(toCard),
    archivedCards: archived.map(toCard),
    summary,
    docList: docList.map(pick),
    obList: obList.map(pick),
    bulk:
      isAdmin(session) && canWrite(session) && session.depots.length > 1
        ? {
            labels: Object.fromEntries(active.map((e) => [e.id, e.full_name])),
            locations: session.depots,
            currentId: orgId,
          }
        : undefined,
    celebratingAny: celebrating.size > 0 || tenure.size > 0,
    orgToday,
  };
});
