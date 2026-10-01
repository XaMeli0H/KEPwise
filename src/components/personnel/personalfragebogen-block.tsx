// Блок «Personalfragebogen» в карточке сотрудника (решение владельца 01.10).
//
// Свёрнут по умолчанию: всё, что нужно только для зарплаты (Steuer-ID, SV-Nr.,
// IBAN, Krankenkasse, Kinder, Geburtsname/-ort, Geschlecht, Staatsangehörigkeit,
// Wochenarbeitszeit, Probezeit, Weitere Beschäftigung, Schwerbehindert), ушло
// сюда из обзора — обзор карточки остаётся про работу.
//
// В заголовке — статус («alles vorhanden ✓» / «3 fehlen») для тех, кто видит
// список пробелов (hr view/edit или админ фирмы); остальным — только название.
// Внутри: факты (видимость прежняя — кто видит карточку, видит номера), затем
// для кадров список пробелов (ссылки на поля формы — только при hr: edit) и
// кнопка PDF, активная всегда. Leiharbeitnehmer агентства — «Lohnabrechnung
// über den Verleiher» вместо списка.
//
// Серверный компонент: кнопка — отдельный клиентский островок.
import type { ReactNode } from "react";
import Link from "next/link";
import { CopyValue } from "@/components/ui/copy-value";
import { PersonalfragebogenDownload } from "@/components/personnel/personalfragebogen-download";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import type { PfbGap } from "@/lib/personnel/personalfragebogen-gaps";

export type PfbFact = { label: string; value: string; copy?: string };

export function PersonalfragebogenBlock({
  employeeId,
  locale,
  facts,
  health,
  gaps,
  canLink,
  companyHref,
  erased = false,
}: {
  employeeId: string;
  locale: Locale;
  facts: PfbFact[];
  /** Строка Schwerbehindert (значение, контрол или «gesperrt»); null — строки нет. */
  health: ReactNode;
  /** null — список и кнопка не показываются (нет права hr и не админ). */
  gaps: PfbGap[] | "agency" | null;
  /** hr: edit — пункты списка ведут к полям формы. */
  canLink: boolean;
  /** Куда вести за названием фирмы (Marktzugang); null — без ссылки. */
  companyHref: string | null;
  /** Стёрт по ст. 17 DSGVO: ни списка, ни кнопки (страница передаёт gaps=null), ни подсказки. */
  erased?: boolean;
}) {
  // Без права «Personal» и без единого заполненного факта блок раскрывался
  // пустым — читалось как поломка (/qa 01.10). Говорим, кто это ведёт.
  const emptyForViewer = facts.length === 0 && !health && gaps === null && !erased;
  const status =
    gaps === null
      ? null
      : gaps === "agency"
        ? t(locale, "pfbAgency")
        : gaps.length === 0
          ? t(locale, "pfbStatusComplete")
          : tFormat(locale, "pfbStatusMissing", { n: gaps.length });
  const complete = Array.isArray(gaps) && gaps.length === 0;

  const gapHref = (g: PfbGap): string | null => {
    if (g.field === "company_legal_name") return companyHref;
    if (!canLink) return null;
    // Schwerbehinderung правится в самом блоке, а не в общей форме карточки.
    if (g.field === "severe_disability") return `#${g.anchor}`;
    return `/employees/${employeeId}?edit=1#${g.anchor}`;
  };

  return (
    <details id="personalfragebogen" className="group rounded-2xl bg-card shadow-sm">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3">
        <span className="text-sm font-semibold">{t(locale, "pfbTitle")}</span>
        <span className="flex items-center gap-2">
          {status && (
            <span className={`text-xs ${complete ? "text-success" : "text-muted-foreground"}`}>{status}</span>
          )}
          <span aria-hidden className="inline-block text-muted-foreground transition-transform group-open:rotate-90">
            ›
          </span>
        </span>
      </summary>

      <div className="border-t border-border px-4 pb-4 pt-3">
        {facts.length > 0 && (
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
            {facts.map((f) => (
              <div key={f.label} className="min-w-0">
                <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">{f.label}</dt>
                <dd className="break-words text-sm font-semibold">
                  {f.copy ? <CopyValue value={f.value} copy={f.copy} /> : f.value}
                </dd>
              </div>
            ))}
          </dl>
        )}

        {emptyForViewer && <p className="text-sm text-muted-foreground">{t(locale, "pfbEmptyNoRight")}</p>}
        {/* Стёртый: блок не раскрывается пустым — говорим почему (/qa 01.10). */}
        {erased && <p className="text-sm text-muted-foreground">{t(locale, "pfbErased")}</p>}

        {health && <div className={facts.length > 0 ? "mt-3 border-t border-border pt-3" : ""}>{health}</div>}

        {gaps !== null && (
          <div className="mt-3 space-y-3 border-t border-border pt-3">
            {gaps === "agency" ? (
              <p className="text-sm text-muted-foreground">{t(locale, "pfbAgency")}</p>
            ) : gaps.length === 0 ? (
              <p className="text-sm font-medium text-success">{t(locale, "pfbAllPresent")}</p>
            ) : (
              <div>
                <p className="text-sm font-medium">{t(locale, "pfbGapsTitle")}</p>
                <ul className="mt-1 flex flex-wrap gap-1.5">
                  {gaps.map((g) => {
                    const href = gapHref(g);
                    const label =
                      g.field === "company_legal_name"
                        ? `${t(locale, g.key)} (${t(locale, "pfbCompanyWhere")})`
                        : t(locale, g.key);
                    return (
                      <li key={g.field}>
                        {href ? (
                          <Link
                            href={href}
                            className="inline-flex min-h-8 items-center rounded-full border border-border px-2.5 text-xs text-foreground underline-offset-2 hover:underline"
                          >
                            {label}
                          </Link>
                        ) : (
                          <span className="inline-flex min-h-8 items-center rounded-full bg-muted px-2.5 text-xs text-muted-foreground">
                            {label}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            <p className="text-[11px] text-muted-foreground">{t(locale, "pfbHint")}</p>
            <PersonalfragebogenDownload employeeId={employeeId} />
          </div>
        )}
      </div>
    </details>
  );
}
