// Тема 6 на польском. Якорь — немецкая страница `../de/fahrzeuguebergabeprotokoll.ts`:
// те же утверждения, ничего сверх неё; правила той страницы (кто оформляет передачу,
// каких полей в акте нет, ничего об ответственности за ущерб) действуют и здесь.
// «Übergabeprotokoll» не переводится; «protokół», «przekazanie pojazdu» — как на
// польском лендинге; обращение во множественном числе («wy»).

import type { TopicPage } from "../types";

export const fahrzeuguebergabeprotokollPl: TopicPage = {
  slug: "fahrzeuguebergabeprotokoll",
  locale: "pl",
  navLabel: "Fahrzeugübergabeprotokoll — protokół przekazania pojazdu",
  metaTitle: "Fahrzeugübergabeprotokoll: co powinien zawierać — KEPwise",
  metaDescription:
    "Co zawiera protokół zdawczo-odbiorczy pojazdu (Fahrzeugübergabeprotokoll), czemu papier nie wystarcza w sporze i jak to działa z telefonu — ze zdjęciami i podpisami.",
  h1: "Fahrzeugübergabeprotokoll: co powinien zawierać protokół przekazania pojazdu — i jak prowadzić go cyfrowo",
  updated: "2026-11-25",
  intro: [
    "Fahrzeugübergabeprotokoll — protokół przekazania pojazdu — zapisuje, w jakim stanie pojazd przechodzi od jednego kierowcy do drugiego: przebieg, uszkodzenia, wyposażenie, data i podpisy. Później pokazuje, kiedy powstało uszkodzenie i kto miał wtedy pojazd.",
    "Odrębnego obowiązku ustawowego nie ma — ale mogą go wymagać umowa leasingu, ubezpieczyciel albo zleceniodawca. A kto codziennie wydaje busy różnym kierowcom, bez protokołu nie przypisze żadnego uszkodzenia do konkretnego momentu. Ta strona pokazuje, co powinno się w nim znaleźć, na czym zacinają się protokoły papierowe i jak przekazanie przebiega z telefonu. Na końcu — co z tego przejmuje KEPwise.",
  ],
  checklist: {
    title: "Co powinien zawierać protokół przekazania pojazdu",
    intro: "Niezależnie od tego, czy pracujecie na papierze, czy cyfrowo:",
    items: [
      "data, godzina i rodzaj czynności — wydanie, odbiór albo wymiana pojazdu",
      "pojazd: numer rejestracyjny, marka i model",
      "przebieg w chwili przekazania",
      "poziom paliwa albo naładowania",
      "uszkodzenia na zewnątrz i wewnątrz — z miejscem na pojeździe i zdjęciem, także te już znane",
      "wyposażenie: trójkąt ostrzegawczy, apteczka, kamizelka odblaskowa, gaśnica, zabezpieczenie ładunku",
      "przekazane kluczyki, dokumenty pojazdu i karta paliwowa",
      "imię i nazwisko oraz podpis kierowcy i osoby, która wydaje albo odbiera pojazd",
    ],
    note: "Fotografujcie wszystkie cztery strony, przestrzeń ładunkową i licznik — nawet jeśli nic nie rzuca się w oczy. A najważniejsze jest porównanie: protokół odbioru dowodzi czegokolwiek tylko wtedy, gdy obok leży protokół wydania.",
  },
  problems: {
    title: "Na czym zacinają się protokoły papierowe",
    items: [
      {
        title: "Uszkodzenie jest, protokołu nie ma",
        text: "Kartka z wydania leży w schowku, w biurze albo już jej nie ma. Bez niej nie da się powiedzieć, czy rysa jest nowa — a rysa, której nikt nie udokumentował, zostaje po stronie firmy, razem z Selbstbeteiligung.",
      },
      {
        title: "Krzyżyk na szkicu niewiele dowodzi",
        text: "„Wgniecenie z tyłu po prawej“ bez zdjęcia i bez daty nie wytrzyma żadnego sporu. Brakuje obrazu z dnia przekazania.",
      },
      {
        title: "Piąta rano to nie pora na formularze",
        text: "Gdy trasa czeka, protokół się pomija albo podpisuje w ciemno. Jeśli trwa dłużej niż kilka minut, nikt nie robi go codziennie.",
      },
    ],
  },
  solutions: {
    title: "Jak przekazanie przebiega w KEPwise",
    items: [
      {
        title: "Wydać, odebrać, wymienić — za każdym razem z protokołem",
        text: "Każde przekazanie pojazdu staje się podpisanym Übergabeprotokoll: przebieg, uszkodzenia, zdjęcia, podpisy. Aplikacja prowadzi przez przekazanie krok po kroku na telefonie.",
        shot: "handover.png",
        shotAlt: "Przekazanie pojazdu w KEPwise: odbiór krok po kroku na telefonie",
      },
      {
        title: "Przy odbiorze protokół wydania leży obok",
        text: "Przy odbiorze protokół wydania leży obok — żadnych sporów z pamięci. Każde uszkodzenie jest w protokole ze schematem, zdjęciem i podpisem.",
        shot: "handover-report.png",
        shotAlt: "Podpisany protokół przekazania pojazdu z KEPwise z uszkodzeniami i podpisami",
      },
      {
        title: "Zawsze po niemiecku, w jakimkolwiek języku pracuje zespół",
        text: "Kto prowadzi przekazanie, pracuje w swoim języku — rumuńskim, tureckim, polskim. Protokół i tak zawsze powstaje po niemiecku. Dzięki temu przeczyta go każdy, kto będzie go później potrzebował.",
      },
      {
        title: "Wysłany znaczy niezmienny",
        text: "Wysłanego protokołu nie da się już ani zmienić, ani usunąć. Jest przechowywany cyfrowo przez 10 lat i jest pod ręką przy każdej kontroli.",
      },
    ],
    limit:
      "Czego KEPwise nie zastępuje: obejścia pojazdu. Zdjęcia i przebieg wprowadza człowiek, który przekazuje. Poziom paliwa, wyposażenie i kluczyki nie mają w protokole KEPwise własnego pola — służy do tego pole notatki.",
  },
  faq: [
    {
      q: "Czy Fahrzeugübergabeprotokoll jest obowiązkowy?",
      a: "Odrębnego obowiązku ustawowego nie ma. Mogą go jednak wymagać umowa leasingu, ubezpieczyciel albo zleceniodawca — a bez protokołu nie da się w sporze wykazać, kiedy powstało uszkodzenie. Ta strona nie jest poradą prawną.",
    },
    {
      q: "Kto podpisuje protokół?",
      a: "Z reguły obie strony: kierowca i osoba, która wydaje albo odbiera pojazd. W KEPwise podpisuje się od razu na telefonie.",
    },
    {
      q: "Co, jeśli nie wszyscy w zespole mówią po niemiecku?",
      a: "KEPwise działa w sześciu językach; kto prowadzi przekazanie, pracuje w swoim. Protokół zawsze powstaje po niemiecku.",
    },
    {
      q: "Czy protokół można zmienić po fakcie?",
      a: "Nie. Po wysłaniu nie da się go zmienić i jest przechowywany cyfrowo przez 10 lat.",
    },
    {
      q: "Co przy wymianie pojazdu w środku tygodnia?",
      a: "Wtedy powstają osobne protokoły: odbioru dotychczasowego pojazdu i wydania nowego.",
    },
    {
      q: "Jak długo przechowywać protokoły przekazania?",
      a: "To zależy od umowy i ubezpieczenia — co najmniej tak długo, jak można dochodzić roszczeń z tytułu szkody. KEPwise przechowuje wysłane protokoły 10 lat.",
    },
  ],
  cta: {
    title: "Koniec z „to nie ja“",
    text: "Napiszcie, ile pojazdów wydajecie codziennie — pokażemy przekazanie na prawdziwym przykładzie.",
  },
  waPrefill: "Dzień dobry, mam ___ pojazdów i chcę zobaczyć cyfrowy protokół przekazania.",
};
