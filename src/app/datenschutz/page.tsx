// Datenschutzerklärung по ст. 13/14 DSGVO. Публичная (вне группы (app)).
// Обновлено 2026-10-19: плашка «Entwurf» и плейсхолдеры убраны, указан реальный оператор
// (частное лицо, DSB не назначен). Текст сверен с кодом: список субпроцессоров
// (Supabase, Vercel, Anthropic/Bedrock, DeepL, KEPgeo, Apple MapKit, Cloudflare Turnstile,
// Infomaniak, Resend, push-сервисы), что именно уходит в ИИ, KEPgeo как профиль движения,
// место ДТП сохраняется на сервере, присутствие «в сети» видит админ фирмы, срок хранения
// чата настраивает фирма (1–120 мес), реальный список cookies.

import type { Metadata } from "next";
import { publicPageMetadata } from "@/lib/landing/metadata";

export const metadata: Metadata = publicPageMetadata({
  title: "Datenschutzerklärung — KEPwise",
  description:
    "Datenschutzerklärung der KEPwise-Plattform: welche Daten wir verarbeiten, Rechtsgrundlagen, Speicherfristen und Ihre Rechte nach DSGVO.",
  path: "/datenschutz",
});

const SECTIONS: { h: string; body: React.ReactNode; id?: string }[] = [
  {
    h: "1. Verantwortlicher und Rollen",
    body: (
      <>
        <p className="mb-1.5">
          Verantwortlicher i. S. d. DSGVO für diese Website, die Anwendung (Web, App für iPhone,
          iPad und Mac, Windows-Programm) und die Konto-/Anmeldedaten: Ruslan Babenko, Am Kirschgarten 3, 15732 Schulzendorf,
          Deutschland, E-Mail:{" "}
          <a href="mailto:admin@kepwise.de" className="underline">
            admin@kepwise.de
          </a>
          .
        </p>
        <p className="mb-1.5">
          Für die vom Kundenunternehmen in KEPwise eingegebenen Stamm-, Fahrzeug-, Personal-,
          Telematik- und Kommunikationsdaten ist das jeweilige{" "}
          <b>Kundenunternehmen Verantwortlicher</b>; KEPwise ist insoweit{" "}
          <b>Auftragsverarbeiter</b> (Art. 28 DSGVO) und verarbeitet diese Daten nur auf dessen
          Weisung (siehe{" "}
          <a href="/legal/avv" className="underline">
            Auftragsverarbeitungsvertrag
          </a>
          ). Betroffene wenden sich mit Anfragen zu diesen Daten an ihren Arbeitgeber.
        </p>
        <p>
          Zugänge zu KEPwise werden ausschließlich durch den Administrator des
          Kundenunternehmens eingerichtet; eine öffentliche Registrierung gibt es nicht.
        </p>
      </>
    ),
  },
  {
    h: "2. Datenschutzbeauftragter",
    body: (
      <p>
        Ein Datenschutzbeauftragter ist nicht bestellt, da die gesetzlichen Voraussetzungen
        hierfür nicht vorliegen. Anfragen zum Datenschutz richten Sie bitte an{" "}
        <a href="mailto:admin@kepwise.de" className="underline">
          admin@kepwise.de
        </a>
        .
      </p>
    ),
  },
  {
    h: "3. Verarbeitete Daten, Zwecke und Rechtsgrundlagen",
    body: (
      <ul className="list-disc space-y-1 pl-5">
        <li>
          Konto-/Anmeldedaten (E-Mail, Name, Passwort-Hash, optional zweiter Faktor, Zeitpunkt
          der Anmeldung): Bereitstellung des Zugangs und Betrieb — Art. 6 Abs. 1 lit. b/f.
        </li>
        <li>
          Server-Protokolle des Hostings (IP-Adresse, aufgerufener Pfad, Zeitpunkt, Browser):
          Betrieb, Sicherheit und Fehlersuche — Art. 6 Abs. 1 lit. f.
        </li>
        <li>
          Bot-Schutz auf der Anmelde- und der Passwort-Zurücksetzen-Seite (Cloudflare
          Turnstile): IP-Adresse und technische Browserdaten werden an Cloudflare, Inc.
          übermittelt, um automatisierte Anmeldeversuche abzuwehren — Art. 6 Abs. 1 lit. f.
        </li>
        <li>
          Mitarbeiter-/Fahrer-, Fahrzeug-, Wartungs-, Beanstandungs-, Tank-, Urlaubs- und
          Tourendaten einschließlich Fotos der Beschäftigten (Profilfoto) und Dokumenten
          (Führerschein, Verträge, Nachweise): Betrieb der Flotten- und Personalverwaltung im
          Auftrag des Kunden — Art. 6 Abs. 1 lit. b/f, im Beschäftigungskontext Art. 88 DSGVO
          i. V. m. § 26 BDSG.
        </li>
        <li>
          <b>Telematik KEPgeo</b> (optional; das Kundenunternehmen entscheidet über die
          Anbindung und informiert seine Fahrer): aktuelle Fahrzeugpositionen, Fahrtrichtung,
          Geschwindigkeit, Zündung; Strecken (Track) bis zu 7 Tage rückwirkend, Fahrten und
          Stopps, Tagesauswertungen (Kilometer und Liter je Fahrzeug und je zugeordnetem Fahrer),
          Ereignisse, Zonen sowie Zeitpläne der Startsperre. Über die Fahrzeugzuordnung sind diese
          Daten mit dem Namen des Fahrers verknüpft; es handelt sich um ein{" "}
          <b>Bewegungsprofil</b>. Strecken, Fahrten und Auswertungen werden bei jedem Abruf beim
          Telematik-Anbieter (geo-api.kepwise.de) gelesen und nicht in KEPwise gespeichert; in
          KEPwise gespeichert werden je Fahrzeug der letzte Stand sowie das Protokoll der
          abgesetzten Befehle (wer wann welche Zone, Sperre oder Freigabe veranlasst hat).
          Sichtbar nur für Beschäftigte mit der Berechtigung «KEPgeo». Zweck: Disposition,
          Fuhrparksteuerung und Diebstahlschutz im Auftrag des Kunden — Art. 6 Abs. 1 lit. b/f,
          im Beschäftigungskontext Art. 88 DSGVO i. V. m. § 26 BDSG. Ob die ferngesteuerte
          Startsperre eingesetzt wird, entscheidet allein das Kundenunternehmen.
        </li>
        <li>
          Eigene Position auf der KEPgeo-Karte (optional, nur nach Ihrer Zustimmung im Gerät
          oder Browser): sie wird ausschließlich auf Ihrem Gerät verwendet, um die Karte auf
          Ihren Standort zu zentrieren, und nicht an den Server übertragen — Art. 6 Abs. 1
          lit. a.
        </li>
        <li>
          Kartendarstellung (Apple MapKit JS): beim Laden einer Karte werden IP-Adresse und der
          angezeigte Kartenausschnitt an Apple Inc. bzw. Apple Distribution International Ltd.
          (Irland) übermittelt, um Kartenkacheln auszuliefern — Art. 6 Abs. 1 lit. f.
        </li>
        <li>
          Schadensdokumentation (Schadensmarkierungen, Fotos, Verursacher-Zuordnung,
          handschriftliche Unterschriften von Fahrer, Prüfer und ggf. Zeugen): Beweissicherung
          und Geltendmachung bzw. Abwehr von Ansprüchen — Art. 6 Abs. 1 lit. b/f, im
          Beschäftigungskontext § 26 BDSG. Abgeschlossene Protokolle sind unveränderlich
          gespeichert.
        </li>
        <li>
          Unfall- und Bußgelddaten (Unfallort einschließlich der im Unfallbericht erfassten
          Koordinaten — diese werden auf dem Server gespeichert —, Hergang, Schuldfrage,
          Versicherung, Beträge, Unterschriften; Bußgeldbescheid, Anhörungsbogen):
          Schadensregulierung gegenüber der Versicherung und Bearbeitung von
          Ordnungswidrigkeiten — Art. 6 Abs. 1 lit. b/f, im Beschäftigungskontext § 26 BDSG.
          Hierzu gehören auch <b>Daten Dritter</b>, die nicht beim Verantwortlichen beschäftigt
          sind: Unfallgegner (Name, Anschrift, Versicherer, Versicherungsscheinnummer,
          Kennzeichen) und Zeugen (Name, Kontakt). Rechtsgrundlage hierfür ist das berechtigte
          Interesse an der Schadensregulierung — Art. 6 Abs. 1 lit. f. Diese Daten sind
          ausschließlich für Beschäftigte des Kunden mit der Berechtigung «Unfälle &amp;
          Bußgelder» sichtbar.
        </li>
        <li>
          Beanstandungen und Warenschäden (Fotos oder Scans von Beanstandungsbelegen, auf denen
          Name und Anschrift des Paketempfängers stehen können; Paketnummer, Tour, Beträge):
          Bearbeitung von Beanstandungen des Auftraggebers im Auftrag des Kunden — Art. 6 Abs. 1
          lit. b/f. Daten der Paketempfänger sind <b>Daten Dritter</b>; sie werden nur zur
          Klärung der jeweiligen Beanstandung verwendet.
        </li>
        <li>
          Gesundheitsbezogene Daten (Krankmeldungen, besondere Kategorie): nur im erforderlichen
          Umfang — Art. 9 Abs. 2 lit. b i. V. m. § 26 Abs. 3 BDSG.
        </li>
        <li>
          Marktzugang-Dokumente (Nachweise des Unternehmens für den Auftraggeber; darunter
          können Führungszeugnisse sein — Art. 10 DSGVO): Verwaltung von Fristen und Nachweisen
          im Auftrag des Kunden — Art. 6 Abs. 1 lit. b/f.
        </li>
        <li id="ki" className="scroll-mt-20">
          <b>KI-Funktionen</b> (optional): Ergebnisse der KI sind stets Vorschläge, die ein
          Mensch prüft und bestätigt. Je nach Funktion werden an den KI-Anbieter übermittelt:
          beim Assistenten Ihre Frage und die zur Beantwortung nötigen Daten des eigenen
          Unternehmens (Fahrzeuge, Beschäftigte einschließlich aktueller Abwesenheiten und
          laufender Krankmeldungen — vergangene Krankmeldungen des laufenden und des
          vorangegangenen Kalenderjahres nur bei Fragen von Personen mit dem Recht «Personal»,
          jeweils nur Zeitraum und Anzahl der Tage, nie Grund oder Bescheinigung —, Touren,
          Tanken, Schäden, Beanstandungen, Fristen; nicht:
          Inhalte des Firmenchats; ohne erteilte Zustimmung arbeitet der Assistent im Modus
          ohne Unternehmensdaten — dann werden nur Ihre Fragen aus diesem Gespräch und Auszüge aus der Programmhilfe
          übermittelt, keine Namen und keine Daten des Unternehmens); bei der Schadensanalyse
          die Schadensfotos; bei Beanstandungen und Warenschäden aus Foto das Foto bzw. die Datei einschließlich des
          darauf lesbaren Empfängernamens und der Anschrift; beim Datenimport der Inhalt der
          hochgeladenen Datei (Text, PDF, Bilder — kann personenbezogene Daten der
          Beschäftigten enthalten); bei der Marktzugang-Dokumentenerkennung die hochgeladenen
          PDF-Seiten (ggf. einschließlich Führungszeugnis); beim Wochenbericht des Betreibers
          zusammengefasste Kennzahlen je Unternehmen mit pseudonymisierten Firmennamen, ohne
          Personendaten. Der Anbieter verwendet die Daten nicht zum
          Training seiner Modelle. Anfragen an den Assistenten werden in KEPwise 90 Tage
          protokolliert. Das Kundenunternehmen kann alle KI-Funktionen für das gesamte
          Unternehmen abschalten (Einstellungen → Anbindungen) und den Zugriff je Beschäftigtem
          entziehen. Vor der ersten Nutzung einer KI-Funktion wird jeder Nutzer in der
          Anwendung über den Anbieter und die übermittelten Daten informiert und um Zustimmung
          gebeten; die Zustimmung kann in den Profileinstellungen widerrufen werden —
          Art. 6 Abs. 1 lit. a/b/f; Anbieter siehe Abschnitte 4 und 5.
        </li>
        <li>
          Spracheingabe im Assistenten (optional, Web Speech API des Browsers): die Sprache wird
          durch den Browser erkannt und kann dabei vom Browser-Hersteller (z. B. Google, Apple)
          verarbeitet werden; der erkannte Text erscheint im Eingabefeld und kann vor dem
          Absenden geändert werden. In der iPhone-App steht die Spracheingabe nicht zur
          Verfügung — Art. 6 Abs. 1 lit. a.
        </li>
        <li>
          Maschinelle Übersetzung (DeepL SE, Köln): Freitext-Notizen der Schadensdokumentation
          und Texte der Unterweisungsnachweise werden zur mehrsprachigen Anzeige übersetzt —
          Art. 6 Abs. 1 lit. b/f.
        </li>
        <li>
          Firmenchat (Nachrichten, Fotos und Dateien der Beschäftigten, Reaktionen, Lesestatus;
          Anwesenheit «online», solange die Anwendung geöffnet ist): interne Kommunikation im
          Auftrag des Kunden — Art. 6 Abs. 1 lit. b/f, im Beschäftigungskontext § 26 BDSG.
          Nachrichten werden nach der vom Kundenunternehmen eingestellten Frist (1 bis 120
          Monate, Voreinstellung 12 Monate) automatisch gelöscht; gelöschte oder bearbeitete
          Nachrichten werden nicht in früheren Fassungen aufbewahrt. Ein Änderungsprotokoll des
          Chats (wer wann eine Nachricht gesendet, bearbeitet oder gelöscht hat — ohne Inhalt)
          wird 24 Monate aufbewahrt. Der Support von KEPwise kann im Rahmen der Unterstützung
          des Kunden (aktive Support-Sitzung) auf die Inhalte des Firmenchats zugreifen und dort
          schreiben; jeder solche Zugriff wird protokolliert und ist für den Kunden einsehbar,
          Nachrichten des Supports sind als «KEPwise-Support» gekennzeichnet.
        </li>
        <li>
          Push-Benachrichtigungen (optional, je Gerät vom Nutzer eingeschaltet) zu Nachrichten
          im Firmenchat sowie zu Fristen und Erinnerungen: gespeichert werden die Zustelladresse
          des Push-Dienstes (im Browser: Google FCM, Apple, Mozilla, Microsoft; in der
          iPhone-App: das Geräte-Token des Apple Push Notification service), Gerätebezeichnung
          und Zeitpunkte. Im Browser wird der Inhalt (Titel und die ersten 40 Zeichen)
          Ende-zu-Ende verschlüsselt übermittelt (Web Push, RFC 8291), der Push-Dienst sieht nur
          Adresse und Zeitpunkt. In der iPhone-App stellt Apple die Benachrichtigung zu (Apple
          Push Notification service; Apple Distribution International Ltd., Irland): Titel und
          Vorschau (bis 40 Zeichen) werden dafür transportverschlüsselt an Apple übergeben und
          sind für Apple lesbar. Abmeldung jederzeit in den Einstellungen bzw. in den
          iOS-Einstellungen; bei Abmeldung vom Gerät oder Ende des Zugangs wird die Anmeldung
          sofort gelöscht — Art. 6 Abs. 1 lit. b/f.
        </li>
        <li>
          Transaktions-E-Mails (Einladung, Passwort zurücksetzen, Sicherheitshinweise): Versand
          über den E-Mail-Dienst des Auftragsverarbeiters (siehe Abschnitt 4) — Art. 6 Abs. 1
          lit. b/f.
        </li>
        <li>
          Protokolldaten der Anwendung (Zugriffs- und Sicherheitsprotokolle, Protokoll der
          Support-Zugriffe): Sicherheit und Nachweisbarkeit — Art. 6 Abs. 1 lit. f, Art. 5
          Abs. 2.
        </li>
        <li>
          Nutzungsprotokoll (aufgerufene Bereiche, betätigte Schaltflächen, ausgeführte Aktionen
          — jeweils nur Bezeichnung und Pfad, ohne Inhalte, Feldwerte oder Gesundheitsdaten):
          Support, Fehlersuche und Weiterentwicklung des Produkts — Art. 6 Abs. 1 lit. f, im
          Beschäftigungskontext § 26 BDSG. Das Protokoll wird unabhängig vom Support-Zugriff
          geführt und ist dem Anbieter zugänglich; der Kunde informiert seine Beschäftigten
          (Anlage zum AVV).
        </li>
        <li>
          Anwesenheit in der Anwendung («online»-Zeiten): Zeitpunkte, zu denen die Anwendung
          geöffnet war, werden 30 Tage aufbewahrt. Aus ihnen sieht der Administrator des
          Kundenunternehmens unter «Team → Online», ob und wie lange ein Beschäftigter die
          Anwendung an einem Tag genutzt hat; der Anbieter sieht diese Daten zu Support-Zwecken
          — Art. 6 Abs. 1 lit. f, im Beschäftigungskontext § 26 BDSG. Der Kunde informiert
          seine Beschäftigten hierüber.
        </li>
        <li>
          Ladezeit-Messung (Vercel Speed Insights): technische Messwerte zur Ladegeschwindigkeit
          der Seiten (z.&nbsp;B. Zeit bis zur Anzeige, aufgerufener Pfad, Gerätetyp, Land)
          ohne Cookies, ohne Kennung der Person und ohne Inhalte — Art. 6 Abs. 1 lit. f
          (stabile und schnelle Anwendung).
        </li>
      </ul>
    ),
  },
  {
    h: "4. Empfänger / Auftragsverarbeiter",
    body: (
      <>
        <p className="mb-1.5">Eingesetzte Auftragsverarbeiter und Dienstleister (jeweils mit AVV/DPA):</p>
        <ul className="mb-1.5 list-disc space-y-1 pl-5">
          <li>
            <b>Supabase</b> — Datenbank, Authentifizierung, Datei-Speicher; Region Frankfurt
            (EU).
          </li>
          <li>
            <b>Vercel Inc.</b> — Hosting der Anwendung (Region Frankfurt), Server-Protokolle und
            Ladezeit-Messung (Speed Insights).
          </li>
          <li>
            <b>Anthropic (Claude)</b> — KI-Funktionen; je nach Konfiguration direkt bei Anthropic
            PBC (USA, auf Grundlage von EU-Standardvertragsklauseln) oder über Amazon Web
            Services innerhalb der EU (Zugang über Frankfurt, Verarbeitung in einer der
            EU-Regionen des Anbieters). Keine Verwendung der Daten zum Training.
          </li>
          <li>
            <b>DeepL SE</b> (Köln) — maschinelle Übersetzung von Notizen und
            Unterweisungstexten.
          </li>
          <li>
            <b>KEPgeo</b> (geo-api.kepwise.de) — Telematik-Anbieter für Fahrzeugpositionen, Strecken,
            Auswertungen, Zonen und Startsperre; nur, wenn das Kundenunternehmen die Anbindung
            beauftragt hat.
          </li>
          <li>
            <b>Apple Inc. / Apple Distribution International Ltd.</b> — Kartendarstellung
            (MapKit JS) und Zustellung von Push-Benachrichtigungen an die iPhone-App (APNs).
          </li>
          <li>
            <b>Cloudflare, Inc.</b> — Bot-Schutz (Turnstile) auf Anmelde- und
            Passwort-Zurücksetzen-Seite.
          </li>
          <li>
            <b>Infomaniak Network SA</b> (Schweiz) — Versand der Transaktions-E-Mails
            (Einladungen, Passwort zurücksetzen).
          </li>
          <li>
            <b>Resend, Inc.</b> (USA) — Versand weiterer System-E-Mails, soweit konfiguriert.
          </li>
          <li>
            <b>GitHub, Inc.</b> (USA) — Download und Aktualisierung des Windows-Programms; dabei
            wird die IP-Adresse übermittelt.
          </li>
          <li>
            Push-Dienste der Browser-Hersteller (Google FCM, Apple, Mozilla, Microsoft) — nur
            Zustelladresse und Zeitpunkt, Inhalt verschlüsselt.
          </li>
        </ul>
        <p className="mt-1.5">
          <b>Lokale Speicherung auf dem Gerät:</b> Face ID / Touch ID (nur in der iPhone-App, nur
          mit Ihrer Zustimmung beim Anmelden bzw. im Profil): Ihre Anmeldedaten werden
          ausschließlich im Schlüsselbund (Keychain) Ihres Geräts gespeichert und sind nur mit
          Ihrer Biometrie lesbar. Sie werden nicht an unsere Server oder an Dritte übertragen; die
          biometrischen Merkmale selbst verlassen das Gerät nie und sind für uns und die App nicht
          zugänglich. Die gespeicherten Daten werden gelöscht, sobald Sie die Funktion im Profil
          ausschalten, Ihre E-Mail-Adresse ändern, das beim Anmelden eingegebene Passwort nicht mehr
          passt, wenn Sie Ihr Konto löschen oder sich die hinterlegten Gesichter/Fingerabdrücke
          ändern. Face ID ersetzt den zweiten Faktor nicht.
        </p>
        <p>Eine Weitergabe an Dritte zu eigenen Zwecken erfolgt nicht.</p>
      </>
    ),
  },
  {
    h: "5. Übermittlung in Drittländer",
    body: (
      <>
        <p className="mb-1.5">
          Datenbank, Datei-Speicher und Hosting erfolgen innerhalb der EU (Frankfurt). Eine
          Übermittlung in Drittländer findet in folgenden Fällen statt:
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            KI-Funktionen: je nach Konfiguration an Anthropic PBC (USA) auf Grundlage von
            EU-Standardvertragsklauseln bzw. des EU-US Data Privacy Framework — oder innerhalb
            der EU über Amazon Web Services (Zugang über Frankfurt, Verarbeitung in einer der
            EU-Regionen des Anbieters).
          </li>
          <li>
            Cloudflare Turnstile (USA/EU), Vercel (Betreiber in den USA, Hosting in Frankfurt),
            Apple (Karten, Push) und Resend (USA, soweit konfiguriert): jeweils auf Grundlage von
            EU-Standardvertragsklauseln bzw. des EU-US Data Privacy Framework.
          </li>
          <li>
            Infomaniak Network SA (Schweiz): Angemessenheitsbeschluss der EU-Kommission.
          </li>
          <li>
            Spracheingabe im Browser: abhängig vom Hersteller Ihres Browsers (z. B. Google,
            Apple); Sie entscheiden durch die Nutzung der Mikrofon-Funktion.
          </li>
        </ul>
      </>
    ),
  },
  {
    h: "6. Speicherdauer",
    body: (
      <>
        <p className="mb-1.5">
          Daten werden gelöscht, sobald sie für die Zwecke nicht mehr erforderlich sind, unter
          Beachtung gesetzlicher Aufbewahrungsfristen. Geschäftsunterlagen wie abgeschlossene
          und unterschriebene Protokolle werden nach § 257 HGB, § 147 AO bis zu 10 Jahre
          aufbewahrt; im Übrigen bestehen die Daten, solange das Konto bzw. das
          Kundenunternehmen in KEPwise besteht. Einzelheiten regelt das Löschkonzept.
        </p>
        <p className="mb-1.5">
          <b>Import-Dateien:</b> Hochgeladene Dateien zur Datenübernahme werden 90 Tage nach
          dem Upload automatisch gelöscht; der Eintrag über den Upload selbst bleibt als
          Nachweis erhalten. Auf Wunsch löschen wir eine Datei jederzeit früher. Der
          vorherige Stand geänderter Datensätze, den KEPwise für das Rückgängigmachen
          eines Imports sichert, wird 31 Tage nach dem Import gelöscht; bei der Löschung
          eines Beschäftigten nach Art. 17 DSGVO sofort.
        </p>
        <p className="mb-1.5">
          <b>Firmenchat:</b> Nachrichten nach der vom Kundenunternehmen eingestellten Frist
          (1–120 Monate, Voreinstellung 12 Monate); Änderungsprotokoll 24 Monate.
        </p>
        <p className="mb-1.5">
          <b>Nutzungsprotokoll und Assistenten-Anfragen:</b> 90 Tage nach Entstehung;
          Anwesenheitsmarken («online») 30 Tage. Beim Löschen eines Kontos werden dessen
          Einträge anonymisiert.
        </p>
        <p>
          <b>Telematik:</b> Strecken, Fahrten und Auswertungen werden nicht in KEPwise
          gespeichert, sondern bei jedem Abruf beim Telematik-Anbieter gelesen; die
          Aufbewahrung dort richtet sich nach dem Vertrag des Kundenunternehmens mit dem
          Anbieter.
        </p>
      </>
    ),
  },
  {
    h: "7. Ihre Rechte",
    body: (
      <>
        <p className="mb-1.5">
          Sie haben das Recht auf Auskunft (Art. 15), Berichtigung (Art. 16), Löschung
          (Art. 17), Einschränkung der Verarbeitung (Art. 18) und Datenübertragbarkeit
          (Art. 20). Soweit eine Verarbeitung auf Einwilligung beruht, können Sie diese jederzeit
          mit Wirkung für die Zukunft widerrufen.
        </p>
        <p className="mb-1.5">
          <b>Konto selbst löschen:</b> Jeder Nutzer kann sein Konto in der Anwendung selbst
          löschen (Einstellungen → Profil → «Konto löschen», mit Passwortbestätigung). Damit
          enden Anmeldung und Mitgliedschaften in allen Unternehmen; Anmeldedaten, zweiter
          Faktor und Push-Registrierungen werden gelöscht. Beschäftigtendaten, Protokolle und
          unterschriebene Nachweise bleiben beim jeweiligen Kundenunternehmen im Rahmen seiner
          Aufbewahrungspflichten (Abschnitt 6); dort, wo das Konto Urheber aufbewahrungspflichtiger
          Einträge ist, bleibt nur eine anonyme Kennung ohne Name und E-Mail bestehen.
          Inhaber eines Kundenunternehmens übergeben das Unternehmen zuvor an eine andere Person
          (über den Support).
        </p>
        <p className="mb-1.5">
          <b>Widerspruchsrecht (Art. 21):</b> Soweit wir Daten auf Grundlage eines berechtigten
          Interesses (Art. 6 Abs. 1 lit. f) verarbeiten, können Sie aus Gründen, die sich aus
          Ihrer besonderen Situation ergeben, jederzeit Widerspruch einlegen. Wir verarbeiten
          die Daten dann nicht mehr, es sei denn, es liegen zwingende schutzwürdige Gründe vor,
          die Ihre Interessen überwiegen, oder die Verarbeitung dient der Geltendmachung,
          Ausübung oder Verteidigung von Rechtsansprüchen.
        </p>
        <p className="mb-1.5">
          Für Daten, die Ihr Arbeitgeber in KEPwise verarbeitet, richten Sie Ihre Anfrage an
          diesen; für Konto-/Anmeldedaten und den Betrieb der Anwendung an{" "}
          <a href="mailto:admin@kepwise.de" className="underline">
            admin@kepwise.de
          </a>
          .
        </p>
        <p>
          Sie haben zudem das Recht auf Beschwerde bei einer Datenschutz-Aufsichtsbehörde
          (Art. 77), insbesondere am Ort Ihres Aufenthalts oder des mutmaßlichen Verstoßes. Für
          den Sitz des Betreibers zuständig: Die Landesbeauftragte für den Datenschutz und für
          das Recht auf Akteneinsicht Brandenburg (LDA Brandenburg), Stahnsdorfer Damm 77,
          14532 Kleinmachnow.
        </p>
      </>
    ),
  },
  {
    h: "8. Bereitstellungspflicht",
    body: (
      <p>
        Die Bereitstellung bestimmter Daten kann zur Begründung/Durchführung des Nutzungs- bzw.
        Beschäftigungsverhältnisses erforderlich sein; ohne diese Daten kann der Dienst ggf.
        nicht oder nur eingeschränkt erbracht werden.
      </p>
    ),
  },
  {
    h: "9. Automatisierte Entscheidungen",
    body: (
      <p>
        Eine ausschließlich automatisierte Entscheidungsfindung einschließlich Profiling i. S. d.
        Art. 22 findet nicht statt. KI-Funktionen liefern ausschließlich Vorschläge (z. B.
        vorgeschlagene Schadensmarkierungen, erkannte Dokumente, Importvorschläge), die stets
        von einem Menschen geprüft und bestätigt werden.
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
          (Rechtsgrundlage: § 25 Abs. 2 Nr. 2 TDDDG bzw. Art. 6 Abs. 1 lit. b/f DSGVO); eine
          Einwilligung ist hierfür nicht erforderlich. Im Einzelnen:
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
                  Seite ohne Flackern in der richtigen Darstellung erscheint. Die älteren Cookies{" "}
                  <span className="font-mono">kepwise-theme</span> und{" "}
                  <span className="font-mono">kepwise-style2</span> werden beim nächsten Aufruf
                  übernommen und gelöscht.
                </td>
                <td className="py-1 pr-3">1 Jahr</td>
                <td className="py-1">KEPwise (First-Party)</td>
              </tr>
              <tr className="border-b border-border">
                <td className="py-1 pr-3 font-mono">kw-ai-consent</td>
                <td className="py-1 pr-3">
                  Nur im öffentlichen Demo-Konto: Zeitpunkt der in diesem Browser erteilten
                  Zustimmung zu den KI-Funktionen. Bei allen anderen Konten wird die Zustimmung
                  im Profil gespeichert, nicht im Cookie.
                </td>
                <td className="py-1 pr-3">1 Jahr; wird beim Widerruf gelöscht</td>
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
              <tr className="border-b border-border">
                <td className="py-1 pr-3 font-mono">kepwise-push-device</td>
                <td className="py-1 pr-3">
                  Kennung der Push-Anmeldung dieses Geräts, damit sie bei Abmeldung gelöscht
                  werden kann
                </td>
                <td className="py-1 pr-3">Solange Push auf dem Gerät aktiv ist; wird bei Abmeldung gelöscht</td>
                <td className="py-1">KEPwise (First-Party)</td>
              </tr>
              <tr className="border-b border-border">
                <td className="py-1 pr-3 font-mono">kepwise-avv-pending</td>
                <td className="py-1 pr-3">
                  Merkt bei aktivem zweiten Faktor die auf der Anmeldeseite erteilte
                  AVV-Zustimmung, bis der Code eingegeben ist
                </td>
                <td className="py-1 pr-3">15 Minuten</td>
                <td className="py-1">KEPwise (First-Party)</td>
              </tr>
              <tr>
                <td className="py-1 pr-3 font-mono">kepwise-cookie-ack u. a.</td>
                <td className="py-1 pr-3">
                  Lokaler Speicher des Browsers (localStorage, kein Cookie): Kenntnisnahme des
                  Cookie-Hinweises, ausgeblendete Hinweise, Karten-Token, Entwürfe und Filter
                  der Oberfläche
                </td>
                <td className="py-1 pr-3">Bis zur Löschung der Browserdaten</td>
                <td className="py-1">KEPwise (First-Party)</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p>
          <b>Tracking-, Analyse- oder Werbe-Cookies werden nicht verwendet</b>; es findet keine
          Weitergabe an Werbenetzwerke und kein Cross-Site-Tracking statt. Ein Consent-Banner ist
          daher nicht erforderlich. Sollten künftig einwilligungspflichtige Cookies hinzukommen,
          wird zuvor eine Einwilligung eingeholt (§ 25 Abs. 1 TDDDG).
        </p>
      </>
    ),
  },
  {
    h: "11. Sicherheit",
    body: (
      <p>
        Es werden technische und organisatorische Maßnahmen getroffen (u. a. Mandantentrennung
        per Row Level Security, TLS-Verschlüsselung, Zugriffskontrolle über Rollen und Rechte,
        optionale Zwei-Faktor-Authentisierung, Protokollierung, EU-Hosting).
      </p>
    ),
  },
];

export default function DatenschutzPage() {
  return (
    <main className="mx-auto max-w-2xl px-4 py-10 text-sm leading-relaxed text-foreground">
      <h1 className="mb-2 text-2xl font-semibold">Datenschutzerklärung</h1>
      <p className="mb-6 text-xs text-muted-foreground">Stand: 26. November 2026</p>
      {SECTIONS.map((s) => (
        <section key={s.h} id={s.id} className="mb-4">
          <h2 className="mb-1 text-base font-semibold">{s.h}</h2>
          <div>{s.body}</div>
        </section>
      ))}
    </main>
  );
}
