// Лендинг — одна страница на шести языковых адресах (`/de`, `/ru`, …; спек
// 2026-11-24-site-locale-urls). Язык приходит параметром от `app/<язык>/page.tsx`:
// его задаёт адрес, а не кука и не браузер, — иначе поисковик видел бы только
// немецкую версию. Корень `/` сюда не доходит: `proxy.ts` перенаправляет его на
// языковой адрес.
import Link from "next/link";
import { KepwiseLogo } from "@/components/brand/kepwise-logo";
import { headers } from "next/headers";
import { getSessionContext } from "@/lib/auth/session";
import { LOCALES, LOCALE_LABELS, type Locale } from "@/lib/i18n/messages";
import { landingPath } from "@/lib/landing/paths";
import { faqJsonLd, landingFaq } from "@/lib/landing/faq";
import { topicPath, topicsOf } from "@/lib/landing/topics";
import { isTopicLocale, TOPIC_UI } from "@/lib/landing/topics/types";
import { jsonLdHtml } from "@/lib/landing/metadata";
import {
  landingFor,
  MORE_GALLERY_SHOTS,
  SOLUTION_SHOTS,
  LANDING_CONTACT_EMAIL,
  LANDING_WHATSAPP,
  contactHref,
} from "@/lib/landing/copy";
import { SHOTS_VERSION } from "@/lib/landing/shots-version";
import { PhoneFrame } from "@/components/landing/phone-frame";
import { DesktopFrame } from "@/components/landing/desktop-frame";
import { StoreButtons } from "@/components/landing/store-buttons";
import { ReportPreview } from "@/components/landing/report-preview";
import { isDesktopApp } from "@/lib/native/desktop";
import { PriceCalculator } from "@/components/landing/price-calculator";
import { AppIcon, type AppIconName } from "@/components/ui/app-icon";
import { Reveal } from "@/components/landing/reveal";
import { LangSwitcher } from "@/components/landing/lang-switcher";

// Тарифы временно скрыты с лендинга (решение 2026-07-20): цена обсуждается
// в личном контакте. Вернуть блок = поставить true; CTA тогда снова на "#start".
const SHOW_PRICING = false;

// Сокращение одинаково на всех шести языках (Auftragsverarbeitungsvertrag), поэтому не в словаре.
const AVV_LABEL = "AVV";

// Детект встроенных браузеров (Telegram, Instagram, Facebook): там нативная
// сворачивающаяся панель двигает layout viewport и sticky-шапка «прилипает»
// к середине экрана — CSS по атрибуту делает её обычной (globals.css).
// Именно инлайн-скрипт ДО шапки, а не useEffect: Telegram инжектит
// TelegramWebviewProxy at-document-start (его UA неотличим от Safari/Chrome),
// и атрибут выставляется до первой отрисовки — без мигания. У Meta-браузеров
// хватает UA-маркеров.
// Запущенное с домашнего экрана приложение уводим внутрь, а ссылку в браузере
// — нет. Раньше это делал общий редирект на сервере, но он же не давал вошедшему
// открыть сайт вовсе (показать партнёру, перечитать условия).
//
// Отличить одно от другого можно только в браузере: display-mode standalone
// (Android/десктоп), navigator.standalone (iOS до A2HS-стандарта). Поэтому
// инлайн-скрипт ДО разметки — location.replace успевает сработать раньше первой
// отрисовки, без мигания лендингом. Вставляется только вошедшему.
//
// Нужен и после смены start_url на /fleet: у тех, кто установил приложение
// раньше, в ярлыке зашит старый «/» — до переустановки его не изменить.
const STANDALONE_TO_APP = `try{if(window.matchMedia('(display-mode: standalone)').matches||window.matchMedia('(display-mode: minimal-ui)').matches||window.matchMedia('(display-mode: fullscreen)').matches||window.navigator.standalone)location.replace('/fleet')}catch(e){}`;

const INAPP_DETECT = `try{if('TelegramWebviewProxy'in window||'TelegramWebviewProxyProto'in window||'TelegramWebview'in window||/\\bInstagram|FBAN|FBAV|FB_IAB/i.test(navigator.userAgent))document.documentElement.setAttribute('data-inapp-browser','')}catch(e){}`;

// Единый контакт «запросить демо» — общий с экранами биллинга (copy.ts).
// Текст-заготовка своя на каждый язык: пустой чат WhatsApp — барьер для того,
// кто «не любит писать», а вопрос «сколько у вас машин» нам нужен первым.

// Лендинг живёт на фиксированной палитре (navy-hero → светлое тело) и НЕ
// зависит от темы приложения (cookie kw-look): маркетинговая страница
// выглядит одинаково у всех. Язык — из адреса (`locale`); переключатель в шапке
// ведёт на адрес другого языка.
export async function LandingPage({ locale }: { locale: Locale }) {
  // Вошедшего НЕ уводим внутрь автоматически (решение 10.09): по ссылке на
  // лендинг человек должен видеть лендинг — показать партнёру, перечитать
  // условия. Сессия нужна только чтобы поменять пункт меню на «в приложение».
  // Публичная страница спрашивает сессию только «вошёл ли человек». Сбой базы
  // (session_unavailable) здесь не повод для экрана ошибки — показываем как гостю.
  // Внутри приложения для Windows (метка KEPwiseDesktop в user agent) кнопки
  // «App Store» и «Windows» не показываем: человек уже в приложении.
  const [session, requestHeaders] = await Promise.all([
    getSessionContext().catch(() => null),
    headers(),
  ]);
  const desktopApp = isDesktopApp(requestHeaders.get("user-agent"));
  const t = landingFor(locale);
  const faq = landingFaq(locale);
  // Страницы под запросы этого языка (у английского их нет) — строкой у подвала.
  const topics = isTopicLocale(locale) ? topicsOf(locale) : [];
  // ?v= — версия последней пересъёмки: после обновления скриншотов ни один
  // кэш (браузер, оптимизатор) не сможет показать старый кадр.
  const demoHref = contactHref(t.hero.waPrefill);
  const shot = (file: string) => `/screenshots/${locale}/${file}?v=${SHOTS_VERSION}`;

  return (
    <div data-landing className="min-h-screen bg-[#0f1b35] text-white">
      {session && <script dangerouslySetInnerHTML={{ __html: STANDALONE_TO_APP }} />}
      <script dangerouslySetInnerHTML={{ __html: INAPP_DETECT }} />
      <header
        data-landing-header
        className="sticky top-0 z-40 border-b border-white/10 bg-[#0f1b35]/80 backdrop-blur-md"
      >
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-2 px-4 sm:px-6">
          {/* Логотип, «Login» и плашки языков — обычные ссылки с полной загрузкой, не
              <Link>: корневой layout при мягком переходе не перерисовывается, и
              `<html lang>` с плашкой про куки остались бы на языке этой страницы.
              Логотип ведёт на главную ТОГО ЖЕ языка: «/» увёл бы читателя русской
              страницы с немецким браузером на немецкую. */}
          <a href={landingPath(locale)} aria-label="KEPwise">
            <KepwiseLogo size={20} theme="dark" />
          </a>
          <nav className="flex items-center gap-1.5 sm:gap-3">
            <LangSwitcher current={locale} />
            <a
              href={session ? "/fleet" : "/login"}
              className="rounded-full px-2.5 py-2 text-sm font-medium text-slate-300 hover:text-white"
            >
              {session ? t.header.app : t.header.login}
            </a>
            <a
              href={SHOW_PRICING ? "#start" : "#preis"}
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
        <div className="mx-auto grid max-w-6xl gap-12 px-4 pb-20 pt-12 sm:px-6 lg:grid-cols-[1.25fr_1fr] lg:items-center lg:py-24">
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
            <div className="mt-8 flex flex-wrap items-center gap-2.5">
              <a
                href={SHOW_PRICING ? "#start" : "#preis"}
                className="inline-block rounded-full bg-[#2563eb] px-6 py-3.5 text-base font-semibold text-white shadow-lg shadow-blue-900/40 hover:bg-[#1d4ed8]"
              >
                {t.hero.cta}
              </a>
              <a
                href={demoHref}
                className="inline-block rounded-full border border-white/25 bg-white/5 px-6 py-3.5 text-base font-semibold text-white hover:bg-white/10"
              >
                {LANDING_WHATSAPP ? t.hero.ctaWhatsApp : t.hero.ctaEmail}
              </a>
              {!desktopApp && (
                <StoreButtons labels={t.hero} />
              )}
            </div>
            {/* Условия сразу под кнопкой: «30 дней» без оговорки — обещание,
                которое придётся объяснять в переписке. */}
            <p className="mt-3.5 max-w-[46ch] text-xs leading-relaxed text-slate-400">
              {t.hero.ctaNote}
            </p>
            <p className="mt-5 flex items-center gap-2.5 text-sm text-slate-400">
              <span aria-hidden className="size-2 shrink-0 rounded-full bg-emerald-400" />
              {t.hero.trust}
            </p>

            {/* Доказательства — здесь, а не в середине страницы: до блока
                «доверие» долистывает меньшинство, а решает человек в первые
                секунды. Цифры те же (t.trust.metrics), источник один. */}
            <dl className="mt-8 flex flex-wrap gap-x-10 gap-y-5 border-t border-white/10 pt-6">
              {t.trust.metrics.map((m) => (
                <div key={m.label} className="min-w-[8rem]">
                  <dt className="sr-only">{m.label}</dt>
                  <dd>
                    <span className="block text-3xl font-extrabold text-blue-400 [font-variant-numeric:tabular-nums]">
                      {m.value}
                    </span>
                    <span className="mt-1 block max-w-[16ch] text-xs leading-snug text-slate-400">
                      {m.label}
                    </span>
                  </dd>
                </div>
              ))}
            </dl>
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

        {/* Tourenplanung — ответ на ПЕРВУЮ жалобу страницы («Кто завтра на туре
            27?»), поэтому стоит сразу за болями, а не через шесть экранов.
            Три снимка вместо одного: неделя, день и лист на стену — это три
            разных ответа трём разным людям (диспетчер, владелец, доска в цехе).
            Белая секция: следующая за ней Marktzugang — тёмная, две тёмные
            подряд сбили бы ритм light/dark. */}
        <section id="tourenplanung" className="bg-white py-16 ring-1 ring-slate-200 sm:py-20">
          <Reveal className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="mx-auto max-w-3xl text-center">
              <span className="mb-3 inline-block rounded-full bg-blue-100 px-3 py-1 text-xs font-bold uppercase tracking-wide text-[#1d4ed8]">
                ▦ {t.tourplan.badge}
              </span>
              <h2 className="text-3xl font-extrabold tracking-tight text-slate-900 [text-wrap:balance] sm:text-4xl">
                {t.tourplan.title}
              </h2>
              <p className="mx-auto mt-3 max-w-[60ch] text-slate-500">{t.tourplan.text}</p>
            </div>
            <ul className="mx-auto mt-9 grid max-w-4xl gap-x-10 gap-y-2.5 sm:grid-cols-2">
              {t.tourplan.bullets.map((b) => (
                <li key={b} className="flex items-start gap-3 text-slate-600">
                  <span
                    aria-hidden
                    className="mt-1.5 size-2 shrink-0 rounded-full bg-emerald-500"
                  />
                  {b}
                </li>
              ))}
            </ul>
            <div className="mt-12 grid gap-8 sm:grid-cols-3">
              {[
                { file: "tourenplanung.png", caption: t.tourplan.shotBoard },
                { file: "tourenplanung-day.png", caption: t.tourplan.shotDay },
                { file: "tourenplanung-sheet.png", caption: t.tourplan.shotSheet },
              ].map((s) => (
                <figure key={s.file} className="mx-auto w-[230px] sm:w-full sm:max-w-[250px]">
                  <PhoneFrame
                    src={shot(s.file)}
                    alt={s.caption}
                    sizes="(min-width: 640px) 250px, 230px"
                  />
                  <figcaption className="mt-2.5 text-center text-xs font-semibold text-slate-500">
                    {s.caption}
                  </figcaption>
                </figure>
              ))}
            </div>
          </Reveal>
        </section>

        {/* Marktzugang (§ 6 PostG + лист заказчика) — единственная секция про обязанность
            перед государством. Тёмная: держит ритм light/dark. */}
        <section id="marktzugang" className="bg-[#0f1b35] py-16 text-white sm:py-20">
          <Reveal className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="flex flex-col items-center gap-10 lg:flex-row lg:gap-16">
              <div className="max-w-xl">
                <span className="mb-3 inline-block rounded-full bg-amber-400/15 px-3 py-1 text-xs font-bold uppercase tracking-wide text-amber-300">
                  ⚖ {t.marktzugang.badge} · § 4 PostG
                </span>
                <h2 className="text-3xl font-extrabold tracking-tight [text-wrap:balance] sm:text-4xl">
                  {t.marktzugang.title}
                </h2>
                <p className="mt-3 text-slate-400">{t.marktzugang.text}</p>
                <ul className="mt-6 space-y-2.5">
                  {t.marktzugang.bullets.map((b) => (
                    <li key={b} className="flex items-start gap-3 text-slate-300">
                      <span
                        aria-hidden
                        className="mt-1.5 size-2 shrink-0 rounded-full bg-emerald-400"
                      />
                      {b}
                    </li>
                  ))}
                </ul>
                <p className="mt-6 rounded-xl border border-amber-400/25 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
                  {t.marktzugang.deadline}
                </p>
              </div>
              {/* Два экрана модуля рядом; на узких — та же сетка, меньшая ширина. */}
              <div className="grid w-full max-w-md shrink-0 grid-cols-2 gap-4 sm:gap-6 lg:w-[460px]">
                <figure>
                  <PhoneFrame
                    src={shot("marktzugang.png")}
                    alt={t.marktzugang.shotReadiness}
                    sizes="(min-width: 1024px) 218px, 45vw"
                  />
                  <figcaption className="mt-2.5 text-center text-xs font-semibold text-slate-400">
                    {t.marktzugang.shotReadiness}
                  </figcaption>
                </figure>
                <figure>
                  <PhoneFrame
                    src={shot("marktzugang-documents.png")}
                    alt={t.marktzugang.shotDocuments}
                    sizes="(min-width: 1024px) 218px, 45vw"
                  />
                  <figcaption className="mt-2.5 text-center text-xs font-semibold text-slate-400">
                    {t.marktzugang.shotDocuments}
                  </figcaption>
                </figure>
              </div>
            </div>

            {/* Единственная кнопка между первым экраном и подвалом — и стоит
                там, где у человека самая конкретная причина написать. */}
            <div className="mt-12 flex flex-col items-center gap-4 rounded-2xl border border-white/10 bg-white/5 px-6 py-7 text-center sm:flex-row sm:justify-between sm:text-left">
              <p className="max-w-[52ch] text-slate-300">{t.midCta.text}</p>
              <a
                href={demoHref}
                className="inline-block shrink-0 rounded-full bg-[#2563eb] px-6 py-3 text-sm font-semibold text-white hover:bg-[#1d4ed8]"
              >
                {t.midCta.cta}
              </a>
            </div>
          </Reveal>
        </section>

        {/* Импорт: с чего начинается работа — файл вместо ручного ввода.
            Белая секция с кольцом: отделяет «боли» от каталога решений. */}
        <section id="start-mit-datei" className="bg-white py-16 ring-1 ring-slate-200 sm:py-20">
          <Reveal className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="flex flex-col items-center gap-10 lg:flex-row lg:gap-16">
              <div className="max-w-xl">
                <span className="mb-3 inline-block rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold uppercase tracking-wide text-emerald-700">
                  ↥ {t.onboarding.badge}
                </span>
                <h2 className="text-3xl font-extrabold tracking-tight text-slate-900 [text-wrap:balance] sm:text-4xl">
                  {t.onboarding.title}
                </h2>
                <p className="mt-3 text-slate-500">{t.onboarding.text}</p>
                <ul className="mt-6 space-y-2.5">
                  {t.onboarding.bullets.map((b) => (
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
              <figure className="w-[230px] shrink-0 sm:w-[250px] lg:ml-auto">
                <PhoneFrame
                  src={shot("import.png")}
                  alt={t.onboarding.title}
                  sizes="(min-width: 640px) 250px, 230px"
                />
                <figcaption className="mt-2.5 text-center text-xs font-semibold text-slate-500">
                  {t.onboarding.shotCaption}
                </figcaption>
              </figure>
            </div>
          </Reveal>
        </section>

        {/* Ответ на «у меня уже Excel»: возражение звучит первым, а до сих
            пор жило одним буллетом внутри импорта. */}
        <section className="mx-auto max-w-6xl px-4 pt-14 sm:px-6">
          <Reveal>
            <div className="rounded-2xl border border-slate-200 bg-white px-6 py-7 shadow-sm sm:px-8">
              <h3 className="text-xl font-bold tracking-tight text-slate-900">{t.excel.title}</h3>
              <p className="mt-2 max-w-[70ch] text-slate-600">{t.excel.text}</p>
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
          <div className="mt-12 space-y-12 sm:space-y-16">
            {t.solutions.items.map((item, i) => (
              <Reveal key={item.title}>
                {/* Сначала текст, потом снимок — и в разметке, и на экране.
                    Чередование сторон убрано намеренно: у половины рядов оно
                    ставило картинку перед объяснением, а на телефоне — у всех. */}
                <div className="flex flex-col items-center gap-8 lg:flex-row lg:gap-16">
                  <div className="max-w-lg">
                    {item.badge && (
                      <span className="mb-3 inline-block rounded-full bg-amber-100 px-3 py-1 text-xs font-bold uppercase tracking-wide text-amber-700">
                        ⚖ {item.badge}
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
                  <div className="w-[230px] shrink-0 sm:w-[250px] lg:ml-auto">
                    <PhoneFrame
                      src={shot(SOLUTION_SHOTS[i])}
                      alt={item.title}
                      sizes="(min-width: 640px) 250px, 230px"
                    />
                  </div>
                </div>
              </Reveal>
            ))}
          </div>

          {/* Остальное — сеткой, а не ещё тремя полноэкранными рядами: семь
              одинаковых блоков подряд читать перестают на четвёртом. */}
          <Reveal>
            <h3 className="mt-16 text-center text-xl font-bold tracking-tight text-slate-900 sm:mt-20">
              {t.solutions.moreTitle}
            </h3>
            <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {t.solutions.more.map((m) => (
                <div
                  key={m.title}
                  className="rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-200"
                >
                  <span
                    aria-hidden
                    className="flex size-10 items-center justify-center rounded-xl bg-blue-50 text-[#1d4ed8]"
                  >
                    <AppIcon name={m.icon as AppIconName} className="size-5" />
                  </span>
                  <h4 className="mt-4 text-base font-bold leading-snug text-slate-900">
                    {m.title}
                  </h4>
                  <ul className="mt-3 space-y-2">
                    {m.bullets.map((b) => (
                      <li key={b} className="flex items-start gap-2.5 text-sm text-slate-600">
                        <span
                          aria-hidden
                          className="mt-1.5 size-1.5 shrink-0 rounded-full bg-emerald-500"
                        />
                        {b}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
            {/* Галерея (10.11): шесть экранов разделов без своей секции. На телефоне листается
                вбок, на компьютере стоит в ряд. */}
            <h3 className="mt-14 text-center text-xl font-bold tracking-tight text-slate-900 sm:mt-16">
              {t.solutions.galleryTitle}
            </h3>
            <div className="-mx-4 mt-8 flex snap-x gap-4 overflow-x-auto px-4 pb-4 sm:mx-0 sm:px-0 lg:grid lg:grid-cols-6 lg:gap-5 lg:overflow-visible lg:pb-0">
              {MORE_GALLERY_SHOTS.map((file, i) => (
                <figure key={file} className="w-[150px] shrink-0 snap-start lg:w-auto">
                  <PhoneFrame src={shot(file)} alt={t.solutions.gallery[i]} sizes="(min-width: 1024px) 170px, 150px" />
                  <figcaption className="mt-2.5 text-center text-xs font-semibold text-slate-500">
                    {t.solutions.gallery[i]}
                  </figcaption>
                </figure>
              ))}
            </div>
          </Reveal>
        </section>

        {/* Передача авто: выдача, возврат, замена. Слева — что даёт, справа
            телефон с мастером возврата и раскрывающийся акт. */}
        <section id="uebergabe" className="bg-[#0f1b35] py-16 text-white sm:py-20">
          <Reveal className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="flex flex-col items-center gap-10 lg:flex-row lg:gap-16">
              <div className="max-w-xl">
                <span className="mb-3 inline-block rounded-full bg-emerald-400/15 px-3 py-1 text-xs font-bold uppercase tracking-wide text-emerald-300">
                  ✓ {t.handover.badge}
                </span>
                <h2 className="text-3xl font-extrabold tracking-tight [text-wrap:balance] sm:text-4xl">
                  {t.handover.title}
                </h2>
                <p className="mt-3 text-slate-400">{t.handover.text}</p>
                <ul className="mt-6 space-y-2.5">
                  {t.handover.bullets.map((b) => (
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
                  {t.handover.signers.map((sig) => (
                    <span
                      key={sig}
                      className="rounded-full border border-white/15 bg-white/5 px-4 py-1.5 text-sm font-semibold text-slate-200"
                    >
                      ✍ {sig} ✓
                    </span>
                  ))}
                </div>
              </div>
              {/* Мастер возврата и сам акт рядом: слева процесс, справа документ,
                  который из него получается. */}
              <div className="flex w-full max-w-md shrink-0 flex-col items-center gap-6 sm:flex-row sm:items-start lg:w-[500px]">
                <figure className="w-[200px] shrink-0">
                  <PhoneFrame
                    src={shot("handover.png")}
                    alt={t.handover.shotCaption}
                    sizes="200px"
                  />
                  <figcaption className="mt-2.5 text-center text-xs font-semibold text-slate-400">
                    {t.handover.shotCaption}
                  </figcaption>
                </figure>
                <div className="w-full min-w-0">
                  <ReportPreview
                    src={shot("handover-report.png")}
                    alt={t.handover.title}
                    expandLabel={t.handover.expand}
                    collapseLabel={t.handover.collapse}
                  />
                </div>
              </div>
            </div>
          </Reveal>
        </section>

        {/* KEPgeo: живая карта — где стоит машина и с какого времени (10.11). Раньше здесь
            стоял экран настроек трекеров: подготовка, а не результат. */}
        <section id="telematik" className="bg-white py-16 ring-1 ring-slate-200 sm:py-20">
          <Reveal className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="flex flex-col items-center gap-10 lg:flex-row lg:gap-16">
              <div className="max-w-xl">
                <span className="mb-3 inline-block rounded-full bg-slate-200 px-3 py-1 text-xs font-bold uppercase tracking-wide text-slate-700">
                  ⌁ {t.telematics.badge}
                </span>
                <h2 className="text-3xl font-extrabold tracking-tight text-slate-900 [text-wrap:balance] sm:text-4xl">
                  {t.telematics.title}
                </h2>
                <p className="mt-3 text-slate-500">{t.telematics.text}</p>
                <ul className="mt-6 space-y-2.5">
                  {t.telematics.bullets.map((b) => (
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
              <figure className="w-[230px] shrink-0 sm:w-[250px] lg:ml-auto">
                <PhoneFrame
                  src={shot("kepgeo-map.png")}
                  alt={t.telematics.shotCaption}
                  sizes="(min-width: 640px) 250px, 230px"
                />
                <figcaption className="mt-2.5 text-center text-xs font-semibold text-slate-500">
                  {t.telematics.shotCaption}
                </figcaption>
              </figure>
            </div>
          </Reveal>
        </section>

        {/* Штрафы и ДТП (10.11): письмо приходит через недели — кто был за рулём, уже записано.
            Два телефона: рейтинг по водителям и дело о ДТП. */}
        <section id="bussgelder" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <Reveal>
            <div className="flex flex-col items-center gap-10 lg:flex-row lg:gap-16">
              <div className="max-w-xl">
                <span className="mb-3 inline-block rounded-full bg-amber-100 px-3 py-1 text-xs font-bold uppercase tracking-wide text-amber-800">
                  ⚑ {t.incidents.badge}
                </span>
                <h2 className="text-3xl font-extrabold tracking-tight text-slate-900 [text-wrap:balance] sm:text-4xl">
                  {t.incidents.title}
                </h2>
                <p className="mt-3 text-slate-500">{t.incidents.text}</p>
                <ul className="mt-6 space-y-2.5">
                  {t.incidents.bullets.map((b) => (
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
              <div className="flex shrink-0 items-start justify-center gap-4 sm:gap-6 lg:ml-auto">
                <figure className="w-[150px] sm:w-[210px]">
                  <PhoneFrame
                    src={shot("fines-drivers.png")}
                    alt={t.incidents.shotFines}
                    sizes="(min-width: 640px) 210px, 150px"
                  />
                  <figcaption className="mt-2.5 text-center text-xs font-semibold text-slate-500">
                    {t.incidents.shotFines}
                  </figcaption>
                </figure>
                <figure className="mt-8 w-[150px] sm:w-[210px]">
                  <PhoneFrame
                    src={shot("accident-file.png")}
                    alt={t.incidents.shotAccident}
                    sizes="(min-width: 640px) 210px, 150px"
                  />
                  <figcaption className="mt-2.5 text-center text-xs font-semibold text-slate-500">
                    {t.incidents.shotAccident}
                  </figcaption>
                </figure>
              </div>
            </div>
          </Reveal>
        </section>

        {/* Чат фирмы (10.11): одна группа вместо пяти в WhatsApp. Тёмная секция — как у передачи авто. */}
        <section id="chat" className="bg-[#0f1b35] py-16 text-white sm:py-20">
          <Reveal className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="flex flex-col items-center gap-10 lg:flex-row lg:gap-16">
              <div className="max-w-xl">
                <span className="mb-3 inline-block rounded-full bg-sky-400/15 px-3 py-1 text-xs font-bold uppercase tracking-wide text-sky-300">
                  ❝ {t.chat.badge}
                </span>
                <h2 className="text-3xl font-extrabold tracking-tight [text-wrap:balance] sm:text-4xl">
                  {t.chat.title}
                </h2>
                <p className="mt-3 text-slate-400">{t.chat.text}</p>
                <ul className="mt-6 space-y-2.5">
                  {t.chat.bullets.map((b) => (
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
              <figure className="w-[230px] shrink-0 sm:w-[250px] lg:ml-auto">
                <PhoneFrame
                  src={shot("chat.png")}
                  alt={t.chat.shotCaption}
                  sizes="(min-width: 640px) 250px, 230px"
                />
                <figcaption className="mt-2.5 text-center text-xs font-semibold text-slate-400">
                  {t.chat.shotCaption}
                </figcaption>
              </figure>
            </div>
          </Reveal>
        </section>

        {/* ИИ-ассистент */}
        <section id="assistent" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <Reveal>
            <div className="flex flex-col items-center gap-10 lg:flex-row lg:gap-16">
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
              <div className="w-[230px] shrink-0 sm:w-[250px] lg:ml-auto">
                <PhoneFrame
                  src={shot("assistant.png")}
                  alt={t.ai.title}
                  sizes="(min-width: 640px) 250px, 230px"
                />
              </div>
            </div>
          </Reveal>
        </section>

        {/* Кадры: праздники, номера, отсутствия. Светлая секция. */}
        <section id="personal" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 sm:py-20">
          <Reveal>
            <div className="flex flex-col items-center gap-10 lg:flex-row lg:gap-16">
              <div className="max-w-xl">
                <span className="mb-3 inline-block rounded-full bg-blue-100 px-3 py-1 text-xs font-bold uppercase tracking-wide text-[#1d4ed8]">
                  ♥ {t.people.badge}
                </span>
                <h2 className="text-3xl font-extrabold tracking-tight text-slate-900 [text-wrap:balance] sm:text-4xl">
                  {t.people.title}
                </h2>
                <p className="mt-3 text-slate-500">{t.people.text}</p>
                <ul className="mt-6 space-y-2.5">
                  {t.people.bullets.map((b) => (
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
              <figure className="w-[230px] shrink-0 sm:w-[250px] lg:ml-auto">
                <PhoneFrame
                  src={shot("birthday.png")}
                  alt={t.people.shotCaption}
                  sizes="(min-width: 640px) 250px, 230px"
                />
                <figcaption className="mt-2.5 text-center text-xs font-semibold text-slate-500">
                  {t.people.shotCaption}
                </figcaption>
              </figure>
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
              {/* Ссылки на языковые версии: их видит и краулер, который hreflang не
                  читает. Куку не пишут — запомнить выбор умеет переключатель в шапке. */}
              {LOCALES.map((l) => (
                <a
                  key={l}
                  href={landingPath(l)}
                  hrefLang={l}
                  lang={l}
                  aria-current={l === locale ? "page" : undefined}
                  className={`rounded-full px-4 py-2 text-sm font-semibold transition-colors ${
                    l === locale
                      ? "bg-[#0f1b35] text-white"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  <span className={`mr-1.5 ${l === locale ? "text-blue-300" : "text-[#1d4ed8]"}`}>
                    {l.toUpperCase()}
                  </span>
                  {LOCALE_LABELS[l]}
                </a>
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

        {/* Устройства (10.11): iPhone, Windows, iPad, браузер — и первый кадр с компьютера.
            До этого про ПК на странице была одна строка текста. */}
        <section id="geraete" className="bg-white py-16 ring-1 ring-slate-200 sm:py-20">
          <Reveal className="mx-auto max-w-6xl px-4 sm:px-6">
            <div className="flex flex-col items-center gap-10 lg:flex-row lg:gap-14">
              <div className="max-w-xl lg:w-[44%] lg:shrink-0">
                <span className="mb-3 inline-block rounded-full bg-blue-100 px-3 py-1 text-xs font-bold uppercase tracking-wide text-[#1d4ed8]">
                  ▣ {t.devices.badge}
                </span>
                <h2 className="text-3xl font-extrabold tracking-tight text-slate-900 [text-wrap:balance] sm:text-4xl">
                  {t.devices.title}
                </h2>
                <p className="mt-3 text-slate-500">{t.devices.text}</p>
                <ul className="mt-6 space-y-2.5">
                  {t.devices.bullets.map((b) => (
                    <li key={b} className="flex items-start gap-3 text-slate-600">
                      <span
                        aria-hidden
                        className="mt-1.5 size-2 shrink-0 rounded-full bg-emerald-500"
                      />
                      {b}
                    </li>
                  ))}
                </ul>
                {!desktopApp && (
                  <div className="mt-7">
                    <StoreButtons labels={t.hero} tone="light" />
                  </div>
                )}
              </div>
              <figure className="w-full min-w-0 lg:flex-1">
                <DesktopFrame
                  src={shot("desktop-overview.png")}
                  alt={t.devices.shotCaption}
                  sizes="(min-width: 1024px) 620px, 100vw"
                />
                <figcaption className="mt-2.5 text-center text-xs font-semibold text-slate-500">
                  {t.devices.shotCaption}
                </figcaption>
              </figure>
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

        {/* Что это стоит. Прайс-таблицы нет намеренно (SHOW_PRICING), но
            условия должны быть на странице: «30 дней бесплатно» без них —
            обещание, за которое потом оправдываются в переписке. */}
        <section id="preis" className="mx-auto max-w-6xl scroll-mt-20 px-4 pb-6 sm:px-6">
          <Reveal>
            <div className="rounded-3xl bg-white p-8 shadow-sm ring-1 ring-slate-200 sm:p-12">
              <h2 className="text-3xl font-extrabold tracking-tight text-slate-900 [text-wrap:balance] sm:text-4xl">
                {t.price.title}
              </h2>
              <p className="mt-3 max-w-[62ch] text-slate-500">{t.price.text}</p>
              <ul className="mt-7 grid gap-3 sm:grid-cols-2">
                {t.price.bullets.map((b) => (
                  <li key={b} className="flex items-start gap-3 text-slate-700">
                    <span
                      aria-hidden
                      className="mt-1.5 size-2 shrink-0 rounded-full bg-emerald-500"
                    />
                    {b}
                  </li>
                ))}
              </ul>
              <div className="mt-8 flex flex-col items-start gap-3 sm:flex-row sm:items-center">
                <a
                  href={demoHref}
                  className="inline-block rounded-full bg-[#2563eb] px-7 py-3.5 text-base font-semibold text-white shadow-lg shadow-blue-900/20 hover:bg-[#1d4ed8]"
                >
                  {t.price.cta}
                </a>
                <p className="text-sm text-slate-500">{t.price.bigFleet}</p>
              </div>
            </div>
          </Reveal>
        </section>

        {/* Вопросы и ответы (план владельца 24.11, цель 3). `<details>` без скрипта:
            текст ответа лежит в HTML и виден краулеру, даже пока пункт свёрнут. Те же
            пары уходят в разметку FAQPage ниже — на экране и в разметке одно и то же. */}
        <section id="fragen" className="mx-auto max-w-3xl scroll-mt-20 px-4 pb-16 pt-10 sm:px-6">
          <Reveal>
            <h2 className="text-center text-3xl font-extrabold tracking-tight [text-wrap:balance] sm:text-4xl">
              {faq.title}
            </h2>
            <div className="mt-8 divide-y divide-slate-200 rounded-2xl bg-white ring-1 ring-slate-200">
              {faq.items.map((item) => (
                <details key={item.q} className="group px-5 py-4">
                  <summary className="flex cursor-pointer list-none items-start justify-between gap-4 text-base font-semibold text-slate-900 [&::-webkit-details-marker]:hidden">
                    <h3 className="text-base font-semibold">{item.q}</h3>
                    <span
                      aria-hidden
                      className="mt-0.5 shrink-0 text-xl leading-none text-slate-400 transition-transform group-open:rotate-45"
                    >
                      +
                    </span>
                  </summary>
                  <p className="mt-3 max-w-[68ch] leading-relaxed text-slate-600">{item.a}</p>
                </details>
              ))}
            </div>
          </Reveal>
          <script
            type="application/ld+json"
            dangerouslySetInnerHTML={{ __html: jsonLdHtml(faqJsonLd(locale)) }}
          />
        </section>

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
                  href={demoHref}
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

        {/* Страницы под запросы: условие плана — на каждую есть ссылка с главной.
            Строкой у подвала, а не секцией: это навигация, не ещё один рекламный блок. */}
        {isTopicLocale(locale) && topics.length > 0 && (
          <nav className="mx-auto max-w-6xl px-4 pb-10 text-sm sm:px-6">
            <h2 className="font-semibold text-slate-900">{TOPIC_UI[locale].topics}</h2>
            <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1.5">
              {topics.map((p) => (
                <li key={p.slug}>
                  <a href={topicPath(p.locale, p.slug)} className="text-[#1d4ed8] underline hover:text-[#1e40af]">
                    {p.navLabel}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        )}

        {/* Футер */}
        <footer className="border-t border-slate-200 bg-white">
          <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-4 py-8 text-sm text-slate-500 sm:flex-row sm:px-6">
            <KepwiseLogo size={18} theme="light" />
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
              {/* Договор об обработке данных: на него ссылается ответ «Где лежат мои
                  данные» — обещанное на странице должно открываться с неё же. */}
              <Link href="/legal/avv" className="hover:text-slate-900">
                {AVV_LABEL}
              </Link>
            </nav>
            <p>{t.footer.rights}</p>
          </div>
        </footer>
      </div>
    </div>
  );
}
