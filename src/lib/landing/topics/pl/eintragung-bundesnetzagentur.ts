// Тема 5 на польском. Якорь — немецкая страница `../de/eintragung-bundesnetzagentur.ts`:
// те же утверждения и те же источники, ничего сверх неё. Немецкие названия
// (Bundesnetzagentur, Anbieterverzeichnis, PostG, названия документов) не переводятся.
// Обращение — во множественном числе («wy»), как на польском лендинге (`copy.ts`,
// блок pl); термины оттуда же: podwykonawca, wpis, wniosek, zleceniodawca.

import type { TopicPage } from "../types";

export const eintragungBundesnetzagenturPl: TopicPage = {
  slug: "eintragung-bundesnetzagentur",
  locale: "pl",
  navLabel: "Wpis do rejestru Bundesnetzagentur",
  metaTitle: "Wpis do rejestru Bundesnetzagentur dla podwykonawców — KEPwise",
  metaDescription:
    "Anbieterverzeichnis według Postgesetz: kto musi mieć wpis, jakie dokumenty trafiają do wniosku, jakie terminy obowiązują i co grozi bez wpisu.",
  h1: "Wpis do rejestru Bundesnetzagentur: czego potrzebują podwykonawcy w doręczaniu paczek",
  updated: "2026-11-25",
  intro: [
    "Kto doręcza paczki, od nowego Postgesetz potrzebuje wpisu do Anbieterverzeichnis — rejestru Bundesnetzagentur. Dotyczy to także podwykonawców firm kurierskich. Bez wpisu albo wniosku przyjętego do rozpatrzenia nie wolno wam pracować, a zleceniodawca nie może wam zlecać pracy.",
    "Ta strona zbiera to, czego wymaga ustawa, jakie dokumenty wchodzą do wniosku i jakie terminy obowiązują. Na końcu — jak KEPwise utrzymuje w tym porządek.",
  ],
  law: {
    title: "Czego wymaga ustawa",
    points: [
      "Usługi pocztowe może świadczyć tylko ten, kto jest wpisany do Anbieterverzeichnis (§ 4 Abs. 1 PostG). Dotyczy to każdego w łańcuchu: operator może zlecić pracę innemu tylko wtedy, gdy ten jest wpisany.",
      "Kto świadczy usługi pocztowe bez wpisu albo zleca je niewpisanemu operatorowi, popełnia wykroczenie. Kara wynosi do 500 000 € (§ 111 Abs. 1 Nr. 1 und 2, Abs. 3 Nr. 2 PostG).",
      "Firmy, które zgłosiły działalność według starej ustawy, mogły pracować bez wpisu do 18.08.2026 (§ 112 Abs. 1 Satz 2 PostG). Ten okres przejściowy się skończył; od tego czasu bez wpisu albo wniosku przyjętego do rozpatrzenia działalność jest niedozwolona.",
      "Według informacji Bundesnetzagentur: jeśli przyjęła wasz kompletny wniosek do dalszego rozpatrzenia, możecie pracować do ostatecznej decyzji — najdłużej do 31.03.2027. Liczy się przyjęcie do rozpatrzenia, a nie wysłanie wniosku.",
      "Do czasu decyzji możecie przyjmować zlecenia i sami zlecać pracę innym operatorom. Wtedy niezwłocznie zgłaszacie Bundesnetzagentur nazwę i adres swojego zleceniodawcy albo podwykonawcy (vorläufige Anordnung według § 96 PostG, Ziffer 2).",
      "Jeśli zmienia się nazwa, adres, forma prawna, kierownictwo albo zleceniodawcy, zgłaszacie to Bundesnetzagentur (§ 6 Abs. 1 PostG).",
    ],
    note: "Ta strona nie jest poradą prawną. Wiążące są tekst ustawy i informacja Bundesnetzagentur.",
    sources: ["postg-4", "postg-6", "postg-96", "postg-111", "postg-112", "bnetza-anbieterverzeichnis"],
  },
  checklist: {
    title: "Jakie dokumenty wchodzą do wniosku",
    intro: "Wniosek składa się online. Co do niego należy, wymienia § 6 PostG:",
    items: [
      "dane o firmie i osobach odpowiedzialnych, o rodzaju i obszarze działalności oraz o osobach lub firmach, na których zlecenie pracujecie",
      "Empfangsbescheinigung der Gewerbeanmeldung — potwierdzenie zgłoszenia działalności",
      "aktualna Auskunft aus dem Schuldnerverzeichnis — informacja z rejestru dłużników",
      "Bescheinigung in Steuersachen z Finanzamt i z Gemeindesteueramt",
      "Erklärung über anhängige Straf- und Ermittlungsverfahren — oświadczenie o toczących się postępowaniach karnych i przygotowawczych",
      "dane o pojazdach i o pracownikach",
      "Führungszeugnis dla przedstawicieli ustawowych — według informacji Bundesnetzagentur przekazuje je Bundesamt für Justiz",
    ],
    note: "Kto ma Erlaubnis według § 3 GüKG albo EU-Gemeinschaftslizenz, jest zwolniony z dokumentów z § 6 Abs. 2 und 3 PostG (§ 6 Abs. 4 PostG). Kapitalgesellschaften składają wniosek przez ELSTER-Unternehmenskonto, a Einzelunternehmen i Personengesellschaften przez BundID-Konto.",
  },
  problems: {
    title: "Na czym to się zacina w praktyce",
    items: [
      {
        title: "Nikt nie wie na pewno, na jakim etapie jest wniosek",
        text: "Złożony, przyjęty do rozpatrzenia czy już wpisany — od tej różnicy zależy, czy wolno wam pracować. W firmie odpowiedź często leży w e-mailu, o którym wie jedna osoba.",
      },
      {
        title: "Dokumenty tracą aktualność, zanim wniosek zostanie rozpatrzony",
        text: "Informacja z Schuldnerverzeichnis musi być aktualna. Kto załatwi ją za wcześnie albo odłoży wniosek, załatwia ją drugi raz — i od nowa zbiera pozostałe papiery.",
      },
      {
        title: "Te same papiery w trzy miejsca",
        text: "Bundesnetzagentur, prekwalifikacja PQ-KEP i zleceniodawca pytają po części o te same dokumenty — każdy ma własną listę i własny termin.",
      },
    ],
  },
  solutions: {
    title: "Jak KEPwise utrzymuje porządek",
    items: [
      {
        title: "Etap wniosku widać od razu",
        text: "W sekcji Marktzugang zaznaczacie, gdzie jesteście: niezłożony, złożony, przyjęty do rozpatrzenia, wpisany albo nieprzyjęty. KEPwise jednym zdaniem pokazuje następny krok, a każda zmiana etapu zostaje w historii. Gdy wniosek zostanie przyjęty, KEPwise przypomina o zgłoszeniu zleceniodawcy do Bundesnetzagentur i przechowuje datę zgłoszenia.",
        shot: "marktzugang.png",
        shotAlt: "Przegląd Marktzugang w KEPwise z listami BNetzA, PQ-KEP i zleceniodawcy",
      },
      {
        title: "Trzy osobne listy, każdy dokument raz",
        text: "BNetzA, PQ-KEP i zleceniodawca mają własną listę i własny postęp. Dokument wgrywacie raz; liczy się wszędzie, gdzie jest potrzebny.",
        shot: "marktzugang-documents.png",
        shotAlt: "Rejestr dokumentów w KEPwise z terminem ważności każdego dokumentu",
      },
      {
        title: "Terminy przypominają się wcześniej",
        text: "Każdy termin liczy się według listy, do której należy. KEPwise przypomina, zanim dokument straci ważność. Punkt robi się czerwony tylko wtedy, gdy termin minął albo sami zaznaczyliście, że wniosek nie został jeszcze złożony — puste pole to nie alarm.",
      },
      {
        title: "Liczby do formularza są gotowe",
        text: "Pracownicy i pojazdy do 3,5 t i powyżej 3,5 t są przygotowane tak, jak pyta o nie formularz online — z waszych danych, a nie z ręcznego liczenia.",
      },
    ],
    limit:
      "Czego KEPwise nie robi: wniosek do Bundesnetzagentur składacie sami. Führungszeugnis dla Bundesnetzagentur nie jest przechowywane w KEPwise — widać tam tylko datę, kiedy zostało zamówione.",
  },
  faq: [
    {
      q: "Czy obowiązek dotyczy także podwykonawców?",
      a: "Tak. Kto świadczy usługi pocztowe, musi mieć wpis do Anbieterverzeichnis — także jako podwykonawca firmy kurierskiej (§ 4 Abs. 1 PostG).",
    },
    {
      q: "Czy mogę pracować, dopóki wniosek jest rozpatrywany?",
      a: "Według informacji Bundesnetzagentur — tylko jeśli przyjęła wniosek do dalszego rozpatrzenia, i najdłużej do 31.03.2027. Samo złożenie wniosku nie wystarcza.",
    },
    {
      q: "Co grozi bez wpisu?",
      a: "Kara do 500 000 € (§ 111 PostG) — dla firmy, która świadczy usługi pocztowe bez wpisu, i dla zleceniodawcy, który zleca je niewpisanemu operatorowi.",
    },
    {
      q: "Czy prekwalifikacja PQ-KEP zastępuje wpis?",
      a: "Nie. Wpis jest obowiązkiem ustawowym; PQ-KEP to prekwalifikacja, której może wymagać zleceniodawca. Jedno nie zastępuje drugiego.",
    },
    {
      q: "Gdzie składa się wniosek?",
      a: "Online, w cyfrowej procedurze Bundesnetzagentur: Kapitalgesellschaften przez ELSTER-Unternehmenskonto, Einzelunternehmen i Personengesellschaften przez BundID-Konto.",
    },
    {
      q: "Czy KEPwise składa wniosek za mnie?",
      a: "Nie. KEPwise trzyma razem etap, dokumenty i terminy oraz przygotowuje liczby do formularza. Wniosek składacie sami.",
    },
  ],
  cta: {
    title: "Jeszcze nie w Anbieterverzeichnis?",
    text: "Napiszcie do nas — przejdziemy przez dokumenty razem.",
  },
  waPrefill: "Dzień dobry, mam ___ pojazdów i pytanie o wpis do rejestru Bundesnetzagentur.",
};
