// Экран «Туры» в «Операциях» (решение 50): создание, нормы километров и архив.
//
// Почему не в «Сотрудниках», где туры жили раньше: норма километров нужна разом
// по всему списку, а после импорта туров бывает несколько десятков (решение 48).
// Назначение тура на человека осталось в карточке сотрудника — водитель якорь,
// и тур следует за ним, а не наоборот.
//
// Право не изменилось вместе с местом: управляют турами те же, кто управлял ими
// в «Сотрудниках» — «Отпуска» (scheduling) ИЛИ «Кадры» (hr) с правом изменять.
// Просмотр — по доступу к любому из этих модулей: список без полей и кнопок.
import { redirect } from "next/navigation";
import { canEditModule, canWrite, getSessionContext, hasModuleAccess, hasModuleEditRight, isAdmin } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getManagedTours } from "@/lib/tours/query";
import { TourManager } from "@/components/tours/tour-manager";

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
  const { active, archived } = await getManagedTours(session.organization.id);
  // Право «изменять» есть, но подписка закрыла запись — говорим о подписке, не о правах.
  const hasEditRight = hasModuleEditRight(session, "scheduling") || hasModuleEditRight(session, "hr");
  const subscriptionReadOnly = !canWrite(session) && hasEditRight;

  return (
    <div className="space-y-3">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold">{t(locale, "toursTitle")}</h1>
        <p className="mt-1 text-sm leading-snug text-muted-foreground">{t(locale, "toursManageHint")}</p>
      </div>

      <TourManager tours={active} archived={archived} canEdit={canEdit} subscriptionReadOnly={subscriptionReadOnly} />
    </div>
  );
}
