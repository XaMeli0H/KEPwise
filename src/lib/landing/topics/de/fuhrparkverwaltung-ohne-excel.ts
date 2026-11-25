// Тема 8: автопарк без Excel. Факты о программе — только из лендинга (`copy.ts`):
// блоки `excel`, `solutions`, `handover`, `onboarding`, `devices`, `security`.
// Закона здесь нет. Тон — не «Excel плох»: лендинг сам говорит «Ihr Excel darf
// bleiben», таблицу можно выгрузить и загрузить обратно.

import type { TopicPage } from "../types";

export const fuhrparkverwaltungOhneExcelDe: TopicPage = {
  slug: "fuhrparkverwaltung-ohne-excel",
  locale: "de",
  navLabel: "Fuhrparkverwaltung ohne Excel",
  metaTitle: "Fuhrparkverwaltung ohne Excel für Transportbetriebe — KEPwise",
  metaDescription:
    "Wann Excel für den Fuhrpark nicht mehr reicht und wie Fristen, Übergaben, Werkstatt und Tankkarten ohne Tabelle laufen — der Export nach Excel bleibt.",
  h1: "Fuhrparkverwaltung ohne Excel: Wenn die Tabelle den Betrieb nicht mehr trägt",
  updated: "2026-11-25",
  intro: [
    "Eine Excel-Liste reicht für eine Handvoll Fahrzeuge und einen Menschen, der alles im Kopf hat. Sie reicht nicht mehr, wenn die HU fällig wird, während dieser Mensch im Urlaub ist: Eine Tabelle erinnert nicht, sie lässt sich nicht unterschreiben, und sie liegt auf einem einzigen Rechner.",
    "Diese Seite zeigt, woran man merkt, dass die Tabelle an ihre Grenzen stößt, und wie ein Fuhrpark ohne sie läuft. Ihr Excel dürfen Sie dabei behalten: In KEPwise lässt sich alles jederzeit nach Excel exportieren, dort ändern und zurückladen.",
  ],
  checklist: {
    title: "Woran Sie merken, dass Excel nicht mehr reicht",
    items: [
      "Ein Termin — HU, Service, UVV-Prüfung — wurde verpasst, obwohl er in der Liste stand",
      "Es gibt mehrere Fassungen der Datei, und niemand weiß, welche stimmt",
      "Wer welches Fahrzeug hatte, lässt sich im Streitfall nur aus dem Gedächtnis sagen",
      "Schäden stehen als Bemerkung in einer Zelle — ohne Foto, ohne Datum, ohne Unterschrift",
      "Fällt die Person aus, die die Liste pflegt, weiß niemand, welcher Wagen frei ist",
      "Die Fahrer sehen die Liste nie — sie rufen an",
    ],
    note: "Trifft davon nichts zu, ist eine gut gepflegte Tabelle in Ordnung. Ab zwei Punkten kostet sie mehr Zeit, als sie spart.",
  },
  problems: {
    title: "Was eine Tabelle nicht kann",
    items: [
      {
        title: "Sie erinnert nicht",
        text: "Eine Frist in Zeile 47 meldet sich nicht von selbst. Der Brief zur HU liegt im Stapel, der Wagen steht einen Tag — und das Depot merkt es sich.",
      },
      {
        title: "Sie beweist nichts",
        text: "Ein Kratzer, den bei der Übergabe niemand dokumentiert hat, ist bei der Rückgabe Ihrer — samt Selbstbeteiligung. Eine Zelle mit „Kratzer hinten links“ unterschreibt niemand.",
      },
      {
        title: "Sie gehört einer Person",
        text: "Die Datei liegt auf einem Rechner, und der Plan lebt in einem Kopf. Geht der Disponent, geht die Tabelle im Zweifel mit.",
      },
    ],
  },
  solutions: {
    title: "So läuft der Fuhrpark in KEPwise",
    items: [
      {
        title: "Termine melden sich Wochen vorher",
        text: "HU und Service melden sich Wochen vorher — nicht, wenn der Brief schon im Stapel liegt. UVV-Prüfung und Gewährleistung melden sich von selbst. Ein Blick auf die Liste sagt, welcher Wagen heute fahren darf.",
        shot: "fleet-dashboard.png",
        shotAlt: "Fuhrpark-Übersicht in KEPwise mit Zustand und Fristen je Fahrzeug",
      },
      {
        title: "Jede Übergabe wird zum unterschriebenen Protokoll",
        text: "Ausgeben, zurücknehmen, tauschen: Jedes Mal entsteht ein Übergabeprotokoll mit Kilometerstand, Schäden, Fotos und Unterschriften. Abgeschickt ist es unveränderbar und 10 Jahre digital gesichert.",
        shot: "handover.png",
        shotAlt: "Fahrzeugübergabe in KEPwise Schritt für Schritt am Handy",
      },
      {
        title: "Werkstatt und Tankkarten im Blick",
        text: "Jedes Teil gehört zu einem Fahrzeug: Sie sehen, welcher Wagen Geld frisst. Wer mehr tankt als vereinbart, fällt im laufenden Monat auf — nicht erst auf der Rechnung. Die Tankkarte gehört zum Fahrer, auch wenn er morgen einen anderen Wagen fährt.",
        shot: "vehicle-card.png",
        shotAlt: "Fahrzeugkarte in KEPwise mit Fahrer, Service und Dokumenten",
      },
      {
        title: "Alle sehen denselben Stand",
        text: "Was der Fahrer an der Rampe einträgt, sieht das Büro — am Handy im Depot, am PC im Büro. Wer was sieht, legen Sie pro Modul und Mitarbeiter fest; der Zugang ist mit einem Klick entzogen.",
      },
    ],
    limit:
      "Der Umstieg beginnt mit einer Datei: Sie füllen unsere Excel-Vorlagen für Mitarbeiter, Fuhrpark und Tankkarten aus und laden sie hoch. Einen Upload unserer Vorlage nehmen Sie 30 Tage lang komplett zurück.",
  },
  faq: [
    {
      q: "Muss ich meine Excel-Listen wegwerfen?",
      a: "Nein. Alles lässt sich jederzeit nach Excel exportieren, dort ändern und zurückladen. KEPwise ergänzt, was eine Tabelle nicht kann: Es erinnert an Fristen und lässt sich unterschreiben.",
    },
    {
      q: "Wie kommen meine Fahrzeuge ins System?",
      a: "Über unsere Excel-Vorlage für den Fuhrpark: ausfüllen und hochladen. Eine eigene Datei, ein PDF oder ein Foto liest die KI. Tippfehler fallen vor dem Speichern auf — die FIN wird geprüft.",
    },
    {
      q: "Ab wie vielen Fahrzeugen lohnt sich das?",
      a: "KEPwise richtet sich an Betriebe ab 5 Fahrzeugen. Entscheidend ist weniger die Zahl als die Frage, ob Fristen, Übergaben und Schäden an einer Person hängen.",
    },
    {
      q: "Müssen meine Fahrer etwas installieren?",
      a: "Nein. Auf iPhone, iPad und Mac mit Apple-Chip gibt es die App aus dem App Store, für Windows ein eigenes Programm; jedes andere Gerät nutzt KEPwise im Browser, ohne Installation.",
    },
    {
      q: "Was passiert mit den Daten, wenn ich kündige?",
      a: "Sie nehmen Ihre Daten mit: Alles ist jederzeit als Excel exportierbar.",
    },
  ],
  cta: {
    title: "Ihre Liste, unsere Erinnerungen",
    text: "Schreiben Sie uns, wie viele Fahrzeuge Sie haben — wir zeigen Ihnen KEPwise anhand Ihrer eigenen Fragen.",
  },
  waPrefill: "Hallo, ich habe ___ Fahrzeuge und möchte meinen Fuhrpark ohne Excel verwalten.",
};
