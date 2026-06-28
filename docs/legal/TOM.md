# Technische und organisatorische Maßnahmen (TOM) — Art. 32 DSGVO

> Entwurf. Beschreibt die in KEPwise tatsächlich umgesetzten Maßnahmen. Vom Anwalt/DSB prüfen lassen.

**Auftragsverarbeiter:** KEPwise (Betreiber: \<Firma/Name einsetzen\>)
**Stand:** \<Datum einsetzen\>

## 1. Vertraulichkeit (Art. 32 Abs. 1 lit. b)
- **Mandantentrennung:** Jede Datenzeile trägt `organization_id`; Trennung wird per
  PostgreSQL **Row Level Security (RLS)** auf jeder Tabelle erzwungen (zusätzlich Prüfung in
  der Anwendungsschicht — defense-in-depth).
- **Zugriffskontrolle (Nutzer):** Rollen-/Rechtemodell pro Modul mit drei Stufen
  (kein Zugriff / nur Lesen / Bearbeiten); Inhaber (Owner) + delegierbare Administration.
  Authentifizierung über Supabase Auth (gehashte Passwörter, Sessions als HttpOnly-Cookies).
- **Zugriffskontrolle (Anbieter/Support):** Support-Zugriff auf Kundendaten nur durch
  ausdrücklich freigeschaltete Plattform-Administratoren (Allowlist nur in der DB, kein UI),
  **nur mit angegebenem Grund**, vollständig protokolliert; das Protokoll ist für den Kunden
  einsehbar (Transparenz).
- **Verschlüsselung:** TLS für alle Verbindungen; Verschlüsselung der Daten im Ruhezustand
  durch den Hosting-Subauftragsverarbeiter (Supabase/Postgres).

## 2. Integrität (Art. 32 Abs. 1 lit. b)
- **Eingabe-/Änderungsprotokolle:** Sicherheitsrelevante und auditpflichtige Ereignisse werden
  append-only gespeichert (z. B. Kilometerstände, Statusereignisse); Urheber jeder Eintragung
  wird festgehalten (`recorded_by` / `created_by` / `inspected_by`).
- **Übertragungskontrolle:** Datenübertragung ausschließlich verschlüsselt (HTTPS/TLS).

## 3. Verfügbarkeit und Belastbarkeit (Art. 32 Abs. 1 lit. b/c)
- **Hosting in der EU:** Datenbank in **Frankfurt** (Supabase Cloud), Anwendung in der Region
  **fra1** (Vercel). Keine Datenverarbeitung außerhalb der EU vorgesehen.
- **Backups/Wiederherstellung:** automatische Backups durch den Datenbank-Subauftragsverarbeiter.

## 4. Verfahren zur regelmäßigen Überprüfung (Art. 32 Abs. 1 lit. d)
- Zugriffsprotokoll des Anbieters (Grund + Zeitpunkt + Organisation), kundenseitig einsehbar.
- Migrations-/Änderungsverlauf der Datenbank versioniert (Git, `supabase/migrations`).

## 5. Besondere Kategorien (Art. 9 DSGVO)
- Gesundheitsdaten (Krankmeldungen/AU) werden nur im erforderlichen Umfang verarbeitet;
  Zugriff über das Rechtemodell beschränkt. \<Ggf. zusätzliche Einschränkung für Anbieter-Support
  ergänzen.\>

## 6. Löschung / Aufbewahrung
- Aufbewahrungsfristen nach HGB (i. d. R. 6/10 Jahre) werden berücksichtigt; Archivierung statt
  Hard-Delete für auditpflichtige Daten. \<Lösch-/Aufbewahrungskonzept mit Anwalt finalisieren.\>
