// Публичная страница с текстом Договора обработки данных (AVV) — черновик для чтения перед
// акцептом. Финализирует юрист (плейсхолдеры <…>). Вне группы (app) — доступна без логина.
export const metadata = { title: "Auftragsverarbeitungsvertrag (AVV) — KEPwise" };

export default function AvvPage() {
  return (
    <main className="mx-auto max-w-2xl px-4 py-10 text-sm leading-relaxed text-foreground">
      <h1 className="mb-2 text-2xl font-semibold">Auftragsverarbeitungsvertrag (AVV)</h1>
      <p className="mb-6 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
        ⚠️ Entwurf — vor verbindlicher Nutzung durch einen Anwalt prüfen und Platzhalter &lt;…&gt;
        ausfüllen. Mit dem Klick „Annehmen“ in den Einstellungen schließt der Kunde diesen Vertrag
        in elektronischer Form (Art. 28 Abs. 9 DSGVO).
      </p>

      <p className="mb-4">
        Zwischen dem Kunden (<b>Verantwortlicher</b>) und &lt;Betreiber von KEPwise&gt;
        (<b>Auftragsverarbeiter</b>).
      </p>

      {[
        ["§ 1 Gegenstand & Dauer", "Verarbeitung personenbezogener Daten im Rahmen der Nutzung von KEPwise; Laufzeit = Laufzeit des Nutzungsvertrags."],
        ["§ 2 Art, Zweck, Daten, Betroffene", "Betrieb der Flottenverwaltung (Fahrzeuge, Personal, Wartung, Beanstandungen, Tank-/Kontrolldaten); Datenkategorien inkl. Mitarbeiterstammdaten und Gesundheitsdaten (Krankmeldungen, Art. 9); Betroffene: Mitarbeiter/Fahrer."],
        ["§ 3 Weisungsgebundenheit", "Verarbeitung nur auf dokumentierte Weisung. Support-/Administrationszugriffe nur zweckgebunden, mit dokumentiertem Grund, protokolliert und für den Verantwortlichen einsehbar; standardmäßig deaktiviert, Freigabe durch den Kunden."],
        ["§ 4 TOM (Art. 32)", "Gemäß Anlage TOM: Mandantentrennung (RLS), Verschlüsselung (TLS/at rest), Zugriffskontrolle, Protokollierung, EU-Hosting (Frankfurt)."],
        ["§ 5 Unterauftragsverarbeiter", "Zustimmung zu den gelisteten Unterauftragsverarbeitern (Supabase, Vercel — EU); Änderungen werden mitgeteilt, Widerspruch aus wichtigem Grund möglich."],
        ["§ 6 Pflichten", "Vertraulichkeit, Unterstützung bei Betroffenenrechten und Art. 32–36, unverzügliche Meldung von Datenschutzverletzungen, Verarbeitungsverzeichnis (Art. 30 Abs. 2)."],
        ["§ 7 Betroffenenrechte", "Technische Unterstützung bei Auskunft, Berichtigung, Löschung, Einschränkung, Datenübertragbarkeit (u. a. Export/Löschung von Mitarbeiterdaten in der App)."],
        ["§ 8 Löschung/Rückgabe", "Nach Vertragsende Löschung oder Rückgabe nach Wahl des Verantwortlichen, vorbehaltlich gesetzlicher Aufbewahrungsfristen (HGB/AO)."],
        ["§ 9 Nachweise", "Bereitstellung der zur Einhaltung von Art. 28 erforderlichen Informationen und Ermöglichung von Überprüfungen."],
      ].map(([h, b]) => (
        <section key={h} className="mb-3">
          <h2 className="mb-1 text-base font-semibold">{h}</h2>
          <p>{b}</p>
        </section>
      ))}

      <p className="mt-6 text-xs text-muted-foreground">
        Anlagen: TOM, Liste der Unterauftragsverarbeiter (auf Anfrage).
      </p>
    </main>
  );
}
