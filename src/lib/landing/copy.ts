// Тексты лендинга на всех 6 языках приложения. Отдельный модуль, НЕ
// messages.ts: там жёсткий паритет ключей для UI приложения, здесь — свой
// словарь страницы. Локаль выбирается как на /login: cookie kepwise-locale
// или Accept-Language (resolveRequestLocale). de — источник; ro/tr/pl отдать
// носителям на вычитку перед коммерческим запуском.
import type { Locale } from "@/lib/i18n/messages";

export interface LandingCopy {
  meta: { title: string; description: string };
  header: {
    login: string;
    /** Для уже вошедшего: лендинг его больше не уводит внутрь автоматически. */
    app: string;
    cta: string;
  };
  hero: {
    eyebrow: string;
    title1: string;
    title2: string;
    title2Accent: string;
    subtitle: string;
    cta: string;
    /** Условия под кнопкой: обещание «30 дней» без них — обещание без оговорки. */
    ctaNote: string;
    ctaWhatsApp: string;
    ctaEmail: string;
    /** Кнопка App Store рядом с WhatsApp (24.10): верхняя мелкая строка и aria-label. */
    appStoreTop: string;
    appStore: string;
    /** Кнопка «KEPwise для Windows» рядом с App Store (09.11): верхняя строка и aria-label. */
    windowsTop: string;
    windows: string;
    /** Заготовка сообщения в WhatsApp: пустой чат — барьер для того, кто не любит писать. */
    waPrefill: string;
    trust: string;
  };
  pains: {
    title: string;
    items: { quote: string; note: string; badge?: string }[];
  };
  /** Импорт: как фирма заводится файлом, а не руками. */
  onboarding: {
    badge: string;
    title: string;
    text: string;
    bullets: string[];
    shotCaption: string;
  };
  solutions: {
    title: string;
    subtitle: string;
    /** Четыре главных — каждое со своим экраном приложения. */
    items: { title: string; bullets: string[]; badge?: string }[];
    /** Остальное — компактной сеткой: показать, но не растягивать на семь экранов. */
    moreTitle: string;
    more: { icon: string; title: string; bullets: string[] }[];
    /**
     * Галерея под сеткой (10.11): шесть экранов разделов, у которых своей секции нет, —
     * подписи по порядку MORE_GALLERY_SHOTS. Карточка говорит, что раздел делает, кадр — что он есть.
     */
    galleryTitle: string;
    gallery: [string, string, string, string, string, string];
  };
  /**
   * Tourenplanung — недельный план туров (135). Первая секция после болей:
   * «Кто завтра на туре 27?» — первая жалоба на странице, и ответ должен
   * стоять сразу за ней, а не через шесть экранов.
   */
  tourplan: {
    badge: string;
    title: string;
    text: string;
    bullets: string[];
    /** Подписи под тремя телефонами: доска недели, день, лист на стену. */
    shotBoard: string;
    shotDay: string;
    shotSheet: string;
  };
  /** Кнопка посреди страницы: от первого экрана до подвала её иначе нет вовсе. */
  midCta: { text: string; cta: string };
  /** Ответ на «у меня уже Excel» — возражение, которое иначе не закрыто. */
  excel: { title: string; text: string };
  /** Условия подписки без прайс-таблицы: цену называем в разговоре. */
  price: {
    title: string;
    text: string;
    bullets: string[];
    cta: string;
    bigFleet: string;
  };
  /** Передача авто: выдача, возврат, замена — акт с подписями. */
  handover: {
    badge: string;
    title: string;
    text: string;
    bullets: string[];
    /** Кто подписывает акт: водитель и представитель фирмы (с 23.10 ровно двое, свидетеля нет). */
    signers: [string, string];
    /** Подпись под телефоном с мастером возврата. */
    shotCaption: string;
    expand: string;
    collapse: string;
  };
  /** Marktzugang по § 6 PostG: реестр BNetzA, два экрана модуля. */
  marktzugang: {
    badge: string;
    title: string;
    text: string;
    bullets: string[];
    /** Подписи под телефонами: центр готовности и реестр Nachweise. */
    shotReadiness: string;
    shotDocuments: string;
    /** Дата, после которой без записи в реестре работать нельзя. */
    deadline: string;
  };
  /**
   * KEPgeo — живая карта (10.11): где стоит машина и с какого времени. Раньше секция
   * показывала экран настроек трекеров — то есть подготовку, а не результат.
   */
  telematics: {
    badge: string;
    title: string;
    text: string;
    bullets: string[];
    shotCaption: string;
  };
  /** Чат фирмы: ответ на «пять групп в WhatsApp». */
  chat: {
    badge: string;
    title: string;
    text: string;
    bullets: string[];
    shotCaption: string;
  };
  /** Штрафы и ДТП: кто был за рулём, сроки, дело о ДТП. Два телефона. */
  incidents: {
    badge: string;
    title: string;
    text: string;
    bullets: string[];
    shotFines: string;
    shotAccident: string;
  };
  /** Устройства: приложение App Store (iPhone, iPad, Mac с чипом Apple — с 1.0.1, решение владельца
   *  11.11 написать сразу, до одобрения Apple), Windows, большой экран, браузер — и кадр с компьютера. */
  devices: {
    badge: string;
    title: string;
    text: string;
    bullets: string[];
    shotCaption: string;
  };
  /** Кадры: праздники, номера, отсутствия, остаток отпуска. */
  people: {
    badge: string;
    title: string;
    text: string;
    bullets: string[];
    shotCaption: string;
  };
  security: {
    badge: string;
    title: string;
    text: string;
    bullets: string[];
    example: {
      title: string;
      /** icon — имя AppIcon из приложения (те же значки, что в нижней навигации). */
      rows: { icon: string; area: string; person: string }[];
      note: string;
    };
  };
  ai: {
    badge: string;
    title: string;
    text: string;
    bullets: string[];
  };
  languages: { title: string; text: string };
  trust: {
    title: string;
    text: string;
    metrics: { value: string; label: string }[];
    support: string[];
  };
  pricing: {
    title: string;
    subtitle: string;
    sliderLabel: string;
    inputLabel: string;
    vehicles: string;
    perMonth: string;
    vatNote: string;
    introNote: string;
    allIn: string;
    cta: string;
    ctaHint: string;
    bigFleet: string;
    contactCta: string;
  };
  finalCta: {
    title: string;
    text: string;
    whatsapp: string;
    emailLabel: string;
  };
  footer: { imprint: string; privacy: string; terms: string; rights: string };
}

const de: LandingCopy = {
  meta: {
    title: "KEPwise — Fuhrpark, Fahrer und Touren in einer App",
    description:
      "Die App für Subunternehmer in der Paketlogistik: Wochenplan der Touren, Fuhrpark, Personal, Werkstatt, Tankkarten, Versicherungen und die Eintragung bei der Bundesnetzagentur — mobil, mehrere Standorte, 6 Sprachen.",
  },
  header: { login: "Login", app: "Zur App", cta: "30 Tage testen" },
  hero: {
    eyebrow: "Für Transportunternehmen",
    title1: "Sie führen einen Betrieb.",
    title2: "Keinen ",
    title2Accent: "Papierstapel.",
    subtitle:
      "Der Wochenplan der Touren, Fahrer, Fahrzeuge, Werkstatt, Tankkarten, Versicherungen und die Fristen, die Ihnen sonst niemand abnimmt — alles an einer Stelle. Ohne Zettel, ohne Excel, ohne 20 Anrufe am Tag.",
    cta: "30 Tage testen",
    ctaNote: "Vertrag ab dem ersten Tag, in den ersten 30 Tagen kostenfrei beendbar. Ab 5 Fahrzeugen.",
    ctaWhatsApp: "Kurz per WhatsApp fragen",
    ctaEmail: "Kurz per E-Mail fragen",
    appStoreTop: "Laden im",
    appStore: "KEPwise im App Store laden",
    windowsTop: "Laden für",
    windows: "KEPwise für Windows laden",
    waPrefill: "Hallo, ich habe ___ Fahrzeuge und möchte KEPwise sehen.",
    trust: "Von Praktikern gebaut — aus einem Betrieb mit über 10 Jahren am Markt.",
  },
  pains: {
    title: "Ihr Tag klingt so?",
    items: [
      {
        quote: "Wer fährt morgen Tour 27?",
        note: "20 Anrufe am Tag — und der Plan lebt nur in Ihrem Kopf. Sind Sie mal krank, steht der Betrieb.",
      },
      {
        quote: "Welcher Wagen ist gerade frei?",
        note: "Zettel, Excel, Gedächtnis: keiner weiß sicher, was frei ist, was in der Werkstatt steht und wann der nächste Service fällig ist.",
      },
      {
        quote: "Der TÜV war letzte Woche fällig.",
        note: "Der Brief lag im Papierstapel. Jetzt: Bußgeld, ein Standtag — schnell mehrere hundert Euro. Und das Depot merkt es sich.",
      },
      {
        quote: "Der Neue fängt Montag an.",
        note: "Vertrag, Führerschein, Scanner, Tour — drei Tage Telefonate, und am Ende fehlt trotzdem etwas.",
      },
      {
        quote: "Eintragung bei der Bundesnetzagentur?",
        note: "Seit dem Postgesetz 2024 muss jeder Postdienstleister im Anbieterverzeichnis stehen — Subunternehmer eingeschlossen. Ohne Eintragung ist der Betrieb verboten, das Bußgeld beträgt bis zu 500.000 €.",
        badge: "Gesetzliche Pflicht",
      },
    ],
  },
  onboarding: {
    badge: "Start",
    title: "Ihre Daten kommen aus einer Datei — nicht aus 200 Formularen.",
    text: "Sie füllen unsere Excel-Datei aus und laden sie hoch — eine Datei statt zweihundert Formulare am Bildschirm. Danach stehen Fahrer, Fahrzeuge und Tankkarten im System.",
    bullets: [
      "Drei Vorlagen in der richtigen Reihenfolge: Mitarbeiter, Fuhrpark, Tankkarten",
      "Die Datei kommt schon mit Ihren Daten — Lücken ergänzen, zurückladen, fertig",
      "Tippfehler fallen vor dem Speichern auf: IBAN, Steuer-ID und FIN werden geprüft",
      "Eigene Datei? PDF, Foto oder fremdes Excel liest die KI",
      "Falsch geladen? Einen Upload unserer Vorlage nehmen Sie 30 Tage lang komplett zurück",
    ],
    shotCaption: "Datei ausfüllen — fertig",
  },
  excel: {
    title: "Ihr Excel darf bleiben.",
    text: "Alles lässt sich jederzeit nach Excel exportieren, dort ändern und zurückladen. Was KEPwise dazugibt: Es erinnert an Fristen, es lässt sich unterschreiben, und es geht nicht mit, wenn ein Mitarbeiter geht.",
  },
  solutions: {
    title: "Das nimmt Ihnen KEPwise ab",
    subtitle:
      "Vier Sachen, die einen Betrieb am meisten Geld und Nerven kosten — und was danach damit passiert.",
    items: [
      {
        title: "Kein Fahrzeug fällt mehr durch einen verpassten Termin",
        bullets: [
          "HU und Service melden sich Wochen vorher — nicht, wenn der Brief schon im Stapel liegt",
          "Ein Blick auf die Liste sagt, welcher Wagen heute fahren darf",
          "Jeder Schaden mit Schema, Foto und Unterschrift — bei der Rückgabe zählt nur das",
        ],
      },
      {
        title: "Das Teil ist da, bevor der Wagen steht",
        bullets: [
          "Sie sehen vorher, was zur Neige geht — und was es zuletzt gekostet hat",
          "Jedes Teil gehört zu einem Fahrzeug: Sie sehen, welcher Wagen Geld frisst",
          "UVV-Prüfung und Gewährleistung melden sich von selbst",
        ],
      },
      {
        title: "Zu viel getankt sehen Sie im Monat — nicht erst auf der Rechnung",
        bullets: [
          "Wer mehr verbraucht als vereinbart, fällt sofort auf",
          "Die Karte gehört zum Fahrer — auch wenn er morgen einen anderen Wagen fährt",
          "Jede Übergabe unterschrieben: im Streitfall wissen Sie, wer die Karte hatte",
        ],
      },
      {
        title: "Keine Police verlängert sich, weil die Kündigungsfrist verpasst wurde",
        bullets: [
          "Erinnert wird vor der Kündigungsfrist — mit Zeit zum Vergleichen",
          "Sie sehen, um wie viel Ihr Versicherer über die Jahre erhöht hat",
          "Der Nachweis der Verkehrshaftung ist beim Fahrer — auf dem Handy, in Sekunden",
        ],
      },
    ],
    moreTitle: "Und das läuft gleich mit",
    more: [
      {
        icon: "calendar",
        title: "Nie wieder zwei Fahrer gleichzeitig im Urlaub",
        bullets: [
          "Wer diese und nächste Woche fehlt, steht oben auf dem Bildschirm",
          "Resturlaub rechnet die App — Mo–Fr oder Mo–Sa, wie es bei Ihnen gilt",
          "Krankmeldung um sechs: eingetragen, und der Wochenplan weiß es",
        ],
      },
      {
        icon: "users",
        title: "Der Neue ist Montag einsatzbereit",
        bullets: [
          "Einarbeitungsliste Ihrer Firma — jeder Punkt mit Datum und Namen, pro Position ein- oder ausschaltbar",
          "Praktikum und Vertrag sind zwei Daten: Urlaub zählt ab dem Vertrag",
          "Sie sehen auf einen Blick, bei wem noch etwas fehlt",
        ],
      },
      {
        icon: "globe",
        title: "Mehrere Standorte, eine Firma",
        bullets: [
          "Jeder Standort mit eigenen Fahrzeugen, Leuten und Karten — das Team bleibt gemeinsam",
          "Fahrzeug oder Mitarbeiter umziehen: Dokumente, Protokolle und Historie fahren mit",
          "Im Kopf der App steht, in welchem Standort Sie gerade sind",
        ],
      },
      {
        icon: "package",
        title: "Reklamationen, die nicht im Chat verschwinden",
        bullets: [
          "Paketnummer, Fahrer, Tour, Wert — an einer Stelle statt in fünf WhatsApp-Gruppen",
          "Status beim Auftraggeber und intern getrennt: Sie sehen, worauf noch jemand wartet",
          "Vom Foto erfasst — die KI liest Nummer und Schaden selbst aus",
        ],
      },
      {
        icon: "inspection",
        title: "Fahrzeugkontrolle mit Note und Unterschrift",
        bullets: [
          "Alle paar Monate durchs Auto: Ausstattung, Zustand, Kilometerstand",
          "Warndreieck, Verbandkasten, Feuerlöscher — abgehakt statt erinnert",
          "Bei der nächsten Prüfung liegt der Nachweis fertig da",
        ],
      },
      {
        icon: "bell",
        title: "Erinnerungen landen beim Richtigen",
        bullets: [
          "Jeder Bereich hat seinen Verantwortlichen — er bekommt die Frist, nicht alle",
          "HU, Versicherung, Führerschein, UVV: eine Liste statt zehn Kalender",
          "Erledigt ist erledigt — die Zeile verschwindet, die Historie bleibt",
        ],
      },
      {
        icon: "archive",
        title: "Jedes Gerät mit Foto, Beleg und Ort",
        bullets: [
          "Scanner, Laptop, Hubwagen — mit Foto, Kaufbeleg und Seriennummer",
          "Inventur am Handy, auch bei schlechtem Netz — am Ende das unterschriebene Inventurprotokoll",
          "QR-Etiketten drucken, Inventarverzeichnis für den Steuerberater exportieren",
        ],
      },
      {
        icon: "clock",
        title: "Arbeitszeit: Stunden pro Tag, Mindestlohn geprüft",
        bullets: [
          "Stunden pro Tag eintragen — Urlaub, Krankheit und Feiertage stehen schon drin",
          "Der Monat zeigt, wo der Mindestlohn nicht erreicht wird — bevor der Zoll fragt",
          "Export als Excel fürs Lohnbüro; jede spätere Änderung steht mit Grund im Protokoll",
        ],
      },
      {
        icon: "pencil",
        title: "Unterweisungen mit Unterschrift",
        bullets: [
          "Erstunterweisung und jährliche Unterweisung — Vorlagen liegen bei, Sie passen sie an",
          "Unterschrieben wird am Handy oder auf Papier mit Foto",
          "Der Nachweis liegt als PDF bereit, wenn die Berufsgenossenschaft fragt",
        ],
      },
      {
        icon: "sparkles",
        title: "Der Einkauf kommt aus der Rechnung",
        bullets: [
          "Lieferantenrechnung hochladen — die KI liest die Positionen, Sie bestätigen",
          "Lager nach Zugängen: Das Älteste geht zuerst raus, der Lagerwert stimmt",
          "Preisverlauf pro Teil: Sie sehen, wenn der Lieferant teurer wird",
        ],
      },
      {
        icon: "car",
        title: "Digitaler Fahrzeugschein im Griff",
        bullets: [
          "Sie sehen, auf welchem Handy das Original in der i-Kfz-App liegt",
          "Welcher Fahrer eine Kopie hat — und wer sie nach der Rückgabe noch hat",
          "Wechselt das Halter-Handy, markiert KEPwise alle Kopien als ungültig",
        ],
      },
      {
        icon: "euro",
        title: "Warenschaden: jede Forderung mit Frist",
        bullets: [
          "Haftungsanerkenntnis hochladen — Paketnummer, Schaden-Nr. und Forderung werden ausgelesen",
          "Drei Arbeitstage Suchfrist: Sie sehen, was heute fällig ist",
          "Monatsbilanz: was die Firma trägt — pro Fahrer und pro Tour",
        ],
      },
    ],
    galleryTitle: "Und so sieht es aus",
    gallery: ["Inventar", "Arbeitszeit", "Unterweisungen", "Einkäufe", "Mitarbeiter", "Kraftstoff-Audit"],
  },
  handover: {
    badge: "Beweissicher",
    title: "Ausgeben, zurücknehmen, tauschen — jedes Mal mit Protokoll.",
    text: "Jede Fahrzeugübergabe wird zum unterschriebenen Übergabeprotokoll: Kilometerstand, Schäden, Fotos, Unterschriften. Schluss mit „das war ich nicht“.",
    bullets: [
      "Ausgeben, zurücknehmen, tauschen — jedes Mal ein eigenes unterschriebenes Protokoll, immer auf Deutsch, egal in welcher Sprache Ihr Team die App nutzt",
      "Ein Kratzer, den niemand dokumentiert hat, ist bei der Rückgabe Ihrer — samt Selbstbeteiligung",
      "Bei der Rücknahme liegt das Protokoll der Ausgabe daneben — kein Streit aus dem Gedächtnis",
      "Abgeschickt heißt unveränderbar: 10 Jahre digital gesichert, griffbereit bei jeder Prüfung",
    ],
    signers: ["Fahrer", "Übergeber"],
    shotCaption: "Rücknahme Schritt für Schritt",
    expand: "Vollständiges Protokoll ansehen",
    collapse: "Protokoll einklappen",
  },
  marktzugang: {
    badge: "Gesetzliche Pflicht",
    title: "Bundesnetzagentur: eingetragen und nachweisbar in Ordnung.",
    text: "Das Postgesetz von 2024 verlangt von jedem Postdienstleister die Eintragung im Anbieterverzeichnis — Subunternehmer eingeschlossen. Wer nicht eingetragen ist, darf nicht fahren und riskiert ein Bußgeld von bis zu 500.000 €.",
    bullets: [
      "Sie sehen jederzeit, wo Ihr Antrag steht und was noch fehlt",
      "Drei getrennte Listen — BNetzA, PQ-KEP und Ihr Auftraggeber: jedes Dokument einmal hochladen, es zählt überall, wo es gebraucht wird",
      "Jede Frist nach der Liste, für die sie gilt — KEPwise erinnert vorher; rot nur, wenn wirklich etwas abgelaufen ist",
      "Die Angaben fürs BNetzA-Formular stehen bereit: Beschäftigte und Fahrzeuge bis und über 3,5 t",
    ],
    shotReadiness: "Marktzugang-Übersicht",
    shotDocuments: "Dokumentenregister",
    deadline: "Ohne Eintragung darf nur noch bis 31.03.2027 gefahren werden — und das nur, wenn der Antrag gestellt und angenommen ist.",
  },
  tourplan: {
    badge: "Wochenplan",
    title: "Der Wochenplan baut sich selbst — Sie setzen nur die Vertretung.",
    text: "Stammfahrer, Fahrzeug, Urlaub, Krankmeldung, FLEX und Praktikanten stehen längst in den Karten. Die Tafel setzt die Woche daraus zusammen und zeigt sofort, welcher Tag noch offen ist.",
    bullets: [
      "Die Lücke sehen Sie am Montag — nicht Freitag früh um sechs",
      "Zelle antippen: die App zeigt, wer genau an diesen Tagen frei ist",
      "Urlaub und Krankmeldung kommen aus den Karten — der Plan kann nicht veralten",
      "Vertretung eingesetzt? Der Stammfahrer ist für diesen Tag frei, nicht doppelt verplant",
      "Vier Ansichten einer Woche: Touren, Fahrer, Tag — und die Wandliste zum Ausdrucken oder als Excel",
      "Der Plan lebt nicht mehr nur in Ihrem Kopf: Sind Sie krank, läuft der Betrieb weiter",
    ],
    shotBoard: "Die Woche auf einen Blick",
    shotDay: "Offen — und wer frei ist",
    shotSheet: "Wandliste zum Ausdrucken",
  },
  midCta: {
    text: "Noch nicht im Anbieterverzeichnis? Schreiben Sie uns — wir gehen die Unterlagen mit Ihnen durch.",
    cta: "Per WhatsApp fragen",
  },
  telematics: {
    badge: "KEPgeo",
    title: "Wo steht welcher Wagen — und seit wann.",
    text: "Eigene Telematik KEPgeo: Die Tracker kommen von uns, Sie sehen Ihren Fuhrpark auf der Karte — im Depot, in der Werkstatt, beim Fahrer zu Hause.",
    bullets: [
      "Fährt, steht seit 16:42, keine neuen Daten — jeder Wagen mit seinem Zustand, am Marker das Foto des zugeordneten Fahrers",
      "Eigene Orte anlegen — Depot, Werkstatt, Stellplatz, Zuhause: In der Liste steht, wo der Wagen steht",
      "Fahrten, Stopps und Kilometer pro Tag — als Bericht und als CSV für die Buchhaltung",
      "Stehende Fahrzeuge lassen sich sperren, auch nachts nach Plan — jeder Befehl mit Namen im Protokoll",
      "Mit CAN-Anschluss kommen Kilometerstand und Tankfüllung vom Fahrzeug — niemand tippt sie ab",
      "Noch keine Tracker? Dann ändert sich nichts — die Anbindung wartet auf Sie",
    ],
    shotCaption: "Wer steht wo — und seit wann",
  },
  chat: {
    badge: "Chat",
    title: "Eine Gruppe statt fünf WhatsApp-Chats.",
    text: "Ein Chat für die ganze Firma — dort, wo auch Fahrzeuge, Touren und Protokolle liegen. Wer die Firma verlässt, ist am selben Tag draußen.",
    bullets: [
      "Jeder mit Zugang ist drin — ohne Telefonnummern zu sammeln und Gruppen zu pflegen",
      "Fotos und Dateien direkt in der Nachricht: der Kratzer, der Lieferschein, die gesperrte Rampe",
      "Mitteilungen aufs Handy — in der App oder im Browser, jeder schaltet sie selbst ein",
      "Gelesen-Haken und Reaktionen: ein Daumen statt zwanzig „ok“",
      "Die Nachrichten liegen bei der Firma, nicht auf privaten Handys — standardmäßig 12 Monate",
    ],
    shotCaption: "Ein Morgen im Firmen-Chat",
  },
  incidents: {
    badge: "Bußgelder & Unfälle",
    title: "Wer saß am Steuer? Steht schon da.",
    text: "Der Brief kommt Wochen später. KEPwise schlägt den Fahrer aus Wochenplan und Fahrzeugübergaben vor — und sagt dazu, woher es das weiß.",
    bullets: [
      "Bußgeld erfassen: Fahrzeug und Zeitpunkt genügen — der Fahrer wird vorgeschlagen, mit Quelle",
      "Anhörungsbogen und Zahlungsfrist melden sich, bevor es teurer wird",
      "Nach Fahrer: wer wie viel sammelt — Summe und Anzahl über 12 Monate",
      "Unfall am Straßenrand: Ort, Gegenseite, Fotos und Unterschriften direkt am Handy",
      "Am Ende steht der Unfallbericht als PDF — und die Erinnerung, ihn der Versicherung zu melden",
      "Alte Bußgelder kommen per Excel mit — als Historie, ohne dass alte Fristen Alarm schlagen",
    ],
    shotFines: "Bußgelder nach Fahrer",
    shotAccident: "Die Unfallakte",
  },
  devices: {
    badge: "Überall dabei",
    title: "Am Handy im Depot, am PC im Büro — dasselbe KEPwise.",
    text: "Eine Anmeldung, ein Datenstand: Was der Fahrer an der Rampe einträgt, sieht das Büro — ohne Anruf, ohne Zettel.",
    bullets: [
      "iPhone, iPad und Mac mit Apple-Chip: App aus dem App Store — mit Mitteilungen und Face ID oder Touch ID",
      "Windows: eigenes Programm für den Büro-PC, aktualisiert sich selbst",
      "iPad und großer Bildschirm: Liste und Karte nebeneinander statt untereinander",
      "Jedes andere Gerät: im Browser, ohne Installation",
    ],
    shotCaption: "KEPwise am Büro-PC",
  },
  people: {
    badge: "Personal",
    title: "Wenn das Lohnbüro anruft, suchen Sie nicht im Ordner.",
    text: "Alles, was zu einem Mitarbeiter gehört, liegt an einer Stelle — von der Steuer-ID bis zum Geburtstag.",
    bullets: [
      "Steuer-ID, Krankenkasse, IBAN — am Mitarbeiter, in Sekunden zur Hand",
      "Eine falsche Kontonummer fällt beim Eintragen auf, nicht am Zahltag",
      "Resturlaub steht dort, wo Sie entscheiden",
      "Geburtstag und Betriebsjubiläum morgens oben auf dem Bildschirm — bei Fahrermangel zählt das",
    ],
    shotCaption: "Heute hat jemand Geburtstag",
  },
  security: {
    badge: "DSGVO",
    title: "Ihre Daten. Ihre Regeln.",
    text: "Sie behalten die volle Kontrolle: Wer was sieht, entscheiden Sie — nicht die Software.",
    bullets: [
      "Rechte pro Modul und Mitarbeiter: Jeder sieht nur, was er braucht",
      "Zugang mit einem Klick entziehen — etwa wenn jemand das Team verlässt",
      "Lückenlose Historie: Jede Änderung bleibt nachvollziehbar",
      "Zwei-Faktor-Anmeldung für jedes Konto — einmal eingeschaltet, geht ohne Code nichts mehr",
      "DSGVO-konform, gehostet in Frankfurt — Ihre Daten bleiben in Deutschland",
      "Unterschriebene Protokolle lassen sich nicht mehr löschen — auch nicht von innen",
      "Geht ein Disponent, geht die Excel-Datei nicht mit: die Daten bleiben in der Firma, der Zugang ist mit einem Klick weg.",
    ],
    example: {
      title: "Jeder Bereich — ein Verantwortlicher. Jeder sieht nur seins:",
      rows: [
        { icon: "truck", area: "Fuhrpark", person: "Mitarbeiter 1" },
        { icon: "fuel", area: "Kraftstoff", person: "Mitarbeiter 2" },
        { icon: "calendar", area: "Urlaub", person: "Mitarbeiter 3" },
        { icon: "users", area: "Personal", person: "Mitarbeiter 4" },
        { icon: "inspection", area: "Schäden", person: "Mitarbeiter 5" },
        { icon: "wrench", area: "Reparatur", person: "Mitarbeiter 6" },
        { icon: "package", area: "Reklamationen", person: "Mitarbeiter 7" },
        { icon: "shield", area: "Versicherungen", person: "Mitarbeiter 8" },
        { icon: "list", area: "Marktzugang", person: "Mitarbeiter 9" },
      ],
      note: "Erinnerungen landen automatisch beim Richtigen — nicht bei allen.",
    },
  },
  ai: {
    badge: "KI-Assistent",
    title: "Ein Assistent, der Ihren Betrieb kennt.",
    text: "Fragen Sie einfach — per Text oder Sprache. Der Assistent sieht nur die Daten Ihrer Firma, und nur die Bereiche, für die der Fragende freigeschaltet ist.",
    bullets: [
      "Per Sprache oder Text fragen: „Wer hat morgen frei?“",
      "Fragen Sie: „Welcher Wagen verbraucht zu viel?“ — Antwort sofort, ohne Excel",
      "Schäden per Foto erkennen — die KI schlägt den Eintrag vor",
      "Reklamationen vom Foto erfassen — ohne Abtippen",
      "Liest Berichte und füllt sie selbst aus: Datei anhängen (Tanken, Personal) — der Assistent trägt alles ein",
    ],
  },
  languages: {
    title: "In der Sprache Ihrer Fahrer",
    text: "Jeder nutzt die App in seiner Sprache: Sie schreiben auf Deutsch — Ihr Team liest auf Rumänisch, Türkisch oder Polnisch. Der Fahrer braucht genau zwei Handgriffe: Abfahrtkontrolle abhaken und unterschreiben. Kein Schulungstag, keine Installation — Link öffnen und los.",
  },
  trust: {
    title: "Aus der Praxis — nicht aus dem Labor",
    text: "Gebaut von Leuten, die selbst Touren disponieren: KEPwise läuft jeden Tag in einem echten KEP-Subunternehmen — mit denselben Fahrzeugen, Fahrern und Fristen wie bei Ihnen. Was im Betrieb nicht funktioniert, kommt gar nicht erst in die App.",
    metrics: [
      { value: "0", label: "verpasste HU-Termine seit Einführung — bei 48 Fahrzeugen" },
      { value: "10", label: "Jahre digital gesicherte Protokolle" },
      { value: "6", label: "Sprachen im Team" },
    ],
    support: [
      "Support direkt in der App — schnell und in Ihrer Sprache",
      "Ideen direkt aus der App einreichen: Was vielen hilft, bauen wir",
      "Auf jedem Gerät: App für iPhone, iPad und Mac, Windows-Programm oder einfach im Browser",
    ],
  },
  pricing: {
    title: "Ein Preis, der mit Ihrem Fuhrpark wächst",
    subtitle: "Ab 5 Fahrzeugen. Alle Module inklusive. Keine Einrichtungsgebühr.",
    sliderLabel: "Wie viele Fahrzeuge haben Sie?",
    inputLabel: "oder Zahl eintippen",
    vehicles: "Fahrzeuge",
    perMonth: "€ / Monat",
    vatNote: "zzgl. MwSt.",
    introNote: "Einführungspreis für die ersten Pilotkunden — Ihr Preis pro Fahrzeug bleibt 12 Monate garantiert.",
    allIn: "Alle Module · alle Sprachen · unbegrenzte Nutzer",
    cta: "Jetzt starten · 30 Tage kostenfrei kündbar",
    ctaHint:
      "Der Online-Start ist bald verfügbar. Schreiben Sie uns kurz — wir schalten Sie noch heute frei:",
    bigFleet: "Mehr als 100 Fahrzeuge? Wir machen Ihnen ein individuelles Angebot.",
    contactCta: "E-Mail schreiben",
  },
  price: {
    title: "Was kostet KEPwise?",
    text: "Ein monatlicher Preis pro Fahrzeug — alle Module, alle Sprachen, unbegrenzt Nutzer, keine Einrichtungsgebühr. Wie hoch er bei Ihrer Flottengröße ist, sagen wir Ihnen im Gespräch in zwei Minuten.",
    bullets: [
      "Ab 5 Fahrzeugen.",
      "Der Vertrag läuft ab dem ersten Tag. In den ersten 30 Tagen beenden Sie ihn kostenfrei — dann zahlen Sie nichts.",
      "Nach den ersten 30 Tagen läuft der Vertrag ein Jahr. Er verlängert sich jeweils um ein Jahr, wenn Sie nicht spätestens einen Monat vor Ablauf kündigen.",
      "Als Pilotkunde bleibt Ihr Preis pro Fahrzeug 12 Monate unverändert.",
      "Wenn Sie gehen, nehmen Sie Ihre Daten mit: alles jederzeit als Excel exportierbar.",
    ],
    cta: "Preis für meine Flotte erfragen",
    bigFleet: "Mehr als 100 Fahrzeuge? Wir machen Ihnen ein individuelles Angebot.",
  },
  finalCta: {
    title: "In 15 Minuten wissen Sie, ob KEPwise zu Ihnen passt.",
    text: "Wir schauen zusammen auf Ihre Flotte, Ihre Touren und Ihre Fristen — per WhatsApp oder am Telefon, wann es Ihnen passt. Nichts installieren, niemanden schulen. Schreiben Sie einfach, wie viele Fahrzeuge Sie haben.",
    whatsapp: "Schreiben Sie uns per WhatsApp",
    emailLabel: "oder per E-Mail:",
  },
  footer: {
    imprint: "Impressum",
    privacy: "Datenschutz",
    terms: "Nutzungsbedingungen",
    rights: "© 2026 KEPwise",
  },
};

const ru: LandingCopy = {
  meta: {
    title: "KEPwise — автопарк, водители и туры в одном приложении",
    description:
      "Приложение для субподрядчиков посылочной логистики: план туров на неделю, автопарк, кадры, мастерская, топливные карты, страховки и внесение в реестр Bundesnetzagentur — с телефона, несколько локаций, 6 языков.",
  },
  header: { login: "Войти", app: "В приложение", cta: "Тест 30 дней" },
  hero: {
    eyebrow: "Для транспортных компаний",
    title1: "Вы управляете фирмой.",
    title2: "А не ",
    title2Accent: "стопкой бумаг.",
    subtitle:
      "План туров на неделю, водители, машины, мастерская, топливные карты, страховки и сроки, о которых больше никто не помнит, — всё в одном месте. Без бумажек, без Excel, без 20 звонков в день.",
    cta: "Тест 30 дней",
    ctaNote: "Договор с первого дня, в первые 30 дней расторжение бесплатно. От 5 машин.",
    ctaWhatsApp: "Спросить в WhatsApp",
    ctaEmail: "Спросить по почте",
    appStoreTop: "Загрузите в",
    appStore: "Скачать KEPwise в App Store",
    windowsTop: "Скачать для",
    windows: "KEPwise для Windows",
    waPrefill: "Здравствуйте, у меня ___ машин, хочу посмотреть KEPwise.",
    trust: "Создано практиками компании с 10+ лет на рынке.",
  },
  pains: {
    title: "Ваш день выглядит так?",
    items: [
      {
        quote: "Кто завтра на туре 27?",
        note: "20 звонков в день — а весь план только у вас в голове. Заболели — фирма встала.",
      },
      {
        quote: "Какая машина сейчас свободна?",
        note: "Бумажки, Excel, память: никто точно не знает, что свободно, что в мастерской и когда ближайшее ТО.",
      },
      {
        quote: "TÜV был на прошлой неделе.",
        note: "Письмо утонуло в стопке бумаг. Итог: штраф, день простоя — это сразу несколько сотен евро. И депо это запомнит.",
      },
      {
        quote: "Новенький выходит в понедельник.",
        note: "Договор, права, сканер, тур — три дня звонков, и всё равно что-то забыто.",
      },
      {
        quote: "А в реестр Bundesnetzagentur внесены?",
        note: "По Postgesetz 2024 каждый поставщик почтовых услуг обязан числиться в Anbieterverzeichnis — субподрядчики тоже. Без записи работать запрещено, штраф до 500 000 €.",
        badge: "Требование закона",
      },
    ],
  },
  onboarding: {
    badge: "Старт",
    title: "Ваши данные приходят файлом — а не двумя сотнями анкет.",
    text: "Вы заполняете нашу таблицу Excel и загружаете её — один файл вместо двухсот анкет на экране. После этого водители, машины и топливные карты уже в системе.",
    bullets: [
      "Три шаблона в правильном порядке: сотрудники, автопарк, топливные карты",
      "Файл приходит уже с вашими данными — дозаполнить, вернуть, готово",
      "Опечатки видны до сохранения: IBAN, Steuer-ID и FIN проверяются",
      "Свой файл? PDF, фото или чужой Excel прочитает ИИ",
      "Загрузили не то? Заход по нашему шаблону откатывается целиком — 30 дней",
    ],
    shotCaption: "Заполнить файл — и всё",
  },
  excel: {
    title: "Ваш Excel может остаться.",
    text: "Всё в любой момент выгружается в Excel, правится там и загружается обратно. Что добавляет KEPwise: он напоминает о сроках, его можно подписать, и он не уходит вместе с сотрудником.",
  },
  solutions: {
    title: "Что KEPwise берёт на себя",
    subtitle:
      "Четыре вещи, которые стоят фирме больше всего денег и нервов, — и что с ними становится дальше.",
    items: [
      {
        title: "Ни одна машина больше не пропустит срок",
        bullets: [
          "HU и сервис напоминают за недели — а не когда письмо уже утонуло в стопке",
          "Один взгляд на список говорит, какая машина сегодня может выехать",
          "Каждое повреждение со схемой, фото и подписью — при возврате считается только это",
        ],
      },
      {
        title: "Деталь на месте раньше, чем машина встала",
        bullets: [
          "Заранее видно, что заканчивается — и почём брали в прошлый раз",
          "Каждая деталь привязана к машине: видно, какая из них съедает деньги",
          "UVV-Prüfung и гарантия напоминают о себе сами",
        ],
      },
      {
        title: "Перелив на заправке виден в том же месяце — а не в счёте",
        bullets: [
          "Кто расходует больше договорённого, заметен сразу",
          "Карта закреплена за водителем — даже если завтра он на другой машине",
          "Каждая передача под подпись: в спорной ситуации вы знаете, у кого была карта",
        ],
      },
      {
        title: "Ни один полис не продлится из-за пропущенного Kündigungsfrist",
        bullets: [
          "Напоминаем до Kündigungsfrist — успеете сравнить предложения",
          "Видно, на сколько страховщик поднял цену за годы",
          "Подтверждение Verkehrshaftung у водителя — на телефоне, за секунды",
        ],
      },
    ],
    moreTitle: "И это идёт в комплекте",
    more: [
      {
        icon: "calendar",
        title: "Больше никаких двух водителей в отпуске одновременно",
        bullets: [
          "Кого нет на этой и следующей неделе — вверху экрана",
          "Остаток отпуска считает приложение: пн–пт или пн–сб, как принято у вас",
          "Позвонил в шесть утра, что болеет: отметили — и план недели это знает",
        ],
      },
      {
        icon: "users",
        title: "Новичок готов к работе в понедельник",
        bullets: [
          "Лист приёма вашей фирмы — у каждого пункта дата и кто отметил, по должностям включается и выключается",
          "Стажировка и договор — две разные даты: отпуск идёт от договора",
          "Сразу видно, у кого чего не хватает",
        ],
      },
      {
        icon: "globe",
        title: "Несколько площадок, одна фирма",
        bullets: [
          "У каждой локации свои машины, люди и карты — команда общая",
          "Переводите машину или человека: документы, акты и история едут с ними",
          "В шапке приложения написано, в какой локации вы сейчас",
        ],
      },
      {
        icon: "package",
        title: "Рекламации, которые не теряются в переписке",
        bullets: [
          "Номер посылки, водитель, тур, сумма — в одном месте, а не в пяти чатах",
          "Статус у заказчика и внутренний — раздельно: видно, чего ещё ждут",
          "Заводится с фотографии — ИИ сам вычитывает номер и повреждение",
        ],
      },
      {
        icon: "inspection",
        title: "Проверка машины с оценкой и подписью",
        bullets: [
          "Раз в несколько месяцев по кругу: оснащение, состояние, пробег",
          "Знак аварийной остановки, аптечка, огнетушитель — отмечены, а не «вроде были»",
          "К следующей проверке подтверждение уже лежит готовым",
        ],
      },
      {
        icon: "bell",
        title: "Напоминания приходят тому, кто отвечает",
        bullets: [
          "У каждой области свой ответственный — срок уходит ему, а не всем",
          "HU, страховка, права, UVV: один список вместо десяти календарей",
          "Сделано — строка ушла, история осталась",
        ],
      },
      {
        icon: "archive",
        title: "Каждая вещь — с фото, чеком и местом",
        bullets: [
          "Сканер, ноутбук, тележка — с фото, чеком и серийным номером",
          "Инвентаризация (Inventur) с телефона, даже при плохой связи — в конце подписанный протокол",
          "Печать QR-наклеек и инвентарная опись для Steuerberater",
        ],
      },
      {
        icon: "clock",
        title: "Рабочее время: часы по дням, минимальная оплата проверена",
        bullets: [
          "Часы вносятся по дням — отпуск, больничный и праздники уже стоят",
          "Месяц показывает, где не выходит минимальная оплата, — раньше, чем спросит таможня (Zoll)",
          "Выгрузка в Excel для расчёта зарплаты; каждая поздняя правка — в журнале с причиной",
        ],
      },
      {
        icon: "pencil",
        title: "Инструктажи под подпись",
        bullets: [
          "Вводный и ежегодный инструктаж — шаблоны уже есть, вы подгоняете их под себя",
          "Подписывают на телефоне или на бумаге с фото",
          "Подтверждение в PDF готово, когда спросит Berufsgenossenschaft",
        ],
      },
      {
        icon: "sparkles",
        title: "Закупка — прямо из счёта",
        bullets: [
          "Загрузите счёт поставщика — ИИ прочитает позиции, вы подтвердите",
          "Склад по партиям: сначала уходит старое, стоимость склада сходится",
          "История цен по каждой детали: видно, когда поставщик дорожает",
        ],
      },
      {
        icon: "car",
        title: "Digitaler Fahrzeugschein под контролем",
        bullets: [
          "Видно, на каком телефоне лежит оригинал в i-Kfz-App",
          "У какого водителя есть копия — и у кого она осталась после возврата машины",
          "Сменился телефон держателя — KEPwise помечает все копии недействительными",
        ],
      },
      {
        icon: "euro",
        title: "Warenschaden: каждое требование со сроком",
        bullets: [
          "Загрузите Haftungsanerkenntnis — номер посылки, Schaden-Nr. и сумма считываются",
          "Три рабочих дня на поиск: видно, что истекает сегодня",
          "Итог месяца: что платит фирма — по водителям и по турам",
        ],
      },
    ],
    galleryTitle: "И вот как это выглядит",
    gallery: ["Инвентарь", "Рабочее время", "Инструктажи", "Закупки", "Сотрудники", "Аудит топлива"],
  },
  handover: {
    badge: "Доказательно",
    title: "Выдали, забрали, заменили — и каждый раз есть акт.",
    text: "Любая передача машины превращается в подписанный Übergabeprotokoll: пробег, повреждения, фото, подписи. Конец разговорам «это не я».",
    bullets: [
      "Выдали, забрали, заменили — каждый раз отдельный подписанный акт, всегда на немецком, на каком бы языке ни работала команда",
      "Царапина, которую никто не задокументировал, при возврате станет вашей — вместе с Selbstbeteiligung",
      "При возврате рядом лежит акт выдачи — не спор по памяти",
      "Отправлен — значит неизменяем: 10 лет в цифре, под рукой при любой проверке",
    ],
    signers: ["Водитель", "Принимающий"],
    shotCaption: "Возврат по шагам",
    expand: "Показать акт полностью",
    collapse: "Свернуть акт",
  },
  marktzugang: {
    badge: "Требование закона",
    title: "Bundesnetzagentur: внесены в реестр и можете это доказать.",
    text: "Postgesetz 2024 требует, чтобы каждый поставщик почтовых услуг был внесён в Anbieterverzeichnis — субподрядчики тоже. Кто не внесён, работать не вправе и рискует штрафом до 500 000 €.",
    bullets: [
      "В любой момент видно, на какой стадии заявление и чего не хватает",
      "Три отдельных списка — BNetzA, PQ-KEP и ваш заказчик: документ загружается один раз и засчитывается везде, где нужен",
      "Срок — по списку, для которого он действует; KEPwise напомнит заранее, красный — только если срок правда прошёл",
      "Данные для формы BNetzA уже готовы: сотрудники и машины до и свыше 3,5 т",
    ],
    shotReadiness: "Обзор Marktzugang",
    shotDocuments: "Реестр документов",
    deadline: "Без записи в реестре работать можно только до 31.03.2027 — и то лишь если заявление подано и принято к рассмотрению.",
  },
  tourplan: {
    badge: "План недели",
    title: "План недели собирается сам — вы ставите только замену.",
    text: "Основной водитель, машина, отпуск, больничный, FLEX и стажёры давно есть в карточках. Доска собирает из них неделю и сразу показывает, какой день ещё не закрыт.",
    bullets: [
      "Пропуск виден в понедельник, а не в пятницу в шесть утра",
      "Нажали на клетку — приложение показывает, кто свободен именно в эти дни",
      "Отпуск и больничный приходят из карточек — план не может устареть",
      "Поставили замену? Основной водитель в этот день свободен, а не занят дважды",
      "Четыре вида одной недели: туры, водители, день — и лист на стену, на печать или в Excel",
      "План больше не живёт только у вас в голове: заболели — фирма работает дальше",
    ],
    shotBoard: "Неделя одним взглядом",
    shotDay: "Не закрыто — и кто свободен",
    shotSheet: "Лист на стену",
  },
  midCta: {
    text: "Ещё не в Anbieterverzeichnis? Напишите — пройдём документы вместе.",
    cta: "Спросить в WhatsApp",
  },
  telematics: {
    badge: "KEPgeo",
    title: "Где стоит каждая машина — и с какого времени.",
    text: "Своя телематика KEPgeo: трекеры ставим мы, вы видите автопарк на карте — в депо, в мастерской, у водителя дома.",
    bullets: [
      "Едет, стоит с 16:42, нет новых данных — у каждой машины своё состояние, на метке фото закреплённого водителя",
      "Свои места — депо, мастерская, стоянка, дом: в списке написано, где стоит машина",
      "Поездки, остановки и километры за день — отчётом и файлом CSV для бухгалтерии",
      "Стоящую машину можно заблокировать, в том числе ночью по расписанию — каждая команда в журнале с именем",
      "С подключением к CAN пробег и уровень топлива приходят с машины — никто их не переписывает",
      "Трекеров пока нет? Ничего не меняется — подключение подождёт вас",
    ],
    shotCaption: "Кто где стоит — и с какого времени",
  },
  chat: {
    badge: "Чат",
    title: "Один чат вместо пяти групп в WhatsApp.",
    text: "Один чат на всю фирму — там же, где машины, туры и акты. Кто уходит из фирмы, в тот же день теряет доступ.",
    bullets: [
      "В чате все, у кого есть доступ, — не нужно собирать номера и вести группы",
      "Фото и файлы прямо в сообщении: царапина, накладная, закрытая рампа",
      "Уведомления на телефон — в приложении или в браузере, каждый включает их сам",
      "Отметка «прочитано» и реакции: один палец вверх вместо двадцати «ок»",
      "Переписка остаётся у фирмы, а не в личных телефонах — по умолчанию 12 месяцев",
    ],
    shotCaption: "Утро в чате фирмы",
  },
  incidents: {
    badge: "Штрафы и ДТП",
    title: "Кто был за рулём? Уже написано.",
    text: "Письмо приходит через несколько недель. KEPwise предлагает водителя по плану недели и актам передачи — и пишет, откуда это известно.",
    bullets: [
      "Чтобы завести штраф, хватит машины и времени — водителя программа предложит сама и укажет источник",
      "Anhörungsbogen и срок оплаты напомнят о себе раньше, чем станет дороже",
      "По водителям: кто сколько собрал — сумма и количество за 12 месяцев",
      "ДТП на обочине: место, вторая сторона, фото и подписи прямо с телефона",
      "В конце — Unfallbericht в PDF и напоминание сообщить страховой",
      "Старые штрафы переносятся из Excel как история — прошлые сроки не поднимают тревогу",
    ],
    shotFines: "Штрафы по водителям",
    shotAccident: "Дело о ДТП",
  },
  devices: {
    badge: "Всегда под рукой",
    title: "В депо с телефона, в офисе с компьютера — один и тот же KEPwise.",
    text: "Один вход, одни данные: что водитель внёс у рампы, офис видит без звонка и без записки.",
    bullets: [
      "iPhone, iPad и Mac с чипом Apple: приложение из App Store — с уведомлениями и Face ID или Touch ID",
      "Windows: отдельная программа для офисного компьютера, обновляется сама",
      "iPad и большой экран: список и карта рядом, а не друг под другом",
      "Любое другое устройство: в браузере, без установки",
    ],
    shotCaption: "KEPwise на офисном компьютере",
  },
  people: {
    badge: "Кадры",
    title: "Звонит Lohnbüro — вы не роетесь в папке.",
    text: "Всё, что относится к сотруднику, лежит в одном месте: от Steuer-ID до дня рождения.",
    bullets: [
      "Steuer-ID, Krankenkasse, IBAN — при сотруднике, под рукой за секунды",
      "Ошибка в номере счёта всплывает при вводе, а не в день зарплаты",
      "Остаток отпуска там, где вы решаете",
      "День рождения и годовщина утром сверху экрана — при нехватке водителей это имеет вес",
    ],
    shotCaption: "У кого-то сегодня день рождения",
  },
  security: {
    badge: "DSGVO",
    title: "Ваши данные. Ваши правила.",
    text: "Полный контроль остаётся у вас: кто что видит — решаете вы, а не программа.",
    bullets: [
      "Права по модулям и сотрудникам: каждый видит только своё",
      "Доступ отзывается в один клик — например, когда человек уходит",
      "Полная история: каждое изменение можно отследить",
      "Двухфакторный вход для любого аккаунта — включил, и без кода не откроется ничего",
      "Соответствие DSGVO, хостинг во Франкфурте — данные остаются в Германии",
      "Подписанные акты уже нельзя удалить — в том числе изнутри",
      "Уходит диспетчер — Excel с ним не уходит: данные остаются в фирме, доступ снимается одним кликом.",
    ],
    example: {
      title: "У каждого направления — свой ответственный. Каждый видит только своё:",
      rows: [
        { icon: "truck", area: "Автопарк", person: "Сотрудник 1" },
        { icon: "fuel", area: "Топливо", person: "Сотрудник 2" },
        { icon: "calendar", area: "Отпуска", person: "Сотрудник 3" },
        { icon: "users", area: "Персонал", person: "Сотрудник 4" },
        { icon: "inspection", area: "Повреждения", person: "Сотрудник 5" },
        { icon: "wrench", area: "Ремонт", person: "Сотрудник 6" },
        { icon: "package", area: "Жалобы", person: "Сотрудник 7" },
        { icon: "shield", area: "Страховки", person: "Сотрудник 8" },
        { icon: "list", area: "Marktzugang", person: "Сотрудник 9" },
      ],
      note: "Напоминания приходят сразу нужному человеку — а не всем подряд.",
    },
  },
  ai: {
    badge: "ИИ-ассистент",
    title: "Ассистент, который знает вашу фирму.",
    text: "Просто спросите — текстом или голосом. Ассистент видит только данные вашей фирмы и только те разделы, к которым у спрашивающего есть доступ.",
    bullets: [
      "Вопрос голосом или текстом: «Кто завтра выходной?»",
      "Спросите: «Какая машина расходует слишком много топлива?» — ответ сразу, без Excel",
      "Распознаёт повреждения по фото — ИИ сам предложит запись",
      "Рекламация из фото — без перепечатывания",
      "Читает отчёты и сам их заполняет: прикрепите файл (топливо, сотрудники) — ассистент внесёт всё сам",
    ],
  },
  languages: {
    title: "На языке ваших водителей",
    text: "Каждый пользуется приложением на своём языке: вы пишете по-немецки — команда читает по-румынски, по-турецки или по-польски. От водителя нужны ровно два действия: пройти Abfahrtkontrolle и подписать. Ни дня обучения, ни установки — открыл ссылку и поехал.",
  },
  trust: {
    title: "Из практики — не из лаборатории",
    text: "Сделано теми, кто сам расставляет туры: KEPwise каждый день работает в реальном KEP-субподряде — с такими же машинами, водителями и сроками, как у вас. Что не работает в живой смене, в приложение не попадает.",
    metrics: [
      { value: "0", label: "пропущенных сроков HU с момента запуска — при 48 машинах" },
      { value: "10", label: "лет актов, сохранённых в цифре" },
      { value: "6", label: "языков в команде" },
    ],
    support: [
      "Поддержка прямо в приложении — быстро и на вашем языке",
      "Идеи — тоже из приложения: что нужно многим, мы реализуем",
      "На любом устройстве: приложение для iPhone, iPad и Mac, программа для Windows или просто браузер",
    ],
  },
  pricing: {
    title: "Цена растёт вместе с вашим парком",
    subtitle: "От 5 машин. Все модули включены. Без платы за подключение.",
    sliderLabel: "Сколько у вас машин?",
    inputLabel: "или впишите число",
    vehicles: "машин",
    perMonth: "€ / месяц",
    vatNote: "плюс НДС",
    introNote: "Стартовая цена для первых пилотных клиентов — ваша цена за машину не меняется 12 месяцев.",
    allIn: "Все модули · все языки · без ограничения пользователей",
    cta: "Начать · 30 дней бесплатная отмена",
    ctaHint:
      "Онлайн-старт скоро откроется. Напишите нам — подключим вас уже сегодня:",
    bigFleet: "Больше 100 машин? Сделаем индивидуальное предложение.",
    contactCta: "Написать на почту",
  },
  price: {
    title: "Сколько стоит KEPwise?",
    text: "Месячная цена за машину — все модули, все языки, без ограничения пользователей, без платы за подключение. Какая она при вашем размере парка, скажем в разговоре за две минуты.",
    bullets: [
      "От 5 машин.",
      "Договор действует с первого дня. В первые 30 дней расторжение бесплатно — тогда вы не платите ничего.",
      "После первых 30 дней договор действует год. Он продлевается ещё на год, если вы не расторгли его не позже чем за месяц до конца срока.",
      "У пилотного клиента цена за машину не меняется 12 месяцев.",
      "Уходите — забираете свои данные: всё в любой момент выгружается в Excel.",
    ],
    cta: "Узнать цену для моего парка",
    bigFleet: "Больше 100 машин? Сделаем индивидуальное предложение.",
  },
  finalCta: {
    title: "За 15 минут вы поймёте, подходит ли вам KEPwise.",
    text: "Вместе посмотрим на ваш парк, ваши туры и ваши сроки — в WhatsApp или по телефону, когда вам удобно. Ничего не устанавливать, никого не обучать. Просто напишите, сколько у вас машин.",
    whatsapp: "Написать нам в WhatsApp",
    emailLabel: "или по почте:",
  },
  footer: {
    imprint: "Impressum",
    privacy: "Защита данных",
    terms: "Условия использования",
    rights: "© 2026 KEPwise",
  },
};

const ro: LandingCopy = {
  meta: {
    title: "KEPwise — flotă, șoferi și tururi într-o singură aplicație",
    description:
      "Aplicația pentru subcontractori în livrarea de colete: planul săptămânal al turelor, flotă, personal, atelier, carduri de carburant, asigurări și înscrierea la Bundesnetzagentur — mobil, mai multe locații, 6 limbi.",
  },
  header: { login: "Autentificare", app: "La aplicație", cta: "Test 30 de zile" },
  hero: {
    eyebrow: "Pentru firme de transport",
    title1: "Conduceți o firmă.",
    title2: "Nu un ",
    title2Accent: "teanc de hârtii.",
    subtitle:
      "Planul săptămânal al turelor, șoferi, vehicule, atelier, carduri de carburant, asigurări și termenele de care nu-și mai amintește nimeni — totul într-un singur loc. Fără hârtii, fără Excel, fără 20 de telefoane pe zi.",
    cta: "Test 30 de zile",
    ctaNote: "Contract în vigoare din prima zi, în primele 30 de zile îl puteți rezilia gratuit. De la 5 vehicule.",
    ctaWhatsApp: "Întrebați pe WhatsApp",
    ctaEmail: "Întrebați pe e-mail",
    appStoreTop: "Descarcă din",
    appStore: "Descarcă KEPwise din App Store",
    windowsTop: "Descarcă pentru",
    windows: "KEPwise pentru Windows",
    waPrefill: "Bună ziua, am ___ vehicule și aș vrea să văd KEPwise.",
    trust: "Creat de practicieni dintr-o firmă cu peste 10 ani pe piață.",
  },
  pains: {
    title: "Așa arată ziua dvs.?",
    items: [
      {
        quote: "Cine merge mâine pe turul 27?",
        note: "20 de telefoane pe zi — iar planul e doar în capul dvs. Dacă vă îmbolnăviți, firma se oprește.",
      },
      {
        quote: "Care mașină e liberă acum?",
        note: "Hârtii, Excel, memorie: nimeni nu știe sigur ce e liber, ce e în service și când vine următoarea revizie.",
      },
      {
        quote: "TÜV-ul a expirat săptămâna trecută.",
        note: "Scrisoarea s-a pierdut în teancul de hârtii. Rezultatul: amendă, o zi de staționare — ușor câteva sute de euro. Iar depoul ține minte.",
      },
      {
        quote: "Noul șofer începe luni.",
        note: "Contract, legitimație, scaner, tur — trei zile de telefoane, și tot lipsește ceva la final.",
      },
      {
        quote: "Sunteți înscriși la Bundesnetzagentur?",
        note: "Din Postgesetz 2024, orice furnizor de servicii poștale trebuie să figureze în Anbieterverzeichnis — și subcontractorii. Fără înscriere activitatea este interzisă, amenda poate ajunge până la 500 000 €.",
        badge: "Obligație legală",
      },
    ],
  },
  onboarding: {
    badge: "Start",
    title: "Datele dvs. vin dintr-un fișier — nu din 200 de formulare.",
    text: "Completați fișierul nostru Excel și îl încărcați — un fișier în loc de două sute de formulare pe ecran. După aceea șoferii, vehiculele și cardurile de carburant sunt în sistem.",
    bullets: [
      "Trei șabloane în ordinea corectă: angajați, flotă, carduri de carburant",
      "Fișierul vine deja cu datele dvs. — completați, încărcați înapoi, gata",
      "Greșelile se văd înainte de salvare: IBAN, Steuer-ID și FIN sunt verificate",
      "Aveți fișierul dvs.? PDF, poză sau Excel străin le citește AI-ul",
      "Ați încărcat greșit? O încărcare cu șablonul nostru se anulează integral — timp de 30 de zile",
    ],
    shotCaption: "Completați fișierul — gata",
  },
  excel: {
    title: "Excelul dvs. poate rămâne.",
    text: "Totul se exportă oricând în Excel, se modifică acolo și se încarcă înapoi. Ce adaugă KEPwise: vă amintește de termene, poate fi semnat și nu pleacă odată cu angajatul.",
  },
  solutions: {
    title: "Ce ia KEPwise pe umerii lui",
    subtitle:
      "Patru lucruri care costă o firmă cei mai mulți bani și nervi — și ce se întâmplă cu ele mai departe.",
    items: [
      {
        title: "Niciun vehicul nu mai scapă un termen",
        bullets: [
          "HU și revizia se anunță cu săptămâni înainte — nu când scrisoarea e deja în teanc",
          "O privire pe listă spune care mașină poate ieși azi",
          "Fiecare daună cu schemă, foto și semnătură — la predare doar asta contează",
        ],
      },
      {
        title: "Piesa e la fața locului înainte ca mașina să stea",
        bullets: [
          "Se vede din timp ce se termină — și cât a costat ultima dată",
          "Fiecare piesă ține de un vehicul: vedeți care mașină mănâncă banii",
          "UVV-Prüfung și garanția se anunță singure",
        ],
      },
      {
        title: "Alimentarea în plus se vede în aceeași lună — nu abia pe factură",
        bullets: [
          "Cine consumă mai mult decât s-a convenit iese imediat în evidență",
          "Cardul ține de șofer — chiar dacă mâine conduce altă mașină",
          "Fiecare predare semnată: într-un litigiu știți cine avea cardul",
        ],
      },
      {
        title: "Nicio poliță nu se prelungește pentru că s-a ratat Kündigungsfrist",
        bullets: [
          "Vă amintim înainte de Kündigungsfrist — aveți timp să comparați",
          "Se vede cu cât a crescut asigurătorul de-a lungul anilor",
          "Dovada Verkehrshaftung e la șofer — pe telefon, în câteva secunde",
        ],
      },
    ],
    moreTitle: "Și astea vin la pachet",
    more: [
      {
        icon: "calendar",
        title: "Niciodată doi șoferi în concediu în aceeași zi",
        bullets: [
          "Cine lipsește săptămâna asta și cea viitoare — sus pe ecran",
          "Restul de concediu îl calculează aplicația: Lu–Vi sau Lu–Sâ, cum e la dumneavoastră",
          "A sunat la șase că e bolnav: l-ați trecut și planul săptămânii o știe",
        ],
      },
      {
        icon: "users",
        title: "Noul angajat e gata de lucru luni",
        bullets: [
          "Lista de integrare a firmei — fiecare punct cu dată și cu cine a bifat, activabilă pe funcții",
          "Practica și contractul sunt două date diferite: concediul curge de la contract",
          "Se vede dintr-o privire cui îi mai lipsește ceva",
        ],
      },
      {
        icon: "globe",
        title: "Mai multe puncte de lucru, o singură firmă",
        bullets: [
          "Fiecare locație cu vehiculele, oamenii și cardurile ei — echipa rămâne comună",
          "Mutați un vehicul sau un om: documentele, procesele-verbale și istoricul merg cu el",
          "În antetul aplicației scrie în ce locație sunteți acum",
        ],
      },
      {
        icon: "package",
        title: "Reclamații care nu se pierd pe chat",
        bullets: [
          "Numărul coletului, șoferul, tura, valoarea — într-un singur loc, nu în cinci grupuri",
          "Statusul la beneficiar și cel intern, separat: vedeți ce mai așteaptă cineva",
          "Se introduce din fotografie — inteligența artificială citește singură numărul și dauna",
        ],
      },
      {
        icon: "inspection",
        title: "Fahrzeugkontrolle cu notă și semnătură",
        bullets: [
          "O dată la câteva luni prin mașină: dotare, stare, kilometraj",
          "Triunghi, trusă, stingător — bifate, nu „parcă erau”",
          "La următorul control dovada e deja pregătită",
        ],
      },
      {
        icon: "bell",
        title: "Mementourile ajung la cine răspunde",
        bullets: [
          "Fiecare domeniu are responsabilul lui — termenul îi ajunge lui, nu tuturor",
          "HU, asigurare, permis, UVV: o listă în loc de zece calendare",
          "Gata înseamnă gata — rândul dispare, istoricul rămâne",
        ],
      },
      {
        icon: "archive",
        title: "Fiecare obiect cu fotografie, bon și loc",
        bullets: [
          "Scaner, laptop, transpalet — cu fotografie, bon și număr de serie",
          "Inventar (Inventur) de pe telefon, chiar și cu semnal slab — la final, procesul-verbal semnat",
          "Etichete QR la imprimantă și lista de inventar pentru Steuerberater",
        ],
      },
      {
        icon: "clock",
        title: "Timp de lucru: ore pe zi, salariul minim verificat",
        bullets: [
          "Introduceți orele pe zi — concediul, medicalul și sărbătorile sunt deja trecute",
          "Luna arată unde nu se atinge salariul minim — înainte să întrebe vama (Zoll)",
          "Export în Excel pentru salarizare; orice modificare ulterioară apare în jurnal cu motiv",
        ],
      },
      {
        icon: "pencil",
        title: "Instruiri cu semnătură",
        bullets: [
          "Instruirea inițială și cea anuală — șabloanele sunt incluse, le adaptați",
          "Se semnează pe telefon sau pe hârtie, cu fotografie",
          "Dovada este gata în PDF când întreabă Berufsgenossenschaft",
        ],
      },
      {
        icon: "sparkles",
        title: "Achiziția vine din factură",
        bullets: [
          "Încărcați factura furnizorului — IA citește pozițiile, dumneavoastră confirmați",
          "Stoc pe loturi: ce e mai vechi iese primul, valoarea stocului iese corect",
          "Istoricul prețurilor pe piesă: vedeți când se scumpește furnizorul",
        ],
      },
      {
        icon: "car",
        title: "Digitaler Fahrzeugschein sub control",
        bullets: [
          "Vedeți pe ce telefon se află originalul în i-Kfz-App",
          "Ce șofer are o copie — și cine o mai are după predarea mașinii",
          "Dacă se schimbă telefonul titularului, KEPwise marchează toate copiile ca nevalabile",
        ],
      },
      {
        icon: "euro",
        title: "Warenschaden: fiecare pretenție cu termen",
        bullets: [
          "Încărcați Haftungsanerkenntnis — numărul coletului, Schaden-Nr. și suma se citesc automat",
          "Trei zile lucrătoare de căutare: vedeți ce expiră azi",
          "Bilanțul lunii: ce suportă firma — pe șofer și pe tură",
        ],
      },
    ],
    galleryTitle: "Și iată cum arată",
    gallery: ["Inventar", "Timp de lucru", "Instruiri", "Achiziții", "Angajați", "Audit combustibil"],
  },
  handover: {
    badge: "Cu valoare de probă",
    title: "Predat, preluat, schimbat — de fiecare dată cu proces-verbal.",
    text: "Orice predare de vehicul devine un Übergabeprotokoll semnat: kilometraj, daune, foto, semnături. Gata cu „nu am fost eu“.",
    bullets: [
      "Predat, preluat, schimbat — de fiecare dată un proces-verbal semnat separat, mereu în germană, indiferent de limba în care lucrează echipa",
      "O zgârietură pe care n-a documentat-o nimeni devine a dvs. la predare — împreună cu Selbstbeteiligung",
      "La preluare aveți alături procesul-verbal al predării — fără dispute din memorie",
      "Trimis înseamnă neschimbabil: 10 ani în digital, la îndemână la orice control",
    ],
    signers: ["Șofer", "Predător"],
    shotCaption: "Preluarea pas cu pas",
    expand: "Vezi procesul-verbal complet",
    collapse: "Restrânge documentul",
  },
  marktzugang: {
    badge: "Obligație legală",
    title: "Bundesnetzagentur: înscriși și cu dovada la îndemână.",
    text: "Postgesetz 2024 cere fiecărui furnizor de servicii poștale înscrierea în Anbieterverzeichnis — subcontractorii inclus. Cine nu e înscris nu are voie să circule și riscă o amendă de până la 500 000 €.",
    bullets: [
      "Vedeți oricând în ce stadiu e cererea și ce mai lipsește",
      "Trei liste separate — BNetzA, PQ-KEP și clientul dvs.: fiecare document se încarcă o dată și contează peste tot unde e nevoie",
      "Fiecare termen după lista pentru care e valabil — KEPwise vă amintește din timp; roșu doar când chiar a expirat ceva",
      "Datele pentru formularul BNetzA sunt gata: angajați și vehicule sub și peste 3,5 t",
    ],
    shotReadiness: "Privire generală Marktzugang",
    shotDocuments: "Registrul de documente",
    deadline: "Fără înscriere se poate circula doar până la 31.03.2027 — și doar dacă cererea a fost depusă și acceptată.",
  },
  tourplan: {
    badge: "Planul săptămânii",
    title: "Planul săptămânal se construiește singur — puneți doar înlocuirea.",
    text: "Șoferul titular, vehiculul, concediul, concediul medical, FLEX și practicanții sunt de mult în fișe. Tabla compune săptămâna din ele și arată imediat ce zi a rămas neacoperită.",
    bullets: [
      "Lipsa o vedeți luni — nu vineri la șase dimineața",
      "Atingeți celula: aplicația arată cine e liber exact în acele zile",
      "Concediul și concediul medical vin din fișe — planul nu poate rămâne vechi",
      "Ați pus un înlocuitor? Titularul e liber în ziua aceea, nu programat de două ori",
      "Patru vederi ale aceleiași săptămâni: ture, șoferi, zi — și lista de perete, la tipar sau în Excel",
      "Planul nu mai stă doar în capul dumneavoastră: dacă sunteți bolnav, firma merge mai departe",
    ],
    shotBoard: "Săptămâna dintr-o privire",
    shotDay: "Neacoperit — și cine e liber",
    shotSheet: "Listă de perete, la tipar",
  },
  midCta: {
    text: "Încă nu sunteți în Anbieterverzeichnis? Scrieți-ne — parcurgem împreună documentele.",
    cta: "Întrebați pe WhatsApp",
  },
  telematics: {
    badge: "KEPgeo",
    title: "Unde stă fiecare mașină — și de când.",
    text: "Telematica noastră, KEPgeo: trackerele vin de la noi, dumneavoastră vă vedeți flota pe hartă — în depou, la atelier, acasă la șofer.",
    bullets: [
      "Merge, staționează de la 16:42, fără date noi — fiecare mașină cu starea ei, iar pe marcaj fotografia șoferului alocat",
      "Vă definiți propriile locuri — depou, atelier, parcare, acasă: în listă scrie unde stă mașina",
      "Curse, opriri și kilometri pe zi — ca raport și ca fișier CSV pentru contabilitate",
      "Mașinile staționate pot fi blocate, inclusiv noaptea după program — fiecare comandă apare în jurnal cu nume",
      "Cu conexiune CAN, kilometrajul și nivelul de combustibil vin direct de la mașină — nimeni nu le mai tastează",
      "Încă nu aveți trackere? Nu se schimbă nimic — conectarea vă așteaptă",
    ],
    shotCaption: "Cine unde stă — și de când",
  },
  chat: {
    badge: "Chat",
    title: "Un singur chat în loc de cinci grupuri de WhatsApp.",
    text: "Un chat pentru toată firma — în același loc cu mașinile, turele și procesele-verbale. Cine pleacă din firmă pierde accesul în aceeași zi.",
    bullets: [
      "Toți cei cu acces sunt înăuntru — fără numere de telefon de adunat și grupuri de întreținut",
      "Fotografii și fișiere direct în mesaj: zgârietura, avizul, rampa închisă",
      "Notificări pe telefon — în aplicație sau în browser, fiecare le activează singur",
      "Bife de citire și reacții: un deget în sus în loc de douăzeci de „ok”",
      "Mesajele rămân la firmă, nu pe telefoanele personale — implicit 12 luni",
    ],
    shotCaption: "O dimineață în chatul firmei",
  },
  incidents: {
    badge: "Amenzi și accidente",
    title: "Cine era la volan? Scrie deja.",
    text: "Scrisoarea vine după câteva săptămâni. KEPwise propune șoferul din planul săptămânal și din predările de mașini — și spune de unde știe.",
    bullets: [
      "Pentru o amendă ajung mașina și momentul — șoferul este propus, cu tot cu sursă",
      "Anhörungsbogen și termenul de plată vă atenționează înainte să coste mai mult",
      "Pe șoferi: cine cât adună — sumă și număr pe 12 luni",
      "Accident pe marginea drumului: loc, cealaltă parte, fotografii și semnături direct de pe telefon",
      "La final aveți raportul de accident în PDF — și mementoul de a-l anunța la asigurător",
      "Amenzile vechi vin din Excel ca istoric — fără ca termenele vechi să dea alarma",
    ],
    shotFines: "Amenzi pe șoferi",
    shotAccident: "Dosarul accidentului",
  },
  devices: {
    badge: "Mereu la îndemână",
    title: "Pe telefon în depou, pe calculator la birou — același KEPwise.",
    text: "O singură autentificare, aceleași date: ce introduce șoferul la rampă vede și biroul — fără telefon, fără bilețel.",
    bullets: [
      "iPhone, iPad și Mac cu cip Apple: aplicație din App Store — cu notificări și Face ID sau Touch ID",
      "Windows: program propriu pentru calculatorul de birou, se actualizează singur",
      "iPad și ecran mare: lista și harta una lângă alta, nu una sub alta",
      "Orice alt dispozitiv: în browser, fără instalare",
    ],
    shotCaption: "KEPwise pe calculatorul de birou",
  },
  people: {
    badge: "Personal",
    title: "Când sună contabilitatea, nu căutați prin bibliorafturi.",
    text: "Tot ce ține de un angajat stă într-un singur loc: de la Steuer-ID până la ziua de naștere.",
    bullets: [
      "Steuer-ID, Krankenkasse, IBAN — la angajat, la îndemână în câteva secunde",
      "Un cont greșit iese la iveală la introducere, nu în ziua salariului",
      "Restul de concediu stă acolo unde decideți",
      "Ziua de naștere și aniversarea, dimineața sus pe ecran — când lipsesc șoferi, asta contează",
    ],
    shotCaption: "Azi cineva își serbează ziua",
  },
  security: {
    badge: "GDPR",
    title: "Datele dvs. Regulile dvs.",
    text: "Controlul total rămâne la dvs.: cine ce vede — decideți dvs., nu softul.",
    bullets: [
      "Drepturi pe module și angajați: fiecare vede doar ce îi trebuie",
      "Accesul se revocă cu un clic — de exemplu când cineva pleacă",
      "Istoric complet: fiecare modificare poate fi urmărită",
      "Autentificare în doi pași pentru orice cont — odată activată, fără cod nu se deschide nimic",
      "Conform GDPR, găzduit la Frankfurt — datele rămân în Germania",
      "Procesele-verbale semnate nu mai pot fi șterse — nici din interior",
      "Pleacă un dispecer, fișierul Excel nu pleacă cu el: datele rămân în firmă, accesul se retrage dintr-un clic.",
    ],
    example: {
      title: "Fiecare domeniu — un responsabil. Fiecare vede doar ce-i al lui:",
      rows: [
        { icon: "truck", area: "Flotă", person: "Angajat 1" },
        { icon: "fuel", area: "Combustibil", person: "Angajat 2" },
        { icon: "calendar", area: "Concedii", person: "Angajat 3" },
        { icon: "users", area: "Personal", person: "Angajat 4" },
        { icon: "inspection", area: "Daune", person: "Angajat 5" },
        { icon: "wrench", area: "Reparații", person: "Angajat 6" },
        { icon: "package", area: "Reclamații", person: "Angajat 7" },
        { icon: "shield", area: "Asigurări", person: "Angajat 8" },
        { icon: "list", area: "Marktzugang", person: "Angajat 9" },
      ],
      note: "Memento-urile ajung direct la persoana potrivită — nu la toți.",
    },
  },
  ai: {
    badge: "Asistent AI",
    title: "Un asistent care vă cunoaște firma.",
    text: "Întrebați simplu — prin text sau voce. Asistentul vede doar datele firmei dvs. și doar zonele pentru care cel care întreabă are drept de acces.",
    bullets: [
      "Întrebați prin voce sau text: „Cine e liber mâine?“",
      "Întrebați: „Care mașină consumă prea mult?“ — răspuns imediat, fără Excel",
      "Recunoaște daunele din foto — AI propune înregistrarea",
      "Reclamație din fotografie — fără retastare",
      "Citește rapoarte și le completează singur: atașați fișierul (alimentări, personal) — asistentul introduce tot",
    ],
  },
  languages: {
    title: "În limba șoferilor dvs.",
    text: "Fiecare folosește aplicația în limba lui: dvs. scrieți în germană — echipa citește în română, turcă sau poloneză. Șoferului îi trebuie exact două gesturi: să bifeze Abfahrtkontrolle și să semneze. Nicio zi de instruire, nicio instalare — deschide linkul și pleacă.",
  },
  trust: {
    title: "Din practică — nu din laborator",
    text: "Construit de oameni care dispecerizează ei înșiși tururi: KEPwise rulează zilnic la un subcontractor KEP real — cu aceleași vehicule, șoferi și termene ca la dvs. Ce nu funcționează în tura reală nici nu ajunge în aplicație.",
    metrics: [
      { value: "0", label: "termene HU ratate de la implementare — la 48 de vehicule" },
      { value: "10", label: "ani de procese-verbale păstrate digital" },
      { value: "6", label: "limbi în echipă" },
    ],
    support: [
      "Suport direct în aplicație — rapid și în limba dvs.",
      "Trimiteți idei direct din aplicație: ce ajută pe mulți, construim",
      "Pe orice dispozitiv: aplicație pentru iPhone, iPad și Mac, program de Windows sau pur și simplu în browser",
    ],
  },
  pricing: {
    title: "Un preț care crește cu flota dvs.",
    subtitle: "De la 5 vehicule. Toate modulele incluse. Fără taxă de instalare.",
    sliderLabel: "Câte vehicule aveți?",
    inputLabel: "sau introduceți numărul",
    vehicles: "vehicule",
    perMonth: "€ / lună",
    vatNote: "plus TVA",
    introNote: "Preț de lansare pentru primii clienți-pilot — prețul dvs. pe vehicul rămâne garantat 12 luni.",
    allIn: "Toate modulele · toate limbile · utilizatori nelimitați",
    cta: "Începeți · 30 de zile reziliere gratuită",
    ctaHint: "Startul online vine în curând. Scrieți-ne — vă activăm chiar azi:",
    bigFleet: "Peste 100 de vehicule? Vă facem o ofertă individuală.",
    contactCta: "Scrieți-ne un e-mail",
  },
  price: {
    title: "Cât costă KEPwise?",
    text: "Un preț lunar pe vehicul — toate modulele, toate limbile, utilizatori nelimitați, fără taxă de instalare. Cât este pentru mărimea flotei dvs. vă spunem într-o discuție de două minute.",
    bullets: [
      "De la 5 vehicule.",
      "Contractul este în vigoare din prima zi. În primele 30 de zile îl puteți rezilia gratuit — atunci nu plătiți nimic.",
      "După primele 30 de zile contractul este valabil un an. Se prelungește cu încă un an dacă nu îl reziliați cu cel puțin o lună înainte de expirare.",
      "Ca și client-pilot, prețul pe vehicul rămâne neschimbat 12 luni.",
      "Dacă plecați, vă luați datele: totul se exportă oricând în Excel.",
    ],
    cta: "Aflați prețul pentru flota mea",
    bigFleet: "Peste 100 de vehicule? Vă facem o ofertă individuală.",
  },
  finalCta: {
    title: "În 15 minute știți dacă KEPwise se potrivește firmei dvs.",
    text: "Ne uităm împreună la flota, tururile și termenele dvs. — pe WhatsApp sau la telefon, când vă convine. Nimic de instalat, nimeni de instruit. Scrieți-ne doar câte vehicule aveți.",
    whatsapp: "Scrieți-ne pe WhatsApp",
    emailLabel: "sau pe e-mail:",
  },
  footer: {
    imprint: "Impressum",
    privacy: "Protecția datelor",
    terms: "Condiții de utilizare",
    rights: "© 2026 KEPwise",
  },
};

const en: LandingCopy = {
  meta: {
    title: "KEPwise — fleet, drivers and tours in one app",
    description:
      "The app for parcel-logistics subcontractors: the weekly tour plan, fleet, staff, workshop, fuel cards, insurance and the Bundesnetzagentur registration — mobile, several locations, 6 languages.",
  },
  header: { login: "Log in", app: "Open the app", cta: "Try 30 days" },
  hero: {
    eyebrow: "For transport companies",
    title1: "You run a business.",
    title2: "Not a ",
    title2Accent: "pile of paper.",
    subtitle:
      "The weekly tour plan, drivers, vehicles, workshop, fuel cards, insurance and the deadlines nobody else remembers — all in one place. No paper, no Excel, no 20 phone calls a day.",
    cta: "Try 30 days",
    ctaNote: "The contract runs from day one; in the first 30 days you end it free of charge. From 5 vehicles.",
    ctaWhatsApp: "Ask us on WhatsApp",
    ctaEmail: "Ask us by e-mail",
    appStoreTop: "Download on the",
    appStore: "Download KEPwise on the App Store",
    windowsTop: "Download for",
    windows: "KEPwise for Windows",
    waPrefill: "Hello, I have ___ vehicles and would like to see KEPwise.",
    trust: "Built by practitioners from a company with 10+ years in the market.",
  },
  pains: {
    title: "Does your day sound like this?",
    items: [
      {
        quote: "Who drives tour 27 tomorrow?",
        note: "20 calls a day — and the plan lives only in your head. The day you're sick, the operation stops.",
      },
      {
        quote: "Which van is actually free right now?",
        note: "Paper, Excel, memory: nobody knows for sure what's free, what's in the workshop and when the next service is due.",
      },
      {
        quote: "The TÜV was due last week.",
        note: "The letter got buried in the paper pile. The result: a fine and a day off the road — easily several hundred euros. And the depot remembers.",
      },
      {
        quote: "The new driver starts Monday.",
        note: "Contract, ID, scanner, tour — three days of calls, and something is still missing.",
      },
      {
        quote: "Are you in the Bundesnetzagentur register?",
        note: "Under the 2024 Postgesetz every postal service provider must be listed in the Anbieterverzeichnis — subcontractors included. Without it, operating is prohibited and the fine can be up to €500,000.",
        badge: "Legal requirement",
      },
    ],
  },
  onboarding: {
    badge: "Getting started",
    title: "Your data arrives in a file — not in 200 forms.",
    text: "You fill in our Excel file and upload it — one file instead of two hundred forms on screen. After that drivers, vehicles and fuel cards are in the system.",
    bullets: [
      "Three templates in the right order: staff, fleet, fuel cards",
      "The file already carries your data — fill the gaps, upload it back, done",
      "Typos show up before saving: IBAN, Steuer-ID and FIN are checked",
      "Got your own file? A PDF, a photo or someone else's Excel is read by the AI",
      "Loaded the wrong file? An upload of our template rolls back completely — for 30 days",
    ],
    shotCaption: "Fill in the file — done",
  },
  excel: {
    title: "Your Excel may stay.",
    text: "Everything exports to Excel whenever you like, gets changed there and uploaded back. What KEPwise adds: it remembers deadlines, it can be signed, and it does not walk out of the door when an employee does.",
  },
  solutions: {
    title: "What KEPwise takes off your hands",
    subtitle:
      "Four things that cost a business the most money and nerves — and what becomes of them afterwards.",
    items: [
      {
        title: "No vehicle slips through a missed deadline again",
        bullets: [
          "HU and service speak up weeks ahead — not once the letter is already in the pile",
          "One look at the list tells you which van may go out today",
          "Every damage with diagram, photo and signature — at handback only that counts",
        ],
      },
      {
        title: "The part is there before the van stands still",
        bullets: [
          "You see in advance what is running out — and what it cost last time",
          "Every part belongs to a vehicle: you see which van eats the money",
          "UVV inspection and warranty speak up on their own",
        ],
      },
      {
        title: "Overfilling shows up the same month — not on the invoice",
        bullets: [
          "Anyone burning more than agreed stands out straight away",
          "The card belongs to the driver — even when tomorrow he takes another van",
          "Every handover signed: in a dispute you know who had the card",
        ],
      },
      {
        title: "No policy renews itself because the Kündigungsfrist was missed",
        bullets: [
          "You are reminded before the Kündigungsfrist — with time left to compare",
          "You see how much your insurer raised it over the years",
          "The Verkehrshaftung certificate is with the driver — on the phone, in seconds",
        ],
      },
    ],
    moreTitle: "And this comes with it",
    more: [
      {
        icon: "calendar",
        title: "Never two drivers on leave at once again",
        bullets: [
          "Who is away this week and next is at the top of the screen",
          "The app counts the remaining leave — Mon–Fri or Mon–Sat, as it works for you",
          "A six-a.m. sick call: entered, and the weekly plan knows it",
        ],
      },
      {
        icon: "users",
        title: "The new driver is ready on Monday",
        bullets: [
          "Your firm's onboarding list — every item with a date and a name, switchable per job role",
          "Internship and contract are two dates: leave counts from the contract",
          "You see at a glance who is still missing something",
        ],
      },
      {
        icon: "globe",
        title: "Several locations, one company",
        bullets: [
          "Each location with its own vans, people and cards — the team stays shared",
          "Move a van or a person: documents, protocols and history move too",
          "The app header says which location you are in right now",
        ],
      },
      {
        icon: "package",
        title: "Claims that do not vanish into a chat",
        bullets: [
          "Parcel number, driver, tour, value — in one place instead of five groups",
          "Client status and internal status kept apart: you see what someone is still waiting for",
          "Entered from a photo — the AI reads the number and the damage itself",
        ],
      },
      {
        icon: "inspection",
        title: "Vehicle check with a score and a signature",
        bullets: [
          "Every few months around the van: equipment, condition, mileage",
          "Warning triangle, first-aid kit, extinguisher — ticked off, not remembered",
          "At the next inspection the proof is already there",
        ],
      },
      {
        icon: "bell",
        title: "Reminders reach the person in charge",
        bullets: [
          "Every area has its owner — the deadline goes to them, not to everyone",
          "HU, insurance, licence, UVV: one list instead of ten calendars",
          "Done is done — the line goes, the history stays",
        ],
      },
      {
        icon: "archive",
        title: "Every item with photo, receipt and place",
        bullets: [
          "Scanner, laptop, pallet truck — with photo, receipt and serial number",
          "Stocktaking (Inventur) on the phone, even with poor reception — ending in a signed protocol",
          "Print QR labels, export the inventory list for your tax adviser",
        ],
      },
      {
        icon: "clock",
        title: "Working time: hours per day, minimum wage checked",
        bullets: [
          "Enter hours per day — leave, sickness and public holidays are already there",
          "The month shows where the minimum wage is not reached — before customs (Zoll) asks",
          "Export to Excel for payroll; every later change is logged with a reason",
        ],
      },
      {
        icon: "pencil",
        title: "Briefings with a signature",
        bullets: [
          "Initial and yearly briefings — templates are included, you adapt them",
          "Signed on the phone or on paper with a photo",
          "The proof is ready as a PDF when the Berufsgenossenschaft asks",
        ],
      },
      {
        icon: "sparkles",
        title: "The purchase comes from the invoice",
        bullets: [
          "Upload the supplier invoice — the AI reads the lines, you confirm",
          "Stock by lots: the oldest leaves first, the stock value adds up",
          "Price history per part: you see when the supplier gets more expensive",
        ],
      },
      {
        icon: "car",
        title: "Digitaler Fahrzeugschein under control",
        bullets: [
          "You see on which phone the original sits in the i-Kfz-App",
          "Which driver has a copy — and who still has one after returning the vehicle",
          "When the holder’s phone changes, KEPwise marks all copies as invalid",
        ],
      },
      {
        icon: "euro",
        title: "Warenschaden: every claim with a deadline",
        bullets: [
          "Upload the Haftungsanerkenntnis — parcel number, Schaden-Nr. and claim amount are read out",
          "Three working days to search: you see what is due today",
          "Monthly balance: what the company bears — per driver and per tour",
        ],
      },
    ],
    galleryTitle: "And this is how it looks",
    gallery: ["Inventory", "Working time", "Briefings", "Purchases", "Employees", "Fuel audit"],
  },
  handover: {
    badge: "Evidence-grade",
    title: "Hand out, take back, swap — every time with a protocol.",
    text: "Every vehicle handover becomes a signed Übergabeprotokoll: odometer, damage, photos, signatures. No more „that wasn't me“.",
    bullets: [
      "Hand out, take back, swap — a separate signed protocol every time, always in German, whatever language your team uses",
      "A scratch nobody documented becomes yours at handback — Selbstbeteiligung included",
      "On return the issue protocol sits right there — no argument from memory",
      "Submitted means unchangeable: kept digitally for 10 years, at hand for any audit",
    ],
    signers: ["Driver", "Handed over by"],
    shotCaption: "Return, step by step",
    expand: "View the full protocol",
    collapse: "Collapse the protocol",
  },
  marktzugang: {
    badge: "Legal requirement",
    title: "Bundesnetzagentur: registered, and you can prove it.",
    text: "The 2024 Postgesetz requires every postal service provider to be entered in the Anbieterverzeichnis — subcontractors included. Anyone not registered may not operate and risks a fine of up to €500,000.",
    bullets: [
      "You see at any time where your application stands and what is still missing",
      "Three separate lists — BNetzA, PQ-KEP and your customer: upload each document once, it counts wherever it is needed",
      "Every deadline per the list it applies to — KEPwise reminds you in advance; red only when something has really expired",
      "The data for the BNetzA form is ready: staff and vehicles up to and over 3.5 t",
    ],
    shotReadiness: "Marktzugang overview",
    shotDocuments: "Document register",
    deadline: "Without the entry you may only operate until 31 March 2027 — and only if the application has been filed and accepted.",
  },
  tourplan: {
    badge: "Weekly plan",
    title: "The weekly plan builds itself — you only set the cover.",
    text: "Regular driver, van, leave, sick note, FLEX and interns are already in the records. The board puts the week together from them and shows at once which day is still open.",
    bullets: [
      "You see the gap on Monday — not at six on Friday morning",
      "Tap a cell: the app shows who is free on exactly those days",
      "Leave and sick notes come from the records — the plan cannot go stale",
      "Put someone in? The regular driver is free that day, not booked twice",
      "Four views of one week: tours, drivers, day — and the wall sheet to print or as Excel",
      "The plan no longer lives only in your head: if you are ill, the business keeps running",
    ],
    shotBoard: "The week at a glance",
    shotDay: "Open — and who is free",
    shotSheet: "Wall sheet to print",
  },
  midCta: {
    text: "Not in the Anbieterverzeichnis yet? Write to us — we will go through the documents with you.",
    cta: "Ask on WhatsApp",
  },
  telematics: {
    badge: "KEPgeo",
    title: "Where each van stands — and since when.",
    text: "Our own telematics, KEPgeo: we supply the trackers, you see your fleet on the map — at the depot, in the workshop, at the driver’s home.",
    bullets: [
      "Moving, parked since 16:42, no new data — every van with its state, and the assigned driver’s photo on the marker",
      "Set up your own places — depot, workshop, parking, home: the list says where the van stands",
      "Trips, stops and kilometres per day — as a report and as a CSV for accounting",
      "Parked vehicles can be locked, also overnight on a schedule — every command logged with a name",
      "With a CAN connection, odometer and fuel level come from the vehicle — nobody types them in",
      "No trackers yet? Nothing changes — the connection will be there when you need it",
    ],
    shotCaption: "Who stands where — and since when",
  },
  chat: {
    badge: "Chat",
    title: "One company chat instead of five WhatsApp groups.",
    text: "One chat for the whole company — in the same place as your vehicles, tours and protocols. Whoever leaves the company is out the same day.",
    bullets: [
      "Everyone with access is in — no phone numbers to collect, no groups to maintain",
      "Photos and files right in the message: the scratch, the delivery note, the blocked ramp",
      "Notifications on the phone — in the app or the browser, each person switches them on",
      "Read ticks and reactions: one thumbs-up instead of twenty “ok”s",
      "Messages stay with the company, not on private phones — 12 months by default",
    ],
    shotCaption: "A morning in the company chat",
  },
  incidents: {
    badge: "Fines & accidents",
    title: "Who was at the wheel? It’s already there.",
    text: "The letter arrives weeks later. KEPwise suggests the driver from the weekly plan and the vehicle handovers — and tells you how it knows.",
    bullets: [
      "To record a fine, the vehicle and the time are enough — the driver is suggested, with the source",
      "The Anhörungsbogen and the payment deadline remind you before it gets more expensive",
      "By driver: who collects how much — total and count over 12 months",
      "Accident at the roadside: place, other party, photos and signatures right on the phone",
      "At the end there is the accident report as a PDF — and a reminder to report it to the insurer",
      "Old fines come in from Excel — as history, without old deadlines raising alarms",
    ],
    shotFines: "Fines by driver",
    shotAccident: "The accident file",
  },
  devices: {
    badge: "Always with you",
    title: "On the phone at the depot, on the PC in the office — the same KEPwise.",
    text: "One login, one set of data: what the driver enters at the ramp, the office sees — no call, no note.",
    bullets: [
      "iPhone, iPad and Mac with Apple silicon: app from the App Store — with notifications and Face ID or Touch ID",
      "Windows: its own program for the office PC, updates itself",
      "iPad and large screens: list and map side by side instead of stacked",
      "Any other device: in the browser, nothing to install",
    ],
    shotCaption: "KEPwise on the office PC",
  },
  people: {
    badge: "Staff",
    title: "When payroll calls, you do not dig through a folder.",
    text: "Everything that belongs to an employee sits in one place: from the Steuer-ID to the birthday.",
    bullets: [
      "Steuer-ID, Krankenkasse, IBAN — on the employee, at hand in seconds",
      "A wrong account number shows up as you type it, not on payday",
      "Remaining holiday sits where you decide",
      "Birthdays and anniversaries at the top of the screen — when drivers are scarce, that counts",
    ],
    shotCaption: "Someone has a birthday today",
  },
  security: {
    badge: "GDPR",
    title: "Your data. Your rules.",
    text: "You stay in full control: who sees what is your decision — not the software's.",
    bullets: [
      "Permissions per module and employee: everyone sees only what they need",
      "Revoke access in one click — for example when someone leaves",
      "Complete history: every change stays traceable",
      "Two-factor sign-in for any account — once on, nothing opens without the code",
      "GDPR-compliant, hosted in Frankfurt — your data stays in Germany",
      "Signed protocols can no longer be deleted — not even from the inside",
      "When a dispatcher leaves, the Excel file does not leave with them: the data stays in the company, access is gone with one click.",
    ],
    example: {
      title: "Every area has one owner. Everyone sees only their own:",
      rows: [
        { icon: "truck", area: "Fleet", person: "Employee 1" },
        { icon: "fuel", area: "Fuel", person: "Employee 2" },
        { icon: "calendar", area: "Leave", person: "Employee 3" },
        { icon: "users", area: "HR", person: "Employee 4" },
        { icon: "inspection", area: "Damage", person: "Employee 5" },
        { icon: "wrench", area: "Repairs", person: "Employee 6" },
        { icon: "package", area: "Claims", person: "Employee 7" },
        { icon: "shield", area: "Insurance", person: "Employee 8" },
        { icon: "list", area: "Marktzugang", person: "Employee 9" },
      ],
      note: "Reminders go straight to the right person — not to everyone.",
    },
  },
  ai: {
    badge: "AI assistant",
    title: "An assistant that knows your business.",
    text: "Just ask — by text or voice. The assistant sees only your company's data, and only the areas the person asking is cleared for.",
    bullets: [
      "Ask by voice or text: \"Who is off tomorrow?\"",
      "Ask: \"Which van uses too much fuel?\" — instant answer, no Excel",
      "Recognises damage from a photo — the AI drafts the entry",
      "Claims captured from a photo — no retyping",
      "Reads reports and fills them in itself: attach a file (fuel, staff) — the assistant enters everything",
    ],
  },
  languages: {
    title: "In your drivers' language",
    text: "Everyone uses the app in their own language: you write in German — your team reads in Romanian, Turkish or Polish. The driver needs exactly two moves: tick off the Abfahrtkontrolle and sign. No training day, no installation — open the link and go.",
  },
  trust: {
    title: "From practice — not from a lab",
    text: "Built by people who dispatch tours themselves: KEPwise runs every day in a real KEP subcontractor — with the same vans, drivers and deadlines as yours. What does not work on a live shift never makes it into the app.",
    metrics: [
      { value: "0", label: "missed HU deadlines since rollout — across 48 vehicles" },
      { value: "10", label: "years of protocols kept digitally" },
      { value: "6", label: "languages in the team" },
    ],
    support: [
      "Support right inside the app — fast and in your language",
      "Send ideas from the app too: what helps many, we build",
      "On any device: app for iPhone, iPad and Mac, Windows program or simply the browser",
    ],
  },
  pricing: {
    title: "A price that grows with your fleet",
    subtitle: "From 5 vehicles. All modules included. No setup fee.",
    sliderLabel: "How many vehicles do you have?",
    inputLabel: "or type a number",
    vehicles: "vehicles",
    perMonth: "€ / month",
    vatNote: "plus VAT",
    introNote: "Introductory price for the first pilot customers — your price per vehicle stays fixed for 12 months.",
    allIn: "All modules · all languages · unlimited users",
    cta: "Start now · cancel free within 30 days",
    ctaHint: "Online signup is coming soon. Drop us a line — we'll set you up today:",
    bigFleet: "More than 100 vehicles? We'll make you an individual offer.",
    contactCta: "Send an email",
  },
  price: {
    title: "What does KEPwise cost?",
    text: "A monthly price per vehicle — every module, every language, unlimited users, no setup fee. What it comes to for your fleet size we will tell you in a two-minute conversation.",
    bullets: [
      "From 5 vehicles.",
      "The contract runs from day one. In the first 30 days you end it free of charge — then you pay nothing.",
      "After the first 30 days the contract runs for a year. It renews for another year unless you give notice at least one month before it ends.",
      "As a pilot customer your price per vehicle stays unchanged for 12 months.",
      "If you leave, you take your data with you: everything exports to Excel at any time.",
    ],
    cta: "Ask the price for my fleet",
    bigFleet: "More than 100 vehicles? We will make you an individual offer.",
  },
  finalCta: {
    title: "In 15 minutes you will know whether KEPwise fits you.",
    text: "We look at your fleet, your tours and your deadlines together — on WhatsApp or by phone, whenever suits you. Nothing to install, nobody to train. Just write how many vehicles you have.",
    whatsapp: "Write to us on WhatsApp",
    emailLabel: "or by e-mail:",
  },
  footer: {
    imprint: "Imprint",
    privacy: "Privacy",
    terms: "Terms of use",
    rights: "© 2026 KEPwise",
  },
};

const tr: LandingCopy = {
  meta: {
    title: "KEPwise — filo, sürücüler ve turlar tek uygulamada",
    description:
      "Paket lojistiğindeki taşeronlar için uygulama: haftalık tur planı, filo, personel, atölye, yakıt kartları, sigortalar ve Bundesnetzagentur kaydı — mobil, birden fazla lokasyon, 6 dil.",
  },
  header: { login: "Giriş", app: "Uygulamaya git", cta: "30 gün deneyin" },
  hero: {
    eyebrow: "Nakliye şirketleri için",
    title1: "Siz bir işletme yönetiyorsunuz.",
    title2: "Bir ",
    title2Accent: "kâğıt yığını değil.",
    subtitle:
      "Haftalık tur planı, şoförler, araçlar, atölye, yakıt kartları, sigortalar ve kimsenin aklında tutmadığı süreler — hepsi tek yerde. Kâğıt yok, Excel yok, günde 20 telefon yok.",
    cta: "30 gün deneyin",
    ctaNote: "Sözleşme ilk günden işler, ilk 30 günde ücretsiz sonlandırırsınız. 5 araçtan itibaren.",
    ctaWhatsApp: "WhatsApp'tan sorun",
    ctaEmail: "E-posta ile sorun",
    appStoreTop: "İndirin:",
    appStore: "KEPwise’ı App Store’dan indirin",
    windowsTop: "İndir:",
    windows: "Windows için KEPwise",
    waPrefill: "Merhaba, ___ aracım var ve KEPwise'ı görmek istiyorum.",
    trust: "Piyasada 10+ yıl geçirmiş bir şirketin sahadan gelen ekibi tarafından yapıldı.",
  },
  pains: {
    title: "Gününüz böyle mi geçiyor?",
    items: [
      {
        quote: "Yarın 27. tura kim çıkıyor?",
        note: "Günde 20 telefon — plan ise yalnızca kafanızda. Bir gün hastalanırsanız işletme durur.",
      },
      {
        quote: "Şu an hangi araç boş?",
        note: "Kağıt, Excel, hafıza: neyin boş, neyin serviste olduğunu ve bakımın ne zaman geldiğini kimse tam bilmiyor.",
      },
      {
        quote: "TÜV geçen hafta doldu.",
        note: "Mektup kağıt yığınında kayboldu. Sonuç: ceza ve bir gün yatan araç — hesap hızla birkaç yüz euroyu bulur. Ve depo bunu unutmaz.",
      },
      {
        quote: "Yeni sürücü pazartesi başlıyor.",
        note: "Sözleşme, kimlik, tarayıcı, tur — üç gün telefon, sonunda yine bir şey eksik.",
      },
      {
        quote: "Bundesnetzagentur kaydınız var mı?",
        note: "2024 tarihli Postgesetz uyarınca her posta hizmeti sağlayıcısı Anbieterverzeichnis'te yer almak zorunda — taşeronlar dâhil. Kayıt olmadan çalışmak yasak, para cezası 500.000 €'ya kadar çıkıyor.",
        badge: "Yasal zorunluluk",
      },
    ],
  },
  onboarding: {
    badge: "Başlangıç",
    title: "Verileriniz bir dosyayla gelir — 200 formla değil.",
    text: "Excel dosyamızı doldurup yüklüyorsunuz — ekranda iki yüz form yerine tek dosya. Ardından şoförler, araçlar ve yakıt kartları sistemde oluyor.",
    bullets: [
      "Doğru sırayla üç şablon: personel, filo, yakıt kartları",
      "Dosya verilerinizle birlikte gelir — boşlukları tamamlayın, geri yükleyin, bitti",
      "Yazım hataları kaydetmeden önce belli olur: IBAN, Steuer-ID ve FIN denetlenir",
      "Kendi dosyanız mı var? PDF, fotoğraf ya da yabancı Excel'i yapay zekâ okur",
      "Yanlış mı yüklediniz? Bizim şablonumuzla yapılan yükleme tamamen geri alınır — 30 gün boyunca",
    ],
    shotCaption: "Dosyayı doldurun — bitti",
  },
  excel: {
    title: "Excel'iniz kalabilir.",
    text: "Her şey istediğiniz an Excel'e aktarılır, orada değiştirilir ve geri yüklenir. KEPwise'ın eklediği: süreleri hatırlatır, imzalanabilir ve bir çalışan ayrıldığında onunla birlikte gitmez.",
  },
  solutions: {
    title: "KEPwise'ın sizden aldığı yük",
    subtitle:
      "Bir işletmeye en çok paraya ve sinire mal olan dört şey — ve sonrasında onlara ne oluyor.",
    items: [
      {
        title: "Hiçbir araç kaçan bir süre yüzünden elden gitmez",
        bullets: [
          "HU ve servis haftalar öncesinden haber verir — mektup yığına düştüğünde değil",
          "Listeye bir bakış, bugün hangi aracın çıkabileceğini söyler",
          "Her hasar şema, fotoğraf ve imzayla — iade sırasında yalnızca bu sayılır",
        ],
      },
      {
        title: "Parça, araç durmadan önce yerinde olur",
        bullets: [
          "Neyin bittiğini önceden görürsünüz — ve geçen sefer kaça alındığını",
          "Her parça bir araca aittir: hangi aracın parayı yediği görünür",
          "UVV-Prüfung ve garanti kendi kendine hatırlatır",
        ],
      },
      {
        title: "Fazla yakıt aynı ay görünür — faturada değil",
        bullets: [
          "Anlaşılandan fazla harcayan hemen göze çarpar",
          "Kart şoföre aittir — yarın başka araca binse bile",
          "Her devir imzalı: anlaşmazlıkta kartın kimde olduğunu bilirsiniz",
        ],
      },
      {
        title: "Hiçbir poliçe, Kündigungsfrist kaçtı diye uzamaz",
        bullets: [
          "Kündigungsfrist'ten önce hatırlatırız — karşılaştırmaya vaktiniz olur",
          "Sigortacınızın yıllar içinde ne kadar zam yaptığı görünür",
          "Verkehrshaftung belgesi şoförde — telefonda, saniyeler içinde",
        ],
      },
    ],
    moreTitle: "Ve bunlar da beraberinde gelir",
    more: [
      {
        icon: "calendar",
        title: "Bir daha aynı anda iki şoför izinde olmaz",
        bullets: [
          "Bu hafta ve gelecek hafta kim yok — ekranın en üstünde",
          "Kalan izni uygulama hesaplar: Pzt–Cum ya da Pzt–Cmt, sizde nasılsa",
          "Sabah altıda hasta diye aradı: işaretlediniz, haftalık plan bunu biliyor",
        ],
      },
      {
        icon: "users",
        title: "Yeni gelen pazartesi işe hazır",
        bullets: [
          "Firmanızın işe alım listesi — her maddede tarih ve kimin işaretlediği, pozisyona göre açılıp kapanır",
          "Staj ve sözleşme iki ayrı tarih: izin sözleşmeden itibaren işler",
          "Kimde ne eksik olduğu tek bakışta görünür",
        ],
      },
      {
        icon: "globe",
        title: "Birden fazla lokasyon, tek firma",
        bullets: [
          "Her lokasyonun kendi araçları, insanları ve kartları var — ekip ortak kalır",
          "Aracı ya da çalışanı taşıyın: belgeler, tutanaklar ve geçmiş onunla gider",
          "Uygulamanın başlığında şu an hangi lokasyonda olduğunuz yazar",
        ],
      },
      {
        icon: "package",
        title: "Sohbette kaybolmayan şikâyetler",
        bullets: [
          "Paket numarası, şoför, tur, tutar — beş grup yerine tek yerde",
          "Müşteri tarafındaki ve iç durum ayrı: kimin neyi beklediği görünür",
          "Fotoğraftan girilir — yapay zekâ numarayı ve hasarı kendi okur",
        ],
      },
      {
        icon: "inspection",
        title: "Notlu ve imzalı Fahrzeugkontrolle",
        bullets: [
          "Birkaç ayda bir aracın çevresinde: donanım, durum, kilometre",
          "Reflektör, ilk yardım çantası, yangın söndürücü — «vardı herhalde» değil, işaretli",
          "Bir sonraki denetimde belge hazır duruyor",
        ],
      },
      {
        icon: "bell",
        title: "Hatırlatmalar sorumlusuna gider",
        bullets: [
          "Her alanın sorumlusu var — süre herkese değil, ona gider",
          "HU, sigorta, ehliyet, UVV: on takvim yerine tek liste",
          "Yapıldıysa yapıldı — satır gider, geçmiş kalır",
        ],
      },
      {
        icon: "archive",
        title: "Her eşya fotoğrafı, fişi ve yeriyle",
        bullets: [
          "El terminali, dizüstü, transpalet — fotoğraf, fiş ve seri numarasıyla",
          "Telefondan sayım (Inventur), zayıf şebekede bile — sonunda imzalı tutanak",
          "QR etiket basın, Steuerberater için envanter listesini dışa aktarın",
        ],
      },
      {
        icon: "clock",
        title: "Çalışma süresi: günlük saatler, asgari ücret kontrollü",
        bullets: [
          "Saatleri gün gün girin — izin, hastalık ve tatiller zaten yazılı",
          "Ay, asgari ücretin tutmadığı yeri gösterir — gümrük (Zoll) sormadan önce",
          "Bordro için Excel’e aktarım; sonraki her değişiklik nedeniyle kayıtta",
        ],
      },
      {
        icon: "pencil",
        title: "İmzalı eğitimler",
        bullets: [
          "İlk ve yıllık eğitim — şablonlar hazır, siz uyarlarsınız",
          "Telefonda ya da kâğıtta fotoğrafla imzalanır",
          "Berufsgenossenschaft sorduğunda kanıt PDF olarak hazır",
        ],
      },
      {
        icon: "sparkles",
        title: "Satın alma faturadan gelir",
        bullets: [
          "Tedarikçi faturasını yükleyin — yapay zekâ kalemleri okur, siz onaylarsınız",
          "Partilere göre stok: en eski önce çıkar, stok değeri tutar",
          "Parça başına fiyat geçmişi: tedarikçi pahalandığında görürsünüz",
        ],
      },
      {
        icon: "car",
        title: "Digitaler Fahrzeugschein kontrol altında",
        bullets: [
          "Aslın i-Kfz-App’te hangi telefonda durduğunu görürsünüz",
          "Hangi sürücüde kopya var — ve araç tesliminden sonra kimde kaldı",
          "Sahibin telefonu değişirse KEPwise tüm kopyaları geçersiz işaretler",
        ],
      },
      {
        icon: "euro",
        title: "Warenschaden: her talep süresiyle",
        bullets: [
          "Haftungsanerkenntnis’i yükleyin — paket numarası, Schaden-Nr. ve tutar okunur",
          "Arama için üç iş günü: bugün neyin dolduğunu görürsünüz",
          "Ay bilançosu: firmanın üstlendiği tutar — sürücü ve tur bazında",
        ],
      },
    ],
    galleryTitle: "Ve işte böyle görünüyor",
    gallery: ["Envanter", "Çalışma süresi", "Eğitimler", "Satın almalar", "Çalışanlar", "Yakıt denetimi"],
  },
  handover: {
    badge: "Kanıt niteliğinde",
    title: "Ver, geri al, değiştir — her seferinde tutanakla.",
    text: "Her araç devri imzalı bir Übergabeprotokoll'e dönüşür: kilometre, hasarlar, fotoğraflar, imzalar. „Ben yapmadım“ tartışması biter.",
    bullets: [
      "Ver, geri al, değiştir — her seferinde ayrı imzalı bir tutanak, ekibiniz hangi dili kullanırsa kullansın her zaman Almanca",
      "Kimsenin kayda geçirmediği bir çizik, iadede sizin olur — Selbstbeteiligung dâhil",
      "Geri alırken verme tutanağı hemen yanınızda — hafızadan tartışma yok",
      "Gönderildi demek değiştirilemez demek: 10 yıl dijital, her denetimde elinizin altında",
    ],
    signers: ["Şoför", "Teslim eden"],
    shotCaption: "Adım adım geri alma",
    expand: "Tutanağın tamamını gör",
    collapse: "Tutanağı kapat",
  },
  marktzugang: {
    badge: "Yasal zorunluluk",
    title: "Bundesnetzagentur: kayıtlısınız ve bunu belgeleyebiliyorsunuz.",
    text: "2024 tarihli Postgesetz her posta hizmeti sağlayıcısının Anbieterverzeichnis'e kaydını şart koşuyor — taşeronlar dâhil. Kayıtlı olmayan çalışamaz ve 500.000 €'ya kadar para cezası riski taşır.",
    bullets: [
      "Başvurunuzun hangi aşamada olduğunu ve neyin eksik kaldığını her an görürsünüz",
      "Üç ayrı liste — BNetzA, PQ-KEP ve müşteriniz: her belge bir kez yüklenir, gereken her yerde sayılır",
      "Her süre, geçerli olduğu listeye göre — KEPwise önceden hatırlatır; kırmızı yalnızca gerçekten süresi dolduğunda",
      "BNetzA formu için veriler hazır: 3,5 t altı ve üstü araçlar ile çalışanlar",
    ],
    shotReadiness: "Marktzugang genel bakış",
    shotDocuments: "Belge kaydı",
    deadline: "Kayıt olmadan yalnızca 31.03.2027'ye kadar çalışılabilir — o da başvuru verilmiş ve kabul edilmişse.",
  },
  tourplan: {
    badge: "Haftalık plan",
    title: "Haftalık plan kendini kurar — siz yalnızca yedeği koyarsınız.",
    text: "Asıl şoför, araç, izin, rapor, FLEX ve stajyerler zaten kartlarda duruyor. Pano haftayı bunlardan kurar ve hangi günün hâlâ açık olduğunu hemen gösterir.",
    bullets: [
      "Boşluğu pazartesi görürsünüz — cuma sabahı altıda değil",
      "Hücreye dokunun: uygulama tam o günlerde kimin boş olduğunu gösterir",
      "İzin ve rapor kartlardan gelir — plan eskiyemez",
      "Yedek koydunuz mu? Asıl şoför o gün boştur, iki kez planlanmaz",
      "Aynı haftanın dört görünümü: turlar, şoförler, gün — ve duvar listesi, yazdırmak için ya da Excel olarak",
      "Plan artık yalnızca sizin aklınızda değil: siz hastalansanız da işletme yürür",
    ],
    shotBoard: "Hafta tek bakışta",
    shotDay: "Açık — ve kim boş",
    shotSheet: "Yazdırılacak duvar listesi",
  },
  midCta: {
    text: "Henüz Anbieterverzeichnis'te değil misiniz? Yazın — belgeleri birlikte geçelim.",
    cta: "WhatsApp'tan sorun",
  },
  telematics: {
    badge: "KEPgeo",
    title: "Hangi araç nerede duruyor — ve ne zamandan beri.",
    text: "Kendi telematiğimiz KEPgeo: takip cihazlarını biz sağlıyoruz, siz filonuzu haritada görüyorsunuz — depoda, atölyede, sürücünün evinde.",
    bullets: [
      "Gidiyor, 16:42’den beri duruyor, yeni veri yok — her araç kendi durumuyla, işaretin üzerinde atanmış sürücünün fotoğrafı",
      "Kendi yerlerinizi tanımlayın — depo, atölye, park yeri, ev: listede aracın nerede durduğu yazar",
      "Günlük seferler, duraklar ve kilometre — rapor olarak ve muhasebe için CSV olarak",
      "Duran araçlar kilitlenebilir, geceleri plana göre de — her komut kayıtta isimle durur",
      "CAN bağlantısıyla kilometre ve yakıt seviyesi araçtan gelir — kimse elle yazmaz",
      "Henüz takip cihazınız yok mu? Hiçbir şey değişmez — bağlantı sizi bekler",
    ],
    shotCaption: "Kim nerede duruyor — ve ne zamandan beri",
  },
  chat: {
    badge: "Sohbet",
    title: "Beş WhatsApp grubu yerine tek sohbet.",
    text: "Tüm firma için tek sohbet — araçların, turların ve tutanakların olduğu yerde. Firmadan ayrılan aynı gün erişimini kaybeder.",
    bullets: [
      "Erişimi olan herkes içeride — numara toplamak, grup yönetmek yok",
      "Fotoğraf ve dosya doğrudan mesajda: çizik, irsaliye, kapalı rampa",
      "Telefona bildirim — uygulamada veya tarayıcıda, herkes kendi açar",
      "Okundu işareti ve tepkiler: yirmi “tamam” yerine tek beğeni",
      "Mesajlar özel telefonlarda değil, firmada kalır — varsayılan 12 ay",
    ],
    shotCaption: "Firma sohbetinde bir sabah",
  },
  incidents: {
    badge: "Cezalar ve kazalar",
    title: "Direksiyonda kim vardı? Zaten yazıyor.",
    text: "Mektup haftalar sonra gelir. KEPwise sürücüyü haftalık plandan ve araç teslimlerinden önerir — nereden bildiğini de söyler.",
    bullets: [
      "Ceza kaydı için araç ve zaman yeter — sürücü, kaynağıyla birlikte önerilir",
      "Anhörungsbogen ve ödeme süresi, iş pahalanmadan önce hatırlatır",
      "Sürücüye göre: kim ne kadar topluyor — 12 ayın tutarı ve adedi",
      "Yol kenarında kaza: yer, karşı taraf, fotoğraflar ve imzalar doğrudan telefondan",
      "Sonunda kaza raporu PDF olarak hazır — ve sigortaya bildirme hatırlatması",
      "Eski cezalar Excel’den geçmiş olarak gelir — eski süreler alarm vermez",
    ],
    shotFines: "Sürücüye göre cezalar",
    shotAccident: "Kaza dosyası",
  },
  devices: {
    badge: "Her yerde yanınızda",
    title: "Depoda telefonda, ofiste bilgisayarda — aynı KEPwise.",
    text: "Tek giriş, tek veri: sürücünün rampada girdiğini ofis görür — telefon yok, not yok.",
    bullets: [
      "iPhone, iPad ve Apple çipli Mac: App Store’dan uygulama — bildirimler ve Face ID veya Touch ID ile",
      "Windows: ofis bilgisayarı için ayrı program, kendini günceller",
      "iPad ve büyük ekran: liste ve harita alt alta değil, yan yana",
      "Diğer tüm cihazlar: tarayıcıda, kurulum yok",
    ],
    shotCaption: "Ofis bilgisayarında KEPwise",
  },
  people: {
    badge: "Personel",
    title: "Muhasebe aradığında klasör karıştırmazsınız.",
    text: "Bir çalışana ait olan her şey tek yerde: Steuer-ID'den doğum gününe kadar.",
    bullets: [
      "Steuer-ID, Krankenkasse, IBAN — çalışanın yanında, saniyeler içinde elinizin altında",
      "Yanlış hesap numarası girerken belli olur, maaş gününde değil",
      "Kalan izin, kararın verildiği yerde durur",
      "Doğum günü ve yıl dönümü sabah ekranın üstünde — şoför sıkıntısında bunun değeri var",
    ],
    shotCaption: "Bugün birinin doğum günü",
  },
  security: {
    badge: "KVKK/GDPR",
    title: "Verileriniz. Kurallarınız.",
    text: "Tam kontrol sizde: kimin neyi göreceğine yazılım değil, siz karar verirsiniz.",
    bullets: [
      "Modül ve çalışan bazında yetkiler: herkes yalnızca ihtiyacını görür",
      "Erişim tek tıkla geri alınır — örneğin biri ayrıldığında",
      "Eksiksiz geçmiş: her değişiklik izlenebilir",
      "Her hesap için iki adımlı giriş — bir kez açıldı mı kodsuz hiçbir şey açılmaz",
      "GDPR uyumlu, Frankfurt'ta barındırılır — verileriniz Almanya'da kalır",
      "İmzalanmış tutanaklar artık silinemez — içeriden bile",
      "Bir sevkiyatçı ayrıldığında Excel dosyası onunla gitmez: veriler firmada kalır, erişim tek tıkla kapanır.",
    ],
    example: {
      title: "Her alanın bir sorumlusu var. Herkes yalnızca kendisininkini görür:",
      rows: [
        { icon: "truck", area: "Filo", person: "Çalışan 1" },
        { icon: "fuel", area: "Yakıt", person: "Çalışan 2" },
        { icon: "calendar", area: "İzinler", person: "Çalışan 3" },
        { icon: "users", area: "Personel", person: "Çalışan 4" },
        { icon: "inspection", area: "Hasar", person: "Çalışan 5" },
        { icon: "wrench", area: "Onarım", person: "Çalışan 6" },
        { icon: "package", area: "Şikayetler", person: "Çalışan 7" },
        { icon: "shield", area: "Sigortalar", person: "Çalışan 8" },
        { icon: "list", area: "Marktzugang", person: "Çalışan 9" },
      ],
      note: "Hatırlatmalar doğrudan doğru kişiye gider — herkese değil.",
    },
  },
  ai: {
    badge: "Yapay zeka asistanı",
    title: "İşletmenizi tanıyan bir asistan.",
    text: "Sadece sorun — yazıyla ya da sesle. Asistan yalnızca sizin firmanızın verilerini ve yalnızca soranın yetkili olduğu alanları görür.",
    bullets: [
      "Sesle veya yazıyla sorun: „Yarın kim izinli?“",
      "„Hangi araç fazla yakıt yakıyor?“ diye sorun — cevap anında, Excel'siz",
      "Fotoğraftan hasarı tanır — kaydı yapay zeka önerir",
      "Şikayet fotoğraftan — yeniden yazmadan",
      "Raporları okur ve kendisi doldurur: dosyayı ekleyin (yakıt, personel) — asistan her şeyi girer",
    ],
  },
  languages: {
    title: "Şoförlerinizin dilinde",
    text: "Herkes uygulamayı kendi dilinde kullanır: siz Almanca yazarsınız — ekibiniz Rumence, Türkçe veya Lehçe okur. Şoförden istenen tam iki hareket: Abfahrtkontrolle'yi işaretlemek ve imzalamak. Eğitim günü yok, kurulum yok — bağlantıyı aç ve yola çık.",
  },
  trust: {
    title: "Sahadan — laboratuvardan değil",
    text: "Turları kendisi planlayan insanlar tarafından yapıldı: KEPwise her gün gerçek bir KEP taşeronunda çalışıyor — sizinkiyle aynı araçlar, şoförler ve sürelerle. Gerçek vardiyada işe yaramayan şey uygulamaya hiç girmiyor.",
    metrics: [
      { value: "0", label: "kullanıma alındığından beri kaçan HU tarihi — 48 araçta" },
      { value: "10", label: "yıl dijital saklanan tutanak" },
      { value: "6", label: "ekipteki dil" },
    ],
    support: [
      "Destek doğrudan uygulamada — hızlı ve kendi dilinizde",
      "Fikirleri de uygulamadan gönderin: çoğuna yarayanı yaparız",
      "Her cihazda: iPhone, iPad ve Mac uygulaması, Windows programı ya da doğrudan tarayıcı",
    ],
  },
  pricing: {
    title: "Filonuzla birlikte büyüyen fiyat",
    subtitle: "5 araç ve üzeri. Tüm modüller dahil. Kurulum ücreti yok.",
    sliderLabel: "Kaç aracınız var?",
    inputLabel: "veya sayıyı yazın",
    vehicles: "araç",
    perMonth: "€ / ay",
    vatNote: "KDV hariç",
    introNote: "İlk pilot müşteriler için lansman fiyatı — araç başına fiyatınız 12 ay boyunca garantilidir.",
    allIn: "Tüm modüller · tüm diller · sınırsız kullanıcı",
    cta: "Başlayın · 30 gün ücretsiz fesih",
    ctaHint: "Online başlangıç yakında. Bize yazın — bugün aktif edelim:",
    bigFleet: "100'den fazla araç mı? Size özel teklif hazırlarız.",
    contactCta: "E-posta gönder",
  },
  price: {
    title: "KEPwise ne kadar?",
    text: "Araç başına aylık ücret — tüm modüller, tüm diller, sınırsız kullanıcı, kurulum ücreti yok. Sizin filo büyüklüğünüzde ne ettiğini iki dakikalık bir görüşmede söyleriz.",
    bullets: [
      "5 araçtan itibaren.",
      "Sözleşme ilk günden işler. İlk 30 günde ücretsiz sonlandırırsınız — o zaman hiçbir şey ödemezsiniz.",
      "İlk 30 günden sonra sözleşme bir yıl sürer. Bitiminden en geç bir ay önce feshetmezseniz bir yıl daha uzar.",
      "Pilot müşteri olarak araç başına ücretiniz 12 ay değişmez.",
      "Ayrılırsanız verilerinizi yanınızda götürürsünüz: her şey istediğiniz an Excel'e aktarılır.",
    ],
    cta: "Filom için fiyat sorun",
    bigFleet: "100'den fazla araç mı? Size özel teklif hazırlarız.",
  },
  finalCta: {
    title: "15 dakikada KEPwise size uyuyor mu, anlarsınız.",
    text: "Filonuza, turlarınıza ve sürelerinize birlikte bakarız — WhatsApp'tan ya da telefonla, size uyan zamanda. Kuracak bir şey yok, eğitecek kimse yok. Sadece kaç aracınız olduğunu yazın.",
    whatsapp: "WhatsApp'tan bize yazın",
    emailLabel: "veya e-posta ile:",
  },
  footer: {
    imprint: "Künye",
    privacy: "Gizlilik",
    terms: "Kullanım koşulları",
    rights: "© 2026 KEPwise",
  },
};

const pl: LandingCopy = {
  meta: {
    title: "KEPwise — flota, kierowcy i trasy w jednej aplikacji",
    description:
      "Aplikacja dla podwykonawców w logistyce paczkowej: tygodniowy plan tras, flota, kadry, warsztat, karty paliwowe, ubezpieczenia i wpis do Bundesnetzagentur — mobilnie, kilka lokalizacji, 6 języków.",
  },
  header: { login: "Zaloguj się", app: "Do aplikacji", cta: "Test 30 dni" },
  hero: {
    eyebrow: "Dla firm transportowych",
    title1: "Prowadzicie firmę.",
    title2: "Nie ",
    title2Accent: "stos papierów.",
    subtitle:
      "Tygodniowy plan tras, kierowcy, pojazdy, warsztat, karty paliwowe, ubezpieczenia i terminy, o których nikt inny nie pamięta — wszystko w jednym miejscu. Bez papierków, bez Excela, bez 20 telefonów dziennie.",
    cta: "Test 30 dni",
    ctaNote: "Umowa działa od pierwszego dnia, w pierwszych 30 dniach rozwiązujecie ją bezpłatnie. Od 5 pojazdów.",
    ctaWhatsApp: "Zapytaj na WhatsAppie",
    ctaEmail: "Zapytaj mailem",
    appStoreTop: "Pobierz w",
    appStore: "Pobierz KEPwise w App Store",
    windowsTop: "Pobierz na",
    windows: "KEPwise na Windows",
    waPrefill: "Dzień dobry, mam ___ pojazdów i chciałbym zobaczyć KEPwise.",
    trust: "Zbudowane przez praktyków z firmy z ponad 10-letnim stażem na rynku.",
  },
  pains: {
    title: "Tak wygląda Twój dzień?",
    items: [
      {
        quote: "Kto jutro jedzie na trasie 27?",
        note: "20 telefonów dziennie — a plan siedzi tylko w Twojej głowie. Gdy zachorujesz, firma staje.",
      },
      {
        quote: "Który pojazd jest teraz wolny?",
        note: "Karteczki, Excel, pamięć: nikt nie wie na pewno, co jest wolne, co w warsztacie i kiedy najbliższy serwis.",
      },
      {
        quote: "TÜV minął w zeszłym tygodniu.",
        note: "List utonął w stercie papierów. Efekt: mandat, dzień postoju — szybko robi się kilkaset euro. A baza to zapamięta.",
      },
      {
        quote: "Nowy kierowca zaczyna w poniedziałek.",
        note: "Umowa, legitymacja, skaner, trasa — trzy dni telefonów, a na końcu i tak czegoś brakuje.",
      },
      {
        quote: "Jesteście wpisani do Bundesnetzagentur?",
        note: "Zgodnie z Postgesetz z 2024 r. każdy operator pocztowy musi figurować w Anbieterverzeichnis — podwykonawcy też. Bez wpisu praca jest zabroniona, kara może wynieść do 500 000 €.",
        badge: "Obowiązek ustawowy",
      },
    ],
  },
  onboarding: {
    badge: "Start",
    title: "Wasze dane przychodzą plikiem — nie w 200 formularzach.",
    text: "Wypełniacie nasz plik Excel i wgrywacie go — jeden plik zamiast dwustu formularzy na ekranie. Potem kierowcy, pojazdy i karty paliwowe są już w systemie.",
    bullets: [
      "Trzy szablony we właściwej kolejności: pracownicy, flota, karty paliwowe",
      "Plik przychodzi już z waszymi danymi — uzupełnić, wgrać z powrotem, gotowe",
      "Literówki widać przed zapisem: IBAN, Steuer-ID i FIN są sprawdzane",
      "Własny plik? PDF, zdjęcie albo obcy Excel przeczyta SI",
      "Wgraliście nie to? Import z naszego szablonu cofa się w całości — przez 30 dni",
    ],
    shotCaption: "Wypełnić plik — gotowe",
  },
  excel: {
    title: "Wasz Excel może zostać.",
    text: "Wszystko w każdej chwili eksportuje się do Excela, poprawia tam i wgrywa z powrotem. Co dodaje KEPwise: przypomina o terminach, da się podpisać i nie odchodzi razem z pracownikiem.",
  },
  solutions: {
    title: "Co KEPwise bierze na siebie",
    subtitle:
      "Cztery rzeczy, które kosztują firmę najwięcej pieniędzy i nerwów — i co się z nimi dzieje dalej.",
    items: [
      {
        title: "Żaden pojazd nie przepadnie przez przegapiony termin",
        bullets: [
          "HU i serwis odzywają się z tygodniowym wyprzedzeniem — a nie gdy list leży już w stosie",
          "Jedno spojrzenie na listę mówi, który bus może dziś wyjechać",
          "Każde uszkodzenie ze schematem, zdjęciem i podpisem — przy zwrocie liczy się tylko to",
        ],
      },
      {
        title: "Część jest na miejscu, zanim bus stanie",
        bullets: [
          "Widać z wyprzedzeniem, co się kończy — i ile kosztowało ostatnio",
          "Każda część należy do pojazdu: widać, który bus zjada pieniądze",
          "UVV-Prüfung i gwarancja odzywają się same",
        ],
      },
      {
        title: "Przelanie na stacji widać w tym samym miesiącu — nie na fakturze",
        bullets: [
          "Kto pali więcej, niż ustalono, rzuca się w oczy od razu",
          "Karta należy do kierowcy — nawet jeśli jutro wsiądzie w inny bus",
          "Każde przekazanie podpisane: w sporze wiecie, kto miał kartę",
        ],
      },
      {
        title: "Żadna polisa nie przedłuży się przez przegapiony Kündigungsfrist",
        bullets: [
          "Przypominamy przed Kündigungsfrist — zdążycie porównać oferty",
          "Widać, o ile ubezpieczyciel podniósł składkę przez lata",
          "Potwierdzenie Verkehrshaftung jest przy kierowcy — w telefonie, w kilka sekund",
        ],
      },
    ],
    moreTitle: "A to idzie w pakiecie",
    more: [
      {
        icon: "calendar",
        title: "Nigdy więcej dwóch kierowców na urlopie naraz",
        bullets: [
          "Kogo nie ma w tym i przyszłym tygodniu — na górze ekranu",
          "Resztę urlopu liczy aplikacja: pn–pt albo pn–sob, jak u was obowiązuje",
          "Zadzwonił o szóstej, że choruje: wpisane, a plan tygodnia już o tym wie",
        ],
      },
      {
        icon: "users",
        title: "Nowy jest gotowy do pracy w poniedziałek",
        bullets: [
          "Lista przyjęcia waszej firmy — każdy punkt z datą i nazwiskiem, włączana według stanowisk",
          "Praktyka i umowa to dwie różne daty: urlop liczy się od umowy",
          "Od razu widać, komu czego brakuje",
        ],
      },
      {
        icon: "globe",
        title: "Kilka lokalizacji, jedna firma",
        bullets: [
          "Każda lokalizacja ma swoje pojazdy, ludzi i karty — zespół pozostaje wspólny",
          "Przenosicie pojazd albo człowieka: dokumenty, protokoły i historia jadą z nim",
          "W nagłówku aplikacji widać, w której lokalizacji jesteście",
        ],
      },
      {
        icon: "package",
        title: "Reklamacje, które nie giną w czacie",
        bullets: [
          "Numer paczki, kierowca, trasa, kwota — w jednym miejscu, nie w pięciu grupach",
          "Status u zleceniodawcy i wewnętrzny osobno: widać, na co ktoś jeszcze czeka",
          "Zakładane ze zdjęcia — sztuczna inteligencja sama odczytuje numer i uszkodzenie",
        ],
      },
      {
        icon: "inspection",
        title: "Fahrzeugkontrolle z oceną i podpisem",
        bullets: [
          "Co kilka miesięcy dookoła auta: wyposażenie, stan, przebieg",
          "Trójkąt, apteczka, gaśnica — odhaczone, a nie „chyba były”",
          "Przy następnej kontroli dowód już leży gotowy",
        ],
      },
      {
        icon: "bell",
        title: "Przypomnienia trafiają do odpowiedzialnego",
        bullets: [
          "Każdy obszar ma swojego opiekuna — termin idzie do niego, nie do wszystkich",
          "HU, ubezpieczenie, prawo jazdy, UVV: jedna lista zamiast dziesięciu kalendarzy",
          "Zrobione to zrobione — wiersz znika, historia zostaje",
        ],
      },
      {
        icon: "archive",
        title: "Każda rzecz ze zdjęciem, paragonem i miejscem",
        bullets: [
          "Skaner, laptop, wózek paletowy — ze zdjęciem, dowodem zakupu i numerem seryjnym",
          "Inwentaryzacja (Inventur) z telefonu, nawet przy słabym zasięgu — na końcu podpisany protokół",
          "Druk etykiet QR i spis inwentarza dla Steuerberatera",
        ],
      },
      {
        icon: "clock",
        title: "Czas pracy: godziny na dzień, płaca minimalna sprawdzona",
        bullets: [
          "Godziny wpisuje się dzień po dniu — urlop, choroba i święta już tam są",
          "Miesiąc pokazuje, gdzie płaca minimalna nie jest osiągnięta — zanim zapyta urząd celny (Zoll)",
          "Eksport do Excela dla płac; każda późniejsza zmiana trafia do dziennika z powodem",
        ],
      },
      {
        icon: "pencil",
        title: "Szkolenia z podpisem",
        bullets: [
          "Szkolenie wstępne i coroczne — szablony są w zestawie, wystarczy je dostosować",
          "Podpis składa się na telefonie albo na papierze ze zdjęciem",
          "Dowód w PDF jest gotowy, gdy zapyta Berufsgenossenschaft",
        ],
      },
      {
        icon: "sparkles",
        title: "Zakup prosto z faktury",
        bullets: [
          "Wystarczy wgrać fakturę dostawcy — AI odczyta pozycje, Państwo zatwierdzają",
          "Magazyn według partii: najstarsze wychodzi pierwsze, wartość magazynu się zgadza",
          "Historia cen każdej części: widać, kiedy dostawca drożeje",
        ],
      },
      {
        icon: "car",
        title: "Digitaler Fahrzeugschein pod kontrolą",
        bullets: [
          "Widać, na którym telefonie leży oryginał w i-Kfz-App",
          "Który kierowca ma kopię — i kto ma ją nadal po zwrocie auta",
          "Gdy zmienia się telefon posiadacza, KEPwise oznacza wszystkie kopie jako nieważne",
        ],
      },
      {
        icon: "euro",
        title: "Warenschaden: każde roszczenie z terminem",
        bullets: [
          "Wystarczy wgrać Haftungsanerkenntnis — numer paczki, Schaden-Nr. i kwota są odczytywane",
          "Trzy dni robocze na poszukiwania: widać, co mija dziś",
          "Bilans miesiąca: co pokrywa firma — według kierowców i tras",
        ],
      },
    ],
    galleryTitle: "A tak to wygląda",
    gallery: ["Inwentarz", "Czas pracy", "Szkolenia", "Zakupy", "Pracownicy", "Audyt paliwa"],
  },
  handover: {
    badge: "Z mocą dowodową",
    title: "Wydać, odebrać, wymienić — za każdym razem z protokołem.",
    text: "Każde przekazanie pojazdu staje się podpisanym Übergabeprotokoll: przebieg, uszkodzenia, zdjęcia, podpisy. Koniec z „to nie ja“.",
    bullets: [
      "Wydać, odebrać, wymienić — za każdym razem osobny podpisany protokół, zawsze po niemiecku, niezależnie od języka zespołu",
      "Rysa, której nikt nie udokumentował, przy zwrocie staje się wasza — razem z Selbstbeteiligung",
      "Przy odbiorze obok leży protokół wydania — żadnych sporów z pamięci",
      "Wysłany znaczy niezmienny: 10 lat cyfrowo, pod ręką przy każdej kontroli",
    ],
    signers: ["Kierowca", "Przekazujący"],
    shotCaption: "Odbiór krok po kroku",
    expand: "Zobacz pełny protokół",
    collapse: "Zwiń protokół",
  },
  marktzugang: {
    badge: "Obowiązek ustawowy",
    title: "Bundesnetzagentur: wpisani i z dowodem w ręku.",
    text: "Postgesetz z 2024 r. wymaga od każdego operatora pocztowego wpisu do Anbieterverzeichnis — podwykonawców również. Kto nie jest wpisany, nie może pracować i ryzykuje karę do 500 000 €.",
    bullets: [
      "W każdej chwili widzicie, na jakim etapie jest wniosek i czego brakuje",
      "Trzy osobne listy — BNetzA, PQ-KEP i wasz zleceniodawca: każdy dokument wgrywacie raz, liczy się wszędzie, gdzie jest potrzebny",
      "Każdy termin według listy, dla której obowiązuje — KEPwise przypomni wcześniej; czerwony tylko wtedy, gdy coś naprawdę wygasło",
      "Dane do formularza BNetzA są gotowe: pracownicy i pojazdy do i powyżej 3,5 t",
    ],
    shotReadiness: "Przegląd Marktzugang",
    shotDocuments: "Rejestr dokumentów",
    deadline: "Bez wpisu wolno jeździć tylko do 31.03.2027 — i to wyłącznie, gdy wniosek złożono i przyjęto.",
  },
  tourplan: {
    badge: "Plan tygodnia",
    title: "Plan tygodnia układa się sam — ustawiacie tylko zastępstwo.",
    text: "Stały kierowca, pojazd, urlop, zwolnienie, FLEX i praktykanci są już w kartach. Tablica składa z nich tydzień i od razu pokazuje, który dzień jest wciąż otwarty.",
    bullets: [
      "Lukę widzicie w poniedziałek — nie w piątek o szóstej rano",
      "Dotknięcie pola: aplikacja pokazuje, kto jest wolny dokładnie w te dni",
      "Urlop i zwolnienie przychodzą z kart — plan nie może się zdezaktualizować",
      "Wstawiliście zastępstwo? Stały kierowca jest tego dnia wolny, a nie zaplanowany dwa razy",
      "Cztery widoki jednego tygodnia: trasy, kierowcy, dzień — i lista na ścianę, do druku lub jako Excel",
      "Plan nie żyje już tylko w waszej głowie: gdy zachorujecie, firma pracuje dalej",
    ],
    shotBoard: "Tydzień na jednym ekranie",
    shotDay: "Otwarte — i kto wolny",
    shotSheet: "Lista na ścianę do druku",
  },
  midCta: {
    text: "Jeszcze nie ma was w Anbieterverzeichnis? Napiszcie — przejdziemy przez dokumenty razem.",
    cta: "Zapytaj na WhatsAppie",
  },
  telematics: {
    badge: "KEPgeo",
    title: "Gdzie stoi każde auto — i od kiedy.",
    text: "Własna telematyka KEPgeo: lokalizatory dostarczamy my, a Państwo widzą flotę na mapie — w depocie, w warsztacie, pod domem kierowcy.",
    bullets: [
      "Jedzie, stoi od 16:42, brak nowych danych — każde auto ze swoim stanem, a na znaczniku zdjęcie przypisanego kierowcy",
      "Własne miejsca — depot, warsztat, parking, dom: na liście widać, gdzie stoi auto",
      "Przejazdy, postoje i kilometry na dzień — jako raport i plik CSV dla księgowości",
      "Stojące auta można zablokować, także nocą według planu — każde polecenie trafia do dziennika z nazwiskiem",
      "Z podłączeniem do CAN przebieg i poziom paliwa przychodzą z auta — nikt ich nie przepisuje",
      "Nie ma jeszcze lokalizatorów? Nic się nie zmienia — podłączenie poczeka",
    ],
    shotCaption: "Kto gdzie stoi — i od kiedy",
  },
  chat: {
    badge: "Czat",
    title: "Jeden czat zamiast pięciu grup na WhatsAppie.",
    text: "Jeden czat dla całej firmy — tam, gdzie są auta, trasy i protokoły. Kto odchodzi z firmy, tego samego dnia traci dostęp.",
    bullets: [
      "Są w nim wszyscy z dostępem — bez zbierania numerów i pilnowania grup",
      "Zdjęcia i pliki od razu w wiadomości: rysa, dokument dostawy, zamknięta rampa",
      "Powiadomienia na telefon — w aplikacji lub w przeglądarce, każdy włącza je sam",
      "Znaczniki przeczytania i reakcje: jeden kciuk zamiast dwudziestu „ok”",
      "Wiadomości zostają w firmie, nie w prywatnych telefonach — domyślnie 12 miesięcy",
    ],
    shotCaption: "Poranek na firmowym czacie",
  },
  incidents: {
    badge: "Mandaty i wypadki",
    title: "Kto siedział za kierownicą? To już tam jest.",
    text: "Pismo przychodzi po kilku tygodniach. KEPwise podpowiada kierowcę na podstawie planu tygodnia i przekazań aut — i podaje, skąd to wie.",
    bullets: [
      "Do wpisania mandatu wystarczą auto i czas — kierowca jest podpowiadany, razem ze źródłem",
      "Anhörungsbogen i termin płatności przypominają o sobie, zanim zrobi się drożej",
      "Według kierowców: kto ile zbiera — suma i liczba z 12 miesięcy",
      "Wypadek na poboczu: miejsce, druga strona, zdjęcia i podpisy prosto z telefonu",
      "Na końcu jest raport z wypadku w PDF — i przypomnienie o zgłoszeniu ubezpieczycielowi",
      "Stare mandaty przychodzą z Excela jako historia — dawne terminy nie podnoszą alarmu",
    ],
    shotFines: "Mandaty według kierowców",
    shotAccident: "Akta wypadku",
  },
  devices: {
    badge: "Zawsze pod ręką",
    title: "W depocie na telefonie, w biurze na komputerze — ten sam KEPwise.",
    text: "Jedno logowanie, jedne dane: to, co kierowca wpisze przy rampie, biuro widzi — bez telefonu i bez kartki.",
    bullets: [
      "iPhone, iPad i Mac z czipem Apple: aplikacja z App Store — z powiadomieniami i Face ID lub Touch ID",
      "Windows: osobny program na komputer biurowy, aktualizuje się sam",
      "iPad i duży ekran: lista i mapa obok siebie, a nie jedna pod drugą",
      "Każde inne urządzenie: w przeglądarce, bez instalacji",
    ],
    shotCaption: "KEPwise na komputerze w biurze",
  },
  people: {
    badge: "Kadry",
    title: "Dzwoni księgowość — nie szukacie w segregatorze.",
    text: "Wszystko, co dotyczy pracownika, leży w jednym miejscu: od Steuer-ID po urodziny.",
    bullets: [
      "Steuer-ID, Krankenkasse, IBAN — przy pracowniku, pod ręką w kilka sekund",
      "Błędny numer konta wychodzi przy wpisywaniu, a nie w dniu wypłaty",
      "Pozostały urlop stoi tam, gdzie zapada decyzja",
      "Urodziny i jubileusz rano na górze ekranu — przy braku kierowców to się liczy",
    ],
    shotCaption: "Ktoś ma dziś urodziny",
  },
  security: {
    badge: "RODO",
    title: "Twoje dane. Twoje zasady.",
    text: "Pełna kontrola zostaje u Ciebie: kto co widzi — decydujesz Ty, nie oprogramowanie.",
    bullets: [
      "Uprawnienia per moduł i pracownik: każdy widzi tylko to, czego potrzebuje",
      "Dostęp odbierzesz jednym kliknięciem — np. gdy ktoś odchodzi",
      "Pełna historia: każdą zmianę można prześledzić",
      "Logowanie dwuskładnikowe dla każdego konta — raz włączone, bez kodu nic się nie otworzy",
      "Zgodne z RODO, hosting we Frankfurcie — dane zostają w Niemczech",
      "Podpisanych protokołów nie da się już usunąć — nawet od środka",
      "Odchodzi dyspozytor — plik Excel z nim nie odchodzi: dane zostają w firmie, dostęp znika jednym kliknięciem.",
    ],
    example: {
      title: "Każdy obszar — jeden odpowiedzialny. Każdy widzi tylko swoje:",
      rows: [
        { icon: "truck", area: "Flota", person: "Pracownik 1" },
        { icon: "fuel", area: "Paliwo", person: "Pracownik 2" },
        { icon: "calendar", area: "Urlopy", person: "Pracownik 3" },
        { icon: "users", area: "Kadry", person: "Pracownik 4" },
        { icon: "inspection", area: "Uszkodzenia", person: "Pracownik 5" },
        { icon: "wrench", area: "Naprawy", person: "Pracownik 6" },
        { icon: "package", area: "Reklamacje", person: "Pracownik 7" },
        { icon: "shield", area: "Ubezpieczenia", person: "Pracownik 8" },
        { icon: "list", area: "Marktzugang", person: "Pracownik 9" },
      ],
      note: "Przypomnienia trafiają prosto do właściwej osoby — nie do wszystkich.",
    },
  },
  ai: {
    badge: "Asystent AI",
    title: "Asystent, który zna Twoją firmę.",
    text: "Wystarczy zapytać — tekstem albo głosem. Asystent widzi tylko dane waszej firmy i tylko te obszary, do których pytający ma dostęp.",
    bullets: [
      "Pytaj głosem lub tekstem: „Kto jutro ma wolne?”",
      "Zapytaj: „Które auto pali za dużo?” — odpowiedź od razu, bez Excela",
      "Rozpoznaje szkody ze zdjęcia — AI proponuje wpis",
      "Reklamacja ze zdjęcia — bez przepisywania",
      "Czyta raporty i sam je wypełnia: załącz plik (paliwo, kadry) — asystent wprowadzi wszystko",
    ],
  },
  languages: {
    title: "W języku waszych kierowców",
    text: "Każdy korzysta z aplikacji w swoim języku: wy piszecie po niemiecku — zespół czyta po rumuńsku, turecku albo polsku. Od kierowcy potrzeba dokładnie dwóch ruchów: odhaczyć Abfahrtkontrolle i podpisać. Żadnego dnia szkolenia, żadnej instalacji — otwiera link i jedzie.",
  },
  trust: {
    title: "Z praktyki — nie z laboratorium",
    text: "Zbudowane przez ludzi, którzy sami układają trasy: KEPwise działa codziennie u prawdziwego podwykonawcy KEP — z tymi samymi busami, kierowcami i terminami co u was. Co nie działa na żywej zmianie, w ogóle nie trafia do aplikacji.",
    metrics: [
      { value: "0", label: "przegapionych terminów HU od wdrożenia — przy 48 pojazdach" },
      { value: "10", label: "lat protokołów zabezpieczonych cyfrowo" },
      { value: "6", label: "języków w zespole" },
    ],
    support: [
      "Wsparcie prosto w aplikacji — szybko i w waszym języku",
      "Pomysły też z aplikacji: co pomaga wielu, budujemy",
      "Na każdym urządzeniu: aplikacja na iPhone’a, iPada i Maca, program na Windows albo po prostu przeglądarka",
    ],
  },
  pricing: {
    title: "Cena, która rośnie razem z Twoją flotą",
    subtitle: "Od 5 pojazdów. Wszystkie moduły w cenie. Bez opłaty startowej.",
    sliderLabel: "Ile masz pojazdów?",
    inputLabel: "albo wpisz liczbę",
    vehicles: "pojazdów",
    perMonth: "€ / mies.",
    vatNote: "plus VAT",
    introNote: "Cena startowa dla pierwszych klientów pilotażowych — cena za pojazd gwarantowana przez 12 miesięcy.",
    allIn: "Wszystkie moduły · wszystkie języki · bez limitu użytkowników",
    cta: "Zacznij · 30 dni bezpłatnego wypowiedzenia",
    ctaHint: "Start online już wkrótce. Napisz do nas — aktywujemy Cię jeszcze dziś:",
    bigFleet: "Ponad 100 pojazdów? Przygotujemy indywidualną ofertę.",
    contactCta: "Napisz e-mail",
  },
  price: {
    title: "Ile kosztuje KEPwise?",
    text: "Miesięczna cena za pojazd — wszystkie moduły, wszystkie języki, bez limitu użytkowników, bez opłaty wdrożeniowej. Ile wyjdzie przy waszej wielkości floty, powiemy w dwuminutowej rozmowie.",
    bullets: [
      "Od 5 pojazdów.",
      "Umowa działa od pierwszego dnia. W pierwszych 30 dniach rozwiązujecie ją bezpłatnie — wtedy nie płacicie nic.",
      "Po pierwszych 30 dniach umowa obowiązuje rok. Przedłuża się o kolejny rok, jeśli nie wypowiecie jej najpóźniej miesiąc przed końcem.",
      "Jako klient pilotażowy macie cenę za pojazd niezmienną przez 12 miesięcy.",
      "Jeśli odchodzicie, zabieracie swoje dane: wszystko w każdej chwili eksportuje się do Excela.",
    ],
    cta: "Zapytaj o cenę dla mojej floty",
    bigFleet: "Więcej niż 100 pojazdów? Przygotujemy indywidualną ofertę.",
  },
  finalCta: {
    title: "W 15 minut wiecie, czy KEPwise do was pasuje.",
    text: "Popatrzymy razem na waszą flotę, wasze trasy i wasze terminy — na WhatsAppie albo przez telefon, kiedy wam pasuje. Nic nie instalujecie, nikogo nie szkolicie. Napiszcie po prostu, ile macie pojazdów.",
    whatsapp: "Napiszcie do nas na WhatsAppie",
    emailLabel: "albo mailem:",
  },
  footer: {
    imprint: "Impressum",
    privacy: "Ochrona danych",
    terms: "Warunki korzystania",
    rights: "© 2026 KEPwise",
  },
};

// Скриншоты секций решений: имена файлов в public/screenshots/<локаль>/
// (по индексу соответствуют solutions.items).
// Экраны для четырёх главных карточек решений — по порядку items.
// Остальное показываем компактной сеткой без снимков (solutions.more).
/** Кадры галереи под сеткой «и это в комплекте» — по порядку подписей `solutions.gallery`. */
export const MORE_GALLERY_SHOTS = [
  "inventory-item.png",
  "worktime.png",
  "briefing.png",
  "workshop-purchases.png",
  "employees.png",
  "fuel-audit.png",
] as const;

export const SOLUTION_SHOTS = [
  "vehicle-card.png",
  "workshop-stock.png",
  "cards.png",
  "insurance.png",
] as const;

// Контакт «для особых случаев» (кнопка-пустышка ведёт сюда, пока нет оплаты).
export const LANDING_CONTACT_EMAIL = "info@kepwise.de";

// Номер WhatsApp для кнопок «Demo anfragen»: только цифры, международный
// формат без «+» (wa.me). Пустая строка — кнопки ведут на e-mail.
export const LANDING_WHATSAPP = "491785443300";

// Единый контакт (WhatsApp, пока номер задан, иначе e-mail). Один источник
// истины для лендинга И баннера биллинга, чтобы ссылка «связаться»
// везде вела в одно место.
export const CONTACT_HREF = LANDING_WHATSAPP
  ? `https://wa.me/${LANDING_WHATSAPP}`
  : `mailto:${LANDING_CONTACT_EMAIL}`;

/**
 * Тот же контакт, но с заготовленным текстом. Пустое поле ввода — барьер для
 * человека, который «не любит писать»; заодно первый вопрос («сколько у вас
 * машин») задаём мы, а не он.
 */
export function contactHref(prefill?: string): string {
  if (!LANDING_WHATSAPP) return `mailto:${LANDING_CONTACT_EMAIL}`;
  return prefill
    ? `https://wa.me/${LANDING_WHATSAPP}?text=${encodeURIComponent(prefill)}`
    : `https://wa.me/${LANDING_WHATSAPP}`;
}

const COPY: Record<Locale, LandingCopy> = { de, ru, ro, en, tr, pl };

export function landingFor(locale: Locale): LandingCopy {
  return COPY[locale] ?? de;
}
