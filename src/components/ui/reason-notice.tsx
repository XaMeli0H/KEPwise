// Почему нельзя — списком и заранее.
//
// До сих пор каждая форма рисовала свою красную строчку ПОСЛЕ неудачной
// отправки: человек жал кнопку и только тогда узнавал, что так не выйдет.
// Здесь причина видна до нажатия, и причин может быть несколько сразу — чинить
// по одной, возвращаясь снова и снова, никому не нравится.
//
// Не клиентский компонент: локаль приходит пропом, поэтому блок одинаково
// работает и в серверной странице, и внутри клиентского мастера.
import { t, type Locale } from "@/lib/i18n/messages";

export function ReasonNotice({
  locale,
  blocks = [],
  warnings = [],
}: {
  locale: Locale;
  /** i18n-ключи запретов: пока хоть один есть, действие невозможно. */
  blocks?: string[];
  /** i18n-ключи сомнений: сделать можно, но стоит перепроверить. */
  warnings?: string[];
}) {
  if (!blocks.length && !warnings.length) return null;

  return (
    <div className="space-y-2">
      {blocks.length > 0 && (
        <div className="rounded-xl border border-danger/40 bg-danger/10 p-2.5 text-xs">
          <p className="mb-1 font-medium text-danger">{t(locale, "reasonCannot")}</p>
          <ul className="space-y-0.5 text-danger">
            {blocks.map((key) => (
              <li key={key} className="flex gap-1.5">
                <span aria-hidden>·</span>
                <span>{t(locale, key)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {warnings.length > 0 && (
        <div className="rounded-xl border border-warning/40 bg-warning/10 p-2.5 text-xs">
          <p className="mb-1 font-medium text-warning">{t(locale, "reasonCheck")}</p>
          <ul className="space-y-0.5 text-warning">
            {warnings.map((key) => (
              <li key={key} className="flex gap-1.5">
                <span aria-hidden>·</span>
                <span>{t(locale, key)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
