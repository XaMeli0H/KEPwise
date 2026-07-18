// Nutzungsbedingungen (пользовательское соглашение) — ЧЕРНОВИК, как остальные
// юр-страницы: финализирует юрист, плейсхолдеры <…> заполнить. Публичная.
import { AppIcon } from "@/components/ui/app-icon";

export const metadata = {
  title: "Nutzungsbedingungen — KEPwise",
  description:
    "Nutzungsbedingungen der KEPwise-Plattform: Leistungsumfang, Pflichten der Nutzer, Verfügbarkeit und Haftung.",
  alternates: { canonical: "/nutzungsbedingungen" },
};

const SECTIONS: { h: string; body: React.ReactNode }[] = [
  {
    h: "1. Geltungsbereich",
    body: (
      <p>
        Diese Nutzungsbedingungen regeln die Nutzung der Software „KEPwise“
        (Flottenverwaltung für KEP-Dienstleister) durch das Kundenunternehmen und
        dessen Mitarbeiter. Anbieter: &lt;Firma / Betreiber von KEPwise&gt;,
        &lt;Anschrift&gt;. Abweichende Bedingungen des Kunden gelten nur bei
        ausdrücklicher schriftlicher Zustimmung.
      </p>
    ),
  },
  {
    h: "2. Leistungsumfang",
    body: (
      <p>
        KEPwise wird als Web-Anwendung (SaaS) bereitgestellt: Fahrzeug- und
        Personalverwaltung, Tanken, Schadensdokumentation, Urlaubsplanung,
        Beanstandungen sowie optionale KI-Funktionen (z. B. Fotoanalyse von
        Schäden, Datenimport). KI-Ergebnisse sind Vorschläge und werden stets
        von einem Menschen bestätigt. Der Anbieter ist bemüht um hohe
        Verfügbarkeit, schuldet jedoch keine bestimmte Verfügbarkeitsquote,
        soweit nicht gesondert vereinbart.
      </p>
    ),
  },
  {
    h: "3. Konten und Sicherheit",
    body: (
      <ul className="list-disc space-y-1 pl-5">
        <li>Zugangsdaten sind vertraulich zu behandeln; Konten sind personengebunden.</li>
        <li>Die Aktivierung der Zwei-Faktor-Authentisierung (2FA) wird empfohlen.</li>
        <li>Der Kunde benennt einen Verantwortlichen (Owner) für die Rechteverwaltung.</li>
        <li>Missbrauchsverdacht ist dem Anbieter unverzüglich zu melden.</li>
      </ul>
    ),
  },
  {
    h: "4. Pflichten des Kunden",
    body: (
      <ul className="list-disc space-y-1 pl-5">
        <li>Keine rechtswidrigen Inhalte einstellen; nur Daten verarbeiten, zu deren Verarbeitung der Kunde berechtigt ist.</li>
        <li>Mitarbeiter über die Verarbeitung informieren (Art. 13 DSGVO); Datenschutzerklärung und AVV beachten.</li>
        <li>Keine Umgehung technischer Schutzmaßnahmen, keine automatisierten Massenzugriffe.</li>
      </ul>
    ),
  },
  {
    h: "5. Datenschutz",
    body: (
      <p>
        Die Verarbeitung personenbezogener Daten richtet sich nach der{" "}
        <a href="/datenschutz" className="underline">Datenschutzerklärung</a> und dem{" "}
        <a href="/legal/avv" className="underline">Auftragsverarbeitungsvertrag (AVV)</a>.
        Es werden nur technisch notwendige Cookies eingesetzt.
      </p>
    ),
  },
  {
    h: "6. Verfügbarkeit, Änderungen, Beendigung",
    body: (
      <p>
        Wartungsfenster werden nach Möglichkeit angekündigt. Der Anbieter kann
        die Software weiterentwickeln, soweit der Vertragszweck gewahrt bleibt.
        Bei Vertragsende werden Kundendaten gemäß Löschkonzept gelöscht bzw. auf
        Wunsch exportiert (gesetzliche Aufbewahrungsfristen bleiben unberührt).
      </p>
    ),
  },
  {
    h: "7. Haftung",
    body: (
      <p>
        Der Anbieter haftet unbeschränkt bei Vorsatz und grober Fahrlässigkeit
        sowie nach dem Produkthaftungsgesetz. Bei einfacher Fahrlässigkeit nur
        für die Verletzung wesentlicher Vertragspflichten (Kardinalpflichten),
        begrenzt auf den vertragstypischen, vorhersehbaren Schaden. KI-Ausgaben
        sind Unterstützungsvorschläge; die fachliche Prüfung obliegt dem Nutzer.
      </p>
    ),
  },
  {
    h: "8. Schlussbestimmungen",
    body: (
      <p>
        Es gilt deutsches Recht. Gerichtsstand ist — soweit zulässig —
        &lt;Sitz des Anbieters&gt;. Sollten einzelne Bestimmungen unwirksam sein,
        bleibt der Vertrag im Übrigen wirksam.
      </p>
    ),
  },
];

export default function NutzungsbedingungenPage() {
  return (
    <main className="mx-auto max-w-2xl px-4 py-10 text-sm leading-relaxed text-foreground">
      <h1 className="mb-2 text-2xl font-semibold">Nutzungsbedingungen</h1>
      <p className="mb-6 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
        <AppIcon name="warn" className="inline size-3.5 -translate-y-px" /> Entwurf — keine Rechtsberatung. Vor Veröffentlichung durch Anwalt
        prüfen und Platzhalter &lt;…&gt; ausfüllen.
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
