// Колонка списка сотрудников на ПК — параллельный слот `@list` (спек 03.10,
// этап 2; решения прогулки № 1, 2, 5, 12, 14). Живёт в layout раздела, поэтому
// переходы между карточками её не перерисовывают: поиск, фильтр и прокрутка
// остаются. Строки — те же серверные карточки, что на телефоне
// (`loadEmployeeRoster`), на `/employees` страница и слот делят один набор
// запросов через `cache()`.
//
// Слот НИКОГДА не делает redirect: нет организации, нет права на список или
// телефон по подсказке сервера — просто null, ни одного запроса. Колонка тогда
// схлопывается (`empty:hidden` в SplitView), и страница занимает всю ширину.
import { headers } from "next/headers";
import { Suspense } from "react";
import Link from "next/link";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import { canOpenHeadcount } from "@/lib/auth/report-access";
import { t, tFormat, resolveLocale } from "@/lib/i18n/messages";
import { isAllScope } from "@/lib/auth/scope";
import { Button } from "@/components/ui/button";
import { SectionMenu } from "@/components/ui/section-menu";
import { EmployeeSearchList } from "@/components/personnel/employee-search-list";
import { listColumnShown, loadEmployeeRoster } from "@/lib/personnel/roster-view";
import type { SessionContext } from "@/types/database";

export default async function EmployeesListSlot() {
  const session = await getSessionContext();
  if (!session?.organization) return null;
  if (!listColumnShown(session, await headers())) return null;

  // Смена фирмы или локации пересоздаёт колонку: поиск и фильтр сбрасываются
  // (решение прогулки № 14). «Все локации» — своё место: переход «все ↔ депо»
  // тоже пересоздаёт колонку (активная локация при этом может не меняться).
  // Корень с xl — flex-колонка на всю высоту aside:
  // aside сам не прокручивается (SplitView), высоту по цепочке получает список,
  // а прокручиваются в нём только строки — шапка стоит над ними (04.10).
  return (
    <div key={columnScope(session)} className="xl:flex xl:min-h-0 xl:flex-1 xl:flex-col">
      {/* Строки едут отдельно от оболочки и страницы: каждый await в layout
          платит каждая страница, а здесь он один на раздел. */}
      <Suspense fallback={<ColumnSkeleton />}>
        <RosterColumn session={session} />
      </Suspense>
    </div>
  );
}

/** Ключ места колонки: «all» в общем режиме, иначе id локации. */
function columnScope(session: SessionContext): string {
  return isAllScope(session) ? "all" : session.organization?.id ?? "";
}

function ColumnSkeleton() {
  return (
    <div className="space-y-2" aria-hidden="true" data-kw-loading="part">
      <div className="mb-3 h-7 w-40 animate-pulse rounded-lg bg-muted/60" />
      <div className="mb-3 h-11 animate-pulse rounded-xl bg-muted/60" />
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="h-[4.5rem] animate-pulse rounded-2xl bg-muted/40" />
      ))}
    </div>
  );
}

async function RosterColumn({ session }: { session: SessionContext }) {
  const locale = resolveLocale(session.profile?.locale);
  const canEdit = canEditModule(session, "fleet") || canEditModule(session, "hr");
  const roster = await loadEmployeeRoster(session);
  // Общий режим: только смотрим; чипы локаций второй осью фильтра (`?loc=`).
  // «Добавить» скрыт и так: canEditModule в общем режиме false.
  const all = isAllScope(session);

  return (
    <>
      {/* Кнопки раздела при открытой карточке — в шапке колонки (решение № 12):
          заголовок со счётчиком (с макета, решение владельца 03.10) и «⋯» в
          одной строке; «Добавить сотрудника» — под шапкой (R22), та же
          подпись и доступное имя, что в шапке телефонной страницы (сторож
          qa:desktop, правило «ПК = телефон»), а полная подпись рядом с
          заголовком в 420 px не помещалась ни по-немецки, ни по-русски. */}
      {/* Шапка, кнопка и архив — внутри списка: строка заголовка, поиск, чипы и
          кнопка стоят на месте, строки и архив прокручиваются под ними (04.10). */}
      <EmployeeSearchList
        header={
          <>
            <div className="mb-1 flex items-center justify-between gap-2 px-1">
              <h2 className="truncate text-lg font-semibold">
                {t(locale, "employees")}{" "}
                <span className="font-normal tabular-nums text-muted-foreground">{roster.cards.length}</span>
              </h2>
              {/* `listLoc`: выбран чип локации колонки — файл только по ней (U5). */}
              <SectionMenu
                items={[
                  // «Численность персонала» (12.10) — по праву экрана, не страницы.
                  ...(canOpenHeadcount(session) ? [{ label: t(locale, "rptHeadcountExport"), href: "/reports/headcount", icon: "chart" as const }] : []),
                  { label: t(locale, "listPdf"), href: "/api/lists/employees", icon: "download", listLoc: all },
                ]}
              />
            </div>
            {/* «Все локации»: депо без права на список — названы, а не тихо пропущены. */}
            {roster.gaps.map((name) => (
              <p key={name} className="mb-2 rounded-xl border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
                {tFormat(locale, "allLocNoAccess", { name })}
              </p>
            ))}
          </>
        }
        actions={
          <>
            {/* Провайдеру больничные закрыты базой (038, ст. 9 DSGVO): без чипа
                «Больничный» и без объяснения колонка показывала бы больного как
                «Работает» (R-1, 04.10) — та же строка, что на телефонной странице. */}
            {session.isPlatformAdmin && (
              <p className="mb-3 px-1 text-xs text-muted-foreground">{t(locale, "sickProviderBlocked")}</p>
            )}
            {canEdit && (
              <Link href="/employees/new" className="mb-3 block">
                <Button className="w-full">{t(locale, "addEmployee")}</Button>
              </Link>
            )}
          </>
        }
        // Архив на ПК не пропадает (решение № 4): свёрнут внизу колонки.
        footer={
          roster.archivedCards.length > 0 && (
            <details className="mt-3">
              <summary className="cursor-pointer px-1 text-sm text-muted-foreground">
                {t(locale, "showArchived")} ({roster.archivedCards.length})
              </summary>
              <div className="mt-2 space-y-2 opacity-60">{roster.archivedCards.map((c) => c.node)}</div>
            </details>
          )
        }
        dialogClassName="hidden xl:flex"
        bulk={roster.bulk}
        cards={roster.cards}
        activeBase="/employees/"
        filters={roster.summary.map((s) => ({ status: s.status, label: t(locale, s.key), n: s.n }))}
        locs={
          all
            ? { all: t(locale, "allLocChipAll"), items: roster.locChips.map((c) => ({ key: c.id, label: c.label })) }
            : undefined
        }
        locParam={all ? "loc" : undefined}
        // Пустая фирма — без дашборда (спек: «как сейчас», призыв), значит и без
        // его плиток: нулевые фильтры телефона остаются чипами колонки, как до
        // дашбордов (сторож qa:desktop, проход пустой фирмы).
        chips={roster.cards.length > 0 ? "active" : "all"}
        clearFilterLabel={t(locale, "dashClearFilter")}
        syncParam="status"
        filterScope={columnScope(session)}
        placeholder={t(locale, "search")}
        empty={t(locale, "noEmployees")}
        emptyForFilter={t(locale, "noEmployeesForFilter")}
        noResults={t(locale, "nothingFound")}
      />
    </>
  );
}
