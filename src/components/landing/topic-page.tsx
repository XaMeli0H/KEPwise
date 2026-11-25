// Шаблон страницы под запрос (спек 2026-11-25-site-topic-pages): одна страница
// отвечает на один запрос. Серверный компонент без сессии и без запросов: текст
// статичен, вошедшему показывается то же, что гостю.
//
// Текст НЕ оборачивается в `Reveal`: до скрипта тот невидим (`opacity-0`), а
// страницу читают краулер и ассистент без скриптов. `data-landing` — чтобы фон и
// плашка про куки шли по правилам лендинга (`globals.css`).
//
// Ссылки на главную, на другие темы и на другие языки — обычные `<a>` с полной
// загрузкой: `<html lang>` рисует корневой layout, при мягком переходе на другой
// язык он не перерисовывается. Юридические страницы — `<Link>`, как на лендинге.

import Link from "next/link";
import { KepwiseLogo } from "@/components/brand/kepwise-logo";
import { PhoneFrame } from "@/components/landing/phone-frame";
import { LOCALE_LABELS } from "@/lib/i18n/locales";
import { formatDate } from "@/lib/i18n/datetime";
import { t as tr } from "@/lib/i18n/messages";
import { contactHref, landingFor, LANDING_CONTACT_EMAIL, LANDING_WHATSAPP } from "@/lib/landing/copy";
import { jsonLdHtml, topicJsonLd } from "@/lib/landing/metadata";
import { landingPath } from "@/lib/landing/paths";
import { SHOTS_VERSION } from "@/lib/landing/shots-version";
import { topicLocales, topicPath, topicsOf, topicUpdated } from "@/lib/landing/topics";
import { LEGAL_FACTS } from "@/lib/landing/topics/legal-facts";
import { TOPIC_UI, type TopicPage } from "@/lib/landing/topics/types";

// Сокращение одинаково на всех языках (Auftragsverarbeitungsvertrag), поэтому не в словаре.
const AVV_LABEL = "AVV";

export function TopicPageView({ page }: { page: TopicPage }) {
  const locale = page.locale;
  const t = landingFor(locale);
  const ui = TOPIC_UI[locale];
  const otherLanguages = topicLocales(page.slug).filter((l) => l !== locale);
  const otherTopics = topicsOf(locale).filter((p) => p.slug !== page.slug);
  const shot = (file: string) => `/screenshots/${locale}/${file}?v=${SHOTS_VERSION}`;
  const demoHref = contactHref(page.waPrefill);
  const updated = topicUpdated(page);

  return (
    <div data-landing className="min-h-screen bg-white text-slate-900">
      <header className="border-b border-white/10 bg-[#0f1b35] text-white">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-2 px-4 sm:px-6">
          <a href={landingPath(locale)} aria-label="KEPwise">
            <KepwiseLogo size={20} theme="dark" />
          </a>
          <a
            href={demoHref}
            className="rounded-full bg-[#2563eb] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1d4ed8]"
          >
            {t.header.cta}
          </a>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6 sm:py-14">
        <article>
          <h1 className="hyphens-auto break-words text-3xl font-extrabold leading-tight tracking-tight [text-wrap:balance] sm:text-4xl">
            {page.h1}
          </h1>
          <p className="mt-3 text-sm text-slate-500">
            {ui.updated}: <time dateTime={updated}>{formatDate(updated, "Europe/Berlin", locale)}</time>
          </p>

          <div className="mt-6 space-y-4 text-lg leading-relaxed text-slate-700">
            {page.intro.map((p) => (
              <p key={p}>{p}</p>
            ))}
          </div>

          {page.download && (
            <p className="mt-6">
              <a
                href={page.download.href}
                download
                className="inline-flex min-h-11 items-center rounded-full border border-slate-300 px-5 text-sm font-semibold text-slate-900 hover:bg-slate-50"
              >
                {page.download.label}
              </a>
            </p>
          )}

          {page.law && (
            <section className="mt-12">
              <h2 className="text-2xl font-bold tracking-tight">{page.law.title}</h2>
              <ul className="mt-4 list-disc space-y-3 pl-5 leading-relaxed text-slate-700">
                {page.law.points.map((p) => (
                  <li key={p}>{p}</li>
                ))}
              </ul>
              <h3 className="mt-6 text-sm font-semibold uppercase tracking-wide text-slate-500">{ui.sources}</h3>
              <ul className="mt-2 space-y-1 text-sm">
                {page.law.sources.map((id) => (
                  <li key={id}>
                    <a
                      href={LEGAL_FACTS[id].url}
                      rel="noopener noreferrer"
                      className="text-[#1d4ed8] underline hover:text-[#1e40af]"
                    >
                      {LEGAL_FACTS[id].label}
                    </a>
                  </li>
                ))}
              </ul>
              <p className="mt-4 text-sm text-slate-500">{page.law.note}</p>
            </section>
          )}

          {page.checklist && (
            <section className="mt-12">
              <h2 className="text-2xl font-bold tracking-tight">{page.checklist.title}</h2>
              {page.checklist.intro && <p className="mt-3 leading-relaxed text-slate-700">{page.checklist.intro}</p>}
              <ul className="mt-4 list-disc space-y-2 pl-5 leading-relaxed text-slate-700">
                {page.checklist.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
              {page.checklist.note && (
                <p className="mt-4 rounded-xl bg-slate-50 px-4 py-3 text-sm leading-relaxed text-slate-600 ring-1 ring-slate-200">
                  {page.checklist.note}
                </p>
              )}
            </section>
          )}

          <section className="mt-12">
            <h2 className="text-2xl font-bold tracking-tight">{page.problems.title}</h2>
            <div className="mt-4 space-y-5">
              {page.problems.items.map((item) => (
                <div key={item.title}>
                  <h3 className="text-lg font-semibold">{item.title}</h3>
                  <p className="mt-1 leading-relaxed text-slate-700">{item.text}</p>
                </div>
              ))}
            </div>
          </section>

          <section className="mt-12">
            <h2 className="text-2xl font-bold tracking-tight">{page.solutions.title}</h2>
            <div className="mt-6 space-y-10">
              {page.solutions.items.map((item) => (
                <div key={item.title} className="gap-8 sm:flex sm:items-start">
                  <div className="min-w-0 flex-1">
                    <h3 className="text-lg font-semibold">{item.title}</h3>
                    <p className="mt-1 leading-relaxed text-slate-700">{item.text}</p>
                  </div>
                  {item.shot && (
                    <div className="mx-auto mt-5 w-[220px] shrink-0 sm:mt-0">
                      <PhoneFrame src={shot(item.shot)} alt={item.shotAlt ?? item.title} sizes="220px" />
                    </div>
                  )}
                </div>
              ))}
            </div>
            {page.solutions.limit && (
              <p className="mt-8 rounded-xl bg-slate-50 px-4 py-3 leading-relaxed text-slate-700 ring-1 ring-slate-200">
                {page.solutions.limit}
              </p>
            )}
          </section>

          <section className="mt-12">
            <h2 className="text-2xl font-bold tracking-tight">{ui.faqTitle}</h2>
            <div className="mt-4 divide-y divide-slate-200 rounded-2xl ring-1 ring-slate-200">
              {page.faq.map((item) => (
                <details key={item.q} className="group px-5 py-4">
                  <summary className="flex cursor-pointer list-none items-start justify-between gap-4 [&::-webkit-details-marker]:hidden">
                    <h3 className="text-base font-semibold">{item.q}</h3>
                    <span
                      aria-hidden
                      className="mt-0.5 shrink-0 text-xl leading-none text-slate-400 transition-transform group-open:rotate-45"
                    >
                      +
                    </span>
                  </summary>
                  <p className="mt-3 leading-relaxed text-slate-600">{item.a}</p>
                </details>
              ))}
            </div>
          </section>

          {/* Цена — тот же текст, что блок `price` лендинга: один источник. */}
          <section className="mt-12">
            <h2 className="text-2xl font-bold tracking-tight">{ui.priceTitle}</h2>
            <p className="mt-3 leading-relaxed text-slate-700">{t.price.text}</p>
            <ul className="mt-4 list-disc space-y-2 pl-5 leading-relaxed text-slate-700">
              {t.price.bullets.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          </section>

          <section className="mt-12 rounded-3xl bg-[#0f1b35] px-6 py-10 text-center text-white sm:px-10">
            <h2 className="text-2xl font-bold tracking-tight [text-wrap:balance]">{page.cta.title}</h2>
            <p className="mx-auto mt-3 max-w-[52ch] text-slate-300">{page.cta.text}</p>
            <div className="mt-6 flex flex-col items-center justify-center gap-4 sm:flex-row">
              <a
                href={demoHref}
                className="inline-block rounded-full bg-[#2563eb] px-7 py-3.5 text-base font-semibold text-white hover:bg-[#1d4ed8]"
              >
                {LANDING_WHATSAPP ? t.finalCta.whatsapp : t.hero.ctaEmail}
              </a>
              <a
                href={`mailto:${LANDING_CONTACT_EMAIL}`}
                className="text-sm font-semibold text-blue-300 underline hover:text-blue-200"
              >
                {LANDING_CONTACT_EMAIL}
              </a>
            </div>
          </section>
        </article>

        {(otherTopics.length > 0 || otherLanguages.length > 0) && (
          <nav aria-label={ui.moreTopics} className="mt-12 space-y-6 border-t border-slate-200 pt-8 text-sm">
            {otherTopics.length > 0 && (
              <div>
                <h2 className="font-semibold text-slate-900">{ui.moreTopics}</h2>
                <ul className="mt-2 space-y-1">
                  {otherTopics.map((p) => (
                    <li key={p.slug}>
                      <a href={topicPath(locale, p.slug)} className="text-[#1d4ed8] underline hover:text-[#1e40af]">
                        {p.navLabel}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {otherLanguages.length > 0 && (
              <div>
                <h2 className="font-semibold text-slate-900">{ui.languages}</h2>
                <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                  {otherLanguages.map((l) => (
                    <li key={l}>
                      <a
                        href={topicPath(l, page.slug)}
                        hrefLang={l}
                        lang={l}
                        className="text-[#1d4ed8] underline hover:text-[#1e40af]"
                      >
                        {LOCALE_LABELS[l]}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </nav>
        )}
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-4 py-8 text-sm text-slate-500 sm:flex-row sm:px-6">
          <a href={landingPath(locale)} className="hover:text-slate-900">
            {tr(locale, "backToSite")}
          </a>
          <nav className="flex flex-wrap justify-center gap-x-5 gap-y-2">
            <Link href="/impressum" className="hover:text-slate-900">
              {t.footer.imprint}
            </Link>
            <Link href="/datenschutz" className="hover:text-slate-900">
              {t.footer.privacy}
            </Link>
            <Link href="/nutzungsbedingungen" className="hover:text-slate-900">
              {t.footer.terms}
            </Link>
            <Link href="/legal/avv" className="hover:text-slate-900">
              {AVV_LABEL}
            </Link>
          </nav>
          <p>{t.footer.rights}</p>
        </div>
      </footer>

      {topicJsonLd(page).map((data) => (
        <script
          key={String(data["@type"])}
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: jsonLdHtml(data) }}
        />
      ))}
    </div>
  );
}
