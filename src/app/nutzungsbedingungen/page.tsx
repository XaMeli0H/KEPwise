// Nutzungsbedingungen (пользовательское соглашение). Публичная страница.
// Обновлено 2026-10-19: плашка «Entwurf» и плейсхолдеры убраны, указан реальный оператор
// (частное лицо). Текст приведён к тому, что есть на самом деле: веб-приложение + iPhone-
// оболочка, бесплатная пилотная фаза без счетов, право завершить пилот или ввести платные
// тарифы с уведомлением. Формулировки платного договора («Vertragszweck», «vertragstypisch»)
// и пункт о Gerichtsstand убраны — для не-коммерсанта § 38 ZPO его не допускает.

export const metadata = {
  title: "Nutzungsbedingungen — KEPwise",
  description:
    "Nutzungsbedingungen der KEPwise-Plattform: Leistungsumfang, Pilotphase, Pflichten der Nutzer, Verfügbarkeit und Haftung.",
  alternates: { canonical: "/nutzungsbedingungen" },
};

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
          KEPwise wird als Web-Anwendung unter kepwise.de bereitgestellt sowie als iPhone-App
          im Apple App Store, die dieselbe Anwendung in einer nativen Hülle (WKWebView) anzeigt.
          Für den Bezug der App über den App Store gelten zusätzlich die Nutzungsbedingungen
          von Apple. Funktionen sind u. a. Fahrzeug- und Personalverwaltung, Tanken,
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
    h: "3. Pilotphase, Entgelt, Änderungen und Beendigung",
    body: (
      <>
        <p className="mb-1.5">
          KEPwise befindet sich derzeit in einer Pilotphase. Während dieser Phase ist die
          Nutzung für alle Kundenunternehmen unentgeltlich; Rechnungen werden nicht gestellt.
        </p>
        <p className="mb-1.5">
          Der Anbieter kann die Pilotphase beenden, die Software weiterentwickeln oder ändern,
          den Dienst einstellen oder kostenpflichtige Tarife einführen. Solche Änderungen
          werden den Kundenunternehmen mit angemessener Frist in der Anwendung oder per E-Mail
          angekündigt. Eine kostenpflichtige Nutzung kommt nur durch gesonderte Vereinbarung mit
          dem Kundenunternehmen zustande; ohne eine solche Vereinbarung endet die Nutzung mit
          dem Ende der Pilotphase.
        </p>
        <p>
          Das Kundenunternehmen kann die Nutzung jederzeit beenden. Bei Beendigung werden die
          Daten des Kunden gemäß Löschkonzept gelöscht bzw. auf Wunsch zuvor exportiert;
          gesetzliche Aufbewahrungsfristen (z. B. HGB, AO) bleiben unberührt.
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
        eintretenden Schaden begrenzt. Der Dienst wird während der Pilotphase unentgeltlich
        bereitgestellt; dies ist bei der Bemessung der Sorgfaltspflichten zu berücksichtigen.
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
      <h1 className="mb-6 text-2xl font-semibold">Nutzungsbedingungen</h1>
      {SECTIONS.map((s) => (
        <section key={s.h} className="mb-4">
          <h2 className="mb-1 text-base font-semibold">{s.h}</h2>
          <div>{s.body}</div>
        </section>
      ))}
    </main>
  );
}
