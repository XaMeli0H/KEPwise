// Публичная страница политики конфиденциальности (черновик — финализирует юрист).
// Доступна без логина (вне группы (app)). Текст на немецком (рынок DE).
export const metadata = { title: "Datenschutzerklärung — KEPwise" };

export default function DatenschutzPage() {
  return (
    <main className="mx-auto max-w-2xl px-4 py-10 text-sm leading-relaxed text-foreground">
      <h1 className="mb-2 text-2xl font-semibold">Datenschutzerklärung</h1>
      <p className="mb-6 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
        ⚠️ Entwurf — vor Veröffentlichung durch einen Anwalt / Datenschutzbeauftragten prüfen und
        die Platzhalter &lt;…&gt; ausfüllen.
      </p>

      <h2 className="mt-6 mb-1 text-base font-semibold">1. Verantwortlicher</h2>
      <p>&lt;Firma / Betreiber von KEPwise&gt;, &lt;Anschrift&gt;, &lt;E-Mail&gt;.</p>

      <h2 className="mt-6 mb-1 text-base font-semibold">2. Rollen</h2>
      <p>
        Für die in KEPwise verarbeiteten Stamm-, Fahrzeug- und Personaldaten ist das jeweilige
        Kundenunternehmen <b>Verantwortlicher</b>; KEPwise handelt als <b>Auftragsverarbeiter</b>
        (Art. 28 DSGVO). Für Konto-/Anmeldedaten der Nutzer ist KEPwise Verantwortlicher.
      </p>

      <h2 className="mt-6 mb-1 text-base font-semibold">3. Verarbeitete Daten &amp; Zwecke</h2>
      <ul className="list-disc pl-5">
        <li>Konto-/Anmeldedaten (E-Mail, Name) — Bereitstellung des Zugangs.</li>
        <li>Mitarbeiter-/Fahrerdaten, Fahrzeug-, Wartungs-, Beanstandungs- und Tankdaten — Betrieb der Flottenverwaltung.</li>
        <li>Gesundheitsbezogene Daten (Krankmeldungen, Art. 9 DSGVO) — nur im erforderlichen Umfang.</li>
      </ul>

      <h2 className="mt-6 mb-1 text-base font-semibold">4. Rechtsgrundlagen</h2>
      <p>
        Art. 6 Abs. 1 lit. b/f DSGVO (Vertrag/berechtigtes Interesse); im Beschäftigungskontext
        § 26 BDSG; besondere Kategorien gem. Art. 9 Abs. 2 lit. b DSGVO. &lt;Vom Anwalt bestätigen.&gt;
      </p>

      <h2 className="mt-6 mb-1 text-base font-semibold">5. Empfänger / Auftragsverarbeiter</h2>
      <ul className="list-disc pl-5">
        <li>Supabase — Datenbank/Authentifizierung/Speicher, Hosting in der EU (Frankfurt).</li>
        <li>Vercel — Hosting der Webanwendung, EU-Region (Frankfurt).</li>
      </ul>
      <p>Die Verarbeitung erfolgt ausschließlich in der EU. Mit beiden bestehen DPA/AVV.</p>

      <h2 className="mt-6 mb-1 text-base font-semibold">6. Speicherdauer</h2>
      <p>
        Daten werden gelöscht, sobald sie für die Zwecke nicht mehr erforderlich sind, unter
        Beachtung gesetzlicher Aufbewahrungsfristen (z. B. HGB 6/10 Jahre). Siehe Löschkonzept.
      </p>

      <h2 className="mt-6 mb-1 text-base font-semibold">7. Ihre Rechte</h2>
      <p>
        Auskunft (Art. 15), Berichtigung (16), Löschung (17), Einschränkung (18),
        Datenübertragbarkeit (20), Widerspruch (21) sowie Beschwerde bei einer Aufsichtsbehörde
        (Art. 77). Anfragen an: &lt;Kontakt / Datenschutzbeauftragter&gt;.
      </p>

      <h2 className="mt-6 mb-1 text-base font-semibold">8. Datenschutzbeauftragter</h2>
      <p>&lt;Name/Kontakt des DSB, falls bestellt&gt;.</p>
    </main>
  );
}
