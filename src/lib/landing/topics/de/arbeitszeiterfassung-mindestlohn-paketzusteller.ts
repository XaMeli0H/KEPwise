// Тема 7: запись рабочего времени и минимальная зарплата у курьеров.
//
// ГЛАВНОЕ ПРАВИЛО СТРАНИЦЫ (решение владельца №12 от 25.11): KEPwise НЕ ведёт запись
// времени по § 17 MiLoG — начала и концов смен в программе нет, запись остаётся на
// листе (`app-guide.ts`, «РАБОЧЕЕ ВРЕМЯ» → «ОТКУДА ЧАСЫ»: «не обещай»). Программа
// считает часы по дням и проверяет минимальную зарплату за месяц. Об этом страница
// говорит во вступлении, в границе решения и в первом вопросе; сторож
// `topics.test.ts` не даст эти фразы убрать.
//
// Закон сверен 25.11.2026 построчно с текстом § 17 и § 21 MiLoG, § 2a SchwarzArbG,
// § 1 MiLoAufzV и MiLoV5. НЕ ВКЛЮЧЕНО, потому что источник не открывали:
// ответственность заказчика (§ 13 MiLoG лишь отсылает к § 14 AEntG), проверки
// таможни (Zoll) и общая обязанность учёта по ArbZG.
//
// Цвета точки и состав расчёта — по справочнику ассистента: зелёная — минималка
// соблюдена и замечаний нет; красная — не соблюдена или есть нарушение; жёлтая —
// не хватает данных или есть предупреждение. Отпуск засчитывается одобренный,
// больничный — внесённый в KEPwise.

import type { TopicPage } from "../types";

export const arbeitszeiterfassungMindestlohnDe: TopicPage = {
  slug: "arbeitszeiterfassung-mindestlohn-paketzusteller",
  locale: "de",
  navLabel: "Arbeitszeit und Mindestlohn bei Paketzustellern",
  metaTitle: "Arbeitszeiterfassung und Mindestlohn bei Paketzustellern",
  metaDescription:
    "Was Arbeitgeber von Paketzustellern aufzeichnen müssen, wie hoch der Mindestlohn ist, welche Bußgelder drohen — und was KEPwise dabei rechnet und was nicht.",
  h1: "Arbeitszeiterfassung und Mindestlohn bei Paketzustellern: Was Pflicht ist — und was KEPwise dabei rechnet",
  updated: "2026-11-25",
  intro: [
    "Wer Paketzusteller beschäftigt, muss ihre Arbeitszeit aufzeichnen und für jede Stunde mindestens den gesetzlichen Mindestlohn zahlen. Im Alltag scheitert es nicht am Willen, sondern am Monatsende: Reicht das gezahlte Brutto für die Stunden, die wirklich gearbeitet wurden?",
    "Vorab, damit kein Missverständnis entsteht: KEPwise ist keine Zeiterfassung. Die Aufzeichnung nach § 17 MiLoG — Beginn, Ende und Dauer der Arbeitszeit — führen Sie weiter auf Ihrem Stundenzettel. KEPwise rechnet aus den Stunden pro Tag, ob der Mindestlohn im Monat erreicht ist.",
  ],
  law: {
    title: "Was das Gesetz verlangt",
    points: [
      "Arbeitgeber im Speditions-, Transport- und damit verbundenen Logistikgewerbe müssen Beginn, Ende und Dauer der täglichen Arbeitszeit aufzeichnen — spätestens bis zum Ablauf des siebten Kalendertages nach der Arbeitsleistung (§ 17 Abs. 1 MiLoG in Verbindung mit § 2a Abs. 1 Nr. 4 SchwarzArbG).",
      "Die Aufzeichnungen sind mindestens zwei Jahre aufzubewahren (§ 17 Abs. 1 MiLoG).",
      "Bei ausschließlich mobilen Tätigkeiten — die Verordnung nennt ausdrücklich die Zustellung von Paketen — genügt es, nur die Dauer der täglichen Arbeitszeit aufzuzeichnen, wenn die Beschäftigten keinen Vorgaben zu Beginn und Ende unterliegen und sich ihre Arbeitszeit eigenverantwortlich einteilen (§ 1 MiLoAufzV). Alle Voraussetzungen müssen zusammen vorliegen; ob das auf Ihre Fahrer zutrifft, hängt davon ab, ob Sie Beginn und Ende vorgeben.",
      "Der gesetzliche Mindestlohn beträgt 13,90 € brutto je Zeitstunde seit dem 01.01.2026 und 14,60 € ab dem 01.01.2027 (Fünfte Mindestlohnanpassungsverordnung).",
      "Wer die Arbeitszeit nicht aufzeichnet oder die Aufzeichnungen nicht aufbewahrt, riskiert ein Bußgeld bis zu 50.000 €; wer den Mindestlohn nicht oder nicht rechtzeitig zahlt, ein Bußgeld bis zu 500.000 € (§ 21 MiLoG).",
    ],
    note: "Diese Seite ist keine Rechtsberatung. Verbindlich sind der Gesetzestext und die Auskunft der zuständigen Behörden.",
    sources: ["milog-17", "schwarzarbg-2a", "miloaufzv-1", "milov5", "milog-21"],
  },
  problems: {
    title: "Woran es am Monatsende hakt",
    items: [
      {
        title: "Der Stundenzettel ist da, die Rechnung nicht",
        text: "Die Zettel liegen im Ordner, aber niemand rechnet nach, ob Brutto geteilt durch Stunden über dem Mindestlohn liegt. Ein Beispiel: 2.400 € brutto bei 180 Stunden ergeben 13,33 € je Stunde — weniger als 13,90 €. Auffallen würde es erst bei einer Prüfung.",
      },
      {
        title: "Fester Lohn, schwankende Stunden",
        text: "Vor Weihnachten fährt derselbe Fahrer deutlich länger als im Februar. Das Gehalt bleibt gleich — und kann in starken Monaten unter den Mindestlohn rutschen, ohne dass es jemand bemerkt.",
      },
      {
        title: "Urlaub und Krankheit gehören in die Monatsrechnung",
        text: "Wer bezahlten Urlaub und Krankheitstage in einer Tabelle von Hand nachträgt, verrechnet sich leicht — und merkt es nicht.",
      },
    ],
  },
  solutions: {
    title: "Was KEPwise dabei rechnet",
    items: [
      {
        title: "Stunden pro Tag, Mindestlohn pro Monat",
        text: "Im Bereich Arbeitszeit tragen Sie die Stunden je Tag ein — vom Stundenzettel oder aus Ihrer eigenen Erfassung. KEPwise rechnet für jeden Mitarbeiter den Monat: Stunden, Brutto, Minimum und Status.",
        shot: "worktime.png",
        shotAlt: "Arbeitszeit in KEPwise: Stunden eines Mitarbeiters im Monat mit Mindestlohn-Prüfung",
      },
      {
        title: "Rot heißt: Mindestlohn nicht erreicht",
        text: "Ein Punkt je Mitarbeiter zeigt das Ergebnis. Grün: Der Mindestlohn ist eingehalten, es gibt keine Hinweise. Rot: Er ist nicht erreicht, oder es liegt ein Verstoß vor. Gelb: Es fehlen Angaben, etwa das Brutto oder der Stundensatz, oder ein Hinweis ist offen — dann gibt es noch kein Ergebnis.",
      },
      {
        title: "Urlaub und Krankheit rechnen mit",
        text: "Genehmigter Urlaub und Krankmeldungen, die in KEPwise schon eingetragen sind, zählen in der Monatsrechnung mit. Niemand trägt sie ein zweites Mal ein.",
      },
      {
        title: "Der Monat als Datei",
        text: "Den Monat laden Sie als Excel-Datei herunter. Wer Stunden und Löhne sehen darf, legen Sie eigens fest: Das Recht dafür wird getrennt vergeben.",
      },
    ],
    limit:
      "Was KEPwise nicht tut: Beginn und Ende der Schicht zeichnet es nicht auf, und Stundenzettel liest es nicht vom Foto. Die Aufzeichnung nach § 17 MiLoG führen und verwahren Sie wie bisher — KEPwise ersetzt sie nicht.",
  },
  faq: [
    {
      q: "Ersetzt KEPwise die Arbeitszeiterfassung?",
      a: "Nein. Beginn, Ende und Dauer der Arbeitszeit zeichnen Sie weiter auf Ihrem Stundenzettel auf und bewahren ihn auf. KEPwise rechnet aus den Stunden pro Tag, ob der Mindestlohn im Monat erreicht ist.",
    },
    {
      q: "Wie hoch ist der Mindestlohn?",
      a: "13,90 € brutto je Zeitstunde seit dem 01.01.2026 und 14,60 € ab dem 01.01.2027 (Fünfte Mindestlohnanpassungsverordnung).",
    },
    {
      q: "Wie schnell muss die Arbeitszeit aufgezeichnet sein?",
      a: "Spätestens bis zum Ablauf des siebten Kalendertages nach der Arbeitsleistung (§ 17 Abs. 1 MiLoG).",
    },
    {
      q: "Wie lange muss ich die Aufzeichnungen aufbewahren?",
      a: "Mindestens zwei Jahre (§ 17 Abs. 1 MiLoG).",
    },
    {
      q: "Reicht es bei Zustellern, nur die Dauer aufzuschreiben?",
      a: "Nur wenn alle Voraussetzungen des § 1 MiLoAufzV zusammen vorliegen: ausschließlich mobile Tätigkeit, keine Vorgaben zu Beginn und Ende und eigenverantwortliche Einteilung der Arbeitszeit. Auch dann ersetzt KEPwise die Aufzeichnung nicht.",
    },
    {
      q: "Was sehe ich in KEPwise am Monatsende?",
      a: "Für jeden Mitarbeiter Stunden, Brutto, Minimum und einen Status: Grün, wenn der Mindestlohn eingehalten ist und keine Hinweise offen sind, Rot, wenn er nicht erreicht ist, Gelb, wenn Angaben fehlen.",
    },
  ],
  cta: {
    title: "Vor der Prüfung wissen, wo Sie stehen",
    text: "Schreiben Sie uns, wie viele Fahrer Sie haben — wir zeigen Ihnen die Monatsrechnung an einem Beispiel.",
  },
  waPrefill: "Hallo, ich habe ___ Fahrer und eine Frage zur Mindestlohn-Prüfung in KEPwise.",
};
