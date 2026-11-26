// Тема 6: протокол передачи машины. Полезна и тому, кто не купит: перечень того,
// что должно быть в протоколе. Блока «что говорит закон» НЕТ намеренно: обязанности
// вести такой протокол в законе нет, выдумывать её не будем (прогулка 25.11).
//
// Факты о программе — блоки `handover` и `security` лендинга и раздел о передаче
// машин в справочнике ассистента. По ревью 25.11:
// - оформляет передачу тот, кто выдаёт или принимает, и язык мастера — его; акт
//   всегда на немецком. Не писать «водитель работает на своём языке»;
// - в акте KEPwise есть пробег, повреждения, фото, заметка и подписи. Отдельных
//   полей для бака, оснащения и ключей нет — это сказано в границе решения;
// - при замене машины актов несколько (возврат прежней и выдача новой);
// - об ответственности за ущерб страница ничего не утверждает: это вопрос договора.
//
// «Muster» в заголовке появится вместе с файлом-образцом (решение владельца №14:
// протокол из демо-фирмы пришлёт владелец). До тех пор заголовок файла не обещает —
// это держит сторож `topics.test.ts`: слово «Muster» в заголовке требует `download`.

import type { TopicPage } from "../types";

export const fahrzeuguebergabeprotokollDe: TopicPage = {
  slug: "fahrzeuguebergabeprotokoll",
  locale: "de",
  navLabel: "Fahrzeugübergabeprotokoll",
  metaTitle: "Fahrzeugübergabeprotokoll: Inhalt und digitale Übergabe — KEPwise",
  metaDescription:
    "Was in ein Fahrzeugübergabeprotokoll gehört, warum Papier im Streitfall nicht reicht und wie Ausgabe und Rückgabe am Handy mit Fotos und Unterschriften laufen.",
  h1: "Fahrzeugübergabeprotokoll: Was hineingehört — und wie es digital geht",
  updated: "2026-11-25",
  intro: [
    "Ein Fahrzeugübergabeprotokoll hält fest, in welchem Zustand ein Fahrzeug den Fahrer wechselt: Kilometerstand, Schäden, Zubehör, Datum und Unterschriften. Es zeigt später, wann ein Schaden entstanden ist und wer das Fahrzeug zu dieser Zeit hatte.",
    "Eine eigene gesetzliche Pflicht dazu gibt es nicht — verlangen können es aber Leasingvertrag, Versicherer oder Auftraggeber. Und wer täglich Transporter an wechselnde Fahrer ausgibt, kann ohne Protokoll keinen Schaden einem Zeitpunkt zuordnen. Diese Seite zeigt, was hineingehört, woran Papierprotokolle scheitern und wie die Übergabe am Handy läuft. Am Ende steht, was KEPwise davon übernimmt.",
  ],
  checklist: {
    title: "Was in ein Fahrzeugübergabeprotokoll gehört",
    intro: "Unabhängig davon, ob Sie auf Papier oder digital arbeiten:",
    items: [
      "Datum, Uhrzeit und Art des Vorgangs — Ausgabe, Rückgabe oder Fahrzeugwechsel",
      "Fahrzeug mit Kennzeichen, Marke und Modell",
      "Kilometerstand bei der Übergabe",
      "Tankfüllung oder Ladestand",
      "Schäden außen und innen — mit Lage am Fahrzeug und Foto, auch die schon bekannten",
      "Zubehör und Ausrüstung: Warndreieck, Verbandkasten, Warnweste, Feuerlöscher, Ladungssicherung",
      "übergebene Schlüssel, Fahrzeugpapiere und Tankkarte",
      "Name und Unterschrift des Fahrers und der Person, die übergibt oder zurücknimmt",
    ],
    note: "Fotografieren Sie alle vier Seiten, den Laderaum und den Tacho — auch wenn nichts auffällt. Und entscheidend ist der Vergleich: Ein Rückgabeprotokoll beweist nur etwas, wenn das Protokoll der Ausgabe danebenliegt.",
  },
  problems: {
    title: "Woran Papierprotokolle scheitern",
    items: [
      {
        title: "Der Schaden ist da, das Protokoll nicht",
        text: "Der Zettel von der Ausgabe liegt im Handschuhfach, im Büro oder gar nicht mehr vor. Ohne ihn lässt sich nicht sagen, ob der Kratzer neu ist — und ein Kratzer, den niemand dokumentiert hat, bleibt am Betrieb hängen, samt Selbstbeteiligung.",
      },
      {
        title: "Ein Kreuz auf der Skizze beweist wenig",
        text: "„Delle hinten rechts“ ohne Foto und ohne Datum hält keinem Streit stand. Was fehlt, ist das Bild vom Tag der Übergabe.",
      },
      {
        title: "Fünf Uhr morgens ist kein Zeitpunkt für Formulare",
        text: "Wenn die Tour wartet, wird das Protokoll übersprungen oder blind unterschrieben. Dauert es länger als ein paar Minuten, macht es niemand jeden Tag.",
      },
    ],
  },
  solutions: {
    title: "So läuft die Übergabe in KEPwise",
    items: [
      {
        title: "Ausgeben, zurücknehmen, tauschen — jedes Mal mit Protokoll",
        text: "Jede Fahrzeugübergabe wird zum unterschriebenen Übergabeprotokoll: Kilometerstand, Schäden, Fotos, Unterschriften. Der Ablauf führt Schritt für Schritt am Handy durch die Übergabe.",
        shot: "handover.png",
        shotAlt: "Fahrzeugübergabe in KEPwise: Rückgabe Schritt für Schritt am Handy",
      },
      {
        title: "Bei der Rückgabe liegt die Ausgabe daneben",
        text: "Bei der Rückgabe liegt das Protokoll der Ausgabe daneben — kein Streit aus dem Gedächtnis. Jeder Schaden steht mit Schema, Foto und Unterschrift im Protokoll.",
        shot: "handover-report.png",
        shotAlt: "Unterschriebenes Fahrzeugübergabeprotokoll aus KEPwise mit Schäden und Unterschriften",
      },
      {
        title: "Immer auf Deutsch, egal in welcher Sprache das Team arbeitet",
        text: "Wer die Übergabe durchführt, arbeitet in seiner Sprache — Rumänisch, Türkisch, Polnisch. Das Protokoll entsteht trotzdem immer auf Deutsch. So kann es jeder lesen, der es später braucht.",
      },
      {
        title: "Abgeschickt heißt unveränderbar",
        text: "Ein abgeschicktes Protokoll lässt sich nicht mehr ändern und nicht mehr löschen. Es ist 10 Jahre digital gesichert und bei jeder Prüfung griffbereit.",
      },
    ],
    limit:
      "Was KEPwise nicht ersetzt: den Gang ums Fahrzeug. Fotos und Kilometerstand nimmt der Mensch auf, der übergibt. Tankfüllung, Zubehör und Schlüssel haben im KEPwise-Protokoll kein eigenes Feld — dafür gibt es das Notizfeld.",
  },
  faq: [
    {
      q: "Ist ein Fahrzeugübergabeprotokoll Pflicht?",
      a: "Eine eigene gesetzliche Pflicht dazu gibt es nicht. Verlangen können es aber Leasingvertrag, Versicherer oder Auftraggeber — und ohne Protokoll lässt sich im Streitfall nicht belegen, wann ein Schaden entstanden ist. Diese Seite ist keine Rechtsberatung.",
    },
    {
      q: "Wer unterschreibt das Protokoll?",
      a: "In der Regel beide Seiten: der Fahrer und die Person, die das Fahrzeug übergibt oder zurücknimmt. In KEPwise wird direkt am Handy unterschrieben.",
    },
    {
      q: "Was passiert, wenn im Team nicht alle Deutsch sprechen?",
      a: "KEPwise läuft in sechs Sprachen; wer die Übergabe durchführt, arbeitet in seiner. Das Protokoll entsteht immer auf Deutsch.",
    },
    {
      q: "Kann ein Protokoll nachträglich geändert werden?",
      a: "Nein. Abgeschickt ist es unveränderbar und 10 Jahre digital gesichert.",
    },
    {
      q: "Was ist bei einem Fahrzeugwechsel mitten in der Woche?",
      a: "Dann entstehen eigene Protokolle: für die Rückgabe des bisherigen und für die Übergabe des neuen Fahrzeugs.",
    },
    {
      q: "Wie lange sollte man Übergabeprotokolle aufbewahren?",
      a: "Das hängt von Vertrag und Versicherung ab — mindestens so lange, wie Ansprüche aus einem Schaden geltend gemacht werden können. KEPwise sichert abgeschickte Protokolle 10 Jahre.",
    },
  ],
  cta: {
    title: "Schluss mit „das war ich nicht“",
    text: "Schreiben Sie uns, wie viele Fahrzeuge Sie täglich ausgeben — wir zeigen Ihnen die Übergabe an einem echten Beispiel.",
  },
  waPrefill: "Hallo, ich habe ___ Fahrzeuge und möchte das digitale Übergabeprotokoll sehen.",
};
