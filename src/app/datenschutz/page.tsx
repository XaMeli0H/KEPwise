// Datenschutzerklärung — развёрнутый ЧЕРНОВИК по ст. 13/14 DSGVO. Не юридическая консультация;
// финализирует юрист/DSB, плейсхолдеры <…> заполнить. Публичная (вне группы (app)).
import { AppIcon } from "@/components/ui/app-icon";

export const metadata = {
  title: "Datenschutzerklärung — KEPwise",
  description:
    "Datenschutzerklärung der KEPwise-Plattform: welche Daten wir verarbeiten, Rechtsgrundlagen, Speicherfristen und Ihre Rechte nach DSGVO.",
  alternates: { canonical: "/datenschutz" },
};

const SECTIONS: { h: string; body: React.ReactNode; id?: string }[] = [
  {
    h: "1. Verantwortlicher und Rollen",
    body: (
      <>
        <p className="mb-1.5">
          Verantwortlicher i. S. d. DSGVO für diese Website/Anwendung und die Konto-/Anmeldedaten:
          &lt;Firma / Betreiber von KEPwise&gt;, &lt;Anschrift&gt;, &lt;E-Mail&gt;,
          &lt;Telefon&gt;.
        </p>
        <p>
          Für die vom Kundenunternehmen in KEPwise eingegebenen Stamm-, Fahrzeug- und Personaldaten
          ist das jeweilige <b>Kundenunternehmen Verantwortlicher</b>; KEPwise ist insoweit
          <b> Auftragsverarbeiter</b> (Art. 28 DSGVO) und verarbeitet diese Daten nur auf dessen
          Weisung. Betroffene wenden sich mit Anfragen zu diesen Daten an ihren Arbeitgeber.
        </p>
      </>
    ),
  },
  {
    h: "2. Datenschutzbeauftragter",
    body: <p>&lt;Name und Kontaktdaten des Datenschutzbeauftragten, sofern bestellt.&gt;</p>,
  },
  {
    h: "3. Verarbeitete Daten, Zwecke und Rechtsgrundlagen",
    body: (
      <ul className="list-disc space-y-1 pl-5">
        <li>Konto-/Anmeldedaten (E-Mail, Name): Bereitstellung des Zugangs und Betrieb — Art. 6 Abs. 1 lit. b/f.</li>
        <li>Mitarbeiter-/Fahrer-, Fahrzeug-, Wartungs-, Beanstandungs-, Tankdaten: Betrieb der Flottenverwaltung im Auftrag des Kunden — Art. 6 Abs. 1 lit. b/f, im Beschäftigungskontext § 26 BDSG.</li>
        <li>Fahrzeugstandorte aus der Telematik (KEPgeo: aktuelle Position, Fahrtrichtung, Geschwindigkeit, Zündung, Zeitpunkt der Messung — je Fahrzeug nur der letzte Stand, kein Bewegungsprofil; über die Fahrzeugzuordnung mit dem Namen des Fahrers verknüpft): Disposition und Fuhrparksteuerung im Auftrag des Kunden — Art. 6 Abs. 1 lit. b/f, im Beschäftigungskontext § 26 BDSG. Sichtbar nur für Beschäftigte mit der Berechtigung «KEPgeo»; der Kunde informiert seine Fahrer über die Ortung.</li>
        <li>Eigene Position auf der KEPgeo-Karte (optional, nur nach Ihrer Zustimmung im Gerät oder Browser): Sie wird ausschließlich auf Ihrem Gerät verwendet, um die Karte auf Ihren Standort zu zentrieren und Ihren Punkt anzuzeigen; sie wird nicht an den Server übertragen und dort nicht gespeichert (auf dem Gerät bleibt nur der zuletzt angezeigte Kartenausschnitt, bis zu 24 Stunden) — Art. 6 Abs. 1 lit. a.</li>
        <li>Schadensdokumentation (Schadensmarkierungen, Fotos, Verursacher-Zuordnung, handschriftliche Unterschriften von Fahrer, Prüfer und ggf. Zeugen): Beweissicherung und Geltendmachung bzw. Abwehr von Ansprüchen — Art. 6 Abs. 1 lit. b/f, im Beschäftigungskontext § 26 BDSG. Abgeschlossene Protokolle sind unveränderlich gespeichert.</li>
        <li>Unfall- und Bußgelddaten (Unfallort, Hergang, Schuldfrage, Versicherung, Beträge, Unterschriften; Bußgeldbescheid, Anhörungsbogen): Schadensregulierung gegenüber der Versicherung und Bearbeitung von Ordnungswidrigkeiten — Art. 6 Abs. 1 lit. b/f, im Beschäftigungskontext § 26 BDSG. Hierzu gehören auch <b>Daten Dritter</b>, die nicht beim Verantwortlichen beschäftigt sind: Unfallgegner (Name, Anschrift, Versicherer, Versicherungsscheinnummer, Kennzeichen) und Zeugen (Name, Kontakt). Rechtsgrundlage hierfür ist das berechtigte Interesse an der Schadensregulierung — Art. 6 Abs. 1 lit. f. Diese Daten sind ausschließlich für Beschäftigte des Kunden mit der Berechtigung «Unfälle &amp; Bußgelder» sichtbar und werden nicht in das für alle Mitglieder lesbare Aktivitätsprotokoll geschrieben.</li>
        <li>KI-gestützte Fotoanalyse (optional): Schadensfotos können zur automatischen Vorerkennung von Schäden an den KI-Dienst Anthropic (Claude API) übermittelt werden. Die KI schlägt Markierungen nur vor; die Übernahme erfolgt stets durch den Nutzer. Übermittelt wird ausschließlich das Foto ohne Namens-/Personenzuordnung; keine Verwendung zum KI-Training, Aufbewahrung beim Anbieter max. 30 Tage — Art. 6 Abs. 1 lit. b/f.</li>
        <li>Maschinelle Übersetzung von Freitext-Notizen der Schadensdokumentation (DeepL, EU): mehrsprachige Anzeige — Art. 6 Abs. 1 lit. b/f.</li>
        <li>Gesundheitsbezogene Daten (Krankmeldungen, besondere Kategorie): nur im erforderlichen Umfang — Art. 9 Abs. 2 lit. b i. V. m. § 26 Abs. 3 BDSG.</li>
        <li>Firmenchat (Nachrichten, Fotos und Dateien der Beschäftigten, Reaktionen, Lesestatus; Anwesenheit «online» nur, solange die Anwendung geöffnet ist): interne Kommunikation im Auftrag des Kunden — Art. 6 Abs. 1 lit. b/f, im Beschäftigungskontext § 26 BDSG. Nachrichten werden nach 12 Monaten automatisch gelöscht; gelöschte oder bearbeitete Nachrichten werden nicht in früheren Fassungen aufbewahrt. Der Support von KEPwise kann im Rahmen der Unterstützung des Kunden (aktive Support-Sitzung) auf die Inhalte des Firmenchats zugreifen und dort schreiben; jeder solche Zugriff wird protokolliert und ist für den Kunden einsehbar, Nachrichten des Supports sind als «KEPwise-Support» gekennzeichnet.</li>
        <li>Push-Benachrichtigungen des Firmenchats (optional, je Gerät vom Nutzer eingeschaltet): gespeichert werden die Zustelladresse des Push-Dienstes des Browsers bzw. Betriebssystems (Google FCM, Apple, Mozilla, Microsoft), Gerätebezeichnung und Zeitpunkte; der Inhalt (Name und die ersten 40 Zeichen der Nachricht) wird verschlüsselt übermittelt (Web Push, RFC 8291), der Push-Dienst sieht nur Adresse und Zeitpunkt. Abmeldung jederzeit in den Einstellungen; bei Ende des Zugangs wird die Anmeldung sofort gelöscht — Art. 6 Abs. 1 lit. b/f.</li>
        <li>Protokolldaten (Zugriffs-/Sicherheitsprotokolle): Sicherheit und Nachweisbarkeit — Art. 6 Abs. 1 lit. f, Art. 5 Abs. 2.</li>
        <li>Nutzungsprotokoll (Anwesenheit in der Anwendung, aufgerufene Bereiche, betätigte Schaltflächen, ausgeführte Aktionen — jeweils nur Bezeichnung und Pfad, ohne Inhalte, Feldwerte oder Gesundheitsdaten): Support, Fehlersuche und Weiterentwicklung des Produkts — Art. 6 Abs. 1 lit. f, im Beschäftigungskontext § 26 BDSG. Das Protokoll wird unabhängig vom Support-Zugriff geführt und ist ausschließlich dem Anbieter zugänglich; der Kunde informiert seine Beschäftigten (Anlage zum AVV).</li>
        <li>Ladezeit-Messung (Vercel Speed Insights): technische Messwerte zur Ladegeschwindigkeit der Seiten (z.&nbsp;B. Zeit bis zur Anzeige, aufgerufener Pfad, Gerätetyp, Land) ohne Cookies, ohne Kennung der Person und ohne Inhalte — Art. 6 Abs. 1 lit. f (stabile und schnelle Anwendung).</li>
      </ul>
    ),
  },
  {
    h: "4. Empfänger / Auftragsverarbeiter",
    body: (
      <>
        <p className="mb-1.5">
          Eingesetzte Auftragsverarbeiter (mit AVV/DPA): <b>Supabase</b> (Datenbank, Authentifizierung,
          Datei-Speicher; EU/Frankfurt), <b>Vercel</b> (Hosting der Anwendung und Ladezeit-Messung; EU/Frankfurt),
          <b> DeepL SE</b> (maschinelle Übersetzung von Notizen; EU/Köln) sowie <b>Anthropic</b>
          (optionale KI-Analyse von Schadensfotos; USA — siehe Abschnitt 5).
        </p>
        <p>Eine Weitergabe an Dritte zu eigenen Zwecken erfolgt nicht.</p>
      </>
    ),
  },
  {
    h: "5. Übermittlung in Drittländer",
    body: (
      <p>
        Datenbank, Datei-Speicher und Hosting erfolgen ausschließlich innerhalb der EU (Frankfurt).
        Einzige Ausnahme ist die optionale KI-Fotoanalyse: hierfür werden Schadensfotos an
        Anthropic (USA) übermittelt — auf Grundlage geeigneter Garantien (EU-Standardvertragsklauseln
        bzw. EU-US Data Privacy Framework), ohne Verwendung zum KI-Training und mit Aufbewahrung von
        max. 30 Tagen beim Anbieter. Besondere Kategorien personenbezogener Daten (z. B.
        Gesundheitsdaten) werden nie an KI-Dienste übermittelt.
      </p>
    ),
  },
  {
    h: "6. Speicherdauer",
    body: (
      <>
        <p className="mb-1.5">
          Daten werden gelöscht, sobald sie für die Zwecke nicht mehr erforderlich sind, unter
          Beachtung gesetzlicher Aufbewahrungsfristen (z. B. § 257 HGB, § 147 AO — i. d. R. 6 bzw. 10
          Jahre). Einzelheiten im Löschkonzept.
        </p>
        <p className="mb-1.5">
          <b>Import-Dateien:</b> Von Ihnen hochgeladene Dateien (Excel/CSV zur Datenübernahme)
          werden 90 Tage nach dem Upload automatisch gelöscht; der Eintrag über den Upload selbst
          bleibt als Nachweis erhalten. Auf Wunsch löschen wir eine Datei jederzeit früher.
        </p>
        <p>
          <b>Nutzungsprotokoll:</b> Einträge werden 90 Tage nach Entstehung automatisch gelöscht;
          die Anwesenheitsinformation wird nur als aktueller Stand gehalten. Beim Löschen eines
          Kontos werden dessen Einträge anonymisiert.
        </p>
      </>
    ),
  },
  {
    h: "7. Ihre Rechte",
    body: (
      <>
        <p className="mb-1.5">
          Sie haben das Recht auf Auskunft (Art. 15), Berichtigung (Art. 16), Löschung (Art. 17),
          Einschränkung der Verarbeitung (Art. 18), Datenübertragbarkeit (Art. 20) und Widerspruch
          (Art. 21). Soweit eine Verarbeitung auf Einwilligung beruht, können Sie diese jederzeit mit
          Wirkung für die Zukunft widerrufen.
        </p>
        <p>
          Sie haben zudem das Recht auf Beschwerde bei einer Datenschutz-Aufsichtsbehörde (Art. 77),
          insbesondere am Ort Ihres Aufenthalts oder mutmaßlichen Verstoßes.
        </p>
      </>
    ),
  },
  {
    h: "8. Bereitstellungspflicht",
    body: (
      <p>
        Die Bereitstellung bestimmter Daten kann zur Begründung/Durchführung des Nutzungs- bzw.
        Beschäftigungsverhältnisses erforderlich sein; ohne diese Daten kann der Dienst ggf. nicht
        oder nur eingeschränkt erbracht werden.
      </p>
    ),
  },
  {
    h: "9. Automatisierte Entscheidungen",
    body: (
      <p>
        Eine ausschließlich automatisierte Entscheidungsfindung einschließlich Profiling i. S. d.
        Art. 22 findet nicht statt. KI-Funktionen liefern ausschließlich Vorschläge (z. B.
        vorgeschlagene Schadensmarkierungen), die stets von einem Menschen geprüft und bestätigt
        werden.
      </p>
    ),
  },
  {
    h: "10. Cookies und lokale Speicherung",
    id: "cookies",
    body: (
      <>
        <p className="mb-1.5">
          Es werden ausschließlich <b>technisch notwendige Cookies</b> eingesetzt
          (Rechtsgrundlage: § 25 Abs. 2 Nr. 2 TDDDG bzw. Art. 6 Abs. 1 lit. b/f DSGVO);
          eine Einwilligung ist hierfür nicht erforderlich. Im Einzelnen:
        </p>
        <div className="overflow-x-auto">
          <table className="mb-1.5 w-full min-w-[560px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-border">
                <th className="py-1 pr-3 font-semibold">Name</th>
                <th className="py-1 pr-3 font-semibold">Zweck</th>
                <th className="py-1 pr-3 font-semibold">Speicherdauer</th>
                <th className="py-1 font-semibold">Anbieter</th>
              </tr>
            </thead>
            <tbody className="align-top">
              <tr className="border-b border-border">
                <td className="py-1 pr-3 font-mono">sb-*</td>
                <td className="py-1 pr-3">Login-Sitzung (Authentifizierung)</td>
                <td className="py-1 pr-3">Dauer der Sitzung; wird bei Abmeldung gelöscht</td>
                <td className="py-1">Supabase (EU-Hosting, Frankfurt)</td>
              </tr>
              <tr className="border-b border-border">
                <td className="py-1 pr-3 font-mono">kepwise-locale</td>
                <td className="py-1 pr-3">Gewählte Sprache der Oberfläche</td>
                <td className="py-1 pr-3">1 Jahr</td>
                <td className="py-1">KEPwise (First-Party)</td>
              </tr>
              <tr className="border-b border-border">
                <td className="py-1 pr-3 font-mono">kw-look</td>
                <td className="py-1 pr-3">
                  Gewählte Darstellung (automatisch, hell oder dunkel; dunkle Variante), damit die
                  Seite ohne Flackern in der richtigen Darstellung erscheint
                </td>
                <td className="py-1 pr-3">1 Jahr</td>
                <td className="py-1">KEPwise (First-Party)</td>
              </tr>
              <tr className="border-b border-border">
                <td className="py-1 pr-3 font-mono">kepwise-active-org</td>
                <td className="py-1 pr-3">
                  Zuletzt gewähltes Unternehmen bzw. gewählter Standort, damit die App dort
                  weiterarbeitet
                </td>
                <td className="py-1 pr-3">
                  400 Tage (Plattform-Support und Demo: 30 Tage); wird bei Abmeldung gelöscht
                </td>
                <td className="py-1">KEPwise (First-Party)</td>
              </tr>
              <tr className="border-b border-border">
                <td className="py-1 pr-3 font-mono">kepwise-scope</td>
                <td className="py-1 pr-3">
                  Ansicht „Alle Standorte“: zeigt Daten aller eigenen Standorte des Unternehmens
                  gemeinsam (nur Lesen)
                </td>
                <td className="py-1 pr-3">400 Tage oder bis zur Wahl eines Standorts bzw. Abmeldung</td>
                <td className="py-1">KEPwise (First-Party)</td>
              </tr>
              <tr>
                <td className="py-1 pr-3 font-mono">kepwise-cookie-ack</td>
                <td className="py-1 pr-3">
                  Merkt sich, dass der Cookie-Hinweis zur Kenntnis genommen wurde (localStorage,
                  kein Cookie)
                </td>
                <td className="py-1 pr-3">Bis zur Löschung der Browserdaten</td>
                <td className="py-1">KEPwise (First-Party)</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          <b>Tracking-, Analyse- oder Werbe-Cookies werden nicht verwendet</b>; es findet keine
          Weitergabe an Werbenetzwerke und kein Cross-Site-Tracking statt. Sollten künftig
          einwilligungspflichtige Cookies hinzukommen, wird zuvor eine Einwilligung über einen
          Consent-Banner eingeholt (§ 25 Abs. 1 TDDDG).
        </p>
      </>
    ),
  },
  {
    h: "11. Sicherheit",
    body: (
      <p>
        Es werden technische und organisatorische Maßnahmen getroffen (u. a. Mandantentrennung per
        Row Level Security, TLS-Verschlüsselung, Zugriffskontrolle, Protokollierung, EU-Hosting).
      </p>
    ),
  },
];

export default function DatenschutzPage() {
  return (
    <main className="mx-auto max-w-2xl px-4 py-10 text-sm leading-relaxed text-foreground">
      <h1 className="mb-2 text-2xl font-semibold">Datenschutzerklärung</h1>
      <p className="mb-6 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
        <AppIcon name="warn" className="inline size-3.5 -translate-y-px" /> Entwurf — keine Rechtsberatung. Vor Veröffentlichung durch Anwalt/DSB prüfen und
        Platzhalter &lt;…&gt; ausfüllen.
      </p>
      {SECTIONS.map((s) => (
        <section key={s.h} id={s.id} className="mb-4">
          <h2 className="mb-1 text-base font-semibold">{s.h}</h2>
          <div>{s.body}</div>
        </section>
      ))}
    </main>
  );
}
