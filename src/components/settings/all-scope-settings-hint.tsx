// Строка на /settings в «Все локации» (/qa 08.10, R2/U6): блоки фирмы и
// локации в общем виде скрыты — говорим, где они, и даём выбрать локацию с
// возвратом сюда. Обычная `<a>`, как у остальных ссылок «Выбери локацию».
import { pickHref } from "@/lib/auth/scope";
import { t } from "@/lib/i18n/messages";
import type { Locale } from "@/lib/i18n/locales";

export function AllScopeSettingsHint({ locale }: { locale: Locale }) {
  return (
    <p className="rounded-2xl border border-dashed border-border p-4 text-xs text-muted-foreground">
      <span>{t(locale, "allLocSettingsHint")}</span>{" "}
      <a href={pickHref("/settings")} className="text-accent underline">
        {t(locale, "allLocReportPick")}
      </a>
    </p>
  );
}
