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
    ctaWhatsApp: string;
    ctaEmail: string;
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
  /** Слайд модуля PQ-KEP: функции, два скриншота, свёрнутый пример отчёта. */
  pqkep: {
    badge: string;
    title: string;
    text: string;
    bullets: string[];
    /** Подписи под телефонами: центр готовности и реестр Nachweise. */
    shotReadiness: string;
    shotDocuments: string;
    expand: string;
    collapse: string;
    /** Сам отчёт всегда немецкий (документ для pq-kep.de) — поясняем зрителю. */
    reportNote: string;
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
      "Die einfache App für Subunternehmer in der Paketlogistik: TÜV-Erinnerungen, Urlaub, Onboarding, Touren und PQ KEP — mobil und in 6 Sprachen.",
  },
  header: { login: "Login", cta: "Kostenlos testen" },
  hero: {
    eyebrow: "Für Subunternehmer in der Paketlogistik",
    title1: "Schluss mit dem Chaos.",
    title2: "Fuhrpark, Fahrer und Touren — ",
    title2Accent: "alles in einer App.",
    subtitle:
      "Ihr ganzer Betrieb in einer App: Wer fährt, welcher Wagen, wann TÜV — ohne Zettel, ohne Excel, ohne 20 Anrufe am Tag. Ab 5 Fahrzeugen. In der Sprache Ihrer Fahrer.",
    cta: "30 Tage kostenlos testen",
    ctaWhatsApp: "Demo per WhatsApp anfragen",
    ctaEmail: "Demo per E-Mail anfragen",
    trust: "Von Praktikern aus der Paketlogistik entwickelt — läuft täglich in einem echten GLS-Subunternehmen.",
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
        title: "Onboarding in Minuten statt Stunden",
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
  pqkep: {
    badge: "Gesetzliche Anforderung",
    title: "PQ KEP im Griff — bereit für die Präqualifikation.",
    text: "GLS, DPD & Co. verlangen die PQ KEP-Qualifizierung. KEPwise hält alle Angaben und Nachweise laufend aktuell — Sie übertragen sie nur noch nach pq-kep.de.",
    bullets: [
      "Bereitschafts-Center: ein Index zeigt, wie weit Sie sind — und welche Aufgaben offen bleiben",
      "Der komplette Fragebogen der Eigenerklärungen: Personal nach Jahren (gesamt / KEP), Umsätze, Nachunternehmer, Fahrzeuge bis und ab 3,5 t",
      "Register der 10 Nachweise mit Zyklen: UB der Krankenkasse alle 3 Monate — KEPwise erinnert rechtzeitig",
      "KEP-Ausweise aller Fahrer im Blick — abgelaufene fallen sofort auf",
      "§ 2a-Hinweise an die Fahrer — ausgehändigt und protokolliert",
      "Bericht zum Übertragen nach pq-kep.de in 2 Minuten — als PDF und Excel",
    ],
    shotReadiness: "Bereitschafts-Center",
    shotDocuments: "Nachweis-Register",
    expand: "Beispielbericht ansehen",
    collapse: "Bericht einklappen",
    reportNote: "Der Bericht ist immer auf Deutsch — fertig für die Übertragung nach pq-kep.de.",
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
        { icon: "inspection", area: "Fahrzeug-Rundgang (Übergabe)", person: "Mitarbeiter 5" },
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
      "Fragen Sie: „Welcher Wagen verbraucht zu viel?“ — Antwort sofort, ohne Excel",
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
      { value: "0", label: "verpasste TÜV-Termine seit Einführung" },
      { value: "36", label: "Fahrzeuge täglich im System" },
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
    subtitle: "Ab 5 Fahrzeugen. Alle Module inklusive. Keine Einrichtungsgebühr.",
    sliderLabel: "Wie viele Fahrzeuge haben Sie?",
    inputLabel: "oder Zahl eintippen",
    vehicles: "Fahrzeuge",
    perMonth: "€ / Monat",
    vatNote: "zzgl. MwSt.",
    introNote: "Einführungspreis für die ersten Pilotkunden — Ihr Preis bleibt 12 Monate garantiert.",
    allIn: "Alle Module · alle Sprachen · unbegrenzte Nutzer",
    cta: "30 Tage kostenlos testen",
    ctaHint:
      "Der Online-Start ist bald verfügbar. Schreiben Sie uns kurz — wir schalten Sie noch heute frei:",
    bigFleet: "Mehr als 100 Fahrzeuge? Wir machen Ihnen ein individuelles Angebot.",
    contactCta: "E-Mail schreiben",
  },
  finalCta: {
    title: "In 15 Minuten wissen Sie, ob KEPwise zu Ihnen passt.",
    text: "Sie müssen nichts installieren und niemanden schulen. Schreiben Sie uns, wenn Sie weitere Fragen haben.",
    whatsapp: "Demo per WhatsApp anfragen",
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
      "Простое приложение для субподрядчиков посылочной логистики: напоминания TÜV, отпуска, онбординг, туры и PQ KEP — с телефона, на 6 языках.",
  },
  header: { login: "Войти", cta: "Попробовать бесплатно" },
  hero: {
    eyebrow: "Для субподрядчиков в доставке посылок",
    title1: "Хватит хаоса.",
    title2: "Автопарк, водители и туры — ",
    title2Accent: "всё в одном приложении.",
    subtitle:
      "Вся ваша фирма в одном приложении: кто едет, какая машина, когда TÜV — без бумажек, без Excel, без 20 звонков в день. От 5 машин. На языке ваших водителей.",
    cta: "30 дней бесплатно",
    ctaWhatsApp: "Запросить демо в WhatsApp",
    ctaEmail: "Запросить демо по почте",
    trust: "Создано практиками посылочной логистики — каждый день работает в реальном GLS-субподряде.",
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
        title: "Онбординг за минуты, а не часы",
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
  pqkep: {
    badge: "Требование закона",
    title: "PQ KEP под контролем — готовы к преквалификации.",
    text: "GLS, DPD и другие требуют квалификацию PQ KEP. KEPwise держит все данные и справки в актуальном виде — вам остаётся перенести их на pq-kep.de.",
    bullets: [
      "Центр готовности: индекс показывает, насколько вы готовы и какие задачи ещё открыты",
      "Полная анкета Eigenerklärungen: персонал по годам (всего / KEP), обороты, субподрядчики, машины до и от 3,5 т",
      "Реестр 10 справок (Nachweise) с циклами: UB больничной кассы — каждые 3 месяца, KEPwise напомнит заранее",
      "KEP-Ausweis всех водителей под контролем — просроченные видны сразу",
      "Уведомления § 2a водителям — выданы и запротоколированы",
      "Отчёт для переноса на pq-kep.de за 2 минуты — PDF и Excel",
    ],
    shotReadiness: "Центр готовности",
    shotDocuments: "Реестр справок",
    expand: "Показать пример отчёта",
    collapse: "Свернуть отчёт",
    reportNote: "Отчёт всегда на немецком — готов для переноса на pq-kep.de.",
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
        { icon: "inspection", area: "Обход машины (передача)", person: "Сотрудник 5" },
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
      "Спросите: «Какая машина расходует слишком много топлива?» — ответ сразу, без Excel",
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
      { value: "0", label: "пропущенных сроков TÜV с момента запуска" },
      { value: "36", label: "машин ежедневно в системе" },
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
    subtitle: "От 5 машин. Все модули включены. Без платы за подключение.",
    sliderLabel: "Сколько у вас машин?",
    inputLabel: "или впишите число",
    vehicles: "машин",
    perMonth: "€ / месяц",
    vatNote: "плюс НДС",
    introNote: "Стартовая цена для первых пилотных клиентов — ваша цена не меняется 12 месяцев.",
    allIn: "Все модули · все языки · без ограничения пользователей",
    cta: "30 дней бесплатно",
    ctaHint:
      "Онлайн-старт скоро откроется. Напишите нам — подключим вас уже сегодня:",
    bigFleet: "Больше 100 машин? Сделаем индивидуальное предложение.",
    contactCta: "Написать на почту",
  },
  finalCta: {
    title: "За 15 минут вы поймёте, подходит ли вам KEPwise.",
    text: "Не нужно ничего устанавливать и никого обучать. Напишите нам, если у вас возникнут дополнительные вопросы.",
    whatsapp: "Запросить демо в WhatsApp",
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
      "Aplicația simplă pentru subcontractori în livrarea de colete: TÜV, concedii, onboarding, tururi și PQ KEP — mobil, în 6 limbi.",
  },
  header: { login: "Autentificare", cta: "Testați gratuit" },
  hero: {
    eyebrow: "Pentru subcontractori în livrarea de colete",
    title1: "Gata cu haosul.",
    title2: "Flota, șoferii și tururile — ",
    title2Accent: "totul într-o aplicație.",
    subtitle:
      "Toată firma dvs. într-o aplicație: cine conduce, ce mașină, când e TÜV-ul — fără hârtii, fără Excel, fără 20 de telefoane pe zi. De la 5 vehicule. În limba șoferilor dvs.",
    cta: "Testați gratuit 30 de zile",
    ctaWhatsApp: "Cereți un demo pe WhatsApp",
    ctaEmail: "Cereți un demo pe e-mail",
    trust: "Dezvoltat de practicieni din logistica de colete — folosit zilnic la un subcontractor GLS real.",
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
        title: "Onboarding în minute, nu în ore",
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
  pqkep: {
    badge: "Cerință legală",
    title: "PQ KEP sub control — pregătit pentru precalificare.",
    text: "GLS, DPD și alții cer calificarea PQ KEP. KEPwise ține toate datele și dovezile mereu la zi — dvs. doar le transferați pe pq-kep.de.",
    bullets: [
      "Centrul de pregătire: un indice arată cât de pregătit sunteți și ce sarcini rămân deschise",
      "Chestionarul complet Eigenerklärungen: personal pe ani (total / KEP), cifre de afaceri, subcontractori, vehicule până la și peste 3,5 t",
      "Registrul celor 10 dovezi (Nachweise) cu cicluri: adeverința casei de sănătate la fiecare 3 luni — KEPwise vă amintește din timp",
      "Legitimațiile KEP ale tuturor șoferilor sub control — cele expirate se văd imediat",
      "Notificările § 2a către șoferi — înmânate și consemnate",
      "Raport pentru transfer pe pq-kep.de în 2 minute — PDF și Excel",
    ],
    shotReadiness: "Centrul de pregătire",
    shotDocuments: "Registrul dovezilor",
    expand: "Vezi un raport exemplu",
    collapse: "Restrânge raportul",
    reportNote: "Raportul este mereu în germană — gata de transfer pe pq-kep.de.",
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
        { icon: "inspection", area: "Inspecția vehiculului (predare)", person: "Angajat 5" },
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
      "Întrebați: „Care mașină consumă prea mult?“ — răspuns imediat, fără Excel",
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
      { value: "0", label: "termene TÜV ratate de la implementare" },
      { value: "36", label: "vehicule zilnic în sistem" },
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
    subtitle: "De la 5 vehicule. Toate modulele incluse. Fără taxă de instalare.",
    sliderLabel: "Câte vehicule aveți?",
    inputLabel: "sau introduceți numărul",
    vehicles: "vehicule",
    perMonth: "€ / lună",
    vatNote: "plus TVA",
    introNote: "Preț de lansare pentru primii clienți-pilot — prețul dvs. rămâne garantat 12 luni.",
    allIn: "Toate modulele · toate limbile · utilizatori nelimitați",
    cta: "Testați gratuit 30 de zile",
    ctaHint: "Startul online vine în curând. Scrieți-ne — vă activăm chiar azi:",
    bigFleet: "Peste 100 de vehicule? Vă facem o ofertă individuală.",
    contactCta: "Scrieți-ne un e-mail",
  },
  finalCta: {
    title: "În 15 minute știți dacă KEPwise se potrivește firmei dvs.",
    text: "Nu trebuie să instalați nimic, nici să instruiți pe nimeni. Scrieți-ne dacă mai aveți întrebări.",
    whatsapp: "Cereți un demo pe WhatsApp",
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
      "The simple app for parcel-delivery subcontractors: TÜV reminders, leave, onboarding, tours and PQ KEP — mobile, in 6 languages.",
  },
  header: { login: "Login", cta: "Try it free" },
  hero: {
    eyebrow: "For parcel-delivery subcontractors",
    title1: "End the chaos.",
    title2: "Fleet, drivers and tours — ",
    title2Accent: "all in one app.",
    subtitle:
      "Your whole operation in one app: who drives, which van, when the TÜV is due — no paper, no Excel, no 20 calls a day. From 5 vehicles. In your drivers' language.",
    cta: "Try free for 30 days",
    ctaWhatsApp: "Request a demo on WhatsApp",
    ctaEmail: "Request a demo by email",
    trust: "Built by parcel-logistics practitioners — running every day at a real GLS subcontractor.",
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
        title: "Onboarding in minutes, not hours",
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
  pqkep: {
    badge: "Legal requirement",
    title: "PQ KEP under control — ready for prequalification.",
    text: "GLS, DPD and others require the PQ KEP qualification. KEPwise keeps every figure and proof up to date — you just transfer them to pq-kep.de.",
    bullets: [
      "Readiness centre: one index shows how far along you are — and which tasks are still open",
      "The complete Eigenerklärungen questionnaire: staff by year (total / KEP), revenues, subcontractors, vehicles up to and above 3.5 t",
      "Register of the 10 proofs (Nachweise) with cycles: health-insurance certificate every 3 months — KEPwise reminds you in time",
      "KEP IDs of all drivers in view — expired ones stand out immediately",
      "§ 2a notices to drivers — handed out and logged",
      "Report for pq-kep.de in 2 minutes — as PDF and Excel",
    ],
    shotReadiness: "Readiness centre",
    shotDocuments: "Proof register",
    expand: "View a sample report",
    collapse: "Collapse report",
    reportNote: "The report is always in German — ready to transfer to pq-kep.de.",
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
        { icon: "inspection", area: "Vehicle walkaround (handover)", person: "Employee 5" },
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
      "Ask: \"Which van uses too much fuel?\" — instant answer, no Excel",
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
      { value: "0", label: "missed TÜV deadlines since rollout" },
      { value: "36", label: "vehicles in the system every day" },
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
    subtitle: "From 5 vehicles. All modules included. No setup fee.",
    sliderLabel: "How many vehicles do you have?",
    inputLabel: "or type a number",
    vehicles: "vehicles",
    perMonth: "€ / month",
    vatNote: "plus VAT",
    introNote: "Introductory price for the first pilot customers — your price stays fixed for 12 months.",
    allIn: "All modules · all languages · unlimited users",
    cta: "Try free for 30 days",
    ctaHint: "Online signup is coming soon. Drop us a line — we'll set you up today:",
    bigFleet: "More than 100 vehicles? We'll make you an individual offer.",
    contactCta: "Send an email",
  },
  finalCta: {
    title: "In 15 minutes you'll know if KEPwise fits your business.",
    text: "Nothing to install, nobody to train. Write to us if you have any further questions.",
    whatsapp: "Request a demo on WhatsApp",
    emailLabel: "or by email:",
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
  header: { login: "Giriş", cta: "Ücretsiz deneyin" },
  hero: {
    eyebrow: "Kargo dağıtım taşeronları için",
    title1: "Kaosa son.",
    title2: "Filo, sürücüler ve turlar — ",
    title2Accent: "hepsi tek uygulamada.",
    subtitle:
      "Bütün işletmeniz tek uygulamada: kim sürüyor, hangi araç, TÜV ne zaman — kağıt yok, Excel yok, günde 20 telefon yok. 5 araç ve üzeri filolar için. Sürücülerinizin dilinde.",
    cta: "30 gün ücretsiz deneyin",
    ctaWhatsApp: "WhatsApp'tan demo isteyin",
    ctaEmail: "E-postayla demo isteyin",
    trust: "Kargo lojistiğinin içinden gelenler tarafından geliştirildi — gerçek bir GLS taşeronunda her gün kullanılıyor.",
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
        title: "İşe alım saatler değil, dakikalar",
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
  pqkep: {
    badge: "Yasal gereklilik",
    title: "PQ KEP kontrol altında — ön yeterliliğe hazır.",
    text: "GLS, DPD ve diğerleri PQ KEP yeterliliğini şart koşuyor. KEPwise tüm verileri ve belgeleri güncel tutar — size yalnızca pq-kep.de'ye aktarmak kalır.",
    bullets: [
      "Hazırlık merkezi: bir endeks ne kadar hazır olduğunuzu ve hangi görevlerin açık kaldığını gösterir",
      "Eksiksiz Eigenerklärungen anketi: yıllara göre personel (toplam / KEP), cirolar, alt yükleniciler, 3,5 t altı ve üstü araçlar",
      "10 belgenin (Nachweise) döngülü kaydı: hastalık kasası belgesi her 3 ayda bir — KEPwise zamanında hatırlatır",
      "Tüm sürücülerin KEP kimlikleri kontrol altında — süresi geçenler hemen görünür",
      "Sürücülere § 2a bildirimleri — teslim edildi ve kayda geçirildi",
      "pq-kep.de'ye aktarım için rapor 2 dakikada — PDF ve Excel olarak",
    ],
    shotReadiness: "Hazırlık merkezi",
    shotDocuments: "Belge kaydı",
    expand: "Örnek raporu gör",
    collapse: "Raporu daralt",
    reportNote: "Rapor her zaman Almancadır — pq-kep.de'ye aktarıma hazır.",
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
        { icon: "inspection", area: "Araç kontrolü (devir teslim)", person: "Çalışan 5" },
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
      "„Hangi araç fazla yakıt yakıyor?“ diye sorun — cevap anında, Excel'siz",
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
      { value: "0", label: "sistem devreye girdiğinden beri kaçırılan TÜV randevusu" },
      { value: "36", label: "her gün sistemdeki araç" },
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
    subtitle: "5 araç ve üzeri. Tüm modüller dahil. Kurulum ücreti yok.",
    sliderLabel: "Kaç aracınız var?",
    inputLabel: "veya sayıyı yazın",
    vehicles: "araç",
    perMonth: "€ / ay",
    vatNote: "KDV hariç",
    introNote: "İlk pilot müşteriler için lansman fiyatı — fiyatınız 12 ay boyunca garantilidir.",
    allIn: "Tüm modüller · tüm diller · sınırsız kullanıcı",
    cta: "30 gün ücretsiz deneyin",
    ctaHint: "Online başlangıç yakında. Bize yazın — bugün aktif edelim:",
    bigFleet: "100'den fazla araç mı? Size özel teklif hazırlarız.",
    contactCta: "E-posta gönder",
  },
  finalCta: {
    title: "KEPwise'ın size uyup uymadığını 15 dakikada görürsünüz.",
    text: "Hiçbir şey kurmanız, kimseyi eğitmeniz gerekmez. Başka sorularınız olursa bize yazın.",
    whatsapp: "WhatsApp'tan demo isteyin",
    emailLabel: "veya e-postayla:",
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
  header: { login: "Logowanie", cta: "Wypróbuj za darmo" },
  hero: {
    eyebrow: "Dla podwykonawców w doręczaniu paczek",
    title1: "Koniec z chaosem.",
    title2: "Flota, kierowcy i trasy — ",
    title2Accent: "wszystko w jednej aplikacji.",
    subtitle:
      "Cała Twoja firma w jednej aplikacji: kto jedzie, który pojazd, kiedy TÜV — bez karteczek, bez Excela, bez 20 telefonów dziennie. Od 5 pojazdów. W języku Twoich kierowców.",
    cta: "30 dni za darmo",
    ctaWhatsApp: "Zamów demo przez WhatsApp",
    ctaEmail: "Zamów demo e-mailem",
    trust: "Stworzone przez praktyków logistyki paczek — działa codziennie u prawdziwego podwykonawcy GLS.",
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
        title: "Onboarding w minuty, nie godziny",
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
  pqkep: {
    badge: "Wymóg prawny",
    title: "PQ KEP pod kontrolą — gotowi do prekwalifikacji.",
    text: "GLS, DPD i inni wymagają kwalifikacji PQ KEP. KEPwise trzyma wszystkie dane i zaświadczenia w aktualnym stanie — Ty tylko przenosisz je na pq-kep.de.",
    bullets: [
      "Centrum gotowości: indeks pokazuje, jak daleko jesteś i jakie zadania zostały otwarte",
      "Pełny kwestionariusz Eigenerklärungen: personel według lat (ogółem / KEP), obroty, podwykonawcy, pojazdy do i od 3,5 t",
      "Rejestr 10 zaświadczeń (Nachweise) z cyklami: zaświadczenie kasy chorych co 3 miesiące — KEPwise przypomni zawczasu",
      "Legitymacje KEP wszystkich kierowców pod kontrolą — przeterminowane widać od razu",
      "Powiadomienia § 2a dla kierowców — wręczone i odnotowane",
      "Raport do przeniesienia na pq-kep.de w 2 minuty — PDF i Excel",
    ],
    shotReadiness: "Centrum gotowości",
    shotDocuments: "Rejestr zaświadczeń",
    expand: "Zobacz przykładowy raport",
    collapse: "Zwiń raport",
    reportNote: "Raport jest zawsze po niemiecku — gotowy do przeniesienia na pq-kep.de.",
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
        { icon: "inspection", area: "Oględziny pojazdu (przekazanie)", person: "Pracownik 5" },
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
      "Zapytaj: „Które auto pali za dużo?” — odpowiedź od razu, bez Excela",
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
      { value: "0", label: "przegapionych terminów TÜV od wdrożenia" },
      { value: "36", label: "pojazdów codziennie w systemie" },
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
    subtitle: "Od 5 pojazdów. Wszystkie moduły w cenie. Bez opłaty startowej.",
    sliderLabel: "Ile masz pojazdów?",
    inputLabel: "albo wpisz liczbę",
    vehicles: "pojazdów",
    perMonth: "€ / mies.",
    vatNote: "plus VAT",
    introNote: "Cena startowa dla pierwszych klientów pilotażowych — Twoja cena gwarantowana przez 12 miesięcy.",
    allIn: "Wszystkie moduły · wszystkie języki · bez limitu użytkowników",
    cta: "30 dni za darmo",
    ctaHint: "Start online już wkrótce. Napisz do nas — aktywujemy Cię jeszcze dziś:",
    bigFleet: "Ponad 100 pojazdów? Przygotujemy indywidualną ofertę.",
    contactCta: "Napisz e-mail",
  },
  finalCta: {
    title: "W 15 minut wiesz, czy KEPwise pasuje do Twojej firmy.",
    text: "Niczego nie musisz instalować ani nikogo szkolić. Napisz do nas, jeśli masz dodatkowe pytania.",
    whatsapp: "Zamów demo przez WhatsApp",
    emailLabel: "albo e-mailem:",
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
export const LANDING_CONTACT_EMAIL = "info@kepwise.de";

// Номер WhatsApp для кнопок «Demo anfragen»: только цифры, международный
// формат без «+» (wa.me). Пустая строка — кнопки ведут на e-mail.
export const LANDING_WHATSAPP = "491754291008";

const COPY: Record<Locale, LandingCopy> = { de, ru, ro, en, tr, pl };

export function landingFor(locale: Locale): LandingCopy {
  return COPY[locale] ?? de;
}
