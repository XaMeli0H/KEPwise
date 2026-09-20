// Экран «Обход одометра» (спек § 7, экран 4): показания всего парка за выбранный месяц.
//
// Зачем он есть: расход считается по интервалам между точками одометра (§ 5.3), и без
// второй точки у машины расхода нет вовсе — ни находок, ни сравнения с нормой. Обход —
// это та самая вторая точка, которую раз в месяц приносит человек со стоянки.
//
// Экран только читает (решение 26): пишут действия `saveOdometerRound` и
// `voidOdometerEntry`. Открытие страницы не создаёт ни строки настроек, ни точек —
// иначе у права «просмотр» и у организации в режиме чтения GET молча отказывал бы.
//
// Месяц живёт в адресе (`?m=2026-08`): ссылка на обход конкретного месяца делится и
// открывается повторно, а возврат браузером ведёт туда же.
import Link from "next/link";
import { redirect } from "next/navigation";
import { canEditModule, getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { todayIn } from "@/lib/i18n/datetime";
import { resolveRoundMonth } from "@/lib/fuel-audit/odometer-round";
import { getOdometerRound } from "@/lib/fuel-audit/odometer-query";
import { OdometerRound } from "@/components/fuel-audit/odometer-round";

export default async function FuelOdometerPage({
  searchParams,
}: {
  searchParams: Promise<{ m?: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "fuel")) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);
  const tz = session.organization.timezone;
  // Право на запись решает, будут ли поля и кнопки вообще: человек с одним просмотром
  // не должен получать форму, которая откажет ему при сохранении.
  const canEdit = canEditModule(session, "fuel");
  const sp = await searchParams;

  // «Сегодня» — в поясе организации, а не браузера: обход за месяц принадлежит фирме,
  // и водитель в другом поясе не должен получить на выбор месяц, которого у фирмы ещё
  // нет (полночь по Берлину — это ещё вчера по UTC).
  const today = todayIn(tz);
  const month = resolveRoundMonth(sp.m, today);
  const round = await getOdometerRound(session.organization.id, tz, month);

  return (
    <div className="space-y-3">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold">{t(locale, "odoRoundTitle")}</h1>
        <p className="mt-1 text-sm leading-snug text-muted-foreground">{t(locale, "odoRoundHint")}</p>
      </div>

      {/* Экран не должен быть доступен только по адресу: рядом лежат заправки и цены. */}
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <Link href="/fuel/transactions" className="font-medium text-accent underline">
          {t(locale, "fuelTransactionsTitle")}
        </Link>
        <Link href="/fuel/prices" className="font-medium text-accent underline">
          {t(locale, "fuelPricesTitle")}
        </Link>
      </div>

      <OdometerRound
        // key по месяцу: при переходе на соседний месяц форма монтируется заново и не
        // держит показания, набранные для прошлого — иначе они ушли бы в чужой обход.
        key={month}
        month={month}
        maxMonth={today.slice(0, 7)}
        vehicles={round.vehicles}
        limits={round.limits}
        tz={tz}
        canEdit={canEdit}
      />
    </div>
  );
}
