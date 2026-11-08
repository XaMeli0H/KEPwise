// Реестр инструментов ассистента. Чистая логика без I/O: описания для Claude
// и фильтрация по правам пользователя. Исполнение — в execute.ts.
// Инструментов удаления/архива/прав/настроек здесь НЕТ намеренно (см. спеку
// docs/superpowers/specs/2026-07-06-voice-assistant-design.md).

import type { ModuleAccess, ModuleKey } from "@/types/database";
import type { PromptMode } from "./prompt";

export type AssistantTool = {
  name: string;
  /** Модуль, право на который нужно пользователю. */
  module: ModuleKey;
  /**
   * Доп. модули, чьи данные читает инструмент. Без права на них RLS отдал бы
   * пустоту, и агрегат выглядел бы как «нули» — честнее скрыть инструмент.
   */
  alsoRequires?: ModuleKey[];
  /** Запись: достаточно права «изменять» на любой из этих модулей ИЛИ на основной. */
  orModules?: ModuleKey[];
  mode: "read" | "write";
  description: string;
  input_schema: { type: "object"; properties: Record<string, unknown>; required?: string[] };
};

const vehicleRef = {
  vehicle: {
    type: "string",
    description: "Госномер машины (plate_number, напр. B-KEP 1001) — как назвал пользователь",
  },
} as const;

export const TOOLS: AssistantTool[] = [
  // ── чтение ──────────────────────────────────────────────────────────
  {
    name: "list_vehicles",
    module: "fleet",
    mode: "read",
    description: "Список активных авто: госномер, марка/модель, статус, пробег.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "get_vehicle",
    module: "fleet",
    mode: "read",
    description: "Карточка одного авто по госномеру: статус, пробег, открытые задачи.",
    input_schema: { type: "object", properties: { ...vehicleRef }, required: ["vehicle"] },
  },
  {
    name: "list_inspections",
    module: "inspection",
    mode: "read",
    description: "Обзор обходов: когда последний, чистота машины (1–10, где 10 — чисто), кто просрочен. Отвечает на «какая машина самая грязная» и «список грязных машин» — сортируй по чистоте по возрастанию.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "list_fuel_audit_months",
    module: "fuel",
    mode: "read",
    description:
      "Аудит топлива по месяцам: до двенадцати последних месяцев от начала аудита — статус месяца с пояснением, " +
      "сколько пунктов осталось до закрытия и на каких шагах (счета, привязка, пробег, находки), кто и когда закрыл, " +
      "почему месяц открыт снова, срок возражения по счёту. Отвечает на «закрыт ли сентябрь», «что осталось по топливу», " +
      "«какие месяцы не закрыты». Литров, сумм и расхода здесь НЕТ: литры и суммы — run_query к ai.fuel_fills, расход на 100 км — fuel_trends.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "fuel_trends",
    module: "fuel",
    mode: "read",
    description:
      "Расход топлива по месяцам и его динамика: литры, км, расход на 100 км, изменение к прошлому месяцу, серия роста — " +
      "те же числа, что в досье машины. Месяцы с заправками считаются по заправкам из выписок топливных карт (source: transactions), " +
      "более старые месяцы без заправок — по прежнему ручному месячному учёту (source: entries). Километры — по журналу пробега; " +
      "км и расхода нет (null), если показаний пробега вокруг месяца не хватает. Расход на 100 км бери ТОЛЬКО отсюда — из ai.fuel_fills его не считай. " +
      "estimated: true у месяца значит, что км и расход посчитаны между показаниями пробега и распределены по дням, а литры — заправки самого месяца: " +
      "тройка «литры, км, расход» такого месяца не делится ровно — называй км и расход приблизительными («≈») и не пересчитывай расход из литров и км сам. " +
      "Call this when the user asks about consumption per 100 km, trends, anomalies, rising consumption, month-over-month comparisons or 'what changed over time'.",
    input_schema: {
      type: "object",
      properties: {
        months: {
          type: "integer",
          minimum: 1,
          maximum: 12,
          description: "Сколько последних месяцев (по умолчанию 6)",
        },
        ...vehicleRef,
      },
    },
  },
  {
    name: "list_vehicle_tasks",
    module: "fleet",
    mode: "read",
    description: "Открытые задачи на авто (что починить/сделать), с дедлайнами и исполнителями (assignees: до двух имён, пусто — без исполнителя).",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "list_employees",
    module: "hr",
    mode: "read",
    description:
      "Короткий список активных сотрудников: только имя и водитель ли. Нужен любой другой признак или фильтр " +
      "(страна или классы прав, должность, даты, машина, стажёр) — это run_query к ai.employees, не этот инструмент.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "list_complaints",
    module: "claims",
    mode: "read",
    description: "Жалобы/рекламации: тип (kind), статус, просроченные, суммы.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "list_warenschaden",
    module: "claims",
    mode: "read",
    description:
      "Warenschaden / UHB — требования Auftraggeber по посылкам: статус (expected — бумаги ещё нет, open — поиск, found, lost, " +
      "rejected, no_consequence), сумма, Schaden-Nr., срок поиска и просрочка, водитель, кто погасил. Людей между собой не сравниваем (AI Act).",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "complaints_stats",
    module: "claims",
    mode: "read",
    description:
      "Сводка жалоб: всего, сумма ущерба и разрез по типам (kind) и число незакрытых. Разреза по водителям нет: людей не сравниваем (AI Act).",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "complaints_breakdown",
    module: "claims",
    mode: "read",
    description:
      "Жалобы сгруппированно по туру или типу (kind): количество, доля в %, динамика по месяцам. " +
      "Call this when the user asks which tour generates complaints, shares in percent, or complaint trends over months. " +
      "No per-driver grouping: employees are never ranked (EU AI Act, Annex III).",
    input_schema: {
      type: "object",
      properties: {
        by: {
          type: "string",
          enum: ["tour", "kind"],
          description: "Группировка",
        },
        months: {
          type: "integer",
          minimum: 1,
          maximum: 6,
          description: "Период в месяцах (по умолчанию 3)",
        },
      },
      required: ["by"],
    },
  },
  {
    name: "vehicle_costs_summary",
    module: "fleet",
    alsoRequires: ["fuel", "maintenance"],
    mode: "read",
    description:
      "Экономика по каждому авто: расходы на ремонт (работа + запчасти), топливо (fuelLiters — литры основного топлива машины, у электромашины кВт·ч: по заправкам из выписок, а за старые месяцы без заправок — по прежнему месячному учёту; fuelNetAmount — сумма нетто по всем продуктам, ТОЛЬКО по заправкам с известной ценой: заправки без цены в неё не входят, поэтому она может быть меньше настоящих затрат; null — цены нет ни у одной; fuelPer100km — расход на 100 км тем же расчётом, что в досье машины, по месяцам, где есть и заправки, и пробег; fuelKm — эти километры; null — таких месяцев нет), пробег за отслеживаемый период (kmTracked) и стоимость ремонтов на километр — для вопросов «какая машина самая убыточная». ОХВАТ: только машины активной локации (не вся фирма) и ремонты за всё время, без разбивки по годам. Поэтому с экранами число сходится не всегда: статистика в списке ремонтов Мастерской считает выбранный год, досье машины — свой период; называя сумму, говори «за всё время», а если человек сверяет её с экраном — объясни разницу периодом. Правило подсчёта при этом одно на всех: расходы на ремонт машины — это все НЕ отменённые ремонты, завершённые и открытые (новые и в работе) вместе. repairsCost — сумма, repairsCount — число этих ремонтов; из них открытых — openRepairs, их часть суммы — openRepairsCost (она ещё не окончательная: если больше нуля, скажи, сколько из суммы приходится на незавершённые ремонты). Отменённые не считаются нигде. Убыточность оценивай относительно пробега (costPerKm), а не только по абсолютным суммам. Запчасти с неизвестной ценой в repairsCost НЕ входят — их число в unknownPriceParts (по тем же ремонтам, что и repairsCost); если оно больше нуля, скажи, что сумма занижена.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "list_leaves",
    module: "scheduling",
    mode: "read",
    description:
      "Отпуска и отсутствия: кто отсутствует сейчас и кто уходит в ближайшее время (сотрудник, тип, даты, статус).",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "marktzugang_summary",
    module: "marktzugang",
    mode: "read",
    description:
      "Marktzugang компании — три ОТДЕЛЬНЫХ трекера: BNetzA (закон, § 4 PostG), PQ-KEP (сертификация), список документов заказчика «Unterlagen Auftraggeber» (для любой фирмы, у которой в профиле есть заказчик). По каждому — пункты списка со статусом (ok/expiring/expired/missing/unconfirmed/undetermined/marked) и сроком ПО ЭТОМУ списку, счётчики; статус регистрации в Anbieterverzeichnis и вариант заявки; что истекает за 60 дней; сколько документов ждут подтверждения. Общего процента готовности нет — не придумывай его.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "compliance_reference",
    module: "marktzugang",
    mode: "read",
    description:
      "Полный справочник по соответствию требованиям KEP-отрасли: обязательная регистрация в Anbieterverzeichnis Bundesnetzagentur (§§ 4–6 PostG, сроки, штрафы до 500 000 €) и добровольная преквалификация PQ KEP (правовая база, процесс, 10 Nachweise с циклами, анкета, сборы). Вызывай при ЛЮБОМ вопросе про Marktzugang, регистрацию в реестре BNetzA, PostG, PQ-KEP, преквалификацию, Nachweise, § 2a, Ausweis-обязанность, Mindestlohn для KEP.",
    input_schema: { type: "object", properties: {} },
  },
  // ── запись (только предложения; пишет пользователь кнопкой на карточке) ──
  {
    name: "propose_add_inspection",
    module: "inspection",
    mode: "write",
    description:
      "Предложить запись обхода авто. Вызывать только когда пользователь явно попросил записать обход и назвал авто.",
    input_schema: {
      type: "object",
      properties: {
        ...vehicleRef,
        inspectedOn: { type: "string", description: "Дата YYYY-MM-DD; сегодня, если не сказано иное" },
        odometer: { type: "number", description: "Пробег, км (необязательно)" },
        condition: { type: "number", description: "Чистота 1–10, где 10 — чисто (необязательно)" },
        equipment: {
          type: "object",
          description:
            "Оснащение: ключи driver_folder, cargo_net, warning_triangle, first_aid_kit, hand_truck, fire_extinguisher, safety_shoes, safety_vest со значениями true/false. Не спрошенное у пользователя не выдумывать — опускать.",
        },
        notes: { type: "string", description: "Заметки (необязательно)" },
      },
      required: ["vehicle", "inspectedOn"],
    },
  },
  {
    name: "propose_record_odometer",
    module: "fleet",
    mode: "write",
    description: "Предложить обновление пробега авто.",
    input_schema: {
      type: "object",
      properties: { ...vehicleRef, odometer: { type: "number" }, comment: { type: "string" } },
      required: ["vehicle", "odometer"],
    },
  },
  {
    name: "propose_create_vehicle_task",
    module: "fleet",
    mode: "write",
    description: "Предложить задачу на авто (шины/мойка/документы/прочее) с дедлайном. Исполнителя не выбирают: задача уходит ответственным за автопарк (до двух), карточка называет кому.",
    input_schema: {
      type: "object",
      properties: {
        ...vehicleRef,
        title: { type: "string" },
        description: { type: "string" },
        taskType: {
          type: "string",
          enum: ["tires", "prepare_sale", "cleaning", "inspection_prep", "document", "other"],
          description: "Тип задачи; сомневаешься — other",
        },
        dueDate: { type: "string", description: "YYYY-MM-DD (необязательно)" },
      },
      required: ["vehicle", "title", "taskType"],
    },
  },
  {
    name: "propose_add_repair",
    module: "maintenance",
    mode: "write",
    description:
      "Предложить мастерской завести НОВЫЙ ремонт, когда известны пробег и суть: авто, пробег сейчас, что случилось, причина (ремонт, обслуживание, износ или авария). ВАЖНО: машина сразу получает статус «Сломана» (выбывает из работы), пока ремонт не завершат в Мастерской. Если работа УЖЕ сделана (счёт внешнего сервиса, долили масло, поменяли лампочку) и машина не вставала — это другой инструмент, propose_record_done_work.",
    input_schema: {
      type: "object",
      properties: {
        ...vehicleRef,
        odometer: { type: "number", description: "Текущий пробег, км" },
        description: { type: "string", description: "Что случилось / что надо сделать" },
        cause: {
          type: "string",
          enum: ["breakdown", "maintenance", "wear", "accident"],
          description:
            "Причина: breakdown — ремонт (сломалось), maintenance — обслуживание, wear — износ, accident — авария; " +
            "не сказано — breakdown (человек увидит причину на карточке и поправит)",
        },
      },
      required: ["vehicle", "odometer", "description"],
    },
  },
  {
    name: "propose_record_done_work",
    module: "maintenance",
    mode: "write",
    description:
      "Предложить записать УЖЕ ВЫПОЛНЕННУЮ работу (счёт внешнего сервиса, долили масло, поменяли лампочку) — в приложении это галочка «Работа уже сделана» в «Добавить ремонт»: дата, пробег на момент работы, что сделано, причина. Дата и пробег могут быть в прошлом. Статус машины НЕ меняется, в «Сломана» она не уходит. Запчасти со склада и отметки пунктов регламента через ассистента не вносятся — для них отправь человека в карточку этого ремонта в Мастерской. Если машина сломалась и встаёт на ремонт — это propose_add_repair.",
    input_schema: {
      type: "object",
      properties: {
        ...vehicleRef,
        occurredOn: { type: "string", description: "Дата работы YYYY-MM-DD (сегодня или в прошлом)" },
        odometer: { type: "number", description: "Пробег на момент работы, км" },
        description: { type: "string", description: "Что сделано" },
        cause: {
          type: "string",
          enum: ["breakdown", "maintenance", "wear", "accident"],
          description:
            "Причина (обязательна): breakdown — ремонт (сломалось), maintenance — обслуживание, wear — износ, accident — авария; " +
            "не сказано — переспроси, сам не выбирай",
        },
        serviceName: { type: "string", description: "Название внешнего сервиса (необязательно)" },
        invoiceNumber: { type: "string", description: "Номер счёта (необязательно)" },
        underWarranty: { type: "boolean", description: "По гарантии: работа не оплачивалась" },
        workWarrantyUntil: { type: "string", description: "Гарантия на работу до, YYYY-MM-DD (необязательно)" },
        resetCounter: {
          type: "boolean",
          description: "Сбросить счётчик «Общее ТО» (последнее ТО) этим пробегом — только если человек сказал, что это было ТО",
        },
      },
      required: ["vehicle", "occurredOn", "odometer", "description", "cause"],
    },
  },
  {
    name: "propose_add_complaint",
    module: "claims",
    mode: "write",
    description:
      "Предложить регистрацию жалобы/рекламации Auftraggeber: номер посылки, дата поступления, тип (kind), описание, сумма. Номер посылки обязателен.",
    input_schema: {
      type: "object",
      properties: {
        parcelNumber: { type: "string" },
        occurredOn: { type: "string", description: "YYYY-MM-DD" },
        kind: {
          type: "string",
          enum: [
            "information",
            "not_received",
            "wrong_delivery",
            "ase_place",
            "parcelshop",
            "not_delivered",
            "redirect_ignored",
            "pickup",
            "damage",
            "other",
          ],
          description:
            "Тип KEPwise: information — запрос информации, not_received — клиент не получил, wrong_delivery — доставлена не туда, ase_place — место ASE, parcelshop — PaketShop, not_delivered — не доставлена, redirect_ignored — перенаправление не учтено, pickup — забор, damage — повреждение",
        },
        description: { type: "string" },
        value: { type: "number", description: "Сумма ущерба, EUR" },
        driver: { type: "string", description: "Имя водителя, если назван (необязательно)" },
        tourNumber: { type: "string", description: "Номер тура (Tour-Nr, обычно 4 цифры), если назван" },
      },
      required: ["parcelNumber", "occurredOn", "kind", "description", "value"],
    },
  },
  {
    name: "propose_add_warenschaden",
    module: "claims",
    mode: "write",
    description:
      "Предложить запись пришедшей бумаги Auftraggeber Warenschaden / UHB (Haftungsanerkenntnis): номер посылки обязателен. " +
      "Связь с жалобой, водитель и тур берутся из жалобы сами; ожидаемое требование по этой посылке дополняется, а не дублируется.",
    input_schema: {
      type: "object",
      properties: {
        parcelNumber: { type: "string", description: "Paketnummer с бумаги (11 цифр)" },
        receivedOn: { type: "string", description: "Дата поступления бумаги, YYYY-MM-DD; не названа — сегодня" },
        kind: {
          type: "string",
          enum: ["lost", "damaged"],
          description: "Крестик на бумаге: lost — «in Verlust geraten», damaged — «beschädigt worden»; не назван — lost",
        },
        amountEur: { type: "number", description: "Forderung, EUR (необязательно)" },
        clientClaimNo: { type: "string", description: "Schaden-Nr. / Erfassungsnummer, например DE0000551299 (необязательно)" },
      },
      required: ["parcelNumber"],
    },
  },
  {
    name: "propose_add_leave",
    module: "scheduling",
    mode: "write",
    description:
      "Предложить отсутствие сотрудника (отпуск/за свой счёт/прочее): имя, тип, даты. Больничные сюда не относятся.",
    input_schema: {
      type: "object",
      properties: {
        employee: { type: "string", description: "Имя сотрудника, как назвал пользователь" },
        leaveType: { type: "string", enum: ["vacation", "unpaid", "other", "parental"], description: "parental — Elternzeit (декрет)" },
        startsOn: { type: "string", description: "YYYY-MM-DD" },
        endsOn: { type: "string", description: "YYYY-MM-DD" },
        note: { type: "string" },
      },
      required: ["employee", "leaveType", "startsOn", "endsOn"],
    },
  },
  {
    name: "propose_report_breakdown",
    module: "fleet",
    orModules: ["maintenance"],
    mode: "write",
    description:
      "Предложить оформление поломки авто со слов водителя или диспетчера, когда подробности неизвестны: «машина сломалась», «попала в ДТП». Заводится новый ремонт, машина получает статус «Сломана» (выбывает из работы). Пробег не спрашивай: берётся текущий пробег из карточки машины, карточка так и пишет. Пересадку водителя на замену этот инструмент не делает — она оформляется отдельно через передачу автомобиля (осмотр + подписи), голосом недоступна.",
    input_schema: {
      type: "object",
      properties: {
        ...vehicleRef,
        reason: {
          type: "string",
          enum: ["breakdown", "accident"],
          description: "Причина; не сказано — breakdown",
        },
        comment: { type: "string", description: "Что случилось (необязательно)" },
      },
      required: ["vehicle"],
    },
  },
  {
    name: "propose_add_vehicle",
    module: "fleet",
    mode: "write",
    description:
      "Предложить добавление нового авто в автопарк. Вызывать только когда пользователь явно просит добавить машину и назвал госномер, марку и модель — недостающее спроси, не выдумывай. Номер в парке присваивается автоматически (по порядку добавления), его не спрашивай.",
    input_schema: {
      type: "object",
      properties: {
        plateNumber: { type: "string", description: "Госномер" },
        make: { type: "string", description: "Марка" },
        model: { type: "string", description: "Модель" },
        year: { type: "number", description: "Год выпуска (необязательно)" },
        fuelType: {
          type: "string",
          enum: ["diesel", "petrol", "electric"],
          description: "Топливо; не сказано — diesel",
        },
        vehicleClass: {
          type: "string",
          enum: ["N1", "N2", "N3", "M1", "other"],
          description: "Класс; не сказано — N1 (фургон до 3,5 т)",
        },
        odometer: { type: "number", description: "Текущий пробег, км (необязательно)" },
      },
      required: ["plateNumber", "make", "model"],
    },
  },
  {
    name: "propose_start_repair",
    module: "maintenance",
    mode: "write",
    description:
      "Предложить взять в работу НОВЫЙ ремонт авто: этап «Новый» → «В работе», машина → «На ремонте». Если у машины несколько новых ремонтов — укажи description (часть названия).",
    input_schema: {
      type: "object",
      properties: {
        ...vehicleRef,
        description: { type: "string", description: "Часть описания ремонта, если их несколько" },
      },
      required: ["vehicle"],
    },
  },
  {
    name: "propose_complete_repair",
    module: "maintenance",
    mode: "write",
    description:
      "Предложить завершить ремонт авто, который сейчас «В работе»: машина возвращается к прежнему статусу — тому, что был у неё до ремонта (если он сам был «Сломана» или «На ремонте» — «На базе»); если у неё остались другие открытые ремонты, статус не меняется. Не обещай человеку «вернётся на базу». Вызывать на «машина починена / вернулась из ремонта / ремонт готов». Запчасти и пункты регламента через ассистента не вносятся — для них отправь человека в карточку ремонта в Мастерской. Если у машины несколько ремонтов в работе — укажи description.",
    input_schema: {
      type: "object",
      properties: {
        ...vehicleRef,
        description: { type: "string", description: "Часть описания ремонта, если их несколько" },
        occurredOn: { type: "string", description: "Дата работы YYYY-MM-DD (не в будущем); не названа — сегодня" },
        finishedOdometer: {
          type: "number",
          description: "Итоговый пробег, км (не ниже пробега ремонта; больший обновит пробег машины)",
        },
        serviceName: { type: "string", description: "Название внешнего сервиса (необязательно)" },
        invoiceNumber: { type: "string", description: "Номер счёта (необязательно)" },
        underWarranty: { type: "boolean", description: "По гарантии: работа не оплачивалась" },
        workWarrantyUntil: { type: "string", description: "Гарантия на работу до, YYYY-MM-DD (необязательно)" },
        resetCounter: { type: "boolean", description: "Сбросить счётчик «Общее ТО» — только если человек сказал, что это было ТО" },
      },
      required: ["vehicle"],
    },
  },
  {
    name: "propose_set_task_status",
    module: "fleet",
    mode: "write",
    description:
      "Предложить отметить задачу на авто выполненной (done) или снова открыть (open). Задачу называть частью названия.",
    input_schema: {
      type: "object",
      properties: {
        ...vehicleRef,
        task: { type: "string", description: "Название задачи или его часть" },
        status: { type: "string", enum: ["done", "open"], description: "done — выполнена, open — открыть заново" },
      },
      required: ["vehicle", "task", "status"],
    },
  },
  {
    name: "propose_update_complaint_status",
    module: "claims",
    mode: "write",
    description:
      "Предложить смену статуса СУЩЕСТВУЮЩЕЙ жалобы: инструмент сам найдёт её по номеру посылки, других данных не нужно — не переспрашивай тип/сумму. open — вернуть в работу, waiting_client — ответ Auftraggeber дан, resolved — закрыть (подпись клиента получена), lost — закрыть (посылка потеряна). Допустимость перехода проверяет инструмент.",
    input_schema: {
      type: "object",
      properties: {
        parcelNumber: { type: "string", description: "Номер посылки жалобы" },
        status: {
          type: "string",
          enum: ["open", "waiting_client", "resolved", "lost"],
          description: "Желаемый статус жалобы",
        },
      },
      required: ["parcelNumber", "status"],
    },
  },
  {
    name: "propose_add_employee",
    module: "hr",
    mode: "write",
    description:
      "Предложить добавление сотрудника: имя, табельный номер (необязательно), водитель ли. Детали (телефон, адрес, даты) заполняются потом в карточке сотрудника.",
    input_schema: {
      type: "object",
      properties: {
        fullName: { type: "string", description: "Полное имя" },
        employeeCode: { type: "string", description: "Табельный номер (необязательно)" },
        isDriver: { type: "boolean", description: "Водитель ли; не сказано — true" },
      },
      required: ["fullName"],
    },
  },
  {
    name: "propose_add_sick_leave",
    module: "hr",
    mode: "write",
    description:
      "Больничный сотрудника («X заболел / на больничном»). Больничный заводится только в форме карточки сотрудника: инструмент проверит даты и вернёт ссылку на форму. Скан Krankenschein с 26.09 необязателен — его можно приложить сразу или позже в строке больничного; о пропавшем скане с четвёртого дня напоминает лента (закрытый больничный до трёх дней скана не требует).",
    input_schema: {
      type: "object",
      properties: {
        employee: { type: "string", description: "Имя сотрудника" },
        startsOn: { type: "string", description: "Начало YYYY-MM-DD; сегодня, если не сказано иное" },
        endsOn: { type: "string", description: "Окончание YYYY-MM-DD (необязательно)" },
        note: { type: "string", description: "Заметка (необязательно)" },
      },
      required: ["employee", "startsOn"],
    },
  },
  {
    name: "propose_end_sick_leave",
    module: "hr",
    mode: "write",
    description:
      "Предложить закрытие открытого больничного («X вышел с больничного/выздоровел»): фиксируется дата выхода.",
    input_schema: {
      type: "object",
      properties: {
        employee: { type: "string", description: "Имя сотрудника" },
        endsOn: { type: "string", description: "Дата окончания YYYY-MM-DD; сегодня, если не сказано иное" },
      },
      required: ["employee", "endsOn"],
    },
  },
  {
    name: "propose_set_leave_status",
    module: "scheduling",
    mode: "write",
    description:
      "Предложить согласование отпуска: статус approved (согласован) или planned (вернуть в план). Если у сотрудника несколько отпусков — уточни дату начала.",
    input_schema: {
      type: "object",
      properties: {
        employee: { type: "string", description: "Имя сотрудника" },
        status: { type: "string", enum: ["approved", "planned"], description: "Новый статус" },
        startsOn: { type: "string", description: "Начало отпуска YYYY-MM-DD (для выбора при нескольких)" },
      },
      required: ["employee", "status"],
    },
  },
  {
    name: "propose_create_tour",
    module: "scheduling",
    mode: "write",
    description: "Предложить создание тура: номер тура и зона (необязательно).",
    input_schema: {
      type: "object",
      properties: {
        tourNumber: { type: "string", description: "Номер тура" },
        zone: { type: "string", description: "Зона/район (необязательно)" },
      },
      required: ["tourNumber"],
    },
  },
  {
    name: "propose_add_vehicle_document",
    module: "fleet",
    mode: "write",
    description:
      "Предложить запись документа авто (без файла — только данные): тип, номер, даты. Файл пользователь прикрепит в карточке авто.",
    input_schema: {
      type: "object",
      properties: {
        ...vehicleRef,
        docType: {
          type: "string",
          // Страховки здесь нет намеренно: полисы живут в отдельном реестре
          // (раздел «Страховки»), а не в документах машины.
          enum: ["registration", "tuv_hu", "warranty", "maintenance_package", "other"],
          description:
            "Тип: registration (Zulassung), tuv_hu (HU/TÜV), warranty (гарантия дилера), maintenance_package (Wartungspaket — договор на ТО у дилера), other",
        },
        provider: { type: "string", description: "Провайдер/страховая (необязательно)" },
        number: { type: "string", description: "Номер документа (необязательно)" },
        issuedOn: { type: "string", description: "Выдан YYYY-MM-DD (необязательно)" },
        expiresOn: { type: "string", description: "Действует до YYYY-MM-DD (необязательно)" },
      },
      required: ["vehicle", "docType"],
    },
  },
  {
    name: "propose_add_employee_document",
    module: "hr",
    mode: "write",
    description:
      "Предложить запись документа сотрудника (без файла): тип, номер, даты. Файл пользователь прикрепит в карточке сотрудника.",
    input_schema: {
      type: "object",
      properties: {
        employee: { type: "string", description: "Имя сотрудника" },
        docType: {
          type: "string",
          enum: ["contract", "insurance", "drivers_license", "other"],
          description: "Тип: contract (договор), insurance (страховка), drivers_license (права), other",
        },
        provider: { type: "string", description: "Кем выдан (необязательно)" },
        number: { type: "string", description: "Номер документа (необязательно)" },
        issuedOn: { type: "string", description: "Выдан YYYY-MM-DD (необязательно)" },
        expiresOn: { type: "string", description: "Действует до YYYY-MM-DD (необязательно)" },
      },
      required: ["employee", "docType"],
    },
  },
];

/**
 * Запрос к данным. Живёт ОТДЕЛЬНО от TOOLS и не проходит через filterTools:
 * права у него не модульные, а свои — какие витрины попадут в каталог, то он и
 * прочитает (см. datasetsFor). Человеку без единого модуля инструмент достанется,
 * но каталог у него будет пустой, и это честнее, чем спрятать инструмент: на
 * вопрос он ответит «раздел закрыт», а не «я такого не умею».
 */
export const RUN_QUERY_TOOL: AssistantTool = {
  name: "run_query",
  module: "chat",
  mode: "read",
  description:
    "Посчитать по данным организации: один SELECT к витринам схемы ai. " +
    "Бери его для сводных, сравнительных и любых вопросов, под которые нет готового инструмента. " +
    "Каталог витрин и колонок — в системной подсказке. Только чтение.",
  input_schema: {
    type: "object",
    properties: {
      sql: {
        type: "string",
        description: "Один SELECT. Только витрины ai.*, без точки с запятой в середине.",
      },
      purpose: {
        type: "string",
        description: "Зачем этот запрос, одной строкой. Без имён, госномеров и других значений: «отпуск по водителям», а не «отпуск Müller».",
      },
    },
    required: ["sql"],
  },
};

/**
 * Лента напоминаний. Живёт ОТДЕЛЬНО от TOOLS, как run_query: права у неё не
 * модульные. Страница /reminders и колокольчик открыты любому участнику фирмы,
 * а лента у каждого своя (маршрутизация по ответственным и правам — см.
 * routedReminders). Пока инструмент был привязан к автопарку, кадровик не мог
 * спросить ассистента о своих же напоминаниях, а автопарк получал ленту всей
 * фирмы вместо своей (ночной прогон 27.09, M7).
 */
export const LIST_REMINDERS_TOOL: AssistantTool = {
  name: "list_reminders",
  module: "chat",
  mode: "read",
  description:
    "Мои напоминания — та же лента, что на странице «Уведомления» и в колокольчике: сроки ТО и документов, обходы, задачи, рекламации, инструктажи, приём на работу и прочее, что адресовано именно этому человеку.",
  input_schema: { type: "object", properties: {} },
};

/**
 * Поиск по справочнику приложения. Данных фирмы не читает, права не нужны —
 * как run_query и list_reminders, живёт отдельно от TOOLS. Справочник больше
 * не лежит в системном промпте: модель ищет по нему этим инструментом.
 */
export const GUIDE_LOOKUP_TOOL: AssistantTool = {
  name: "guide_lookup",
  module: "chat",
  mode: "read",
  description:
    "Поиск по справочнику KEPwise: как устроен экран, где найти, какое правило действует. Возвращает куски текста с названием раздела и маршрутом. Данных фирмы не содержит.",
  input_schema: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description:
          "2–5 ключевых слов по-русски или термин интерфейса по-немецки; можно добавить маршрут экрана",
      },
      section: {
        type: "string",
        description: "id или название раздела из оглавления (можно и маршрут экрана)",
      },
      limit: { type: "integer", minimum: 1, maximum: 5, description: "Сколько кусков вернуть, 1–5" },
    },
    required: ["query"],
  },
};

/**
 * Весь набор инструментов человека: модульные по правам + три с собственными
 * правилами (run_query — каталог витрин, list_reminders — своя лента,
 * guide_lookup — справочник).
 */
export function toolsForUser(access: ModuleAccess, adminBypass: boolean): AssistantTool[] {
  return [
    ...filterTools(TOOLS, access, adminBypass),
    RUN_QUERY_TOOL,
    LIST_REMINDERS_TOOL,
    GUIDE_LOOKUP_TOOL,
  ];
}

/**
 * Предложен ли инструмент модели в этом запросе. Модель может назвать в tool_use любое
 * имя — сервер исполняет только то, что сам отдал ей в `tools`: иначе граница режима
 * «guide» (без согласия — без данных фирмы) держалась бы на дисциплине модели.
 */
export function toolOffered(tools: AssistantTool[], name: string): boolean {
  return tools.some((t) => t.name === name);
}

/** Набор по режиму промпта: «guide» — только справочник, «full» — всё по правам. */
export function toolsForMode(
  mode: PromptMode,
  access: ModuleAccess,
  adminBypass: boolean,
): AssistantTool[] {
  return mode === "guide" ? [GUIDE_LOOKUP_TOOL] : toolsForUser(access, adminBypass);
}

/**
 * Инструменты, доступные пользователю: чтение при view|edit, запись при edit.
 * Админ-байпас (владелец/admin=edit/платформенный) — весь реестр.
 */
export function filterTools(
  tools: AssistantTool[],
  access: ModuleAccess,
  adminBypass: boolean,
): AssistantTool[] {
  if (adminBypass) return tools;
  const canRead = (m: ModuleKey) => access[m] === "view" || access[m] === "edit";
  return tools.filter((t) => {
    const main =
      t.mode === "read"
        ? canRead(t.module)
        : [t.module, ...(t.orModules ?? [])].some((m) => access[m] === "edit");
    return main && (t.alsoRequires ?? []).every(canRead);
  });
}
