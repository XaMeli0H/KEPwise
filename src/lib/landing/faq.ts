// Вопросы и ответы лендинга — блок на странице и разметка schema.org `FAQPage`.
//
// Зачем (план владельца 24.11, цель 3): ассистент и поисковик охотнее берут ответ
// из готовой пары «вопрос — ответ», чем собирают его из рекламных блоков.
//
// ПРАВИЛО: ответ не обещает ничего сверх того, что уже сказано на лендинге
// (`copy.ts`). Здесь нет новых фактов — только те же, собранные под вопрос. Меняешь
// условие в `copy.ts` (цена, 30 дней, языки, устройства) — поправь ответ здесь;
// сторож `faq.test.ts` держит запрещённые обещания и одинаковый состав на шести
// языках. Немецкий — якорь: остальные пять передают его смысл.
//
// Ответ «Сколько стоит» не написан здесь вовсе: он собирается из блока `price`
// лендинга (см. `landingFaq`), поэтому цифра, когда она появится в `copy.ts`,
// окажется и в ответе; тогда же она встаёт в `offers` JSON-LD (`metadata.ts`).
// Ответ «Можно ли попробовать» повторяет условия того же блока своими словами —
// меняются 30 дней, годовой срок или гарантия цены на 12 месяцев, править и его.
//
// ИСКЛЮЧЕНИЕ из правила «только факты лендинга»: ответ о данных называет AVV —
// страница `/legal/avv` опубликована и стоит в подвале лендинга.
//
// ВТОРОЕ ИСКЛЮЧЕНИЕ (решение владельца №43 от 26.11.2026): тот же ответ говорит о функциях
// ИИ. «Серверы во Франкфурте» верно для базы, файлов и хостинга, но не для ИИ: данные фирмы,
// нужные функции ИИ, уходят провайдеру — только после согласия. Без этой фразы на вопрос «кто
// видит» ответ был неполным. Сказано именно про ДАННЫЕ ФИРМЫ: без согласия ассистент работает
// в режиме без данных, и провайдеру уходит только текст самого вопроса (см. справочник
// ассистента). Источник факта — Datenschutz и согласие на ИИ в программе, не лендинг.

import type { Locale } from "@/lib/i18n/locales";
import { landingFor } from "./copy";

/**
 * Метка вместо ответа «Сколько стоит»: текст подставляет `landingFaq` из блока
 * `price` лендинга (`price.text` и пункт о цене пилотного клиента). Так ответ не
 * может разойтись с блоком цены: появится цифра в `copy.ts` — она окажется и здесь.
 */
const PRICE_ANSWER = "{{price}}";

export type LandingFaq = {
  title: string;
  items: { q: string; a: string }[];
};

const de: LandingFaq = {
  title: "Häufige Fragen",
  items: [
    {
      q: "Für wen ist KEPwise gedacht?",
      a: "Für Subunternehmer in der Paketzustellung und andere Transportunternehmen ab 5 Fahrzeugen: Betriebe, die Fahrer, Fahrzeuge, Touren, Werkstatt, Tankkarten und Fristen bisher mit Excel, Zetteln und Telefon verwalten.",
    },
    {
      q: "Was kostet KEPwise?",
      a: PRICE_ANSWER,
    },
    {
      q: "Kann ich KEPwise erst ausprobieren?",
      a: "Ja, 30 Tage lang — mit Vertrag ab dem ersten Tag: In den ersten 30 Tagen beenden Sie ihn kostenfrei, dann zahlen Sie nichts. Nach den ersten 30 Tagen läuft der Vertrag ein Jahr. Er verlängert sich jeweils um ein Jahr, wenn Sie nicht spätestens einen Monat vor Ablauf kündigen.",
    },
    {
      q: "Was passiert mit meinen Daten, wenn ich aufhöre?",
      a: "Sie nehmen Ihre Daten mit: Alles ist jederzeit als Excel exportierbar.",
    },
    {
      q: "In welchen Sprachen gibt es KEPwise?",
      a: "Auf Deutsch, Russisch, Rumänisch, Englisch, Türkisch und Polnisch. Jeder nutzt die App in seiner Sprache; Übergabeprotokolle entstehen immer auf Deutsch.",
    },
    {
      q: "Wo liegen meine Daten, und wer sieht sie?",
      a: "Auf Servern in Frankfurt, DSGVO-konform. Wer was sieht, entscheiden Sie: Rechte pro Modul und Mitarbeiter, Zugang mit einem Klick entziehen, Zwei-Faktor-Anmeldung für jedes Konto. KI-Funktionen sind freiwillig: Die dafür nötigen Daten Ihres Unternehmens gehen erst nach Zustimmung an den KI-Anbieter — Details in der Datenschutzerklärung. Den Auftragsverarbeitungsvertrag (AVV) finden Sie auf dieser Website.",
    },
    {
      q: "Auf welchen Geräten läuft KEPwise?",
      a: "Auf iPhone, iPad und Mac mit Apple-Chip als App aus dem App Store, auf Windows als eigenes Programm und auf jedem anderen Gerät im Browser, ohne Installation. Eine Anmeldung, ein Datenstand.",
    },
    {
      q: "Wie kommen meine bisherigen Daten ins System?",
      a: "Über unsere Excel-Vorlagen für Mitarbeiter, Fuhrpark und Tankkarten: ausfüllen und hochladen. Eine eigene Datei, ein PDF oder ein Foto liest die KI. Einen Upload unserer Vorlage nehmen Sie 30 Tage lang komplett zurück.",
    },
    {
      q: "Hilft KEPwise bei der Eintragung bei der Bundesnetzagentur?",
      a: "Ja. Sie sehen jederzeit, wo Ihr Antrag steht und was noch fehlt. Dokumente für BNetzA, PQ-KEP und Ihren Auftraggeber laden Sie einmal hoch, und KEPwise erinnert vor jeder Frist. Die Angaben fürs BNetzA-Formular stehen bereit.",
    },
    {
      q: "Wie funktioniert das digitale Fahrzeugübergabeprotokoll?",
      a: "Jede Ausgabe, Rückgabe und jeder Tausch eines Fahrzeugs wird zum unterschriebenen Übergabeprotokoll mit Kilometerstand, Schäden, Fotos und Unterschriften. Abgeschickt ist es unveränderbar und 10 Jahre digital gesichert.",
    },
    {
      q: "Brauche ich Tracker oder eine eigene Telematik?",
      a: "Nein. Ohne Tracker ändert sich nichts. Mit der Telematik KEPgeo sehen Sie zusätzlich Ihren Fuhrpark auf der Karte; die Tracker kommen von uns.",
    },
  ],
};

const ru: LandingFaq = {
  title: "Частые вопросы",
  items: [
    {
      q: "Для кого KEPwise?",
      a: "Для субподрядчиков в доставке посылок и других транспортных фирм от 5 машин — тех, кто ведёт водителей, машины, туры, мастерскую, топливные карты и сроки в Excel, на бумажках и по телефону.",
    },
    {
      q: "Сколько стоит KEPwise?",
      a: PRICE_ANSWER,
    },
    {
      q: "Можно сначала попробовать?",
      a: "Да, 30 дней — по договору, который действует с первого дня: в первые 30 дней расторжение бесплатно, тогда вы не платите ничего. После первых 30 дней договор действует год. Он продлевается ещё на год, если вы не расторгли его не позже чем за месяц до конца срока.",
    },
    {
      q: "Что будет с моими данными, если я уйду?",
      a: "Вы забираете свои данные: всё в любой момент выгружается в Excel.",
    },
    {
      q: "На каких языках работает KEPwise?",
      a: "На немецком, русском, румынском, английском, турецком и польском. Каждый работает на своём языке; Übergabeprotokoll всегда составляется на немецком.",
    },
    {
      q: "Где лежат мои данные и кто их видит?",
      a: "На серверах во Франкфурте, с соблюдением DSGVO. Кто что видит, решаете вы: права по модулям и по сотрудникам, доступ отзывается в один клик, двухфакторный вход для любого аккаунта. Функции ИИ — по желанию: нужные для них данные вашей фирмы уходят провайдеру ИИ только после согласия; подробности в Datenschutzerklärung. Договор об обработке данных (AVV) опубликован на этом сайте.",
    },
    {
      q: "На каких устройствах работает KEPwise?",
      a: "На iPhone, iPad и Mac с чипом Apple — приложением из App Store, на Windows — отдельной программой, на любом другом устройстве — в браузере, без установки. Один вход, одни данные.",
    },
    {
      q: "Как перенести данные, которые у меня уже есть?",
      a: "Через наши шаблоны Excel для сотрудников, автопарка и топливных карт: заполнить и загрузить. Свой файл, PDF или фото прочитает ИИ. Загрузку нашего шаблона можно полностью отменить в течение 30 дней.",
    },
    {
      q: "Поможет ли KEPwise с внесением в реестр Bundesnetzagentur?",
      a: "Да. Вы в любой момент видите, на каком шаге заявление и чего не хватает. Документы для BNetzA, PQ-KEP и вашего заказчика загружаются один раз, и KEPwise напоминает перед каждым сроком. Данные для формы BNetzA уже собраны.",
    },
    {
      q: "Как устроен цифровой акт передачи машины?",
      a: "Каждая выдача, возврат и замена машины становится подписанным Übergabeprotokoll: пробег, повреждения, фото, подписи. После отправки его нельзя изменить, он хранится в цифровом виде 10 лет.",
    },
    {
      q: "Нужны ли трекеры или своя телематика?",
      a: "Нет. Без трекеров ничего не меняется. С телематикой KEPgeo вы дополнительно видите автопарк на карте; трекеры поставляем мы.",
    },
  ],
};

const ro: LandingFaq = {
  title: "Întrebări frecvente",
  items: [
    {
      q: "Pentru cine este KEPwise?",
      a: "Pentru subcontractori în livrarea de colete și alte firme de transport de la 5 vehicule: firme care își țin șoferii, vehiculele, turele, atelierul, cardurile de carburant și termenele în Excel, pe bilețele și la telefon.",
    },
    {
      q: "Cât costă KEPwise?",
      a: PRICE_ANSWER,
    },
    {
      q: "Pot încerca mai întâi KEPwise?",
      a: "Da, 30 de zile — cu un contract în vigoare din prima zi: în primele 30 de zile îl puteți rezilia gratuit, atunci nu plătiți nimic. După primele 30 de zile contractul este valabil un an. Se prelungește cu încă un an dacă nu îl reziliați cu cel puțin o lună înainte de expirare.",
    },
    {
      q: "Ce se întâmplă cu datele mele dacă renunț?",
      a: "Vă luați datele: totul se exportă oricând în Excel.",
    },
    {
      q: "În ce limbi este disponibil KEPwise?",
      a: "În germană, rusă, română, engleză, turcă și poloneză. Fiecare folosește aplicația în limba lui; un Übergabeprotokoll se întocmește întotdeauna în germană.",
    },
    {
      q: "Unde sunt datele mele și cine le vede?",
      a: "Pe servere la Frankfurt, conform GDPR. Cine ce vede hotărâți dvs.: drepturi pe modul și pe angajat, accesul se revocă cu un clic, autentificare în doi pași pentru orice cont. Funcțiile AI sunt opționale: datele firmei dvs. necesare pentru ele ajung la furnizorul de AI abia după acord — detalii în Datenschutzerklärung. Contractul de prelucrare a datelor (AVV) îl găsiți pe acest site.",
    },
    {
      q: "Pe ce dispozitive funcționează KEPwise?",
      a: "Pe iPhone, iPad și Mac cu cip Apple, ca aplicație din App Store, pe Windows ca program propriu și pe orice alt dispozitiv în browser, fără instalare. O singură autentificare, aceleași date.",
    },
    {
      q: "Cum ajung în sistem datele pe care le am deja?",
      a: "Prin fișierele noastre Excel pentru angajați, flotă și carduri de carburant: le completați și le încărcați. Un fișier propriu, un PDF sau o fotografie le citește AI-ul. O încărcare a șablonului nostru o puteți anula complet timp de 30 de zile.",
    },
    {
      q: "Mă ajută KEPwise la înscrierea la Bundesnetzagentur?",
      a: "Da. Vedeți oricând unde se află cererea și ce mai lipsește. Documentele pentru BNetzA, PQ-KEP și clientul dvs. le încărcați o singură dată, iar KEPwise vă amintește înaintea fiecărui termen. Datele pentru formularul BNetzA sunt pregătite.",
    },
    {
      q: "Cum funcționează procesul-verbal digital de predare a vehiculului?",
      a: "Fiecare predare, preluare și schimb de vehicul devine un Übergabeprotokoll semnat: kilometraj, daune, fotografii, semnături. Odată trimis, nu mai poate fi modificat și este păstrat digital 10 ani.",
    },
    {
      q: "Am nevoie de trackere sau de telematică proprie?",
      a: "Nu. Fără trackere nu se schimbă nimic. Cu telematica KEPgeo vă vedeți în plus flota pe hartă; trackerele vin de la noi.",
    },
  ],
};

const en: LandingFaq = {
  title: "Frequently asked questions",
  items: [
    {
      q: "Who is KEPwise for?",
      a: "For parcel-delivery subcontractors and other transport companies with 5 vehicles or more: businesses that manage drivers, vehicles, tours, workshop, fuel cards and deadlines with Excel, paper notes and phone calls.",
    },
    {
      q: "What does KEPwise cost?",
      a: PRICE_ANSWER,
    },
    {
      q: "Can I try KEPwise first?",
      a: "Yes, for 30 days — on a contract that runs from day one: in the first 30 days you end it free of charge and then pay nothing. After the first 30 days the contract runs for a year. It renews for another year unless you give notice at least one month before it ends.",
    },
    {
      q: "What happens to my data if I stop?",
      a: "You take your data with you: everything exports to Excel at any time.",
    },
    {
      q: "Which languages does KEPwise support?",
      a: "German, Russian, Romanian, English, Turkish and Polish. Everyone uses the app in their own language; an Übergabeprotokoll is always written in German.",
    },
    {
      q: "Where is my data stored, and who can see it?",
      a: "On servers in Frankfurt, GDPR-compliant. You decide who sees what: rights per module and per employee, access revoked in one click, two-factor sign-in for any account. AI features are optional: the company data they need goes to the AI provider only after consent — details in the privacy policy (Datenschutzerklärung). The data processing agreement (AVV) is published on this website.",
    },
    {
      q: "Which devices does KEPwise run on?",
      a: "On iPhone, iPad and Mac with Apple silicon as an app from the App Store, on Windows as its own program, and on any other device in the browser with no installation. One login, one set of data.",
    },
    {
      q: "How does my existing data get into the system?",
      a: "Through our Excel templates for employees, fleet and fuel cards: fill them in and upload. Your own file, a PDF or a photo is read by the AI. An upload of our template can be taken back completely for 30 days.",
    },
    {
      q: "Does KEPwise help with the Bundesnetzagentur registration?",
      a: "Yes. You always see where your application stands and what is still missing. Documents for BNetzA, PQ-KEP and your customer are uploaded once, and KEPwise reminds you before every deadline. The data for the BNetzA form is ready.",
    },
    {
      q: "How does the digital vehicle handover protocol work?",
      a: "Every hand-out, return and swap of a vehicle becomes a signed Übergabeprotokoll with odometer, damage, photos and signatures. Once sent it cannot be changed and is kept digitally for 10 years.",
    },
    {
      q: "Do I need trackers or my own telematics?",
      a: "No. Without trackers nothing changes. With the KEPgeo telematics you additionally see your fleet on the map; the trackers come from us.",
    },
  ],
};

const tr: LandingFaq = {
  title: "Sık sorulan sorular",
  items: [
    {
      q: "KEPwise kimler için?",
      a: "Paket dağıtımındaki taşeronlar ve 5 araçtan itibaren diğer nakliye firmaları için: şoförlerini, araçlarını, turlarını, atölyeyi, yakıt kartlarını ve süreleri Excel, kâğıt notlar ve telefonla yöneten işletmeler.",
    },
    {
      q: "KEPwise ne kadar?",
      a: PRICE_ANSWER,
    },
    {
      q: "KEPwise'ı önce deneyebilir miyim?",
      a: "Evet, 30 gün — ilk günden işleyen bir sözleşmeyle: ilk 30 günde ücretsiz sonlandırırsınız, o zaman hiçbir şey ödemezsiniz. İlk 30 günden sonra sözleşme bir yıl sürer. Bitiminden en geç bir ay önce feshetmezseniz bir yıl daha uzar.",
    },
    {
      q: "Bırakırsam verilerime ne olur?",
      a: "Verilerinizi yanınızda götürürsünüz: her şey istediğiniz an Excel'e aktarılır.",
    },
    {
      q: "KEPwise hangi dillerde var?",
      a: "Almanca, Rusça, Rumence, İngilizce, Türkçe ve Lehçe. Herkes uygulamayı kendi dilinde kullanır; Übergabeprotokoll her zaman Almanca düzenlenir.",
    },
    {
      q: "Verilerim nerede duruyor ve kim görüyor?",
      a: "Frankfurt'taki sunucularda, GDPR uyumlu. Kimin neyi göreceğine siz karar verirsiniz: modül ve çalışan bazında yetki, erişim tek tıkla geri alınır, her hesap için iki adımlı giriş. Yapay zekâ işlevleri isteğe bağlıdır: bunlar için gereken firma verileriniz ancak onaydan sonra yapay zekâ sağlayıcısına iletilir — ayrıntılar Datenschutzerklärung'da. Veri işleme sözleşmesi (AVV) bu sitede yayımlanmıştır.",
    },
    {
      q: "KEPwise hangi cihazlarda çalışır?",
      a: "iPhone, iPad ve Apple çipli Mac'te App Store'dan uygulama olarak, Windows'ta kendi programıyla, diğer tüm cihazlarda kurulum gerektirmeden tarayıcıda. Tek giriş, tek veri.",
    },
    {
      q: "Mevcut verilerim sisteme nasıl aktarılır?",
      a: "Çalışanlar, filo ve yakıt kartları için Excel şablonlarımızla: doldurup yüklersiniz. Kendi dosyanızı, bir PDF'i veya fotoğrafı yapay zekâ okur. Şablonumuzla yapılan bir yüklemeyi 30 gün boyunca tümüyle geri alabilirsiniz.",
    },
    {
      q: "KEPwise Bundesnetzagentur kaydında yardımcı olur mu?",
      a: "Evet. Başvurunuzun hangi aşamada olduğunu ve neyin eksik kaldığını her an görürsünüz. BNetzA, PQ-KEP ve müşteriniz için belgeleri bir kez yüklersiniz; KEPwise her süreden önce hatırlatır. BNetzA formu için bilgiler hazırdır.",
    },
    {
      q: "Dijital araç teslim tutanağı nasıl çalışır?",
      a: "Her araç teslimi, geri alımı ve değişimi imzalı bir Übergabeprotokoll'e dönüşür: kilometre, hasarlar, fotoğraflar, imzalar. Gönderildikten sonra değiştirilemez ve 10 yıl dijital olarak saklanır.",
    },
    {
      q: "Takip cihazına veya kendi telematiğime ihtiyacım var mı?",
      a: "Hayır. Takip cihazı olmadan hiçbir şey değişmez. KEPgeo telematiğiyle filonuzu ayrıca haritada görürsünüz; takip cihazları bizden gelir.",
    },
  ],
};

const pl: LandingFaq = {
  title: "Najczęstsze pytania",
  items: [
    {
      q: "Dla kogo jest KEPwise?",
      a: "Dla podwykonawców w doręczaniu paczek i innych firm transportowych od 5 pojazdów: firm, które kierowców, pojazdy, trasy, warsztat, karty paliwowe i terminy prowadzą w Excelu, na kartkach i przez telefon.",
    },
    {
      q: "Ile kosztuje KEPwise?",
      a: PRICE_ANSWER,
    },
    {
      q: "Czy mogę najpierw wypróbować KEPwise?",
      a: "Tak, przez 30 dni — na umowie, która działa od pierwszego dnia: w pierwszych 30 dniach rozwiązujecie ją bezpłatnie i wtedy nic nie płacicie. Po pierwszych 30 dniach umowa obowiązuje rok. Przedłuża się o kolejny rok, jeśli nie wypowiecie jej najpóźniej miesiąc przed końcem.",
    },
    {
      q: "Co się stanie z moimi danymi, jeśli zrezygnuję?",
      a: "Zabieracie swoje dane: wszystko w każdej chwili eksportuje się do Excela.",
    },
    {
      q: "W jakich językach działa KEPwise?",
      a: "Po niemiecku, rosyjsku, rumuńsku, angielsku, turecku i polsku. Każdy korzysta z aplikacji w swoim języku; Übergabeprotokoll zawsze powstaje po niemiecku.",
    },
    {
      q: "Gdzie są moje dane i kto je widzi?",
      a: "Na serwerach we Frankfurcie, zgodnie z RODO. O tym, kto co widzi, decydujecie wy: uprawnienia na moduł i na pracownika, dostęp odbierany jednym kliknięciem, logowanie dwuskładnikowe dla każdego konta. Funkcje AI są dobrowolne: potrzebne do nich dane waszej firmy trafiają do dostawcy AI dopiero po wyrażeniu zgody — szczegóły w Datenschutzerklärung. Umowa powierzenia przetwarzania danych (AVV) jest opublikowana na tej stronie.",
    },
    {
      q: "Na jakich urządzeniach działa KEPwise?",
      a: "Na iPhonie, iPadzie i Macu z czipem Apple jako aplikacja z App Store, na Windowsie jako osobny program, a na każdym innym urządzeniu w przeglądarce, bez instalacji. Jedno logowanie, jedne dane.",
    },
    {
      q: "Jak moje dotychczasowe dane trafią do systemu?",
      a: "Przez nasze szablony Excel dla pracowników, floty i kart paliwowych: wypełniacie je i wgrywacie. Własny plik, PDF albo zdjęcie odczyta AI. Wgranie naszego szablonu można w całości cofnąć przez 30 dni.",
    },
    {
      q: "Czy KEPwise pomaga przy wpisie do rejestru Bundesnetzagentur?",
      a: "Tak. W każdej chwili widzicie, na jakim etapie jest wniosek i czego jeszcze brakuje. Dokumenty dla BNetzA, PQ-KEP i waszego zleceniodawcy wgrywacie raz, a KEPwise przypomina przed każdym terminem. Dane do formularza BNetzA są przygotowane.",
    },
    {
      q: "Jak działa cyfrowy protokół przekazania pojazdu?",
      a: "Każde wydanie, odbiór i wymiana pojazdu staje się podpisanym Übergabeprotokoll: przebieg, uszkodzenia, zdjęcia, podpisy. Po wysłaniu nie da się go zmienić i jest przechowywany cyfrowo przez 10 lat.",
    },
    {
      q: "Czy potrzebuję lokalizatorów albo własnej telematyki?",
      a: "Nie. Bez lokalizatorów nic się nie zmienia. Z telematyką KEPgeo dodatkowo widzicie flotę na mapie; lokalizatory dostarczamy my.",
    },
  ],
};

const FAQ: Record<Locale, LandingFaq> = { de, ru, ro, en, tr, pl };

/** Номер пункта «цена пилотного клиента на 12 месяцев» в `price.bullets` лендинга. */
export const PILOT_PRICE_BULLET = 3;

/** Вопросы и ответы языковой версии; ответ о цене — из блока `price` лендинга. */
export function landingFaq(locale: Locale): LandingFaq {
  const price = landingFor(locale).price;
  const priceAnswer = `${price.text} ${price.bullets[PILOT_PRICE_BULLET]}`;
  return {
    title: FAQ[locale].title,
    items: FAQ[locale].items.map((item) => (item.a === PRICE_ANSWER ? { q: item.q, a: priceAnswer } : item)),
  };
}

/** Разметка schema.org `FAQPage` языковой версии — из тех же пар, что на экране. */
export function faqJsonLd(locale: Locale) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    inLanguage: locale,
    mainEntity: landingFaq(locale).items.map((item) => ({
      "@type": "Question",
      name: item.q,
      acceptedAnswer: { "@type": "Answer", text: item.a },
    })),
  };
}
