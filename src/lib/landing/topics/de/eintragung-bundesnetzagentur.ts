// Тема 5: запись в реестр Bundesnetzagentur. Страница должна быть полезна и тому,
// кто KEPwise не купит: что требует закон, какие бумаги нужны, какие сроки.
//
// Факты закона сверены 25.11.2026 построчно с текстом §§ 4, 6, 111, 112 PostG и
// страницей Bundesnetzagentur «Anbieterverzeichnis»; источники — `legal-facts.ts`.
// Обязанность сообщить в Bundesnetzagentur заказчика (Ziffer 2 временного распоряжения
// по § 96 PostG) возвращена 25.11.2026 после сверки: сначала её не было на открытых
// страницах закона, затем текст распоряжения нашёлся в индексе официальных документов
// (источник `postg-96`). Форму сообщения («in Textform») страница не называет: она
// подтверждена только для редакции 2024 года. В программе этому соответствуют правило
// F8 и поле «Auftraggeber an die BNetzA gemeldet am» в Marktzugang.

import type { TopicPage } from "../types";

export const eintragungBundesnetzagenturDe: TopicPage = {
  slug: "eintragung-bundesnetzagentur",
  locale: "de",
  navLabel: "Eintragung bei der Bundesnetzagentur",
  metaTitle: "Eintragung bei der Bundesnetzagentur für Subunternehmer — KEPwise",
  metaDescription:
    "Anbieterverzeichnis nach dem Postgesetz: wer sich eintragen muss, welche Unterlagen in den Antrag gehören, welche Fristen gelten und was ohne Eintragung droht.",
  h1: "Eintragung bei der Bundesnetzagentur: Was Subunternehmer in der Paketzustellung brauchen",
  updated: "2026-11-25",
  intro: [
    "Wer Pakete zustellt, braucht seit dem neuen Postgesetz einen Eintrag im Anbieterverzeichnis der Bundesnetzagentur — auch als Subunternehmer eines Paketdienstes. Ohne Eintrag oder angenommenen Antrag dürfen Sie nicht fahren, und Ihr Auftraggeber darf Sie nicht beauftragen.",
    "Diese Seite fasst zusammen, was das Gesetz verlangt, welche Unterlagen in den Antrag gehören und welche Fristen gelten. Am Ende steht, wie KEPwise dabei Ordnung hält.",
  ],
  law: {
    title: "Was das Gesetz verlangt",
    points: [
      "Postdienstleistungen darf nur erbringen, wer im Anbieterverzeichnis eingetragen ist (§ 4 Abs. 1 PostG). Das gilt für jeden in der Kette: Ein Anbieter darf einen anderen nur beauftragen, wenn dieser eingetragen ist.",
      "Wer ohne Eintragung Postdienstleistungen erbringt oder einen nicht eingetragenen Anbieter beauftragt, handelt ordnungswidrig. Das Bußgeld beträgt bis zu 500.000 € (§ 111 Abs. 1 Nr. 1 und 2, Abs. 3 Nr. 2 PostG).",
      "Betriebe, die ihre Tätigkeit nach altem Recht angezeigt hatten, durften bis zum 18.08.2026 ohne Eintragung weiterarbeiten (§ 112 Abs. 1 Satz 2 PostG). Diese Übergangsregelung ist ausgelaufen; ohne Eintragung oder zur Bearbeitung angenommenen Antrag ist die Tätigkeit seitdem unzulässig.",
      "Nach Angabe der Bundesnetzagentur gilt: Hat sie Ihren vollständigen Antrag zur weiteren Bearbeitung angenommen, dürfen Sie bis zur endgültigen Entscheidung tätig sein — längstens bis zum 31.03.2027. Maßgeblich ist die Annahme zur Bearbeitung, nicht das Absenden des Antrags.",
      "Bis zur Entscheidung dürfen Sie beauftragt werden und selbst andere Anbieter beauftragen. Dann teilen Sie der Bundesnetzagentur unverzüglich Namen und Anschrift Ihres Auftraggebers beziehungsweise Ihres Auftragnehmers mit (vorläufige Anordnung nach § 96 PostG, Ziffer 2).",
      "Ändern sich Name, Anschrift, Rechtsform, Geschäftsführung oder die Auftraggeber, teilen Sie das der Bundesnetzagentur mit (§ 6 Abs. 1 PostG).",
    ],
    note: "Diese Seite ist keine Rechtsberatung. Verbindlich sind der Gesetzestext und die Auskunft der Bundesnetzagentur.",
    sources: ["postg-4", "postg-6", "postg-96", "postg-111", "postg-112", "bnetza-anbieterverzeichnis"],
  },
  checklist: {
    title: "Welche Unterlagen in den Antrag gehören",
    intro: "Der Antrag wird online gestellt. § 6 PostG nennt, was dazugehört:",
    items: [
      "Angaben zum Unternehmen und zu den verantwortlichen Personen, zu Art und Gebiet der Tätigkeit und zu den Personen oder Unternehmen, in deren Auftrag Sie tätig sind",
      "Empfangsbescheinigung der Gewerbeanmeldung",
      "aktuelle Auskunft aus dem Schuldnerverzeichnis",
      "Bescheinigung in Steuersachen des Finanzamtes und des Gemeindesteueramtes",
      "Erklärung über anhängige Straf- und Ermittlungsverfahren",
      "Angaben zu den Fahrzeugen und zu den Beschäftigten",
      "Führungszeugnis für die gesetzlichen Vertreter — nach Angabe der Bundesnetzagentur wird es über das Bundesamt für Justiz übermittelt",
    ],
    note: "Wer eine Erlaubnis nach § 3 GüKG oder eine EU-Gemeinschaftslizenz besitzt, ist von den Nachweisen nach § 6 Abs. 2 und 3 PostG befreit (§ 6 Abs. 4 PostG). Kapitalgesellschaften stellen den Antrag über das ELSTER-Unternehmenskonto, Einzelunternehmen und Personengesellschaften über ein BundID-Konto.",
  },
  problems: {
    title: "Woran es in der Praxis hakt",
    items: [
      {
        title: "Niemand weiß sicher, wo der Antrag steht",
        text: "Gestellt, zur Bearbeitung angenommen oder schon eingetragen — der Unterschied entscheidet, ob Sie fahren dürfen. Im Betrieb steht der Stand oft in einer E-Mail, die nur eine Person kennt.",
      },
      {
        title: "Nachweise veralten, bevor der Antrag durch ist",
        text: "Die Auskunft aus dem Schuldnerverzeichnis muss aktuell sein. Wer sie zu früh besorgt oder den Antrag liegen lässt, besorgt sie zweimal — und sucht in der Zwischenzeit die übrigen Papiere wieder zusammen.",
      },
      {
        title: "Dieselben Papiere für drei Stellen",
        text: "Die Bundesnetzagentur, die Präqualifizierung PQ-KEP und der Auftraggeber fragen zum Teil dieselben Dokumente ab — jede Stelle mit eigener Liste und eigener Frist.",
      },
    ],
  },
  solutions: {
    title: "So hält KEPwise Ordnung",
    items: [
      {
        title: "Der Stand des Antrags auf einen Blick",
        text: "Im Bereich Marktzugang halten Sie fest, wo Sie stehen: nicht gestellt, gestellt, zur Bearbeitung angenommen, eingetragen oder nicht angenommen. KEPwise zeigt den nächsten Schritt in einem Satz, und jede Änderung des Stands bleibt in der Historie. Ist der Antrag angenommen, erinnert KEPwise daran, den Auftraggeber bei der Bundesnetzagentur zu melden, und hält das Datum der Meldung fest.",
        shot: "marktzugang.png",
        shotAlt: "Marktzugang-Übersicht in KEPwise mit den Listen BNetzA, PQ-KEP und Auftraggeber",
      },
      {
        title: "Drei getrennte Listen, jedes Dokument einmal",
        text: "BNetzA, PQ-KEP und Auftraggeber haben je eine eigene Liste mit eigenem Fortschritt. Ein Dokument laden Sie einmal hoch; es zählt überall, wo es gebraucht wird.",
        shot: "marktzugang-documents.png",
        shotAlt: "Dokumentenregister in KEPwise mit Gültigkeit je Dokument",
      },
      {
        title: "Fristen melden sich vorher",
        text: "Jede Frist richtet sich nach der Liste, für die sie gilt. KEPwise erinnert, bevor ein Nachweis abläuft. Rot wird ein Punkt nur, wenn eine Frist abgelaufen ist oder Sie selbst angeben, dass der Antrag noch nicht gestellt ist — ein leeres Feld ist kein Alarm.",
      },
      {
        title: "Die Zahlen fürs Formular stehen bereit",
        text: "Beschäftigte und Fahrzeuge bis und über 3,5 t stehen so bereit, wie das Online-Formular sie abfragt — aus Ihren Stammdaten statt aus einer Zählung von Hand.",
      },
    ],
    limit:
      "Was KEPwise nicht tut: Den Antrag stellen Sie selbst bei der Bundesnetzagentur. Das Führungszeugnis für die Bundesnetzagentur wird in KEPwise nicht gespeichert — dort steht nur, wann es bestellt wurde.",
  },
  faq: [
    {
      q: "Gilt die Pflicht auch für Subunternehmer?",
      a: "Ja. Wer Postdienstleistungen erbringt, braucht den Eintrag im Anbieterverzeichnis — auch als Subunternehmer eines Paketdienstes (§ 4 Abs. 1 PostG).",
    },
    {
      q: "Darf ich fahren, solange der Antrag läuft?",
      a: "Nach Angabe der Bundesnetzagentur nur, wenn sie den Antrag zur weiteren Bearbeitung angenommen hat, und längstens bis zum 31.03.2027. Der gestellte Antrag allein genügt nicht.",
    },
    {
      q: "Was droht ohne Eintragung?",
      a: "Ein Bußgeld von bis zu 500.000 € (§ 111 PostG) — für den Betrieb, der ohne Eintragung Postdienstleistungen erbringt, und für den Auftraggeber, der einen nicht eingetragenen Anbieter beauftragt.",
    },
    {
      q: "Ersetzt die Präqualifizierung PQ-KEP die Eintragung?",
      a: "Nein. Die Eintragung ist gesetzliche Pflicht; PQ-KEP ist eine Präqualifizierung, die ein Auftraggeber verlangen kann. Das eine ersetzt das andere nicht.",
    },
    {
      q: "Wo stelle ich den Antrag?",
      a: "Online über das digitale Verfahren der Bundesnetzagentur: Kapitalgesellschaften mit dem ELSTER-Unternehmenskonto, Einzelunternehmen und Personengesellschaften mit einem BundID-Konto.",
    },
    {
      q: "Stellt KEPwise den Antrag für mich?",
      a: "Nein. KEPwise hält Stand, Unterlagen und Fristen zusammen und stellt die Zahlen fürs Formular bereit. Den Antrag stellen Sie selbst.",
    },
  ],
  cta: {
    title: "Noch nicht im Anbieterverzeichnis?",
    text: "Schreiben Sie uns — wir gehen die Unterlagen mit Ihnen durch.",
  },
  waPrefill: "Hallo, ich habe ___ Fahrzeuge und eine Frage zur Eintragung bei der Bundesnetzagentur.",
};
