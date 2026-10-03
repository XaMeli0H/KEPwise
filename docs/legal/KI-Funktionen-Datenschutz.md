# KI-Funktionen in KEPwise — Datenschutzinformation für Kunden

> Entwurf, Stand 02.10.2026. Keine Rechtsberatung; vor Veröffentlichung durch Datenschutzbeauftragten
> / Rechtsberatung prüfen. Gilt ab Umstellung der KI-Verarbeitung auf Amazon Bedrock (EU).

## 1. Welche KI-Funktionen es gibt

| Funktion | Was die KI bekommt | Wer entscheidet |
|---|---|---|
| Assistent (Fragen an die eigenen Daten) | die zur Frage nötigen Zeilen aus freigegebenen Datensichten, nur im Rahmen der Rechte des Fragenden | der Mensch — der Assistent liest nur; Einträge schlägt er vor, gespeichert wird erst nach Bestätigung |
| Schadensfotos | das Foto | Markierungen sind Vorschläge, der Nutzer bestätigt |
| Import | Spaltenköpfe und Beispielzeilen der Datei | der Nutzer bestätigt die Zuordnung |
| Marktzugang-Dokumente | das hochgeladene Dokument | der Nutzer bestätigt Typ und Datum |
| Reklamationsfotos | das Foto | der Nutzer bestätigt |

Keine Funktion trifft automatisierte Entscheidungen im Sinne von Art. 22 DSGVO.

## 2. Wo verarbeitet wird

Amazon Bedrock mit EU-Inferenzprofil, Anfragen über Frankfurt (eu-central-1); Verarbeitung
ausschließlich in EU-Regionen. Modell: Claude (Anthropic); Anthropic hat keinen Zugriff auf die
Inferenz-Infrastruktur. Kundendaten werden nicht zum Training von Modellen verwendet.
Datenbank und Anwendung laufen ebenfalls in Frankfurt (Supabase, Vercel).

## 3. Was die KI nie sieht

Steuer-ID, Sozialversicherungsnummer, Bankverbindung, Krankenkasse, Schwerbehinderung,
Diagnosen und Krankenscheine, vergangene Krankmeldungen, Unterschriften, Dokumentdateien und
Dokumentnummern, Aktenzeichen von Bußgeldverfahren, Daten der Gegenseite und Zeugen aus
Unfallberichten, Unfallort, GPS-Positionen, Chat-Nachrichten, Daten anderer Firmen.

Technisch umgesetzt: Die KI liest ausschließlich über Datensichten (Schema `ai`), die diese
Felder nicht enthalten. Jede Sicht prüft in der Datenbank selbst die Firma und die Rechte des
Fragenden; eine Anweisung an das Modell allein wäre keine Schutzmaßnahme.

## 4. Gesundheitsdaten

Die KI sieht nur **laufende und künftige** Arbeitsunfähigkeit mit Datum, ohne Grund — für die
Einsatzplanung (Art. 9 Abs. 2 lit. b DSGVO, § 26 Abs. 3 BDSG). Vergangene Krankmeldungen sind
für die KI nicht abrufbar; Auswertungen „wer war wie oft krank" sind damit ausgeschlossen.

## 5. Keine Bewertung von Beschäftigten (EU AI Act)

Der Assistent ist angewiesen, Beschäftigte nicht miteinander zu vergleichen oder zu ranken
(Leistung, Verhalten, Reklamationen, Bußgelder, Unfälle, Krankheit) und verweist auf die
Berichte der Anwendung, in denen der Mensch auswertet. Faktenfragen zu einer Person („bis wann
gilt der Führerschein von …") beantwortet er. Damit ist der Assistent kein Hochrisiko-System
nach Anhang III Nr. 4 KI-VO.

Ehrlicher Hinweis: Das Ranking-Verbot ist eine Anweisung an das Modell und wird regelmäßig
getestet; es ist nicht technisch unmöglich. Vergleiche von Touren und Fahrzeugen bleiben
erlaubt — bei fest zugeordneten Fahrern lassen sie mittelbar Rückschlüsse auf Personen zu.

## 6. Protokolle und Fristen

- Gespräche mit dem Assistenten werden nicht auf dem Server gespeichert (nur im Browser des
  Nutzers).
- Abfrageprotokoll der Firma: welche Datensicht abgefragt wurde, **ohne Namen und Werte**;
  Löschung nach 90 Tagen. Einsehbar für die Administratoren der Firma.
- Verbrauchsprotokoll (Tokens, Zeitpunkt): nach 90 Tagen ohne Personenbezug.

## 7. Ausschalten und Betriebsrat

Der Administrator der Firma kann **alle** KI-Funktionen der Firma mit einem Schalter
abschalten (Einstellungen). Er gilt für alle — auch für Administratoren und den
KEPwise-Support. Einzelnen Nutzern lässt sich der Assistent in „Team und Rechte" entziehen.

Weil Abfrageprotokolle objektiv zur Verhaltens- und Leistungskontrolle geeignet sind, ist die
Einführung mitbestimmungspflichtig (§ 87 Abs. 1 Nr. 6 BetrVG). Musterklausel für eine
Betriebsvereinbarung:

> Die KI-Funktionen von KEPwise werden zur Unterstützung der Disposition, Fuhrpark- und
> Personalverwaltung eingesetzt. Eine Leistungs- oder Verhaltenskontrolle einzelner
> Beschäftigter mittels der KI-Funktionen und ihrer Protokolle findet nicht statt. Das
> Abfrageprotokoll wird nach 90 Tagen gelöscht und nur zur Fehleranalyse eingesehen. Der
> Betriebsrat kann die Abschaltung der KI-Funktionen verlangen; der Arbeitgeber setzt sie über
> den Schalter in den Einstellungen um.

## 8. Pflichten des Kunden

- Beschäftigte über die KI-Funktionen informieren (Art. 13 DSGVO) — dieses Blatt kann dafür
  verwendet werden.
- KI-Kompetenz der Nutzer sicherstellen (Art. 4 KI-VO): kurze Einweisung, dass Antworten zu
  prüfen sind.
- Datenschutz-Folgenabschätzung (Art. 35 DSGVO) prüfen, wenn der Assistent breit für
  Personaldaten genutzt wird.
