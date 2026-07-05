// Datenschutzerklärung — развёрнутый ЧЕРНОВИК по ст. 13/14 DSGVO. Не юридическая консультация;
// финализирует юрист/DSB, плейсхолдеры <…> заполнить. Публичная (вне группы (app)).
export const metadata = { title: "Datenschutzerklärung — KEPwise" };

const SECTIONS: { h: string; body: React.ReactNode }[] = [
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
        <li>Schadensdokumentation (Schadensmarkierungen, Fotos, Verursacher-Zuordnung, handschriftliche Unterschriften von Fahrer, Prüfer und ggf. Zeugen): Beweissicherung und Geltendmachung bzw. Abwehr von Ansprüchen — Art. 6 Abs. 1 lit. b/f, im Beschäftigungskontext § 26 BDSG. Abgeschlossene Protokolle sind unveränderlich gespeichert.</li>
        <li>KI-gestützte Fotoanalyse (optional): Schadensfotos können zur automatischen Vorerkennung von Schäden an den KI-Dienst Anthropic (Claude API) übermittelt werden. Die KI schlägt Markierungen nur vor; die Übernahme erfolgt stets durch den Nutzer. Übermittelt wird ausschließlich das Foto ohne Namens-/Personenzuordnung; keine Verwendung zum KI-Training, Aufbewahrung beim Anbieter max. 30 Tage — Art. 6 Abs. 1 lit. b/f.</li>
        <li>Maschinelle Übersetzung von Freitext-Notizen der Schadensdokumentation (DeepL, EU): mehrsprachige Anzeige — Art. 6 Abs. 1 lit. b/f.</li>
        <li>Gesundheitsbezogene Daten (Krankmeldungen, besondere Kategorie): nur im erforderlichen Umfang — Art. 9 Abs. 2 lit. b i. V. m. § 26 Abs. 3 BDSG.</li>
        <li>Protokolldaten (Zugriffs-/Sicherheitsprotokolle): Sicherheit und Nachweisbarkeit — Art. 6 Abs. 1 lit. f, Art. 5 Abs. 2.</li>
      </ul>
    ),
  },
  {
    h: "4. Empfänger / Auftragsverarbeiter",
    body: (
      <>
        <p className="mb-1.5">
          Eingesetzte Auftragsverarbeiter (mit AVV/DPA): <b>Supabase</b> (Datenbank, Authentifizierung,
          Datei-Speicher; EU/Frankfurt), <b>Vercel</b> (Hosting der Anwendung; EU/Frankfurt),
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
      <p>
        Daten werden gelöscht, sobald sie für die Zwecke nicht mehr erforderlich sind, unter
        Beachtung gesetzlicher Aufbewahrungsfristen (z. B. § 257 HGB, § 147 AO — i. d. R. 6 bzw. 10
        Jahre). Einzelheiten im Löschkonzept.
      </p>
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
    h: "10. Cookies",
    body: (
      <>
        <p className="mb-1.5">
          Es werden ausschließlich <b>technisch notwendige Cookies</b> eingesetzt;
          eine Einwilligung ist hierfür nicht erforderlich (§ 25 Abs. 2 TDDDG):
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>Sitzungs-Cookies der Authentifizierung (Supabase Auth) — Login-Sitzung.</li>
          <li>Spracheinstellung, Design (hell/dunkel) und Oberflächenstil.</li>
          <li>Für Plattform-Administratoren: aktuell ausgewählte Organisation.</li>
        </ul>
        <p className="mt-1.5">
          Tracking-, Analyse- oder Werbe-Cookies werden nicht verwendet.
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
        ⚠️ Entwurf — keine Rechtsberatung. Vor Veröffentlichung durch Anwalt/DSB prüfen und
        Platzhalter &lt;…&gt; ausfüllen.
      </p>
      {SECTIONS.map((s) => (
        <section key={s.h} className="mb-4">
          <h2 className="mb-1 text-base font-semibold">{s.h}</h2>
          <div>{s.body}</div>
        </section>
      ))}
    </main>
  );
}
