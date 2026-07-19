// Тексты лендинга на всех 6 языках приложения. Отдельный модуль, НЕ
// messages.ts: там жёсткий паритет ключей для UI приложения, здесь — свой
// словарь страницы. Локаль выбирается как на /login: cookie kepwise-locale
// или Accept-Language (resolveRequestLocale). de — источник; ro/tr/pl отдать
// носителям на вычитку перед коммерческим запуском.
import type { Locale } from "@/lib/i18n/messages";

export interface LandingCopy {
  meta: { title: string; description: string };
  header: { login: string; cta: string };
  hero: {
    eyebrow: string;
    title1: string;
    title2: string;
    title2Accent: string;
    subtitle: string;
    cta: string;
    trust: string;
  };
  pains: {
    title: string;
    items: { quote: string; note: string; badge?: string }[];
  };
  solutions: {
    title: string;
    subtitle: string;
    items: { title: string; bullets: string[]; badge?: string }[];
  };
  damage: {
    badge: string;
    title: string;
    text: string;
    bullets: string[];
    signers: [string, string, string];
    expand: string;
    collapse: string;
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
  footer: { imprint: string; privacy: string; terms: string; rights: string };
}

const de: LandingCopy = {
  meta: {
    title: "KEPwise — Fuhrpark, Fahrer und Touren in einer App",
    description:
      "Die einfache App für Subunternehmer in der Paketlogistik: TÜV-Erinnerungen, Urlaub, Onboarding, Touren und PQ KEP — mobil und in 6 Sprachen.",
  },
  header: { login: "Login", cta: "Jetzt starten" },
  hero: {
    eyebrow: "Für Subunternehmer in der Paketlogistik",
    title1: "Schluss mit dem Chaos.",
    title2: "Fuhrpark, Fahrer und Touren — ",
    title2Accent: "alles in einer App.",
    subtitle:
      "KEPwise ist die einfache App für Ihren Betrieb — vom ersten Fahrzeug bis zur wachsenden Flotte: TÜV-Termine, Urlaub, Onboarding, Touren und PQ KEP. Mobil und in der Sprache Ihrer Fahrer.",
    cta: "Jetzt kostenlos starten",
    trust: "Von Praktikern aus der Paketlogistik entwickelt — im echten Betrieb erprobt.",
  },
  pains: {
    title: "Kommt Ihnen das bekannt vor?",
    items: [
      {
        quote: "Wer fährt morgen Tour 27?",
        note: "Der ganze Plan lebt in Ihrem Kopf — und das Telefon steht nicht still.",
      },
      {
        quote: "Welcher Wagen ist gerade frei?",
        note: "Zettel, Excel, Gedächtnis: keiner weiß sicher, was frei ist, was in der Werkstatt steht und wann der nächste Service fällig ist.",
      },
      {
        quote: "Der TÜV war letzte Woche fällig.",
        note: "Der Brief lag im Papierstapel. Jetzt: Bußgeld, ein Standtag und Ärger mit dem Depot.",
      },
      {
        quote: "Der Neue fängt Montag an.",
        note: "Vertrag, Ausweis, Scanner, Tour — drei Tage Telefonate, und am Ende fehlt trotzdem etwas.",
      },
      {
        quote: "PQ KEP-Nachweis fällig.",
        note: "Ein ganzer Abend im Aktenordner: Fahrzeuge, Fahrer, Nachweise — und die Frist rückt näher.",
        badge: "Gesetzliche Pflicht",
      },
    ],
  },
  solutions: {
    title: "Eine App statt Zettel, Excel und Telefonketten",
    subtitle:
      "KEPwise merkt sich alles für Sie — Termine, Fristen, Zuordnungen. Sie haben den Kopf frei fürs Geschäft.",
    items: [
      {
        title: "Fuhrpark im Griff",
        bullets: [
          "Ampel-Status für jedes Fahrzeug",
          "TÜV & Service: die App erinnert rechtzeitig",
          "Schäden dokumentiert — mit Schema und Foto",
        ],
      },
      {
        title: "Urlaub & Schichten auf einen Blick",
        bullets: [
          "Wer ist diese Woche da? Ein Blick genügt",
          "Urlaub planen ohne Telefonketten",
          "Krankmeldungen sofort sichtbar",
        ],
      },
      {
        title: "Onboarding in Stunden statt Tagen",
        bullets: [
          "Checkliste von Vertrag bis Tour — nichts fehlt",
          "Dokumente mit Ablauf-Erinnerung",
          "Jeder sieht, was noch offen ist",
        ],
      },
      {
        title: "Touren klar zugeordnet",
        bullets: [
          "Fahrer ↔ Fahrzeug ↔ Tour — immer aktuell",
          "Vertretung in zwei Klicks",
          "Klarheit für Depot und Büro",
        ],
      },
      {
        title: "PQ KEP ohne Suchen",
        bullets: [
          "Fahrzeuge, Fahrer und Nachweise sind schon im System",
          "Daten für die Qualifizierung auf Knopfdruck",
          "Bereit für pq-kep.de",
        ],
        badge: "Gesetzliche Anforderung",
      },
    ],
  },
  damage: {
    badge: "Beweissicher",
    title: "Schäden? Dokumentiert, unterschrieben, unbestreitbar.",
    text: "Bei jeder Übergabe entsteht ein vollständiger Schadensbericht — Schluss mit „das war ich nicht“.",
    bullets: [
      "Schäden direkt am Fahrzeug-Schema markiert — 5 Ansichten, mit Foto",
      "Drei Unterschriften: Fahrer, Prüfer, Zeuge — digital, mit Zeitstempel",
      "Kommentare automatisch übersetzt — jeder liest den Bericht in seiner Sprache",
      "Verursacher und Reparaturkosten festgehalten — klare Verantwortung",
      "Kein Papierarchiv: Berichte 10 Jahre digital gesichert — griffbereit bei jeder Prüfung",
    ],
    signers: ["Fahrer", "Prüfer", "Zeuge"],
    expand: "Vollständigen Bericht ansehen",
    collapse: "Bericht einklappen",
  },
  security: {
    badge: "DSGVO",
    title: "Ihre Daten. Ihre Regeln.",
    text: "Sie behalten die volle Kontrolle: Wer was sieht, entscheiden Sie — nicht die Software.",
    bullets: [
      "Rechte pro Modul und Mitarbeiter: Jeder sieht nur, was er braucht",
      "Zugang mit einem Klick entziehen — etwa wenn jemand das Team verlässt",
      "Lückenlose Historie: Jede Änderung bleibt nachvollziehbar",
      "Zwei-Faktor-Anmeldung schützt sensible Bereiche",
      "DSGVO-konform, gehostet in Frankfurt — Ihre Daten bleiben in Deutschland",
    ],
    example: {
      title: "Jeder Bereich — ein Verantwortlicher. Jeder sieht nur seins:",
      rows: [
        { icon: "truck", area: "Fuhrpark", person: "Mitarbeiter 1" },
        { icon: "fuel", area: "Kraftstoff", person: "Mitarbeiter 2" },
        { icon: "calendar", area: "Urlaub & Schichten", person: "Mitarbeiter 3" },
        { icon: "users", area: "Personal", person: "Mitarbeiter 4" },
        { icon: "inspection", area: "Rundgang", person: "Mitarbeiter 5" },
        { icon: "package", area: "Reklamationen", person: "Mitarbeiter 6" },
        { icon: "list", area: "PQ KEP", person: "Mitarbeiter 7" },
      ],
      note: "Erinnerungen landen automatisch beim Richtigen — nicht bei allen.",
    },
  },
  ai: {
    badge: "KI-Assistent",
    title: "Ein Assistent, der Ihren Betrieb kennt.",
    text: "Fragen Sie einfach — per Text oder Sprache. Der Assistent kennt Ihre Daten und antwortet in Ihrer Sprache.",
    bullets: [
      "Per Sprache oder Text fragen: „Wer hat morgen frei?“",
      "Analysiert Ihre Daten: Verbrauch, Kosten, Trends",
      "Schäden per Foto erkennen — die KI schlägt den Eintrag vor",
      "Reklamationen vom Foto erfassen — ohne Abtippen",
      "Liest Berichte und füllt sie selbst aus: Datei anhängen (Tanken, Personal) — der Assistent trägt alles ein",
    ],
  },
  languages: {
    title: "In der Sprache Ihrer Fahrer",
    text: "Jeder nutzt die App in seiner Sprache: Sie schreiben auf Deutsch — Ihr Team liest auf Rumänisch, Türkisch oder Polnisch.",
  },
  trust: {
    title: "Aus der Praxis — nicht aus dem Labor",
    text: "Entwickelt von Praktikern aus der KEP-Branche und im echten Betrieb erprobt. KEPwise arbeitet für Sie — rund um die Uhr, 7 Tage die Woche.",
    metrics: [
      { value: "24/7", label: "für Sie im Einsatz" },
      { value: "0", label: "verpasste TÜV-Termine" },
      { value: "6", label: "Sprachen im Team" },
    ],
    support: [
      "Support direkt in der App — schnell und in Ihrer Sprache",
      "Ideen direkt aus der App einreichen: Was vielen hilft, bauen wir",
      "Auf jedem Gerät: Handy, Tablet, PC — ohne Installation",
    ],
  },
  pricing: {
    title: "Ein Preis, der mit Ihrem Fuhrpark wächst",
    subtitle: "Alle Module inklusive. Monatlich kündbar. Keine Einrichtungsgebühr.",
    sliderLabel: "Wie viele Fahrzeuge haben Sie?",
    inputLabel: "oder Zahl eintippen",
    vehicles: "Fahrzeuge",
    perMonth: "€ / Monat",
    vatNote: "zzgl. MwSt.",
    introNote: "Einführungspreis — unverbindlich, bis die Tarife final sind.",
    allIn: "Alle Module · alle Sprachen · unbegrenzte Nutzer",
    cta: "Jetzt kostenlos starten",
    ctaHint:
      "Der Online-Start ist bald verfügbar. Schreiben Sie uns kurz — wir schalten Sie noch heute frei:",
    bigFleet: "Mehr als 100 Fahrzeuge? Wir machen Ihnen ein individuelles Angebot.",
    contactCta: "E-Mail schreiben",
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
      "Простое приложение для субподрядчиков посылочной логистики: напоминания TÜV, отпуска, онбординг, туры и PQ KEP — с телефона, на 6 языках.",
  },
  header: { login: "Войти", cta: "Начать" },
  hero: {
    eyebrow: "Для субподрядчиков в доставке посылок",
    title1: "Хватит хаоса.",
    title2: "Автопарк, водители и туры — ",
    title2Accent: "всё в одном приложении.",
    subtitle:
      "KEPwise — простое приложение для вашей фирмы, от первого автомобиля до растущего парка: сроки TÜV, отпуска, онбординг, туры и PQ KEP. С телефона и на языке ваших водителей.",
    cta: "Начать бесплатно",
    trust: "Создано практиками посылочной логистики — проверено в реальной работе.",
  },
  pains: {
    title: "Знакомо?",
    items: [
      {
        quote: "Кто завтра на туре 27?",
        note: "Весь план живёт у вас в голове — а телефон не умолкает.",
      },
      {
        quote: "Какая машина сейчас свободна?",
        note: "Бумажки, Excel, память: никто точно не знает, что свободно, что в мастерской и когда ближайшее ТО.",
      },
      {
        quote: "TÜV был на прошлой неделе.",
        note: "Письмо утонуло в стопке бумаг. Итог: штраф, день простоя и разборки с депо.",
      },
      {
        quote: "Новенький выходит в понедельник.",
        note: "Договор, Ausweis, сканер, тур — три дня звонков, и всё равно что-то забыто.",
      },
      {
        quote: "Пора подтверждать PQ KEP.",
        note: "Целый вечер в папках: машины, водители, документы — а срок всё ближе.",
        badge: "Требование закона",
      },
    ],
  },
  solutions: {
    title: "Одно приложение вместо бумажек, Excel и телефонных цепочек",
    subtitle:
      "KEPwise помнит всё за вас — сроки, документы, назначения. Голова свободна для дела.",
    items: [
      {
        title: "Автопарк под контролем",
        bullets: [
          "Статус-светофор по каждой машине",
          "TÜV и сервис: приложение напомнит вовремя",
          "Повреждения задокументированы — схема и фото",
        ],
      },
      {
        title: "Отпуска и смены с одного взгляда",
        bullets: [
          "Кто на этой неделе работает? Один взгляд",
          "Отпуска без телефонных цепочек",
          "Больничные видны сразу",
        ],
      },
      {
        title: "Онбординг за часы, а не дни",
        bullets: [
          "Чек-лист от договора до тура — ничего не забыто",
          "Документы с напоминанием о сроке",
          "Каждый видит, что ещё не сделано",
        ],
      },
      {
        title: "Туры распределены чётко",
        bullets: [
          "Водитель ↔ машина ↔ тур — всегда актуально",
          "Замена в два клика",
          "Ясность для депо и офиса",
        ],
      },
      {
        title: "PQ KEP без поисков",
        bullets: [
          "Машины, водители и документы уже в системе",
          "Данные для квалификации — одной кнопкой",
          "Готово для pq-kep.de",
        ],
        badge: "Требование закона",
      },
    ],
  },
  damage: {
    badge: "Доказательно",
    title: "Повреждения? Задокументировано, подписано, неоспоримо.",
    text: "При каждой передаче машины создаётся полный отчёт о повреждениях — конец разговорам «это не я».",
    bullets: [
      "Повреждения отмечаются прямо на схеме кузова — 5 видов, с фото",
      "Три подписи: водитель, проверяющий, свидетель — цифровые, с меткой времени",
      "Комментарии переводятся автоматически — каждый читает отчёт на своём языке",
      "Виновник и стоимость ремонта зафиксированы — ответственность ясна",
      "Без бумажного архива: отчёты 10 лет хранятся в цифре — под рукой при любой проверке",
    ],
    signers: ["Водитель", "Проверяющий", "Свидетель"],
    expand: "Показать отчёт полностью",
    collapse: "Свернуть отчёт",
  },
  security: {
    badge: "DSGVO",
    title: "Ваши данные. Ваши правила.",
    text: "Полный контроль остаётся у вас: кто что видит — решаете вы, а не программа.",
    bullets: [
      "Права по модулям и сотрудникам: каждый видит только своё",
      "Доступ отзывается в один клик — например, когда человек уходит",
      "Полная история: каждое изменение можно отследить",
      "Двухфакторный вход защищает чувствительные разделы",
      "Соответствие DSGVO, хостинг во Франкфурте — данные остаются в Германии",
    ],
    example: {
      title: "У каждого направления — свой ответственный. Каждый видит только своё:",
      rows: [
        { icon: "truck", area: "Автопарк", person: "Сотрудник 1" },
        { icon: "fuel", area: "Топливо", person: "Сотрудник 2" },
        { icon: "calendar", area: "Отпуска и смены", person: "Сотрудник 3" },
        { icon: "users", area: "Персонал", person: "Сотрудник 4" },
        { icon: "inspection", area: "Обходы", person: "Сотрудник 5" },
        { icon: "package", area: "Рекламации", person: "Сотрудник 6" },
        { icon: "list", area: "PQ KEP", person: "Сотрудник 7" },
      ],
      note: "Напоминания приходят сразу нужному человеку — а не всем подряд.",
    },
  },
  ai: {
    badge: "ИИ-ассистент",
    title: "Ассистент, который знает вашу фирму.",
    text: "Просто спросите — текстом или голосом. Ассистент знает ваши данные и отвечает на вашем языке.",
    bullets: [
      "Вопрос голосом или текстом: «Кто завтра выходной?»",
      "Анализирует ваши данные: расход, затраты, тренды",
      "Распознаёт повреждения по фото — ИИ сам предложит запись",
      "Рекламация из фото — без перепечатывания",
      "Читает отчёты и сам их заполняет: прикрепите файл (топливо, сотрудники) — ассистент внесёт всё сам",
    ],
  },
  languages: {
    title: "На языке ваших водителей",
    text: "Каждый пользуется приложением на своём языке: вы пишете по-немецки — команда читает по-румынски, по-турецки или по-польски.",
  },
  trust: {
    title: "Из практики — не из лаборатории",
    text: "Создано практиками KEP-отрасли и обкатано в реальной работе. KEPwise работает на вас — круглосуточно, 7 дней в неделю.",
    metrics: [
      { value: "24/7", label: "работает на вас" },
      { value: "0", label: "пропущенных сроков TÜV" },
      { value: "6", label: "языков в команде" },
    ],
    support: [
      "Поддержка прямо в приложении — быстро и на вашем языке",
      "Идеи — тоже из приложения: что нужно многим, мы реализуем",
      "С любого устройства: телефон, планшет, компьютер — без установки",
    ],
  },
  pricing: {
    title: "Цена растёт вместе с вашим парком",
    subtitle: "Все модули включены. Отмена в любой месяц. Без платы за подключение.",
    sliderLabel: "Сколько у вас машин?",
    inputLabel: "или впишите число",
    vehicles: "машин",
    perMonth: "€ / месяц",
    vatNote: "плюс НДС",
    introNote: "Стартовая цена — не окончательная, тарифы уточняются.",
    allIn: "Все модули · все языки · без ограничения пользователей",
    cta: "Начать бесплатно",
    ctaHint:
      "Онлайн-старт скоро откроется. Напишите нам — подключим вас уже сегодня:",
    bigFleet: "Больше 100 машин? Сделаем индивидуальное предложение.",
    contactCta: "Написать на почту",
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
      "Aplicația simplă pentru subcontractori în livrarea de colete: TÜV, concedii, onboarding, tururi și PQ KEP — mobil, în 6 limbi.",
  },
  header: { login: "Autentificare", cta: "Începe acum" },
  hero: {
    eyebrow: "Pentru subcontractori în livrarea de colete",
    title1: "Gata cu haosul.",
    title2: "Flota, șoferii și tururile — ",
    title2Accent: "totul într-o aplicație.",
    subtitle:
      "KEPwise este aplicația simplă pentru firma dvs. — de la primul vehicul până la o flotă în creștere: termene TÜV, concedii, onboarding, tururi și PQ KEP. Mobil și în limba șoferilor dvs.",
    cta: "Începe gratuit",
    trust: "Dezvoltat de practicieni din logistica de colete — verificat în activitate reală.",
  },
  pains: {
    title: "Vă sună cunoscut?",
    items: [
      {
        quote: "Cine merge mâine pe turul 27?",
        note: "Tot planul trăiește în capul dvs. — iar telefonul nu tace.",
      },
      {
        quote: "Care mașină e liberă acum?",
        note: "Hârtii, Excel, memorie: nimeni nu știe sigur ce e liber, ce e în service și când vine următoarea revizie.",
      },
      {
        quote: "TÜV-ul a expirat săptămâna trecută.",
        note: "Scrisoarea s-a pierdut în teanc. Rezultatul: amendă, o zi de staționare și discuții cu depoul.",
      },
      {
        quote: "Noul șofer începe luni.",
        note: "Contract, legitimație, scaner, tur — trei zile de telefoane, și tot lipsește ceva la final.",
      },
      {
        quote: "Trebuie dovada PQ KEP.",
        note: "O seară întreagă prin dosare: vehicule, șoferi, documente — iar termenul se apropie.",
        badge: "Obligație legală",
      },
    ],
  },
  solutions: {
    title: "O aplicație în loc de hârtii, Excel și lanțuri de telefoane",
    subtitle:
      "KEPwise ține minte totul pentru dvs. — termene, documente, atribuiri. Aveți capul liber pentru afacere.",
    items: [
      {
        title: "Flota sub control",
        bullets: [
          "Status semafor pentru fiecare vehicul",
          "TÜV & service: aplicația vă amintește la timp",
          "Daune documentate — schemă și foto",
        ],
      },
      {
        title: "Concedii și schimburi dintr-o privire",
        bullets: [
          "Cine lucrează săptămâna asta? O privire ajunge",
          "Concedii fără lanțuri de telefoane",
          "Concediile medicale vizibile imediat",
        ],
      },
      {
        title: "Onboarding în ore, nu în zile",
        bullets: [
          "Checklist de la contract la tur — nimic nu lipsește",
          "Documente cu memento de expirare",
          "Toți văd ce mai e de făcut",
        ],
      },
      {
        title: "Tururi clar atribuite",
        bullets: [
          "Șofer ↔ vehicul ↔ tur — mereu actual",
          "Înlocuire în două clicuri",
          "Claritate pentru depou și birou",
        ],
      },
      {
        title: "PQ KEP fără căutări",
        bullets: [
          "Vehiculele, șoferii și dovezile sunt deja în sistem",
          "Datele pentru calificare — la un clic",
          "Pregătit pentru pq-kep.de",
        ],
        badge: "Cerință legală",
      },
    ],
  },
  damage: {
    badge: "Cu valoare de probă",
    title: "Daune? Documentate, semnate, de necontestat.",
    text: "La fiecare predare se creează un raport complet de daune — gata cu „nu am fost eu“.",
    bullets: [
      "Daunele se marchează direct pe schema vehiculului — 5 vederi, cu foto",
      "Trei semnături: șofer, inspector, martor — digital, cu marcaj de timp",
      "Comentariile se traduc automat — fiecare citește raportul în limba lui",
      "Vinovatul și costul reparației sunt consemnate — responsabilitate clară",
      "Fără arhivă de hârtii: rapoartele păstrate digital 10 ani — la îndemână la orice control",
    ],
    signers: ["Șofer", "Inspector", "Martor"],
    expand: "Vezi raportul complet",
    collapse: "Restrânge raportul",
  },
  security: {
    badge: "GDPR",
    title: "Datele dvs. Regulile dvs.",
    text: "Controlul total rămâne la dvs.: cine ce vede — decideți dvs., nu softul.",
    bullets: [
      "Drepturi pe module și angajați: fiecare vede doar ce îi trebuie",
      "Accesul se revocă cu un clic — de exemplu când cineva pleacă",
      "Istoric complet: fiecare modificare poate fi urmărită",
      "Autentificarea în doi pași protejează zonele sensibile",
      "Conform GDPR, găzduit la Frankfurt — datele rămân în Germania",
    ],
    example: {
      title: "Fiecare domeniu — un responsabil. Fiecare vede doar ce-i al lui:",
      rows: [
        { icon: "truck", area: "Flotă", person: "Angajat 1" },
        { icon: "fuel", area: "Combustibil", person: "Angajat 2" },
        { icon: "calendar", area: "Concedii & schimburi", person: "Angajat 3" },
        { icon: "users", area: "Personal", person: "Angajat 4" },
        { icon: "inspection", area: "Inspecții", person: "Angajat 5" },
        { icon: "package", area: "Reclamații", person: "Angajat 6" },
        { icon: "list", area: "PQ KEP", person: "Angajat 7" },
      ],
      note: "Memento-urile ajung direct la persoana potrivită — nu la toți.",
    },
  },
  ai: {
    badge: "Asistent AI",
    title: "Un asistent care vă cunoaște firma.",
    text: "Întrebați simplu — prin text sau voce. Asistentul vă cunoaște datele și răspunde în limba dvs.",
    bullets: [
      "Întrebați prin voce sau text: „Cine e liber mâine?“",
      "Analizează datele dvs.: consum, costuri, tendințe",
      "Recunoaște daunele din foto — AI propune înregistrarea",
      "Reclamație din fotografie — fără retastare",
      "Citește rapoarte și le completează singur: atașați fișierul (alimentări, personal) — asistentul introduce tot",
    ],
  },
  languages: {
    title: "În limba șoferilor dvs.",
    text: "Fiecare folosește aplicația în limba lui: dvs. scrieți în germană — echipa citește în română, turcă sau poloneză.",
  },
  trust: {
    title: "Din practică — nu din laborator",
    text: "Dezvoltat de practicieni din branșa KEP și verificat în activitate reală. KEPwise lucrează pentru dvs. — non-stop, 7 zile pe săptămână.",
    metrics: [
      { value: "24/7", label: "lucrează pentru dvs." },
      { value: "0", label: "termene TÜV ratate" },
      { value: "6", label: "limbi în echipă" },
    ],
    support: [
      "Suport direct în aplicație — rapid și în limba dvs.",
      "Trimiteți idei direct din aplicație: ce ajută pe mulți, construim",
      "Pe orice dispozitiv: telefon, tabletă, PC — fără instalare",
    ],
  },
  pricing: {
    title: "Un preț care crește cu flota dvs.",
    subtitle: "Toate modulele incluse. Reziliere lunară. Fără taxă de instalare.",
    sliderLabel: "Câte vehicule aveți?",
    inputLabel: "sau introduceți numărul",
    vehicles: "vehicule",
    perMonth: "€ / lună",
    vatNote: "plus TVA",
    introNote: "Preț de lansare — orientativ, până la tarifele finale.",
    allIn: "Toate modulele · toate limbile · utilizatori nelimitați",
    cta: "Începe gratuit",
    ctaHint: "Startul online vine în curând. Scrieți-ne — vă activăm chiar azi:",
    bigFleet: "Peste 100 de vehicule? Vă facem o ofertă individuală.",
    contactCta: "Scrieți-ne un e-mail",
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
      "The simple app for parcel-delivery subcontractors: TÜV reminders, leave, onboarding, tours and PQ KEP — mobile, in 6 languages.",
  },
  header: { login: "Login", cta: "Get started" },
  hero: {
    eyebrow: "For parcel-delivery subcontractors",
    title1: "End the chaos.",
    title2: "Fleet, drivers and tours — ",
    title2Accent: "all in one app.",
    subtitle:
      "KEPwise is the simple app for your business — from your first vehicle to a growing fleet: TÜV deadlines, leave, onboarding, tours and PQ KEP. Mobile and in your drivers' language.",
    cta: "Start for free",
    trust: "Built by parcel-logistics practitioners — proven in real operations.",
  },
  pains: {
    title: "Sound familiar?",
    items: [
      {
        quote: "Who drives tour 27 tomorrow?",
        note: "The whole plan lives in your head — and the phone won't stop ringing.",
      },
      {
        quote: "Which van is actually free right now?",
        note: "Paper, Excel, memory: nobody knows for sure what's free, what's in the workshop and when the next service is due.",
      },
      {
        quote: "The TÜV was due last week.",
        note: "The letter drowned in the paper pile. The result: a fine, a day off the road and trouble with the depot.",
      },
      {
        quote: "The new driver starts Monday.",
        note: "Contract, ID, scanner, tour — three days of calls, and something is still missing.",
      },
      {
        quote: "PQ KEP proof is due.",
        note: "A whole evening in the binders: vehicles, drivers, documents — and the deadline keeps closing in.",
        badge: "Legal requirement",
      },
    ],
  },
  solutions: {
    title: "One app instead of paper, Excel and phone chains",
    subtitle:
      "KEPwise remembers everything for you — deadlines, documents, assignments. Your head stays free for business.",
    items: [
      {
        title: "Fleet under control",
        bullets: [
          "Traffic-light status for every vehicle",
          "TÜV & service: the app reminds you in time",
          "Damage documented — sketch and photo",
        ],
      },
      {
        title: "Leave & shifts at a glance",
        bullets: [
          "Who's in this week? One look is enough",
          "Plan leave without phone chains",
          "Sick notes visible immediately",
        ],
      },
      {
        title: "Onboarding in hours, not days",
        bullets: [
          "Checklist from contract to tour — nothing missing",
          "Documents with expiry reminders",
          "Everyone sees what's still open",
        ],
      },
      {
        title: "Tours clearly assigned",
        bullets: [
          "Driver ↔ vehicle ↔ tour — always current",
          "Cover a shift in two taps",
          "Clarity for depot and office",
        ],
      },
      {
        title: "PQ KEP without the scramble",
        bullets: [
          "Vehicles, drivers and proofs are already in the system",
          "Qualification data at the push of a button",
          "Ready for pq-kep.de",
        ],
        badge: "Legal requirement",
      },
    ],
  },
  damage: {
    badge: "Evidence-proof",
    title: "Damage? Documented, signed, indisputable.",
    text: "Every handover produces a complete damage report — no more \"it wasn't me\".",
    bullets: [
      "Damage marked right on the vehicle sketch — 5 views, with photos",
      "Three signatures: driver, inspector, witness — digital, time-stamped",
      "Comments translated automatically — everyone reads the report in their language",
      "Person responsible and repair costs on record — clear accountability",
      "No paper archive: reports stored digitally for 10 years — at hand for any audit",
    ],
    signers: ["Driver", "Inspector", "Witness"],
    expand: "View the full report",
    collapse: "Collapse report",
  },
  security: {
    badge: "GDPR",
    title: "Your data. Your rules.",
    text: "You stay in full control: who sees what is your decision — not the software's.",
    bullets: [
      "Permissions per module and employee: everyone sees only what they need",
      "Revoke access in one click — for example when someone leaves",
      "Complete history: every change stays traceable",
      "Two-factor sign-in protects sensitive areas",
      "GDPR-compliant, hosted in Frankfurt — your data stays in Germany",
    ],
    example: {
      title: "Every area has one owner. Everyone sees only their own:",
      rows: [
        { icon: "truck", area: "Fleet", person: "Employee 1" },
        { icon: "fuel", area: "Fuel", person: "Employee 2" },
        { icon: "calendar", area: "Leave & shifts", person: "Employee 3" },
        { icon: "users", area: "Staff", person: "Employee 4" },
        { icon: "inspection", area: "Walkarounds", person: "Employee 5" },
        { icon: "package", area: "Claims", person: "Employee 6" },
        { icon: "list", area: "PQ KEP", person: "Employee 7" },
      ],
      note: "Reminders go straight to the right person — not to everyone.",
    },
  },
  ai: {
    badge: "AI assistant",
    title: "An assistant that knows your business.",
    text: "Just ask — by text or voice. The assistant knows your data and answers in your language.",
    bullets: [
      "Ask by voice or text: \"Who is off tomorrow?\"",
      "Analyses your data: consumption, costs, trends",
      "Recognises damage from a photo — the AI drafts the entry",
      "Claims captured from a photo — no retyping",
      "Reads reports and fills them in itself: attach a file (fuel, staff) — the assistant enters everything",
    ],
  },
  languages: {
    title: "In your drivers' language",
    text: "Everyone uses the app in their own language: you write in German — your team reads in Romanian, Turkish or Polish.",
  },
  trust: {
    title: "Built in practice — not in a lab",
    text: "Developed by KEP-industry practitioners and proven in real operations. KEPwise works for you — around the clock, 7 days a week.",
    metrics: [
      { value: "24/7", label: "working for you" },
      { value: "0", label: "missed TÜV deadlines" },
      { value: "6", label: "languages on the team" },
    ],
    support: [
      "Support right inside the app — fast and in your language",
      "Suggest ideas from the app: what helps many, we build",
      "On any device: phone, tablet, PC — no installation needed",
    ],
  },
  pricing: {
    title: "A price that grows with your fleet",
    subtitle: "All modules included. Cancel monthly. No setup fee.",
    sliderLabel: "How many vehicles do you have?",
    inputLabel: "or type a number",
    vehicles: "vehicles",
    perMonth: "€ / month",
    vatNote: "plus VAT",
    introNote: "Introductory price — non-binding until final pricing.",
    allIn: "All modules · all languages · unlimited users",
    cta: "Start for free",
    ctaHint: "Online signup is coming soon. Drop us a line — we'll set you up today:",
    bigFleet: "More than 100 vehicles? We'll make you an individual offer.",
    contactCta: "Send an email",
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
      "Kargo dağıtım taşeronları için basit uygulama: TÜV hatırlatmaları, izinler, işe alım, turlar ve PQ KEP — mobil, 6 dilde.",
  },
  header: { login: "Giriş", cta: "Hemen başla" },
  hero: {
    eyebrow: "Kargo dağıtım taşeronları için",
    title1: "Kaosa son.",
    title2: "Filo, sürücüler ve turlar — ",
    title2Accent: "hepsi tek uygulamada.",
    subtitle:
      "KEPwise, işletmeniz için basit uygulama — ilk araçtan büyüyen filoya kadar: TÜV tarihleri, izinler, işe alım, turlar ve PQ KEP. Mobil ve sürücülerinizin dilinde.",
    cta: "Ücretsiz başla",
    trust: "Kargo lojistiği uygulayıcıları tarafından geliştirildi — gerçek operasyonda kanıtlandı.",
  },
  pains: {
    title: "Tanıdık geldi mi?",
    items: [
      {
        quote: "Yarın 27. tura kim çıkıyor?",
        note: "Bütün plan kafanızda — telefon ise hiç susmuyor.",
      },
      {
        quote: "Şu an hangi araç boş?",
        note: "Kağıt, Excel, hafıza: neyin boş, neyin serviste olduğunu ve bakımın ne zaman geldiğini kimse tam bilmiyor.",
      },
      {
        quote: "TÜV geçen hafta doldu.",
        note: "Mektup kağıt yığınında kayboldu. Sonuç: ceza, bir gün bekleme ve depoyla tartışma.",
      },
      {
        quote: "Yeni sürücü pazartesi başlıyor.",
        note: "Sözleşme, kimlik, tarayıcı, tur — üç gün telefon, sonunda yine bir şey eksik.",
      },
      {
        quote: "PQ KEP belgesi zamanı.",
        note: "Klasörlerde koca bir akşam: araçlar, sürücüler, belgeler — süre ise daralıyor.",
        badge: "Yasal zorunluluk",
      },
    ],
  },
  solutions: {
    title: "Kağıt, Excel ve telefon zincirleri yerine tek uygulama",
    subtitle:
      "KEPwise her şeyi sizin için hatırlar — tarihler, belgeler, atamalar. Kafanız işinize kalır.",
    items: [
      {
        title: "Filo kontrol altında",
        bullets: [
          "Her araç için trafik ışığı durumu",
          "TÜV ve servis: uygulama zamanında hatırlatır",
          "Hasarlar belgeli — şema ve fotoğraf",
        ],
      },
      {
        title: "İzinler ve vardiyalar tek bakışta",
        bullets: [
          "Bu hafta kim çalışıyor? Tek bakış yeter",
          "Telefon zinciri olmadan izin planlayın",
          "Raporlar anında görünür",
        ],
      },
      {
        title: "İşe alım günler değil, saatler",
        bullets: [
          "Sözleşmeden tura kontrol listesi — hiçbir şey eksik kalmaz",
          "Süre hatırlatmalı belgeler",
          "Herkes neyin eksik olduğunu görür",
        ],
      },
      {
        title: "Turlar net şekilde atanmış",
        bullets: [
          "Sürücü ↔ araç ↔ tur — her zaman güncel",
          "İki tıkla yedek sürücü",
          "Depo ve ofis için netlik",
        ],
      },
      {
        title: "Aramadan PQ KEP",
        bullets: [
          "Araçlar, sürücüler ve belgeler zaten sistemde",
          "Yeterlilik verileri tek tuşla",
          "pq-kep.de için hazır",
        ],
        badge: "Yasal gereklilik",
      },
    ],
  },
  damage: {
    badge: "Kanıt niteliğinde",
    title: "Hasar mı? Belgelendi, imzalandı, tartışılmaz.",
    text: "Her teslimde eksiksiz bir hasar raporu oluşur — „ben yapmadım“ tartışmaları biter.",
    bullets: [
      "Hasarlar doğrudan araç şeması üzerinde işaretlenir — 5 görünüm, fotoğraflı",
      "Üç imza: sürücü, kontrolör, tanık — dijital, zaman damgalı",
      "Yorumlar otomatik çevrilir — herkes raporu kendi dilinde okur",
      "Sorumlu kişi ve onarım maliyeti kayıt altında — net sorumluluk",
      "Kağıt arşiv yok: raporlar 10 yıl dijital saklanır — her denetimde elinizin altında",
    ],
    signers: ["Sürücü", "Kontrolör", "Tanık"],
    expand: "Raporun tamamını gör",
    collapse: "Raporu daralt",
  },
  security: {
    badge: "KVKK/GDPR",
    title: "Verileriniz. Kurallarınız.",
    text: "Tam kontrol sizde: kimin neyi göreceğine yazılım değil, siz karar verirsiniz.",
    bullets: [
      "Modül ve çalışan bazında yetkiler: herkes yalnızca ihtiyacını görür",
      "Erişim tek tıkla geri alınır — örneğin biri ayrıldığında",
      "Eksiksiz geçmiş: her değişiklik izlenebilir",
      "İki adımlı giriş hassas bölümleri korur",
      "GDPR uyumlu, Frankfurt'ta barındırılır — verileriniz Almanya'da kalır",
    ],
    example: {
      title: "Her alanın bir sorumlusu var. Herkes yalnızca kendisininkini görür:",
      rows: [
        { icon: "truck", area: "Filo", person: "Çalışan 1" },
        { icon: "fuel", area: "Yakıt", person: "Çalışan 2" },
        { icon: "calendar", area: "İzinler & vardiyalar", person: "Çalışan 3" },
        { icon: "users", area: "Personel", person: "Çalışan 4" },
        { icon: "inspection", area: "Kontroller", person: "Çalışan 5" },
        { icon: "package", area: "Şikayetler", person: "Çalışan 6" },
        { icon: "list", area: "PQ KEP", person: "Çalışan 7" },
      ],
      note: "Hatırlatmalar doğrudan doğru kişiye gider — herkese değil.",
    },
  },
  ai: {
    badge: "Yapay zeka asistanı",
    title: "İşletmenizi tanıyan bir asistan.",
    text: "Sadece sorun — yazıyla veya sesle. Asistan verilerinizi bilir ve sizin dilinizde yanıtlar.",
    bullets: [
      "Sesle veya yazıyla sorun: „Yarın kim izinli?“",
      "Verilerinizi analiz eder: tüketim, maliyet, trendler",
      "Fotoğraftan hasarı tanır — kaydı yapay zeka önerir",
      "Şikayet fotoğraftan — yeniden yazmadan",
      "Raporları okur ve kendisi doldurur: dosyayı ekleyin (yakıt, personel) — asistan her şeyi girer",
    ],
  },
  languages: {
    title: "Sürücülerinizin dilinde",
    text: "Herkes uygulamayı kendi dilinde kullanır: siz Almanca yazarsınız — ekibiniz Rumence, Türkçe veya Lehçe okur.",
  },
  trust: {
    title: "Laboratuvardan değil — sahadan",
    text: "KEP sektörü uygulayıcıları tarafından geliştirildi, gerçek operasyonda kanıtlandı. KEPwise sizin için çalışır — günün her saati, haftanın 7 günü.",
    metrics: [
      { value: "7/24", label: "sizin için çalışıyor" },
      { value: "0", label: "kaçırılan TÜV tarihi" },
      { value: "6", label: "ekipteki dil" },
    ],
    support: [
      "Destek doğrudan uygulamada — hızlı ve sizin dilinizde",
      "Fikirlerinizi uygulamadan iletin: çok kişiye yarayanı geliştiririz",
      "Her cihazda: telefon, tablet, PC — kurulum gerekmez",
    ],
  },
  pricing: {
    title: "Filonuzla birlikte büyüyen fiyat",
    subtitle: "Tüm modüller dahil. Aylık iptal. Kurulum ücreti yok.",
    sliderLabel: "Kaç aracınız var?",
    inputLabel: "veya sayıyı yazın",
    vehicles: "araç",
    perMonth: "€ / ay",
    vatNote: "KDV hariç",
    introNote: "Lansman fiyatı — tarifeler netleşene kadar bağlayıcı değildir.",
    allIn: "Tüm modüller · tüm diller · sınırsız kullanıcı",
    cta: "Ücretsiz başla",
    ctaHint: "Online başlangıç yakında. Bize yazın — bugün aktif edelim:",
    bigFleet: "100'den fazla araç mı? Size özel teklif hazırlarız.",
    contactCta: "E-posta gönder",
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
      "Prosta aplikacja dla podwykonawców w doręczaniu paczek: przypomnienia TÜV, urlopy, onboarding, trasy i PQ KEP — mobilnie, w 6 językach.",
  },
  header: { login: "Logowanie", cta: "Zacznij teraz" },
  hero: {
    eyebrow: "Dla podwykonawców w doręczaniu paczek",
    title1: "Koniec z chaosem.",
    title2: "Flota, kierowcy i trasy — ",
    title2Accent: "wszystko w jednej aplikacji.",
    subtitle:
      "KEPwise to prosta aplikacja dla Twojej firmy — od pierwszego pojazdu po rosnącą flotę: terminy TÜV, urlopy, onboarding, trasy i PQ KEP. Mobilnie i w języku Twoich kierowców.",
    cta: "Zacznij za darmo",
    trust: "Stworzone przez praktyków logistyki paczek — sprawdzone w prawdziwej pracy.",
  },
  pains: {
    title: "Brzmi znajomo?",
    items: [
      {
        quote: "Kto jutro jedzie na trasie 27?",
        note: "Cały plan siedzi w Twojej głowie — a telefon nie przestaje dzwonić.",
      },
      {
        quote: "Który pojazd jest teraz wolny?",
        note: "Karteczki, Excel, pamięć: nikt nie wie na pewno, co jest wolne, co w warsztacie i kiedy najbliższy serwis.",
      },
      {
        quote: "TÜV minął w zeszłym tygodniu.",
        note: "List utonął w stercie papierów. Efekt: mandat, dzień postoju i spięcia z bazą.",
      },
      {
        quote: "Nowy kierowca zaczyna w poniedziałek.",
        note: "Umowa, legitymacja, skaner, trasa — trzy dni telefonów, a na końcu i tak czegoś brakuje.",
      },
      {
        quote: "Czas na potwierdzenie PQ KEP.",
        note: "Cały wieczór w segregatorach: pojazdy, kierowcy, dokumenty — a termin coraz bliżej.",
        badge: "Obowiązek prawny",
      },
    ],
  },
  solutions: {
    title: "Jedna aplikacja zamiast karteczek, Excela i łańcuszków telefonów",
    subtitle:
      "KEPwise pamięta wszystko za Ciebie — terminy, dokumenty, przydziały. Głowa wolna do prowadzenia biznesu.",
    items: [
      {
        title: "Flota pod kontrolą",
        bullets: [
          "Status świateł dla każdego pojazdu",
          "TÜV i serwis: aplikacja przypomni na czas",
          "Szkody udokumentowane — schemat i zdjęcie",
        ],
      },
      {
        title: "Urlopy i zmiany na pierwszy rzut oka",
        bullets: [
          "Kto pracuje w tym tygodniu? Jedno spojrzenie",
          "Urlopy bez łańcuszków telefonów",
          "Zwolnienia lekarskie widoczne od razu",
        ],
      },
      {
        title: "Onboarding w godziny, nie dni",
        bullets: [
          "Checklista od umowy po trasę — niczego nie brakuje",
          "Dokumenty z przypomnieniem o terminie",
          "Każdy widzi, co jeszcze zostało",
        ],
      },
      {
        title: "Trasy jasno przypisane",
        bullets: [
          "Kierowca ↔ pojazd ↔ trasa — zawsze aktualne",
          "Zastępstwo w dwa kliknięcia",
          "Jasność dla bazy i biura",
        ],
      },
      {
        title: "PQ KEP bez szukania",
        bullets: [
          "Pojazdy, kierowcy i dokumenty są już w systemie",
          "Dane do kwalifikacji jednym przyciskiem",
          "Gotowe dla pq-kep.de",
        ],
        badge: "Wymóg prawny",
      },
    ],
  },
  damage: {
    badge: "Wartość dowodowa",
    title: "Szkody? Udokumentowane, podpisane, bezsporne.",
    text: "Przy każdym przekazaniu powstaje pełny raport szkód — koniec z „to nie ja“.",
    bullets: [
      "Szkody zaznaczane wprost na schemacie pojazdu — 5 widoków, ze zdjęciem",
      "Trzy podpisy: kierowca, kontroler, świadek — cyfrowo, ze znacznikiem czasu",
      "Komentarze tłumaczone automatycznie — każdy czyta raport w swoim języku",
      "Sprawca i koszt naprawy zapisane — jasna odpowiedzialność",
      "Bez papierowego archiwum: raporty 10 lat w wersji cyfrowej — pod ręką przy każdej kontroli",
    ],
    signers: ["Kierowca", "Kontroler", "Świadek"],
    expand: "Zobacz pełny raport",
    collapse: "Zwiń raport",
  },
  security: {
    badge: "RODO",
    title: "Twoje dane. Twoje zasady.",
    text: "Pełna kontrola zostaje u Ciebie: kto co widzi — decydujesz Ty, nie oprogramowanie.",
    bullets: [
      "Uprawnienia per moduł i pracownik: każdy widzi tylko to, czego potrzebuje",
      "Dostęp odbierzesz jednym kliknięciem — np. gdy ktoś odchodzi",
      "Pełna historia: każdą zmianę można prześledzić",
      "Logowanie dwuskładnikowe chroni wrażliwe sekcje",
      "Zgodne z RODO, hosting we Frankfurcie — dane zostają w Niemczech",
    ],
    example: {
      title: "Każdy obszar — jeden odpowiedzialny. Każdy widzi tylko swoje:",
      rows: [
        { icon: "truck", area: "Flota", person: "Pracownik 1" },
        { icon: "fuel", area: "Paliwo", person: "Pracownik 2" },
        { icon: "calendar", area: "Urlopy i zmiany", person: "Pracownik 3" },
        { icon: "users", area: "Kadry", person: "Pracownik 4" },
        { icon: "inspection", area: "Obchody", person: "Pracownik 5" },
        { icon: "package", area: "Reklamacje", person: "Pracownik 6" },
        { icon: "list", area: "PQ KEP", person: "Pracownik 7" },
      ],
      note: "Przypomnienia trafiają prosto do właściwej osoby — nie do wszystkich.",
    },
  },
  ai: {
    badge: "Asystent AI",
    title: "Asystent, który zna Twoją firmę.",
    text: "Po prostu zapytaj — tekstem lub głosem. Asystent zna Twoje dane i odpowiada w Twoim języku.",
    bullets: [
      "Pytaj głosem lub tekstem: „Kto jutro ma wolne?”",
      "Analizuje Twoje dane: spalanie, koszty, trendy",
      "Rozpoznaje szkody ze zdjęcia — AI proponuje wpis",
      "Reklamacja ze zdjęcia — bez przepisywania",
      "Czyta raporty i sam je wypełnia: załącz plik (paliwo, kadry) — asystent wprowadzi wszystko",
    ],
  },
  languages: {
    title: "W języku Twoich kierowców",
    text: "Każdy korzysta z aplikacji w swoim języku: Ty piszesz po niemiecku — zespół czyta po rumuńsku, turecku lub polsku.",
  },
  trust: {
    title: "Z praktyki — nie z laboratorium",
    text: "Stworzone przez praktyków branży KEP i sprawdzone w prawdziwej pracy. KEPwise pracuje dla Ciebie — całą dobę, 7 dni w tygodniu.",
    metrics: [
      { value: "24/7", label: "pracuje dla Ciebie" },
      { value: "0", label: "przegapionych terminów TÜV" },
      { value: "6", label: "języków w zespole" },
    ],
    support: [
      "Wsparcie prosto w aplikacji — szybko i w Twoim języku",
      "Pomysły zgłosisz z aplikacji: co pomaga wielu — budujemy",
      "Na każdym urządzeniu: telefon, tablet, PC — bez instalacji",
    ],
  },
  pricing: {
    title: "Cena, która rośnie razem z Twoją flotą",
    subtitle: "Wszystkie moduły w cenie. Rezygnacja co miesiąc. Bez opłaty startowej.",
    sliderLabel: "Ile masz pojazdów?",
    inputLabel: "albo wpisz liczbę",
    vehicles: "pojazdów",
    perMonth: "€ / mies.",
    vatNote: "plus VAT",
    introNote: "Cena startowa — niewiążąca do czasu finalnych taryf.",
    allIn: "Wszystkie moduły · wszystkie języki · bez limitu użytkowników",
    cta: "Zacznij za darmo",
    ctaHint: "Start online już wkrótce. Napisz do nas — aktywujemy Cię jeszcze dziś:",
    bigFleet: "Ponad 100 pojazdów? Przygotujemy indywidualną ofertę.",
    contactCta: "Napisz e-mail",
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
export const SOLUTION_SHOTS = [
  "vehicle-card.png",
  "vacation-calendar.png",
  "onboarding-checklist.png",
  "team.png",
  "pqkep.png",
] as const;

// Контакт «для особых случаев» (кнопка-пустышка ведёт сюда, пока нет оплаты).
// TODO: подставить реальный адрес/WhatsApp перед продакшн-запуском.
export const LANDING_CONTACT_EMAIL = "info@kepwise.de";

const COPY: Record<Locale, LandingCopy> = { de, ru, ro, en, tr, pl };

export function landingFor(locale: Locale): LandingCopy {
  return COPY[locale] ?? de;
}
