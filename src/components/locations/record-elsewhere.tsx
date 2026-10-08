// «Здесь этого нет — это в локации …» (/qa 08.10, U2): карточка машины или
// сотрудника, которой нет в активной локации, но которая есть в другой своей.
// Вместо голого 404 — переход туда. Ссылка на `/locations/open` — ОБЫЧНАЯ `<a>`:
// GET меняет локацию, предзагрузка `<Link>` переключила бы её молча.
import Link from "next/link";
import { depotLabel, type DepotInfo } from "@/lib/auth/active-org";
import { locationsOpenHref } from "@/lib/auth/scope";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";

export function RecordElsewhere({
  locale,
  depot,
  path,
  back,
}: {
  locale: Locale;
  depot: DepotInfo;
  /** Путь карточки — тот же, что открыт сейчас. */
  path: string;
  /** Запасной выход — к списку раздела. */
  back: { href: string; label: string };
}) {
  const name = depotLabel(depot, t(locale, "depotHead"));
  return (
    <div className="mx-auto flex min-h-[70vh] w-full max-w-lg flex-col items-center justify-center gap-3 px-4 text-center">
      <p className="text-5xl font-extrabold text-muted-foreground">404</p>
      <h1 className="text-xl font-semibold text-foreground">{t(locale, "notFoundTitle")}</h1>
      <p className="max-w-sm text-sm text-muted-foreground">{tFormat(locale, "allLocRecordElsewhere", { name })}</p>
      <a
        href={locationsOpenHref(depot.id, path)}
        className="mt-2 inline-flex min-h-11 items-center rounded-xl bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700"
      >
        {tFormat(locale, "allLocOpenInLocation", { name })}
      </a>
      <Link href={back.href} className="text-sm text-muted-foreground underline-offset-2 hover:underline">
        {back.label}
      </Link>
    </div>
  );
}
