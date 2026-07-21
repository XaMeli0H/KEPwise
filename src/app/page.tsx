import Link from "next/link";
import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import type { Metadata } from "next";
import { getSessionContext } from "@/lib/auth/session";
import { resolveRequestLocale, LOCALES, LOCALE_LABELS, type Locale } from "@/lib/i18n/messages";
import {
  landingFor,
  SOLUTION_SHOTS,
  LANDING_CONTACT_EMAIL,
  LANDING_WHATSAPP,
} from "@/lib/landing/copy";
import { SHOTS_VERSION } from "@/lib/landing/shots-version";
import { PhoneFrame } from "@/components/landing/phone-frame";
import { ReportPreview } from "@/components/landing/report-preview";
import { PqkepReportPreview } from "@/components/landing/pqkep-report-preview";
import { PriceCalculator } from "@/components/landing/price-calculator";
import { AppIcon, type AppIconName } from "@/components/ui/app-icon";
import { Reveal } from "@/components/landing/reveal";
import { LangSwitcher } from "@/components/landing/lang-switcher";

// Тарифы временно скрыты с лендинга (решение 2026-07-20): цена обсуждается
// в личном контакте. Вернуть блок = поставить true; CTA тогда снова на "#start".
const SHOW_PRICING = false;

// Детект встроенных браузеров (Telegram, Instagram, Facebook): там нативная
// сворачивающаяся панель двигает layout viewport и sticky-шапка «прилипает»
// к середине экрана — CSS по атрибуту делает её обычной (globals.css).
// Именно инлайн-скрипт ДО шапки, а не useEffect: Telegram инжектит
// TelegramWebviewProxy at-document-start (его UA неотличим от Safari/Chrome),
// и атрибут выставляется до первой отрисовки — без мигания. У Meta-браузеров
// хватает UA-маркеров.
const INAPP_DETECT = `try{if('TelegramWebviewProxy'in window||'TelegramWebviewProxyProto'in window||'TelegramWebview'in window||/\\bInstagram|FBAN|FBAV|FB_IAB/i.test(navigator.userAgent))document.documentElement.setAttribute('data-inapp-browser','')}catch(e){}`;

async function requestLocale(): Promise<Locale> {
  const store = await cookies();
  return resolveRequestLocale({
    cookieLocale: store.get("kepwise-locale")?.value,
    acceptLanguage: (await headers()).get("accept-language"),
  });
}

export async function generateMetadata(): Promise<Metadata> {
  const t = landingFor(await requestLocale());
  return {
    title: t.meta.title,
    description: t.meta.description,
    alternates: { canonical: "/" },
    // OG-title = заголовок hero: при шаринге (WhatsApp) карточка повторяет
    // первое, что человек увидит на странице.
    openGraph: {
      title: `${t.hero.title1} ${t.hero.title2}${t.hero.title2Accent}`,
      description: t.meta.description,
    },
  };
}

// Единый контакт «запросить демо»: WhatsApp, пока номер задан, иначе e-mail.
const DEMO_HREF = LANDING_WHATSAPP
  ? `https://wa.me/${LANDING_WHATSAPP}`
  : `mailto:${LANDING_CONTACT_EMAIL}`;

// Лендинг живёт на фиксированной палитре (navy-hero → светлое тело) и НЕ
// зависит от темы приложения (cookie kepwise-theme): маркетинговая страница
// выглядит одинаково у всех. Язык — как на /login: cookie/Accept-Language,
// плюс явный переключатель в шапке.
export default async function HomePage() {
  const session = await getSessionContext();
  if (session) redirect("/fleet");

  const locale = await requestLocale();
  const t = landingFor(locale);
  // ?v= — версия последней пересъёмки: после обновления скриншотов ни один
  // кэш (браузер, оптимизатор) не сможет показать старый кадр.
  const shot = (file: string) => `/screenshots/${locale}/${file}?v=${SHOTS_VERSION}`;

  return (
    <div data-landing className="min-h-screen bg-[#0f1b35] text-white">
      <script dangerouslySetInnerHTML={{ __html: INAPP_DETECT }} />
      <header
        data-landing-header
        className="sticky top-0 z-40 border-b border-white/10 bg-[#0f1b35]/80 backdrop-blur-md"
      >
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-2 px-4 sm:px-6">
          <Link href="/" className="text-lg font-bold tracking-tight">
            KEPwise
          </Link>
          <nav className="flex items-center gap-1.5 sm:gap-3">
            <LangSwitcher current={locale} />
            <Link
              href="/login"
              className="rounded-full px-2.5 py-2 text-sm font-medium text-slate-300 hover:text-white"
            >
              {t.header.login}
            </Link>
            <a
              href={SHOW_PRICING ? "#start" : "#demo"}
              className="hidden rounded-full bg-[#2563eb] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1d4ed8] sm:inline-block"
            >
              {t.header.cta}
            </a>
          </nav>
        </div>
      </header>

      {/* ── Hero ─────────────────────────────────────────────────────────── */}
      <section className="relative overflow-hidden">
        <div
          aria-hidden
          className="pointer-events-none absolute -right-32 top-4 size-[480px] rounded-full bg-[#2563eb]/20 blur-3xl"
        />
        <div className="mx-auto grid max-w-6xl gap-12 px-4 pb-20 pt-12 sm:px-6 lg:grid-cols-[1.15fr_1fr] lg:items-center lg:py-24">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-blue-300">
              {t.hero.eyebrow}
            </p>
            <h1 className="mt-4 text-4xl font-extrabold leading-[1.1] tracking-tight sm:text-5xl [text-wrap:balance]">
              <span className="block">{t.hero.title1}</span>
              <span className="mt-2 block text-slate-200">
                {t.hero.title2}
                <span className="text-blue-400">{t.hero.title2Accent}</span>
              </span>
            </h1>
            <p className="mt-5 max-w-[48ch] text-base leading-relaxed text-slate-400 sm:text-lg">
              {t.hero.subtitle}
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <a
                href={SHOW_PRICING ? "#start" : "#demo"}
                className="inline-block rounded-full bg-[#2563eb] px-7 py-3.5 text-base font-semibold text-white shadow-lg shadow-blue-900/40 hover:bg-[#1d4ed8]"
              >
                {t.hero.cta}
              </a>
              <a
                href={DEMO_HREF}
                className="inline-block rounded-full border border-white/25 bg-white/5 px-7 py-3.5 text-base font-semibold text-white hover:bg-white/10"
              >
                {LANDING_WHATSAPP ? t.hero.ctaWhatsApp : t.hero.ctaEmail}
              </a>
            </div>
            <p className="mt-6 flex items-center gap-2.5 text-sm text-slate-400">
              <span aria-hidden className="size-2 shrink-0 rounded-full bg-emerald-400" />
              {t.hero.trust}
            </p>
          </div>

          {/* mx-auto центрирует на мобильном; на десктопе его надо снять,
              иначе auto-маргины перебивают justify-self-end и телефон
              «уплывает» к центру колонки. items-start — верх телефона
              на одной линии с текстовым блоком. */}
          <div className="mx-auto w-[270px] sm:w-[300px] lg:mx-0 lg:w-[330px] lg:justify-self-end lg:self-start">
            <PhoneFrame
              src={shot("fleet-dashboard.png")}
              alt="KEPwise Dashboard"
              priority
              sizes="(min-width: 1024px) 330px, (min-width: 640px) 300px, 270px"
            />
          </div>
        </div>
      </section>

      {/* ── Светлое тело ─────────────────────────────────────────────────── */}
      <div className="bg-[#f8fafc] text-[#1e293b]">
        {/* Боли */}
        <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <Reveal>
            <h2 className="text-center text-3xl font-extrabold tracking-tight [text-wrap:balance] sm:text-4xl">
              {t.pains.title}
            </h2>
            <div className="mx-auto mt-10 grid max-w-4xl gap-4 sm:grid-cols-2">
              {t.pains.items.map((p) => (
                <figure
                  key={p.quote}
                  className={`rounded-2xl border-l-4 bg-white p-5 shadow-sm ring-1 ring-slate-200 ${
                    p.badge ? "border-amber-400 sm:col-span-2" : "border-red-400"
                  }`}
                >
                  {p.badge && (
                    <span className="mb-2 inline-block rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-amber-700">
                      ⚖ {p.badge}
                    </span>
                  )}
                  <blockquote className="text-lg font-bold text-slate-900">
                    „{p.quote}“
                  </blockquote>
                  <figcaption className="mt-1.5 text-sm text-slate-500">{p.note}</figcaption>
                </figure>
              ))}
            </div>
          </Reveal>
        </section>

        {/* Решения */}
        <section id="loesungen" className="mx-auto max-w-6xl px-4 py-4 pb-16 sm:px-6">
          <Reveal>
            <h2 className="text-center text-3xl font-extrabold tracking-tight [text-wrap:balance] sm:text-4xl">
              {t.solutions.title}
            </h2>
            <p className="mx-auto mt-3 max-w-[52ch] text-center text-slate-500">
              {t.solutions.subtitle}
            </p>
          </Reveal>
          <div className="mt-12 space-y-16 sm:space-y-20">
            {t.solutions.items.map((item, i) => (
              <Reveal key={item.title}>
                <div
                  className={`flex flex-col items-center gap-8 lg:gap-16 ${
                    i % 2 ? "lg:flex-row-reverse" : "lg:flex-row"
                  }`}
                >
                  <div className="w-[230px] shrink-0 sm:w-[250px]">
                    <PhoneFrame
                      src={shot(SOLUTION_SHOTS[i])}
                      alt={item.title}
                      sizes="(min-width: 640px) 250px, 230px"
                    />
                  </div>
                  <div className="max-w-lg">
                    {item.badge && (
                      <span className="mb-3 inline-block rounded-full bg-amber-100 px-3 py-1 text-xs font-bold uppercase tracking-wide text-amber-700">
                        ⚖ {item.badge} · pq-kep.de
                      </span>
                    )}
                    <h3 className="text-2xl font-bold tracking-tight text-slate-900">
                      {item.title}
                    </h3>
                    <ul className="mt-4 space-y-2.5">
                      {item.bullets.map((b) => (
                        <li key={b} className="flex items-start gap-3 text-slate-600">
                          <span
                            aria-hidden
                            className="mt-1.5 size-2 shrink-0 rounded-full bg-emerald-500"
                          />
                          {b}
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </Reveal>
            ))}
          </div>
        </section>

        {/* Отчёт о повреждениях — витрина доказательности */}
        <section id="schaden" className="bg-[#0f1b35] py-16 text-white sm:py-20">
          <Reveal className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="flex flex-col items-center gap-10 lg:flex-row lg:gap-16">
              <div className="max-w-xl">
                <span className="mb-3 inline-block rounded-full bg-emerald-400/15 px-3 py-1 text-xs font-bold uppercase tracking-wide text-emerald-300">
                  ✓ {t.damage.badge}
                </span>
                <h2 className="text-3xl font-extrabold tracking-tight [text-wrap:balance] sm:text-4xl">
                  {t.damage.title}
                </h2>
                <p className="mt-3 text-slate-400">{t.damage.text}</p>
                <ul className="mt-6 space-y-2.5">
                  {t.damage.bullets.map((b) => (
                    <li key={b} className="flex items-start gap-3 text-slate-300">
                      <span
                        aria-hidden
                        className="mt-1.5 size-2 shrink-0 rounded-full bg-emerald-400"
                      />
                      {b}
                    </li>
                  ))}
                </ul>
                <div className="mt-7 flex flex-wrap gap-2.5">
                  {t.damage.signers.map((s) => (
                    <span
                      key={s}
                      className="rounded-full border border-white/15 bg-white/5 px-4 py-1.5 text-sm font-semibold text-slate-200"
                    >
                      ✍ {s} ✓
                    </span>
                  ))}
                </div>
              </div>
              <div className="w-full max-w-md shrink-0 lg:w-[440px]">
                <ReportPreview
                  src={shot("damage-report.png")}
                  alt={t.damage.title}
                  expandLabel={t.damage.expand}
                  collapseLabel={t.damage.collapse}
                />
              </div>
            </div>
          </Reveal>
        </section>

        {/* ИИ-ассистент */}
        <section id="assistent" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <Reveal>
            <div className="flex flex-col items-center gap-10 lg:flex-row lg:gap-16">
              <div className="w-[230px] shrink-0 sm:w-[250px]">
                <PhoneFrame
                  src={shot("assistant.png")}
                  alt={t.ai.title}
                  sizes="(min-width: 640px) 250px, 230px"
                />
              </div>
              <div className="max-w-xl">
                <span className="mb-3 inline-block rounded-full bg-blue-100 px-3 py-1 text-xs font-bold uppercase tracking-wide text-[#1d4ed8]">
                  ✦ {t.ai.badge}
                </span>
                <h2 className="text-3xl font-extrabold tracking-tight text-slate-900 [text-wrap:balance] sm:text-4xl">
                  {t.ai.title}
                </h2>
                <p className="mt-3 text-slate-500">{t.ai.text}</p>
                <ul className="mt-6 space-y-2.5">
                  {t.ai.bullets.map((b) => (
                    <li key={b} className="flex items-start gap-3 text-slate-600">
                      <span
                        aria-hidden
                        className="mt-1.5 size-2 shrink-0 rounded-full bg-emerald-500"
                      />
                      {b}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </Reveal>
        </section>

        {/* PQ-KEP — слайд модуля: функции, два скриншота, свёрнутый пример
            отчёта (механизм — как у отчёта о повреждениях). Тёмная секция:
            держит ритм light/dark (решения → повреждения → ИИ → PQ-KEP). */}
        <section id="pqkep" className="bg-[#0f1b35] py-16 text-white sm:py-20">
          <Reveal className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="flex flex-col items-center gap-10 lg:flex-row lg:gap-16">
              <div className="max-w-xl">
                <span className="mb-3 inline-block rounded-full bg-amber-400/15 px-3 py-1 text-xs font-bold uppercase tracking-wide text-amber-300">
                  ⚖ {t.pqkep.badge} · pq-kep.de
                </span>
                <h2 className="text-3xl font-extrabold tracking-tight [text-wrap:balance] sm:text-4xl">
                  {t.pqkep.title}
                </h2>
                <p className="mt-3 text-slate-400">{t.pqkep.text}</p>
                <ul className="mt-6 space-y-2.5">
                  {t.pqkep.bullets.map((b) => (
                    <li key={b} className="flex items-start gap-3 text-slate-300">
                      <span
                        aria-hidden
                        className="mt-1.5 size-2 shrink-0 rounded-full bg-emerald-400"
                      />
                      {b}
                    </li>
                  ))}
                </ul>
              </div>
              {/* Два экрана модуля рядом; на узких — та же сетка, меньшая ширина. */}
              <div className="grid w-full max-w-md shrink-0 grid-cols-2 gap-4 sm:gap-6 lg:w-[460px]">
                <figure>
                  <PhoneFrame
                    src={shot("pqkep.png")}
                    alt={t.pqkep.shotReadiness}
                    sizes="(min-width: 1024px) 218px, 45vw"
                  />
                  <figcaption className="mt-2.5 text-center text-xs font-semibold text-slate-400">
                    {t.pqkep.shotReadiness}
                  </figcaption>
                </figure>
                <figure>
                  <PhoneFrame
                    src={shot("pqkep-documents.png")}
                    alt={t.pqkep.shotDocuments}
                    sizes="(min-width: 1024px) 218px, 45vw"
                  />
                  <figcaption className="mt-2.5 text-center text-xs font-semibold text-slate-400">
                    {t.pqkep.shotDocuments}
                  </figcaption>
                </figure>
              </div>
            </div>
            <div className="mx-auto mt-12 w-full max-w-md">
              <PqkepReportPreview
                expandLabel={t.pqkep.expand}
                collapseLabel={t.pqkep.collapse}
              />
              <p className="mt-3 text-center text-xs text-slate-500">{t.pqkep.reportNote}</p>
            </div>
          </Reveal>
        </section>

        {/* Языки */}
        <section className="bg-white py-16 ring-1 ring-slate-200 sm:py-20">
          <Reveal className="mx-auto max-w-4xl px-4 text-center sm:px-6">
            <h2 className="text-3xl font-extrabold tracking-tight [text-wrap:balance] sm:text-4xl">
              {t.languages.title}
            </h2>
            <p className="mx-auto mt-3 max-w-[52ch] text-slate-500">{t.languages.text}</p>
            <div className="mt-8 flex flex-wrap justify-center gap-2.5">
              {LOCALES.map((l) => (
                <span
                  key={l}
                  className="rounded-full bg-slate-100 px-4 py-2 text-sm font-semibold text-slate-700"
                >
                  <span className="mr-1.5 text-[#1d4ed8]">{l.toUpperCase()}</span>
                  {LOCALE_LABELS[l]}
                </span>
              ))}
            </div>
          </Reveal>
        </section>

        {/* Безопасность и контроль владельца */}
        <section id="sicherheit" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <Reveal>
            {/* Телефон справа: чередование с соседями (отчёт справа → ИИ слева →
                безопасность справа), иначе два левых телефона подряд. */}
            <div className="flex flex-col items-center gap-10 lg:flex-row lg:gap-16">
              <div className="max-w-xl">
                <span className="mb-3 inline-block rounded-full bg-blue-100 px-3 py-1 text-xs font-bold uppercase tracking-wide text-[#1d4ed8]">
                  🔒 {t.security.badge}
                </span>
                <h2 className="text-3xl font-extrabold tracking-tight text-slate-900 [text-wrap:balance] sm:text-4xl">
                  {t.security.title}
                </h2>
                <p className="mt-3 text-slate-500">{t.security.text}</p>
                <ul className="mt-6 space-y-2.5">
                  {t.security.bullets.map((b) => (
                    <li key={b} className="flex items-start gap-3 text-slate-600">
                      <span
                        aria-hidden
                        className="mt-1.5 size-2 shrink-0 rounded-full bg-emerald-500"
                      />
                      {b}
                    </li>
                  ))}
                </ul>

                {/* Наглядно: все зоны ответственности с иконками приложения,
                    у каждой — свой (анонимный) сотрудник. */}
                <div className="mt-7 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200 sm:p-5">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                    {t.security.example.title}
                  </p>
                  <ul className="mt-3 grid gap-x-6 sm:grid-cols-2">
                    {t.security.example.rows.map((r) => (
                      <li
                        key={r.area}
                        className="flex items-center gap-3 border-b border-slate-100 py-2.5 last:border-b-0 sm:[&:nth-last-child(2)]:border-b-0"
                      >
                        <span
                          aria-hidden
                          className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-[#1d4ed8]"
                        >
                          <AppIcon name={r.icon as AppIconName} className="size-4" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold text-slate-800">
                            {r.area}
                          </span>
                          <span className="block text-xs text-slate-500">{r.person}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-3 text-xs text-slate-500">{t.security.example.note}</p>
                </div>
              </div>
              <div className="w-[230px] shrink-0 sm:w-[250px]">
                <PhoneFrame
                  src={shot("team-permissions.png")}
                  alt={t.security.title}
                  sizes="(min-width: 640px) 250px, 230px"
                />
              </div>
            </div>
          </Reveal>
        </section>

        {/* Доверие */}
        <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <Reveal>
            <div className="rounded-3xl bg-[#0f1b35] px-6 py-12 text-center text-white sm:px-12">
              <h2 className="text-3xl font-extrabold tracking-tight [text-wrap:balance] sm:text-4xl">
                {t.trust.title}
              </h2>
              <p className="mx-auto mt-3 max-w-[54ch] text-slate-400">{t.trust.text}</p>
              <div className="mx-auto mt-10 grid max-w-2xl grid-cols-1 gap-6 sm:grid-cols-3">
                {t.trust.metrics.map((m) => (
                  <div key={m.label}>
                    <p className="text-4xl font-extrabold text-blue-400 [font-variant-numeric:tabular-nums]">
                      {m.value}
                    </p>
                    <p className="mt-1 text-sm text-slate-400">{m.label}</p>
                  </div>
                ))}
              </div>
              {/* Поддержка, идеи и доступ с любого устройства — прямо в приложении */}
              <ul className="mx-auto mt-10 flex max-w-3xl flex-col items-start gap-2.5 text-left sm:items-center">
                {t.trust.support.map((row) => (
                  <li key={row} className="flex items-start gap-2.5 text-sm text-slate-300">
                    <span aria-hidden className="mt-1.5 size-2 shrink-0 rounded-full bg-emerald-400" />
                    {row}
                  </li>
                ))}
              </ul>
            </div>
          </Reveal>
        </section>

        {/* Тарифы / калькулятор (временно скрыты, см. SHOW_PRICING) */}
        {SHOW_PRICING && (
          <section id="start" className="mx-auto max-w-6xl scroll-mt-20 px-4 pb-20 sm:px-6">
            <Reveal>
              <h2 className="text-center text-3xl font-extrabold tracking-tight [text-wrap:balance] sm:text-4xl">
                {t.pricing.title}
              </h2>
              <p className="mx-auto mt-3 max-w-[52ch] text-center text-slate-500">
                {t.pricing.subtitle}
              </p>
              <div className="mt-10">
                <PriceCalculator t={t.pricing} contactEmail={LANDING_CONTACT_EMAIL} />
              </div>
            </Reveal>
          </section>
        )}

        {/* Финальный оффер: закрывающий блок с низким порогом входа */}
        <section id="demo" className="mx-auto max-w-6xl px-4 pb-20 sm:px-6">
          <Reveal>
            <div className="rounded-3xl bg-[#0f1b35] px-6 py-12 text-center text-white sm:px-12">
              <h2 className="text-3xl font-extrabold tracking-tight [text-wrap:balance] sm:text-4xl">
                {t.finalCta.title}
              </h2>
              <p className="mx-auto mt-4 max-w-[54ch] text-slate-400">{t.finalCta.text}</p>
              <div className="mt-8 flex flex-col items-center justify-center gap-4 sm:flex-row">
                <a
                  href={DEMO_HREF}
                  className="inline-block rounded-full bg-[#2563eb] px-7 py-3.5 text-base font-semibold text-white shadow-lg shadow-blue-900/40 hover:bg-[#1d4ed8]"
                >
                  {LANDING_WHATSAPP ? t.finalCta.whatsapp : t.hero.ctaEmail}
                </a>
                <p className="text-sm text-slate-400">
                  {t.finalCta.emailLabel}{" "}
                  <a
                    href={`mailto:${LANDING_CONTACT_EMAIL}`}
                    className="font-semibold text-blue-300 underline hover:text-blue-200"
                  >
                    {LANDING_CONTACT_EMAIL}
                  </a>
                </p>
              </div>
            </div>
          </Reveal>
        </section>

        {/* Футер */}
        <footer className="border-t border-slate-200 bg-white">
          <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-4 py-8 text-sm text-slate-500 sm:flex-row sm:px-6">
            <p className="font-semibold text-slate-700">KEPwise</p>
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
            </nav>
            <p>{t.footer.rights}</p>
          </div>
        </footer>
      </div>
    </div>
  );
}
