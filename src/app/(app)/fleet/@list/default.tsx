// Колонка списка парка на ПК — параллельный слот `@list` (спек 03.10, этап 2;
// решения прогулки № 1, 2, 4, 5, 6, 12, 14). Живёт в layout раздела, поэтому
// переходы между карточками её не перерисовывают: поиск, фильтр и прокрутка
// остаются. Строки — те же серверные `VehicleCard`, что на телефоне
// (`loadFleetRoster`), на `/fleet` страница и слот делят один набор запросов
// через `cache()`.
//
// Слот НИКОГДА не делает redirect: нет организации, нет права на список или
// телефон по подсказке сервера — просто null, ни одного запроса. Колонка тогда
// схлопывается (`empty:hidden` в SplitView), и страница занимает всю ширину —
// механик с одной «Мастерской» на `/fleet/<id>` видит карточку целиком.
//
// Слот — всегда этот `default.tsx`, и на `/fleet/usage` тоже (там SplitView
// колонку просто не ставит): своя страница слота `@list/usage/page.tsx`,
// отдающая null, при мягком переходе оставалась активным сегментом слота, и
// после «⋯ → Использование машин» колонка пропадала на всём разделе до жёсткой
// загрузки (ревью 03.10, C1). Цена — одна стримящаяся волна парка на ведомости
// с ПК; телефон по подсказке сервера её не платит.
import { headers } from "next/headers";
import { Suspense } from "react";
import Link from "next/link";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import { t, tFormat, resolveLocale } from "@/lib/i18n/messages";
import { isAllScope, pickHref, isPickScope } from "@/lib/auth/scope";
import { AppIcon } from "@/components/ui/app-icon";
import { SectionMenu } from "@/components/ui/section-menu";
import { HandoverMenu } from "@/components/fleet/handover-menu";
import { FleetSearchList } from "@/components/fleet/fleet-search-list";
import { STAGE_FILTER_LABEL_KEY, VEHICLE_STAGE_FILTERS } from "@/lib/fleet/stage";
import { ArchivedVehicleLink, listColumnShown, loadFleetRoster } from "@/lib/fleet/fleet-view";
import type { SessionContext } from "@/types/database";

export default async function FleetListSlot() {
  const session = await getSessionContext();
  if (!session?.organization) return null;
  if (!listColumnShown(session, await headers())) return null;

  // Смена фирмы или локации пересоздаёт колонку: поиск и фильтр сбрасываются
  // (решение прогулки № 14). «Все локации» — своё место: переход «все ↔ депо»
  // тоже пересоздаёт колонку (активная локация при этом может не меняться).
  // Корень с xl — flex-колонка на всю высоту aside (см. employees/@list).
  return (
    <div key={columnScope(session)} className="xl:flex xl:min-h-0 xl:flex-1 xl:flex-col">
      {/* Строки едут отдельно от оболочки и страницы: каждый await в layout
          платит каждая страница, а здесь он один на раздел. */}
      <Suspense fallback={<ColumnSkeleton />}>
        <FleetColumn session={session} organization={session.organization} />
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
      {Array.from({ length: 6 }, (_, i) => (
        <div key={i} className="h-28 animate-pulse rounded-2xl bg-muted/40" />
      ))}
    </div>
  );
}

async function FleetColumn({ session, organization }: { session: SessionContext; organization: NonNullable<SessionContext["organization"]> }) {
  const locale = resolveLocale(session.profile?.locale);
  const canEdit = canEditModule(session, "fleet");
  const roster = await loadFleetRoster(session);
  const tz = organization.timezone;
  // Общий режим: только смотрим; чипы локаций третьей осью фильтра (`?loc=`).
  const all = isAllScope(session);

  return (
    <>
      {/* Кнопки раздела при открытой карточке — в шапке колонки (решение № 12):
          «⋯» с ведомостью и PDF по праву чтения; передача и «＋ Добавить» — по
          праву записи, той же парой, что на телефоне, под шапкой (R22). */}
      {/* Шапка, кнопки и архив — внутри списка: строка заголовка, поиск, полоса
          чипов и кнопки стоят на месте, строки и архив прокручиваются под ними (04.10). */}
      <FleetSearchList
        header={
          <>
            <div className="mb-1 flex items-center justify-between gap-2 px-1">
              {/* Счётчик — с макета (решение владельца 03.10). */}
              <h2 className="truncate text-lg font-semibold">
                {t(locale, "fleet")}{" "}
                <span className="font-normal tabular-nums text-muted-foreground">{roster.cards.length}</span>
              </h2>
              <SectionMenu
                items={[
                  // В общем режиме ведомость работает по одному депо — «Выбери локацию».
                  { label: t(locale, "fuTitle"), href: isPickScope(session) ? pickHref("/fleet/usage") : "/fleet/usage", icon: "calendar" },
                  // История передач машин (03.11): на телефоне — строкой под кнопками страницы.
                  { label: t(locale, "vhHoTitle"), href: isPickScope(session) ? pickHref("/fleet/handovers") : "/fleet/handovers", icon: "car" },
                  // Digitaler Fahrzeugschein по фирме (05.11).
                  { label: t(locale, "dfzTitle"), href: isPickScope(session) ? pickHref("/fleet/dfz") : "/fleet/dfz", icon: "file" },
                  // `listLoc`: выбран чип локации колонки — файл только по ней (U5).
                  { label: t(locale, "listPdf"), href: "/api/lists/vehicles", icon: "download", listLoc: all },
                ]}
              />
            </div>
            {/* «Все локации»: депо без права на автопарк — названы, а не тихо пропущены. */}
            {roster.gaps.map((name) => (
              <p key={name} className="mb-2 rounded-xl border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
                {tFormat(locale, "allLocNoAccess", { name })}
              </p>
            ))}
          </>
        }
        actions={
          canEdit && (
            <div className="mb-3 grid grid-cols-2 gap-2">
              <HandoverMenu />
              {/* Та же ссылка, что на телефонной странице: подпись и доступное имя
                  совпадают буквально (сторож qa:desktop, правило 03.10 «ПК = телефон»). */}
              <Link
                href="/fleet/new"
                className="inline-flex min-h-11 items-center justify-center rounded-xl bg-accent px-3 text-center text-sm font-medium text-accent-foreground transition-transform duration-100 active:scale-[0.98]"
              >
                ＋ {t(locale, "addVehicle")}
              </Link>
            </div>
          )
        }
        // Архив на ПК не пропадает (решение № 4): свёрнут внизу колонки, строки —
        // ссылки. Под дашбордом /fleet на ПК его больше нет (владелец 05.10):
        // «Вернуть в парк» и «Удалить» — в карточке машины из архива
        // (ArchivedVehicleActions в fleet/[id]/page.tsx); на телефоне архив страницы прежний.
        footer={
          roster.archived.length > 0 && (
            <details className="group mt-4">
              <summary className="cursor-pointer list-none rounded-2xl bg-card px-4 py-3 text-sm font-semibold shadow-sm">
                <AppIcon name="archive" className="inline size-4 -translate-y-px" /> {t(locale, "fleetArchive")} ({roster.archived.length})
                <span className="ml-1 inline-block text-muted-foreground transition-transform group-open:rotate-90">›</span>
              </summary>
              <div className="mt-2 space-y-2">
                {roster.archived.map((a) => (
                  <div key={a.id} className="flex items-center rounded-2xl bg-card p-3 opacity-70 shadow-sm">
                    <ArchivedVehicleLink row={a} tz={tz} locale={locale} />
                  </div>
                ))}
              </div>
            </details>
          )
        }
        dialogClassName="hidden xl:flex"
        bulk={roster.bulk}
        cards={roster.cards}
        activeBase="/fleet/"
        filters={{
          stages: VEHICLE_STAGE_FILTERS.map((s) => ({ key: s, label: t(locale, STAGE_FILTER_LABEL_KEY[s]) })),
          // Чипа ⚡ с 20.10 нет (четыре плитки); адрес ?fuel=electric ещё понимается.
          fuel: [],
          ...(all
            ? { locs: { all: t(locale, "allLocChipAll"), items: roster.locChips.map((c) => ({ key: c.id, label: c.label })) } }
            : {}),
        }}
        // Пустой парк — без дашборда (спек: «как сейчас», призыв), значит и без
        // его плиток: нулевые фильтры телефона остаются чипами колонки, как до
        // дашбордов (сторож qa:desktop, проход пустой фирмы).
        chips={roster.cards.length > 0 ? "active" : "all"}
        clearFilterLabel={t(locale, "dashClearFilter")}
        syncParam={all ? { stage: "stage", fuel: "fuel", loc: "loc" } : { stage: "stage", fuel: "fuel" }}
        filterScope={columnScope(session)}
        placeholder={t(locale, "search")}
        empty={t(locale, "noVehicles")}
        emptyForFilter={t(locale, "noVehiclesForFilter")}
        // Пустое депо под одним чипом локации — не «в этом состоянии» (E1, 08.10).
        emptyForLoc={all ? t(locale, "allLocNoVehiclesHere") : undefined}
        noResults={t(locale, "nothingFound")}
      />
    </>
  );
}
