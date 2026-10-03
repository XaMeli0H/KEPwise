# Liste der Unterauftragsverarbeiter (Sub-Processors)

> Entwurf / Anlage zum AVV. Vor Veröffentlichung Angaben (Rechtsträger, DPA-Links) prüfen.

KEPwise setzt zur Erbringung des Dienstes folgende Unterauftragsverarbeiter ein. Der Kunde
stimmt diesen mit Abschluss des AVV zu; Änderungen werden rechtzeitig mitgeteilt (Widerspruchsrecht
gemäß AVV).

| Unterauftragsverarbeiter | Zweck | Ort der Verarbeitung | DPA |
|---|---|---|---|
| Supabase (Datenbank, Auth, Storage) | Hosting der Anwendungsdatenbank, Authentifizierung, Datei-Speicher | EU — **Frankfurt (eu-central-1)** | DPA des Anbieters einholen/unterzeichnen |
| Vercel (Hosting der Webanwendung) | Ausführung/Auslieferung der Web-App | EU — Region **fra1 (Frankfurt)** | DPA des Anbieters einholen/unterzeichnen |
| DeepL SE (maschinelle Übersetzung) | Übersetzung von Freitext-Notizen der Schadensdokumentation in die 6 App-Sprachen | EU (DeepL SE, Köln) | DPA des Anbieters einholen/unterzeichnen |
| Amazon Web Services EMEA SARL (Amazon Bedrock; Sprachmodell Claude von Anthropic) | KI-Funktionen: Assistent (Antworten auf Fragen zu den Daten des Kunden), Vorschläge für Schadensmarkierungen auf Fotos, Zuordnung von Import-Spalten, Erkennen von Marktzugang-Dokumenten, Auswertung von Reklamationsfotos. Bestätigung stets durch den Nutzer; keine automatisierten Entscheidungen. Keine Verwendung zum Training | EU — EU-Inferenzprofil, Anfragen über **eu-central-1 (Frankfurt)**, Verarbeitung nur in EU-Regionen | AWS-DPA (in den AWS Service Terms enthalten) |

\<Falls weitere Dienste hinzukommen (z. B. E-Mail-Versand wie Resend, Sprach-Dienste),
hier ergänzen — inkl. Zweck, Ort, AVG/DPA und ggf. Garantien für Drittlandübermittlung.\>

**Hinweis Drittland:** Datenbank, Storage, Hosting und KI-Verarbeitung erfolgen ausschließlich
in der EU. Die KI-Funktionen laufen über Amazon Bedrock mit EU-Inferenzprofil; Anthropic als
Modellhersteller hat keinen Zugriff auf die Inferenz-Infrastruktur. AWS ist eine Tochter eines
US-Unternehmens — die Teilnahme von Amazon am EU-US Data Privacy Framework ist vor
Veröffentlichung zu prüfen und zu dokumentieren.

An KI-Funktionen werden nur die für die jeweilige Anfrage erforderlichen Daten übermittelt, und
nur im Rahmen der Rechte des anfragenden Nutzers. **Nie** übermittelt werden: Steuer-ID,
Sozialversicherungsnummer, Bankverbindung, Krankenkasse, Schwerbehinderung, Diagnosen und
Krankenscheine, Unterschriften, Dokumentdateien und -nummern, Daten Dritter aus
Unfallberichten, GPS-Positionen, Chat-Nachrichten. Von Gesundheitsdaten nur: die Tatsache
einer **laufenden oder künftigen** Arbeitsunfähigkeit mit Datum, ohne Grund — für die
Einsatzplanung (Art. 9 Abs. 2 lit. b DSGVO, § 26 Abs. 3 BDSG); vergangene Krankmeldungen
erreichen die KI nicht.
