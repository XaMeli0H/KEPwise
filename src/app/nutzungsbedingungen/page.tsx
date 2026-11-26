// Nutzungsbedingungen (пользовательское соглашение). Публичная страница.
// Обновлено 2026-10-19: плашка «Entwurf» и плейсхолдеры убраны, указан реальный оператор
// (частное лицо). Текст приведён к тому, что есть на самом деле: веб-приложение + iPhone-
// оболочка, бесплатная пилотная фаза без счетов, право завершить пилот или ввести платные
// тарифы с уведомлением. Формулировки платного договора («Vertragszweck», «vertragstypisch»)
// и пункт о Gerichtsstand убраны — для не-коммерсанта § 38 ZPO его не допускает.
//
// 2026-11-24 (решение владельца №5): раздел 3 переписан под платный договор — те же
// условия, что обещает главная (`src/lib/landing/copy.ts`, блок `price`): договор с первого
// дня, первые 30 дней выход бесплатный, после них срок год (решение №22 от 25.11), цена пилотного клиента
// на 12 месяцев, от 5 машин. Расчёт по числу машин описан так, как его считает экран
// «Abo und Rechnung» (наибольшее число машин за месяц, не меньше пяти). Первые 30 дней
// названы «Testphase», и её дни в счёт не идут — так считает само приложение
// (`TRIAL_DAYS` в `src/lib/billing/access.ts`, строка `subTrialFreeHint`).
// Решения владельца 25.11.2026: после Testphase сразу год (№22); год продлевается ещё на
// год, если не расторгнут за месяц до конца (№23, №28); гарантия цены пилотного клиента —
// только на цену за машину, изменение цен — с уведомлением за три месяца (№24).
// Формулировки агента, которых нет на главной: расторжение «in Textform, z. B. per
// E-Mail» и «дни Testphase в счёт не идут» (так считает приложение).
// 2026-11-26 (решение владельца №37): переходная фраза для фирм, которые пользовались
// KEPwise бесплатно до 26.11.2026, — плата и срок для них начинаются только с отдельной
// договорённости. До выпуска раздел 3 обещал им именно это («kostenpflichtige Nutzung nur
// durch gesonderte Vereinbarung»), и программа держит фирму без подписки с полным доступом
// (`grandfatheredContext` в `src/lib/billing/access.ts`). Строка «Stand» под заголовком —
// дата редакции условий.
// 2026-11-26 (решение владельца №44): раздел 2 называет все приложения — для iPhone, iPad и
// Mac из App Store и программу для Windows; раньше стояло только «iPhone-App».

import type { Metadata } from "next";
import { publicPageMetadata } from "@/lib/landing/metadata";

export const metadata: Metadata = publicPageMetadata({
  title: "Nutzungsbedingungen — KEPwise",
  description:
    "Nutzungsbedingungen der KEPwise-Plattform: Leistungsumfang, Vertrag und Entgelt, Pflichten der Nutzer, Verfügbarkeit und Haftung.",
  path: "/nutzungsbedingungen",
});

const SECTIONS: { h: string; body: React.ReactNode }[] = [
  {
    h: "1. Geltungsbereich und Anbieter",
    body: (
      <p>
        Diese Nutzungsbedingungen regeln die Nutzung der Software „KEPwise“ (Verwaltung von
        Fahrzeugen, Personal und Abläufen für KEP-Subunternehmer) durch das Kundenunternehmen
        und dessen Beschäftigte. Anbieter ist Ruslan Babenko, Am Kirschgarten 3, 15732
        Schulzendorf, Deutschland, E-Mail admin@kepwise.de („Anbieter“). KEPwise richtet sich
        ausschließlich an Unternehmen und deren Beschäftigte, nicht an Verbraucher. Abweichende
        Bedingungen des Kunden gelten nur bei ausdrücklicher Zustimmung des Anbieters in
        Textform.
      </p>
    ),
  },
  {
    h: "2. Leistungsumfang",
    body: (
      <>
        <p className="mb-1.5">
          KEPwise wird als Web-Anwendung unter kepwise.de bereitgestellt sowie als App für
          iPhone, iPad und Mac im Apple App Store und als Windows-Programm; diese zeigen dieselbe
          Anwendung in einer nativen Hülle an. Für den Bezug der App über den App Store gelten
          zusätzlich die Nutzungsbedingungen von Apple. Funktionen sind u. a. Fahrzeug- und Personalverwaltung, Tanken,
          Schadensdokumentation, Urlaubs- und Tourenplanung, Beanstandungen, Firmenchat,
          Anbindung der Telematik KEPgeo sowie optionale KI-Funktionen (z. B. Assistent,
          Fotoanalyse von Schäden, Datenimport, Dokumentenerkennung).
        </p>
        <p className="mb-1.5">
          Ergebnisse der KI-Funktionen sind Vorschläge und werden stets von einem Menschen
          geprüft und bestätigt. Das Kundenunternehmen kann die KI-Funktionen für das gesamte
          Unternehmen abschalten (Einstellungen → Anbindungen) und einzelnen Beschäftigten den Zugriff
          entziehen.
        </p>
        <p>
          Der Anbieter bemüht sich um hohe Verfügbarkeit, schuldet jedoch keine bestimmte
          Verfügbarkeitsquote. Wartungsfenster werden nach Möglichkeit angekündigt.
        </p>
      </>
    ),
  },
  {
    h: "3. Vertrag, Entgelt, Laufzeit und Beendigung",
    body: (
      <>
        <p className="mb-1.5">
          Die Nutzung von KEPwise ist entgeltlich. Der Vertrag läuft ab dem Tag der Freischaltung
          des Kundenunternehmens. Die ersten 30 Tage nach der Freischaltung sind eine Testphase:
          In dieser Zeit kann das Kundenunternehmen den Vertrag jederzeit kostenfrei beenden, und
          die Tage der Testphase werden nicht berechnet. Der Anbieter kann die Testphase
          verlängern; ihr Ende wird in der Anwendung angezeigt. Nach Ablauf der Testphase läuft
          der Vertrag ein Jahr. Er verlängert sich jeweils um ein weiteres Jahr, wenn er nicht
          spätestens einen Monat vor Ablauf gekündigt wird.
        </p>
        <p className="mb-1.5">
          Für Kundenunternehmen, die KEPwise bereits vor dem 26. November 2026 in der Pilotphase
          unentgeltlich genutzt haben, gelten Entgelt und Laufzeit nach diesem Abschnitt erst ab
          einer gesonderten Vereinbarung mit dem Anbieter; bis dahin bleibt die Nutzung für sie
          unentgeltlich.
        </p>
        <p className="mb-1.5">
          Das Entgelt wird monatlich nach der Größe des Fuhrparks berechnet. Maßgeblich ist die
          höchste Zahl der Fahrzeuge, die im Kalendermonat gleichzeitig im Fuhrpark des
          Kundenunternehmens (einschließlich aller Standorte) geführt wurden, mindestens jedoch
          fünf Fahrzeuge. Die Höhe des Entgelts teilt der Anbieter dem Kundenunternehmen vor
          Vertragsbeginn mit; die laufende Berechnung ist in der Anwendung unter „Abo und
          Rechnung“ einsehbar. Für Pilotkunden bleibt der Preis je Fahrzeug zwölf Monate
          unverändert.
        </p>
        <p className="mb-1.5">
          Der Anbieter kann die Software weiterentwickeln und ändern. Änderungen dieser
          Bedingungen sowie eine Einstellung des Dienstes werden den Kundenunternehmen mit
          angemessener Frist in der Anwendung oder per E-Mail angekündigt. Preisänderungen kündigt der
          Anbieter mindestens drei Monate vorher an; die Zusage für Pilotkunden bleibt davon
          unberührt.
        </p>
        <p>
          Die Beendigung erklärt das Kundenunternehmen gegenüber dem Anbieter in Textform, zum
          Beispiel per E-Mail. Endet der Vertrag, werden die Daten des Kundenunternehmens gemäß
          Löschkonzept gelöscht bzw. auf Wunsch zuvor exportiert; gesetzliche
          Aufbewahrungsfristen (z. B. HGB, AO) bleiben unberührt. Während der Vertragslaufzeit
          kann das Kundenunternehmen seine Daten jederzeit selbst als Excel-Datei exportieren.
        </p>
      </>
    ),
  },
  {
    h: "4. Konten und Sicherheit",
    body: (
      <ul className="list-disc space-y-1 pl-5">
        <li>
          Zugänge werden ausschließlich durch den Administrator des Kundenunternehmens
          eingerichtet; eine öffentliche Registrierung gibt es nicht.
        </li>
        <li>Zugangsdaten sind vertraulich zu behandeln; Konten sind personengebunden.</li>
        <li>Die Aktivierung der Zwei-Faktor-Authentisierung (2FA) wird empfohlen.</li>
        <li>
          Das Kundenunternehmen benennt mindestens einen Administrator für die Rechteverwaltung
          und ist für die von ihm vergebenen Berechtigungen verantwortlich.
        </li>
        <li>Missbrauchsverdacht ist dem Anbieter unverzüglich zu melden.</li>
      </ul>
    ),
  },
  {
    h: "5. Pflichten des Kundenunternehmens und der Nutzer",
    body: (
      <ul className="list-disc space-y-1 pl-5">
        <li>
          Keine rechtswidrigen Inhalte einstellen; nur Daten verarbeiten, zu deren Verarbeitung
          das Kundenunternehmen berechtigt ist.
        </li>
        <li>
          Das Kundenunternehmen ist Verantwortlicher für die von ihm und seinen Beschäftigten
          eingegebenen Daten; der Anbieter ist Auftragsverarbeiter nach dem{" "}
          <a href="/legal/avv" className="underline">
            Auftragsverarbeitungsvertrag (AVV)
          </a>
          . Das Kundenunternehmen informiert seine Beschäftigten über die Verarbeitung
          (Art. 13 DSGVO), insbesondere über die Telematik-Ortung, den Firmenchat, das
          Nutzungsprotokoll und die KI-Funktionen.
        </li>
        <li>
          Telematik (KEPgeo): Ob Fahrzeuge angebunden werden und ob Funktionen wie Zonen oder
          die ferngesteuerte Startsperre („Blockierungen“) genutzt werden, entscheidet allein
          das Kundenunternehmen; es ist für den rechtmäßigen Einsatz gegenüber seinen
          Beschäftigten und Dritten verantwortlich.
        </li>
        <li>Keine Umgehung technischer Schutzmaßnahmen, keine automatisierten Massenzugriffe.</li>
      </ul>
    ),
  },
  {
    h: "6. Datenschutz",
    body: (
      <p>
        Die Verarbeitung personenbezogener Daten richtet sich nach der{" "}
        <a href="/datenschutz" className="underline">
          Datenschutzerklärung
        </a>{" "}
        und dem{" "}
        <a href="/legal/avv" className="underline">
          Auftragsverarbeitungsvertrag (AVV)
        </a>
        . Es werden nur technisch notwendige Cookies eingesetzt.
      </p>
    ),
  },
  {
    h: "7. Haftung",
    body: (
      <p>
        Der Anbieter haftet unbeschränkt bei Vorsatz und grober Fahrlässigkeit sowie nach dem
        Produkthaftungsgesetz. Im Übrigen ist die Haftung auf den vorhersehbaren, typischerweise
        eintretenden Schaden begrenzt. Soweit der Dienst unentgeltlich bereitgestellt wird
        (Testphase nach Abschnitt 3), ist dies bei der Bemessung der Sorgfaltspflichten zu
        berücksichtigen.
        KI-Ausgaben sind Unterstützungsvorschläge; die fachliche Prüfung obliegt dem Nutzer.
        Für Entscheidungen des Kundenunternehmens über den Einsatz der Telematik, insbesondere
        der Startsperre, haftet der Anbieter nicht.
      </p>
    ),
  },
  {
    h: "8. Schlussbestimmungen",
    body: (
      <p>
        Es gilt deutsches Recht. Sollten einzelne Bestimmungen unwirksam sein, bleiben die
        übrigen Bestimmungen wirksam.
      </p>
    ),
  },
];

export default function NutzungsbedingungenPage() {
  return (
    <main className="mx-auto max-w-2xl px-4 py-10 text-sm leading-relaxed text-foreground">
      <h1 className="mb-2 text-2xl font-semibold">Nutzungsbedingungen</h1>
      <p className="mb-6 text-xs text-muted-foreground">Stand: 26. November 2026</p>
      {SECTIONS.map((s) => (
        <section key={s.h} className="mb-4">
          <h2 className="mb-1 text-base font-semibold">{s.h}</h2>
          <div>{s.body}</div>
        </section>
      ))}
    </main>
  );
}
