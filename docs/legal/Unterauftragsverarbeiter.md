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
| Anthropic (KI-Analyse, Claude API) | KI-gestützte Analyse von Schadensfotos (Vorschlag von Schadensmarkierungen; Bestätigung stets durch den Nutzer). API-Daten werden nicht zum Training verwendet; Aufbewahrung beim Anbieter max. 30 Tage | USA (Drittland — geeignete Garantien erforderlich) | DPA inkl. EU-Standardvertragsklauseln des Anbieters einholen/unterzeichnen |

\<Falls weitere Dienste hinzukommen (z. B. E-Mail-Versand wie Resend, Sprach-Dienste),
hier ergänzen — inkl. Zweck, Ort, AVG/DPA und ggf. Garantien für Drittlandübermittlung.\>

**Hinweis Drittland:** Datenbank, Storage und Hosting erfolgen ausschließlich in der EU
(Frankfurt). Für die KI-Fotoanalyse (Anthropic, USA) liegt eine Drittlandübermittlung vor —
geeignete Garantien (EU-Standardvertragsklauseln / EU-US Data Privacy Framework) sind vor
Produktivsetzung zu prüfen und zu dokumentieren. Es werden nur die für die Analyse
erforderlichen Daten übermittelt (Schadensfoto ohne Namens-/Personenbezug im Prompt);
besondere Kategorien (z. B. Gesundheitsdaten) werden **nie** an KI-Dienste übermittelt.
