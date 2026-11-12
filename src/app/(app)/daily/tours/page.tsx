// Экран «Туры» в «Операциях» (решение 50): создание, нормы километров и архив.
//
// Почему не в «Сотрудниках», где туры жили раньше: норма километров нужна разом
// по всему списку, а после импорта туров бывает несколько десятков (решение 48).
// Назначение тура на человека осталось в карточке сотрудника — водитель якорь,
// и тур следует за ним, а не наоборот.
//
// Право не изменилось вместе с местом: управляют турами те же, кто управлял ими
// в «Сотрудниках» — «Отпуска» (scheduling) ИЛИ «Кадры» (hr) с правом изменять.
// Строка «Курьеры без тура (FLEX)» под списком — норма километров для курьеров без тура:
// это настройка локации, не тур; право на неё то же.
// Просмотр — по доступу к любому из этих модулей: список без полей и кнопок.
import { redirect } from "next/navigation";
import { canEditModule, canWrite, getSessionContext, hasModuleAccess, hasModuleEditRight, isAdmin } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getFlexNorm, getManagedTours } from "@/lib/tours/query";
import { isPickScope } from "@/lib/auth/scope";
import { depotLabel } from "@/lib/auth/active-org";
import { TourManager } from "@/components/tours/tour-manager";
import { FlexNormRow } from "@/components/tours/flex-norm-row";

export default async function DailyToursPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (
    !isAdmin(session) &&
    !hasModuleAccess(session, "scheduling") &&
    !hasModuleAccess(session, "hr")
  ) {
    redirect(homePath(session));
  }

  const locale = resolveLocale(session.profile?.locale);
  // Форму показываем только тому, кто вправе сохранить: человек с одним
  // просмотром не должен набирать нормы, чтобы получить отказ на «Сохранить».
  const canEdit = canEditModule(session, "scheduling") || canEditModule(session, "hr");
  const orgId = session.organization.id;
  // Норма «без тура» у каждой локации своя. Строки нет только в общем виде «только смотреть»
  // (`isPickScope`): там активной локации нет. В «Hauptstandort» (all + viaHead) активная —
  // головная, список туров её, пишем в неё — строка есть. Волной, не ступенями.
  const noRow = isPickScope(session);
  const [{ active, archived }, flex] = await Promise.all([
    getManagedTours(orgId),
    noRow ? Promise.resolve(null) : getFlexNorm(orgId),
  ]);
  const depot = session.depots.find((d) => d.id === orgId);
  const locationName = depot ? depotLabel(depot, t(locale, "depotHead")) : session.organization.name;
  // Право «изменять» есть, но подписка закрыла запись — говорим о подписке, не о правах.
  const hasEditRight = hasModuleEditRight(session, "scheduling") || hasModuleEditRight(session, "hr");
  const subscriptionReadOnly = !canWrite(session) && hasEditRight;

  return (
    <div className="space-y-3">
      <div className="min-w-0">
        <h1 className="page-title">{t(locale, "toursTitle")}</h1>
        <p className="mt-1 text-sm leading-snug text-muted-foreground">{t(locale, "toursManageHint")}</p>
      </div>

      <TourManager
        tours={active}
        archived={archived}
        canEdit={canEdit}
        subscriptionReadOnly={subscriptionReadOnly}
        flexRow={
          flex ? (
            <FlexNormRow norm={flex.norm} unreadable={flex.failed} locationName={locationName} canEdit={canEdit} />
          ) : null
        }
      />
    </div>
  );
}
