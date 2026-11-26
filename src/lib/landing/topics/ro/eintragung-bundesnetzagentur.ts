// Тема 5 на румынском. Якорь — немецкая страница `../de/eintragung-bundesnetzagentur.ts`:
// те же утверждения и те же источники, ничего сверх неё. Немецкие названия
// (Bundesnetzagentur, Anbieterverzeichnis, PostG, названия документов) не переводятся.
// Обращение — на «dvs.», как на румынском лендинге; расторжение и подача — словами
// лендинга (`copy.ts`, блок ro).

import type { TopicPage } from "../types";

export const eintragungBundesnetzagenturRo: TopicPage = {
  slug: "eintragung-bundesnetzagentur",
  locale: "ro",
  navLabel: "Înscrierea la Bundesnetzagentur",
  metaTitle: "Înscrierea la Bundesnetzagentur pentru subcontractori — KEPwise",
  metaDescription:
    "Anbieterverzeichnis conform Postgesetz: cine trebuie să se înscrie, ce documente intră în cerere, ce termene se aplică și ce riscați fără înscriere.",
  h1: "Înscrierea la Bundesnetzagentur: ce le trebuie subcontractorilor din livrarea de colete",
  updated: "2026-11-25",
  intro: [
    "Cine livrează colete are nevoie, odată cu noul Postgesetz, de o înscriere în Anbieterverzeichnis — registrul Bundesnetzagentur. Obligația îi privește și pe subcontractorii firmelor de curierat. Fără înscriere sau fără o cerere acceptată spre examinare nu aveți voie să circulați, iar clientul dvs. nu are voie să vă dea de lucru.",
    "Pagina aceasta rezumă ce cere legea, ce documente intră în cerere și ce termene se aplică. La final găsiți cum ține KEPwise lucrurile în ordine.",
  ],
  law: {
    title: "Ce cere legea",
    points: [
      "Serviciile poștale pot fi prestate doar de cei înscriși în Anbieterverzeichnis (§ 4 Abs. 1 PostG). Regula se aplică fiecăruia din lanț: un furnizor poate da de lucru altuia numai dacă acesta este înscris.",
      "Cine prestează servicii poștale fără înscriere sau dă de lucru unui furnizor neînscris săvârșește o contravenție. Amenda este de până la 500 000 € (§ 111 Abs. 1 Nr. 1 und 2, Abs. 3 Nr. 2 PostG).",
      "Firmele care își anunțaseră activitatea după legea veche au putut lucra fără înscriere până la 18.08.2026 (§ 112 Abs. 1 Satz 2 PostG). Această perioadă de tranziție s-a încheiat; de atunci, fără înscriere sau fără o cerere acceptată spre examinare, activitatea nu mai este permisă.",
      "Potrivit Bundesnetzagentur: dacă aceasta v-a acceptat cererea completă spre examinare, puteți lucra până la decizia finală — cel mult până la 31.03.2027. Contează acceptarea spre examinare, nu trimiterea cererii.",
      "Până la decizie puteți primi de lucru și puteți da de lucru altor furnizori. În acest caz comunicați fără întârziere la Bundesnetzagentur numele și adresa clientului dvs., respectiv ale furnizorului căruia îi dați de lucru (vorläufige Anordnung conform § 96 PostG, Ziffer 2).",
      "Dacă se schimbă denumirea, adresa, forma juridică, conducerea sau clienții, anunțați Bundesnetzagentur (§ 6 Abs. 1 PostG).",
    ],
    note: "Această pagină nu este consultanță juridică. Fac credință textul legii și informațiile furnizate de Bundesnetzagentur.",
    sources: ["postg-4", "postg-6", "postg-96", "postg-111", "postg-112", "bnetza-anbieterverzeichnis"],
  },
  checklist: {
    title: "Ce documente intră în cerere",
    intro: "Cererea se depune online. Ce cuprinde este enumerat în § 6 PostG:",
    items: [
      "date despre firmă și persoanele responsabile, despre felul și zona activității și despre persoanele sau firmele pentru care lucrați",
      "Empfangsbescheinigung der Gewerbeanmeldung — confirmarea înregistrării activității",
      "o Auskunft aus dem Schuldnerverzeichnis actuală — extras din registrul debitorilor",
      "Bescheinigung in Steuersachen de la Finanzamt și de la Gemeindesteueramt",
      "Erklärung über anhängige Straf- und Ermittlungsverfahren — declarație privind procedurile penale și de urmărire penală aflate în curs",
      "date despre vehicule și despre angajați",
      "Führungszeugnis pentru reprezentanții legali — potrivit Bundesnetzagentur, este transmis prin Bundesamt für Justiz",
    ],
    note: "Cine deține o Erlaubnis conform § 3 GüKG sau o EU-Gemeinschaftslizenz este scutit de documentele din § 6 Abs. 2 und 3 PostG (§ 6 Abs. 4 PostG). Kapitalgesellschaften depun cererea prin ELSTER-Unternehmenskonto, iar Einzelunternehmen și Personengesellschaften printr-un BundID-Konto.",
  },
  problems: {
    title: "Unde se împotmolește în practică",
    items: [
      {
        title: "Nimeni nu știe sigur unde se află cererea",
        text: "Depusă, acceptată spre examinare sau deja înscrisă — de această diferență depinde dacă aveți voie să circulați. În firmă, răspunsul stă adesea într-un e-mail pe care îl cunoaște o singură persoană.",
      },
      {
        title: "Dovezile expiră înainte ca cererea să fie soluționată",
        text: "Extrasul din Schuldnerverzeichnis trebuie să fie actual. Cine îl obține prea devreme sau lasă cererea să aștepte îl obține a doua oară — și adună din nou celelalte hârtii.",
      },
      {
        title: "Aceleași hârtii pentru trei locuri",
        text: "Bundesnetzagentur, precalificarea PQ-KEP și clientul cer în parte aceleași documente — fiecare cu lista și termenul lui.",
      },
    ],
  },
  solutions: {
    title: "Cum ține KEPwise ordine",
    items: [
      {
        title: "Stadiul cererii dintr-o privire",
        text: "În secțiunea Marktzugang notați unde vă aflați: nedepusă, depusă, acceptată spre examinare, înscris sau neacceptată. KEPwise arată pasul următor într-o propoziție, iar fiecare schimbare de stadiu rămâne în istoric. După acceptarea cererii, KEPwise vă amintește să comunicați clientul la Bundesnetzagentur și păstrează data comunicării.",
        shot: "marktzugang.png",
        shotAlt: "Prezentarea Marktzugang în KEPwise cu listele BNetzA, PQ-KEP și client",
      },
      {
        title: "Trei liste separate, fiecare document o singură dată",
        text: "BNetzA, PQ-KEP și clientul au fiecare lista și progresul lor. Un document îl încărcați o singură dată; contează peste tot unde este cerut.",
        shot: "marktzugang-documents.png",
        shotAlt: "Registrul de documente în KEPwise cu valabilitatea fiecărui document",
      },
      {
        title: "Termenele se anunță dinainte",
        text: "Fiecare termen se socotește după lista de care ține. KEPwise vă amintește înainte ca o dovadă să expire. Un punct devine roșu doar dacă un termen a trecut sau dacă dvs. ați marcat că cererea încă nu a fost depusă — un câmp gol nu este alarmă.",
      },
      {
        title: "Cifrele pentru formular sunt pregătite",
        text: "Angajații și vehiculele până la și peste 3,5 t sunt pregătite așa cum le cere formularul online — din datele dvs., nu numărate de mână.",
      },
    ],
    limit:
      "Ce nu face KEPwise: cererea la Bundesnetzagentur o depuneți dvs. Führungszeugnis pentru Bundesnetzagentur nu se păstrează în KEPwise — acolo apare doar data la care a fost comandat.",
  },
  faq: [
    {
      q: "Obligația se aplică și subcontractorilor?",
      a: "Da. Cine prestează servicii poștale trebuie să fie înscris în Anbieterverzeichnis — inclusiv ca subcontractor al unei firme de curierat (§ 4 Abs. 1 PostG).",
    },
    {
      q: "Am voie să circul cât timp cererea este în lucru?",
      a: "Potrivit Bundesnetzagentur, doar dacă aceasta a acceptat cererea spre examinare, și cel mult până la 31.03.2027. Simpla depunere a cererii nu este de ajuns.",
    },
    {
      q: "Ce risc fără înscriere?",
      a: "O amendă de până la 500 000 € (§ 111 PostG) — pentru firma care prestează servicii poștale fără înscriere și pentru clientul care dă de lucru unui furnizor neînscris.",
    },
    {
      q: "Precalificarea PQ-KEP înlocuiește înscrierea?",
      a: "Nu. Înscrierea este obligație legală; PQ-KEP este o precalificare pe care o poate cere un client. Una nu o înlocuiește pe cealaltă.",
    },
    {
      q: "Unde depun cererea?",
      a: "Online, prin procedura digitală a Bundesnetzagentur: Kapitalgesellschaften cu ELSTER-Unternehmenskonto, Einzelunternehmen și Personengesellschaften cu un BundID-Konto.",
    },
    {
      q: "Depune KEPwise cererea în locul meu?",
      a: "Nu. KEPwise ține la un loc stadiul, documentele și termenele și pregătește cifrele pentru formular. Cererea o depuneți dvs.",
    },
  ],
  cta: {
    title: "Încă nu sunteți în Anbieterverzeichnis?",
    text: "Scrieți-ne — parcurgem documentele împreună.",
  },
  waPrefill: "Bună ziua, am ___ vehicule și o întrebare despre înscrierea la Bundesnetzagentur.",
};
