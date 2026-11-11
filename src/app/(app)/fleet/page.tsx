// src/app/(app)/fleet/page.tsx — список парка: действия, плитки стадий, поиск, архив.
// Строки и счётчики собирает общий загрузчик `fleet-view.tsx` (03.10): на ПК
// те же строки стоят колонкой слева (`@list/default.tsx`).
// «Все локации» (07.10): машины всех депо с правом, чипы локаций (`?loc=`),
// строка о депо без доступа; правки нет — «Использование машин» ведёт на
// «Выбери локацию», действия архива скрыты.
import { ScrollKeeper } from "@/components/layout/scroll-keeper";
import { AppIcon } from "@/components/ui/app-icon";
import { homePath } from "@/lib/auth/home";
import Link from "next/link";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, canEditModule, isAdmin , canWrite } from "@/lib/auth/session";
import { FleetSearchList } from "@/components/fleet/fleet-search-list";
import { ArchivedVehicleActions } from "@/components/fleet/archived-vehicle-actions";
import { HandoverMenu } from "@/components/fleet/handover-menu";
import { SectionMenu } from "@/components/ui/section-menu";
import { t, tFormat, resolveLocale } from "@/lib/i18n/messages";
import { backToAllShown, companyViewLabel, isAllScope, listStayOn, pickHref, isPickScope } from "@/lib/auth/scope";
import { BackToAllLocations } from "@/components/locations/back-to-all-locations";
import { locTag } from "@/lib/locations/scope-chips";
import { listPdfHref } from "@/lib/export/list-href";
import {
  VEHICLE_STAGE_FILTERS,
  STAGE_FILTER_LABEL_KEY,
  type VehicleStageFilter,
} from "@/lib/fleet/stage";
import {
  ArchivedVehicleLink,
  ELECTRIC_TAG,
  fleetEmptyKey,
  fleetFilterHref,
  fleetStageCounts,
  listColumnShown,
  loadFleetRoster,
  FLEET_STAGE_TONE,
} from "@/lib/fleet/fleet-view";
import { FleetDashboard } from "@/components/dashboard/fleet-dashboard";
import { warmAttention } from "@/lib/dashboard/attention-server";
import { loadDeadlines } from "@/lib/dashboard/deadlines-server";

export default async function FleetPage({
  searchParams,
}: {
  searchParams: Promise<{ stage?: string; fuel?: string; loc?: string; dash?: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  // Не на /login: вошедшего /login шлёт обратно сюда — петля (прогон 11.09).
  if (!hasModuleAccess(session, "fleet")) redirect(homePath(session));

  const sp = await searchParams;
  const locale = resolveLocale(session.profile?.locale);
  const canEdit = canEditModule(session, "fleet");
  const tz = session.organization.timezone;
  // Общий режим: только смотрим. canEdit тут и так false (hasModuleEditRight), а
  // гейты на canWrite (подписка) скрываем явно по этому флагу.
  const all = isAllScope(session);

  // На ПК с xl список стоит колонкой слева (`@list/default.tsx`), и страница
  // свои кнопки и список прячет — по ТОМУ ЖЕ правилу, что показывает колонку
  // слот, чтобы на экране был ровно один список. Плитки стадий (обзор) и архив
  // с «Вернуть в парк»/«Удалить» остаются справа (решение № 4). На телефоне — как прежде.
  const column = listColumnShown(session, await headers());
  const hideAtXl = column ? " xl:hidden" : "";
  // Кнопка дашборда на телефоне и планшете (спек 2026-10-12, § 8.2): `?dash=1` показывает
  // дашборд ВМЕСТО списка на любой ширине. Ниже xl список страницы скрыт этим флагом, с xl
  // при колонке — прежним правилом (итого скрыт везде); у «мобильного» планшета шире xl
  // колонки нет, и список скрыт тоже. На компьютере с колонкой параметр ничего не меняет.
  const dash = sp.dash === "1";
  const listHide = dash ? " hidden" : hideAtXl;
  const withDash = column || dash;
  // Дашборд ПК: его загрузчики (cache) стартуют до ожидания списка — одной волной
  // с ним. Блоки сами ждут и сами показывают отказ; здесь отказ лишь не должен
  // стать «необработанным».
  if (withDash) {
    // warmAttention — лента движка для «Внимания»: тяжелее всего остального, и без
    // прогрева стартовала бы только после списка (ревью стыков 05.10).
    // «Свободные машины по дням» своих запросов не делает — считает из списка парка.
    for (const p of [loadDeadlines(session), warmAttention(session, "fleet")]) p.catch(() => {});
  }
  const roster = await loadFleetRoster(session);
  const { archived } = roster;
  // Новая фирма на ПК: вместо нулей — призыв с тем же текстом и той же кнопкой,
  // что в пустом состоянии телефона (решение прогулки 03.10 № 13; ссылки
  // «Импорт» здесь нет — на телефоне её нет, правило «ПК = телефон»).
  const emptyCall = withDash && roster.cards.length === 0;

  const stageFilter = VEHICLE_STAGE_FILTERS.includes(
    sp.stage as VehicleStageFilter,
  )
    ? (sp.stage as VehicleStageFilter)
    : null;
  // Ортогональный фильтр по топливу — пока только «электро» (тумблер).
  const electricOnly = sp.fuel === "electric";
  // Общий режим: локация — третья ось (`?loc=`); чужое или пустое значение — без фильтра.
  const locFilter = all && roster.locChips.some((c) => c.id === sp.loc) ? sp.loc! : null;
  // Срез локации — основа и для чисел плиток: они совпадают с тем, что в списке.
  const locCards = locFilter ? roster.cards.filter((c) => c.tags.includes(locTag(locFilter))) : roster.cards;
  const cards = locCards.filter(
    (c) =>
      (!stageFilter || c.tags.includes(stageFilter)) &&
      (!electricOnly || c.tags.includes(ELECTRIC_TAG)),
  );

  // Счётчики стадий считаем по «электро-срезу», когда тумблер включён —
  // числа на чипах совпадают с тем, что видно в списке.
  const stageCounts = fleetStageCounts(locCards, electricOnly);

  // Build a /fleet URL, changing only the named filter and keeping the other.
  // Тот же построитель у плиток дашборда ПК (fleetFilterHref).
  const buildHref = (next: { stage?: string | null; fuel?: string | null; loc?: string | null }) =>
    fleetFilterHref({ stage: stageFilter, electricOnly, loc: locFilter }, next);

  return (
    // С колонкой справа — дашборд раздела (05.10): две колонки блоков, поэтому
    // ширина как у карточки в SplitView (max-w-6xl), по центру (как у сотрудников).
    <div className={withDash ? "xl:mx-auto xl:w-full xl:max-w-6xl" : undefined}>
      {/* Действия сверху, в ряд — как в «Картах»: передача (меню) и синяя
          «Добавить». Повреждения вносят в карточке машины (решение 27.09):
          пикер машины здесь был лишним шагом перед той же карточкой. */}
      {/* Вернулись «Назад» из карточки, открытой из «Все локации» (/qa 08.10, U4):
          в одной локации чипов нет — путь обратно в общий вид с теми же фильтрами. */}
      {backToAllShown(session, sp.loc) && (
        <BackToAllLocations locale={locale} stayOn={listStayOn("/fleet", sp)} label={companyViewLabel(session, t(locale, "depotHead"), t(locale, "allLocTitle"))} className="mb-1" />
      )}
      {/* Список машин в PDF (02.10) — по праву чтения, поэтому вне ветки canEdit. */}
      {/* На телефоне (оболочка до lg) «⋯» нет — решение владельца 12.10: экран
          компактнее; меню остаётся на ПК, здесь и в колонке списка. */}
      <div className={`mb-2 justify-end ${dash ? "hidden" : `hidden lg:flex${hideAtXl}`}`}>
        {/* «Использование машин» (Fahrzeugeinsatz, 03.10) — по праву чтения: сюда
            доходит только тот, кто видит автопарк, а лист открыт и планированию туров. */}
        {/* В общем режиме ведомость работает по одному депо — «Выбери локацию». */}
        <SectionMenu
          items={[
            { label: t(locale, "fuTitle"), href: isPickScope(session) ? pickHref("/fleet/usage") : "/fleet/usage", icon: "calendar" },
            { label: t(locale, "vhHoTitle"), href: isPickScope(session) ? pickHref("/fleet/handovers") : "/fleet/handovers", icon: "car" },
            // Digitaler Fahrzeugschein по фирме (05.11): список с массовыми действиями.
            { label: t(locale, "dfzTitle"), href: isPickScope(session) ? pickHref("/fleet/dfz") : "/fleet/dfz", icon: "file" },
            // Выбран чип локации — файл только по ней (/qa 08.10, U5).
            { label: t(locale, "listPdf"), href: listPdfHref("/api/lists/vehicles", locFilter), icon: "download" },
          ]}
        />
      </div>
      {/* «Все локации»: депо без права на автопарк — названы, а не тихо пропущены. */}
      {roster.gaps.map((name) => (
        <p key={name} className={`mb-2 rounded-xl border border-dashed border-border p-3 text-xs text-muted-foreground${hideAtXl}`}>
          {tFormat(locale, "allLocNoAccess", { name })}
        </p>
      ))}
      {canEdit && (
        <div className={`mb-3 grid grid-cols-2 gap-2${listHide}`}>
          <HandoverMenu />
          <Link
            href="/fleet/new"
            className="inline-flex min-h-11 items-center justify-center rounded-xl bg-accent px-3 text-center text-sm font-medium text-accent-foreground transition-transform duration-100 active:scale-[0.98]"
          >
            ＋ {t(locale, "addVehicle")}
          </Link>
        </div>
      )}

      {emptyCall && (
        // С `?dash=1` призыв стоит вместо дашборда на любой ширине (спек 2026-10-12, § 5).
        <div className={`mb-4 ${dash ? "flex" : "hidden xl:flex"} flex-col items-center gap-3 rounded-2xl bg-card p-8 text-center shadow-sm`}>
          <p className="text-sm text-muted-foreground">{t(locale, "noVehicles")}</p>
          {canEdit && (
            <Link
              href="/fleet/new"
              className="inline-flex min-h-11 items-center justify-center rounded-xl bg-accent px-3 text-center text-sm font-medium text-accent-foreground transition-transform duration-100 active:scale-[0.98]"
            >
              ＋ {t(locale, "addVehicle")}
            </Link>
          )}
        </div>
      )}

      {/* История передач машин за период (03.11) — всем, кто видит парк, не только с
          правом правки: строкой под кнопками, как «История топливных карт» в реестре карт.
          С колонкой на ПК та же ссылка — в меню «⋯» колонки. В общем режиме журнал
          работает по одному депо — «Выбери локацию». */}
      <Link
        href={isPickScope(session) ? pickHref("/fleet/handovers") : "/fleet/handovers"}
        className={`mb-3 flex min-h-11 items-center justify-between gap-2 rounded-xl bg-card px-3 text-sm font-medium shadow-sm transition-transform duration-100 active:scale-[0.98]${listHide}`}
      >
        <span className="flex min-w-0 items-center gap-2">
          <AppIcon name="car" className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate">{t(locale, "vhHoTitle")}</span>
        </span>
        <AppIcon name="chevron" className="size-4 shrink-0 -rotate-90 text-muted-foreground" />
      </Link>

      {/* ПК с колонкой: дашборд раздела вместо плиток ниже (они с xl спрятаны).
          Пустой парк — только призыв выше, без дашборда. */}
      {withDash && !emptyCall && (
        <div className={dash ? "mb-4" : "xl:mb-4"}>
          <FleetDashboard session={session} stageFilter={stageFilter} electricOnly={electricOnly} locFilter={locFilter} always={dash} />
        </div>
      )}

      {/* Платформенный аккаунт не видит больничных (038): «Свободна» по больничному у него
          не наступает — сказать, а не показывать неполный парк как полный (QA 05.10, R1).
          С дашбордом на ПК та же строка стоит в нём — не дублируем; с `?dash=1` дашборд
          виден на любой ширине, и строка страницы скрыта целиком (спек 2026-10-12, § 8.9). */}
      {session.isPlatformAdmin && (
        <p className={`mb-3 rounded-xl border border-dashed border-border p-3 text-xs text-muted-foreground${emptyCall ? "" : dash ? " hidden" : column ? " xl:hidden" : ""}`}>
          {t(locale, "fleetSickHiddenProvider")}
        </p>
      )}

      {/* Фильтры (владелец 20.10): четыре плитки в ряд — «Всего» (число парка, нажата
          без фильтра, тап снимает стадию) и три стадии без остатка: В работе · Свободна ·
          Дефект. С колонкой на ПК плитки скрыты — те же чипы стоят в колонке (04.10).
          На ПК плитки — обзор справа от колонки: клик меняет адрес, колонка идёт за ним. */}
      {/* Вид плиток — как у сотрудников (владелец 26.10): крупное число в цвете стадии
          (FLEET_STAGE_TONE), подпись под ним. */}
      <div className={`mb-4 grid grid-cols-4 gap-2 text-center${listHide}`}>
        <Link replace
          href={buildHref({ stage: null })}
          aria-pressed={!stageFilter}
          className={`rounded-2xl p-3 shadow-sm ${!stageFilter ? "bg-accent/10 ring-1 ring-accent" : "bg-card"}`}
        >
          <p className={`text-2xl font-semibold ${FLEET_STAGE_TONE.all}`}>{electricOnly ? locCards.filter((c) => c.tags.includes(ELECTRIC_TAG)).length : locCards.length}</p>
          <p className="text-xs text-muted-foreground">{t(locale, "fleetFilterAll")}</p>
        </Link>
        {VEHICLE_STAGE_FILTERS.map((stage) => {
          const active = stageFilter === stage;
          return (
            <Link replace
              key={stage}
              href={buildHref({ stage: active ? null : stage })}
              aria-pressed={active}
              className={`rounded-2xl p-3 shadow-sm ${
                active ? "bg-accent/10 ring-1 ring-accent" : "bg-card"
              }`}
            >
              <p className={`text-2xl font-semibold ${FLEET_STAGE_TONE[stage]}`}>{stageCounts[stage]}</p>
              <p className="text-xs text-muted-foreground">
                {t(locale, STAGE_FILTER_LABEL_KEY[stage])}
              </p>
            </Link>
          );
        })}
      </div>

      <FleetSearchList
        className={listHide.trim() || undefined}
        dialogClassName={listHide.trim() || undefined}
        cards={cards}
        bulk={roster.bulk}
        placeholder={t(locale, "search")}
        // «Машин пока нет» — только когда их правда нет. Под фильтром список
        // пуст по другой причине, и прежний текст читался как «парк пропал».
        // Парк без машин — «пока нет» и под фильтром (E-2, 04.10); пустое депо
        // под одним чипом локации — «в этой локации машин нет» (E1, 08.10).
        empty={t(locale, fleetEmptyKey(roster.cards.length, { stage: stageFilter, electricOnly, loc: locFilter }))}
        noResults={t(locale, "nothingFound")}
      />

      {/* На ПК при колонке архив живёт внизу колонки (@list/default.tsx): под дашбордом
          он читался как часть обзора (владелец 05.10). Действия — в карточке машины из архива. */}
      {archived.length > 0 && (
        <details className={`group mt-4${listHide}`}>
          <summary className="cursor-pointer list-none rounded-2xl bg-card px-4 py-3 text-sm font-semibold shadow-sm">
            <AppIcon name="archive" className="inline size-4 -translate-y-px" /> {t(locale, "fleetArchive")} ({archived.length})
            <span className="ml-1 inline-block text-muted-foreground transition-transform group-open:rotate-90">›</span>
          </summary>
          <div className="mt-2 space-y-2">
            {archived.map((a) => (
              <div key={a.id} className="flex items-center justify-between gap-2 rounded-2xl bg-card p-3 opacity-70 shadow-sm">
                <ArchivedVehicleLink row={a} tz={tz} locale={locale} />
                {/* Общий режим: действий нет — «Удалить» гейтится подпиской (canWrite),
                    а не режимом; вернуть или удалить — из карточки в своём депо. */}
                {!all && (
                  <ArchivedVehicleActions
                    vehicleId={a.id}
                    plate={a.plate_number}
                    canDelete={isAdmin(session) && canWrite(session)}
                    // «Вернуть в парк» пишет в автопарк: без права записи (или под
                    // read-only подпиской) кнопка только отказала бы (M4, 27.09).
                    canRestore={canEdit}
                    returnsWithoutDriver={!a.assigned_employee_id}
                  />
                )}
              </div>
            ))}
          </div>
        </details>
      )}
      {/* «Назад» с карточки возвращает к тому же месту списка, а не на верх (прогон на iPhone, 11.11). */}
      <ScrollKeeper />
    </div>
  );
}
