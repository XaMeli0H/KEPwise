// Тема 6 на румынском. Якорь — немецкая страница `../de/fahrzeuguebergabeprotokoll.ts`:
// те же утверждения, ничего сверх неё; правила той страницы (кто оформляет передачу,
// каких полей в акте нет, ничего об ответственности за ущерб) действуют и здесь.
// «Übergabeprotokoll» не переводится; «proces-verbal» — как на румынском лендинге.

import type { TopicPage } from "../types";

export const fahrzeuguebergabeprotokollRo: TopicPage = {
  slug: "fahrzeuguebergabeprotokoll",
  locale: "ro",
  navLabel: "Fahrzeugübergabeprotokoll — proces-verbal de predare-primire",
  metaTitle: "Fahrzeugübergabeprotokoll: ce trebuie să conțină — KEPwise",
  metaDescription:
    "Ce cuprinde un proces-verbal de predare-primire auto (Fahrzeugübergabeprotokoll), de ce hârtia nu ajunge la o dispută și cum merge de pe telefon, cu foto și semnături.",
  h1: "Fahrzeugübergabeprotokoll: ce trebuie să conțină procesul-verbal de predare-primire — și cum merge digital",
  updated: "2026-11-25",
  intro: [
    "Un Fahrzeugübergabeprotokoll — procesul-verbal de predare a vehiculului — consemnează în ce stare trece un vehicul de la un șofer la altul: kilometraj, daune, dotări, dată și semnături. Mai târziu, el arată când a apărut o daună și la cine era vehiculul în acel moment.",
    "O obligație legală distinctă pentru el nu există — dar îl pot cere contractul de leasing, asigurătorul sau clientul. Iar cine predă zilnic dube unor șoferi diferiți nu poate lega nicio daună de un moment anume fără proces-verbal. Pagina arată ce trebuie să conțină, unde se împotmolesc procesele-verbale pe hârtie și cum merge predarea de pe telefon. La final găsiți ce preia KEPwise din toate acestea.",
  ],
  checklist: {
    title: "Ce trebuie să conțină un proces-verbal de predare",
    intro: "Indiferent dacă lucrați pe hârtie sau digital:",
    items: [
      "data, ora și felul operațiunii — predare, preluare sau schimb de vehicul",
      "vehiculul: număr de înmatriculare, marcă și model",
      "kilometrajul la predare",
      "nivelul de carburant sau de încărcare",
      "daunele din exterior și din interior — cu locul pe vehicul și fotografie, inclusiv cele deja cunoscute",
      "dotările: triunghi reflectorizant, trusă de prim ajutor, vestă reflectorizantă, stingător, mijloace de ancorare a încărcăturii",
      "cheile, documentele vehiculului și cardul de carburant predate",
      "numele și semnătura șoferului și a persoanei care predă sau preia vehiculul",
    ],
    note: "Fotografiați toate cele patru laturi, spațiul de încărcare și bordul cu kilometrajul — chiar dacă nu sare nimic în ochi. Iar hotărâtoare este comparația: un proces-verbal de preluare dovedește ceva doar dacă alături stă cel de la predare.",
  },
  problems: {
    title: "Unde se împotmolesc procesele-verbale pe hârtie",
    items: [
      {
        title: "Dauna există, procesul-verbal nu",
        text: "Foaia de la predare e în torpedou, la birou sau nu mai există. Fără ea nu se poate spune dacă zgârietura e nouă — iar o zgârietură pe care nu a consemnat-o nimeni rămâne în sarcina firmei, cu tot cu Selbstbeteiligung.",
      },
      {
        title: "O cruce pe schiță dovedește puțin",
        text: "„Lovitură spate dreapta“ fără fotografie și fără dată nu rezistă la nicio dispută. Lipsește imaginea din ziua predării.",
      },
      {
        title: "Ora cinci dimineața nu e moment pentru formulare",
        text: "Când tura așteaptă, procesul-verbal este sărit sau semnat fără a fi citit. Dacă durează mai mult de câteva minute, nu îl face nimeni în fiecare zi.",
      },
    ],
  },
  solutions: {
    title: "Cum merge predarea în KEPwise",
    items: [
      {
        title: "Predat, preluat, schimbat — de fiecare dată cu proces-verbal",
        text: "Orice predare de vehicul devine un Übergabeprotokoll semnat: kilometraj, daune, foto, semnături. Aplicația vă conduce pas cu pas prin predare, direct pe telefon.",
        shot: "handover.png",
        shotAlt: "Predarea vehiculului în KEPwise: preluarea pas cu pas pe telefon",
      },
      {
        title: "La preluare, procesul-verbal de la predare stă alături",
        text: "La preluare, procesul-verbal de la predare stă alături — fără dispute din memorie. Fiecare daună apare în proces-verbal cu schemă, fotografie și semnătură.",
        shot: "handover-report.png",
        shotAlt: "Proces-verbal de predare semnat din KEPwise, cu daune și semnături",
      },
      {
        title: "Mereu în germană, indiferent în ce limbă lucrează echipa",
        text: "Cine face predarea lucrează în limba lui — română, turcă, poloneză. Procesul-verbal se întocmește totuși întotdeauna în germană. Așa îl poate citi oricine are nevoie de el mai târziu.",
      },
      {
        title: "Trimis înseamnă că nu se mai modifică",
        text: "Un proces-verbal trimis nu mai poate fi nici modificat, nici șters. Este păstrat digital 10 ani și este la îndemână la orice control.",
      },
    ],
    limit:
      "Ce nu înlocuiește KEPwise: turul în jurul vehiculului. Fotografiile și kilometrajul le introduce omul care predă. Nivelul de carburant, dotările și cheile nu au câmp propriu în procesul-verbal din KEPwise — pentru ele există câmpul de notițe.",
  },
  faq: [
    {
      q: "Este obligatoriu un Fahrzeugübergabeprotokoll?",
      a: "O obligație legală distinctă nu există. Îl pot cere însă contractul de leasing, asigurătorul sau clientul — iar fără proces-verbal nu se poate dovedi, la o dispută, când a apărut o daună. Această pagină nu este consultanță juridică.",
    },
    {
      q: "Cine semnează procesul-verbal?",
      a: "De regulă, ambele părți: șoferul și persoana care predă sau preia vehiculul. În KEPwise se semnează direct pe telefon.",
    },
    {
      q: "Ce se întâmplă dacă nu toți din echipă vorbesc germana?",
      a: "KEPwise funcționează în șase limbi; cine face predarea lucrează în limba lui. Procesul-verbal se întocmește întotdeauna în germană.",
    },
    {
      q: "Poate fi modificat ulterior un proces-verbal?",
      a: "Nu. Odată trimis, nu mai poate fi modificat și este păstrat digital 10 ani.",
    },
    {
      q: "Ce se întâmplă la un schimb de vehicul în mijlocul săptămânii?",
      a: "Atunci se întocmesc procese-verbale separate: pentru preluarea vehiculului de până atunci și pentru predarea celui nou.",
    },
    {
      q: "Cât timp trebuie păstrate procesele-verbale de predare?",
      a: "Depinde de contract și de asigurare — cel puțin atât cât pot fi formulate pretenții pentru o daună. KEPwise păstrează procesele-verbale trimise 10 ani.",
    },
  ],
  cta: {
    title: "Gata cu „nu am fost eu“",
    text: "Scrieți-ne câte vehicule predați zilnic — vă arătăm predarea pe un exemplu real.",
  },
  waPrefill: "Bună ziua, am ___ vehicule și aș vrea să văd procesul-verbal digital de predare.",
};
