// Каталог витрин схемы `ai` — то, что модель читает перед тем, как написать
// запрос через `run_query`. Чистая логика без I/O: список, фильтр по правам и
// текст для подсказки.
//
// Каталог — это ПЕРВЫЙ из трёх слоёв прав (см. спецификацию
// `docs/superpowers/specs/2026-09-10-assistant-data-query-design.md`): модель
// просто не знает о витринах закрытых разделов. Дальше стоят шлюз `sql-guard.ts`
// и `ai.require_module` внутри самой витрины.
//
// Зачем при этом перечислять ЗАКРЫТЫЕ разделы по названиям: без такого списка
// на вопрос про страховки модель отвечает «я про страховки ничего не знаю» —
// а это неправда и человек начинает искать данные, которых у него просто нет
// права видеть. Правильный ответ — «у тебя нет доступа к разделу „Страховки“».
// Поэтому названия разделов есть всегда, а структура и колонки — только у
// открытых.
//
// ⚠️ Текст каталога уходит в КЭШИРУЕМЫЙ блок системной подсказки: он стабилен
// для одного пользователя и меняется только при смене прав. Ничего
// меняющегося чаще (даты, счётчики, названия машин) сюда добавлять нельзя —
// кэш молча перестанет работать, и расход на ИИ вырастет в разы.
//
// ⚠️ Витрины и каталог обязаны совпадать: добавил представление в миграцию —
// добавь строку сюда. Забыть нельзя, сторож в `datasets.test.ts` читает список
// имён прямо из файла миграции.

import type { ModuleAccess, ModuleKey } from "@/types/database";

export interface Dataset {
  /** Полное имя витрины — ровно как в запросе: `ai.fuel`. */
  name: string;
  /** Модуль, право на который нужно; совпадает с `ai.require_module` в витрине. */
  module: ModuleKey;
  /** Одна строка: зачем эта витрина. Без переносов — каталог читается глазами модели. */
  purpose: string;
  /**
   * Колонки с типами, через запятую. Для перечислимых колонок в скобках стоят
   * допустимые значения: без них модель пишет `where status = 'активна'` и
   * получает пустой ответ вместо ошибки — самый неприятный вид промаха.
   */
  columns: string;
}

/**
 * Витрины. Порядок — как в миграции 105, по разделам: так проще сверять глазами.
 * Типы упрощены до `text / int / numeric / date / bool / uuid`: модели важно,
 * можно ли сравнивать со строкой и складывать, а не точность до `numeric(10,2)`.
 */
export const DATASETS: Dataset[] = [
  // ── Автопарк ──────────────────────────────────────────────────────────
  {
    name: "ai.vehicles",
    module: "fleet",
    purpose: "Машины парка: состояние, пробег, закреплённый водитель, остаток до планового ТО.",
    columns:
      "id uuid, fleet_number text (служебный номер, людям НЕ показывать — машину называй госномером plate_number), plate_number text, make text, model text, year int, " +
      "vehicle_class text (N1|N2|N3|M1|other), fuel_type text (diesel|petrol|electric), " +
      "status text (active|at_base|in_maintenance|out_of_service|reserved), " +
      "current_odometer int, tank_liters int, avg_fuel_consumption numeric, " +
      "service_interval_km int, last_service_odometer int, km_to_service int (минус — ТО просрочено), " +
      "driver text, is_archived bool",
  },
  {
    name: "ai.vehicle_documents",
    module: "fleet",
    purpose: "Документы машин и их сроки: Zulassung, HU, лизинг и прочее.",
    columns:
      "plate_number text, doc_type text (registration|accounting_control|insurance|tuv_hu|leasing|warranty|maintenance_package|other), " +
      "issued_on date, expires_on date, days_left int (минус — просрочен)",
  },
  {
    name: "ai.handovers",
    module: "fleet",
    purpose: "Передачи машин: кому выдали, кто вернул, с каким пробегом и почему.",
    columns:
      "plate_number text, direction text (issued|returned), from_employee text, to_employee text, " +
      "odometer_km int, reason text, fuel_percent numeric, handed_on date",
  },
  {
    name: "ai.odometer",
    module: "fleet",
    purpose:
      "История показаний пробега по машинам — единственный источник пробега. " +
      "Аннулированных показаний здесь нет: они невидимы для расчётов и отчётов.",
    columns:
      "plate_number text, odometer int, recorded_on date, " +
      "source text (manual — назвал человек, в том числе на обходе машины; telematics; " +
      "handover — акт передачи; repair — записал ремонт мастерской (пробег при приёмке или итоговый " +
      "при завершении; исправляется в ремонте — шаг назад или отмена); transfer — передача машины в " +
      "связанную фирму; monthly_round — закрытый с 21.09 экран месячного обхода, " +
      "встречается только у старых записей)",
  },
  // ── Топливо ───────────────────────────────────────────────────────────
  {
    name: "ai.fuel_fills",
    module: "fuel",
    purpose:
      "Топливо по заправкам из выписок топливных карт — ОСНОВНОЙ источник по литрам и деньгам: строка на машину × месяц × продукт. " +
      "Сколько топлива ушло за месяц и сколько оно стоило — отсюда. Окно — последние 37 месяцев; самый ранний месяц окна может быть неполным. " +
      "Заправки общие на всю фирму (все локации); аннулированные не считаются; архивные машины входят. " +
      "Километров и расхода на 100 км здесь НЕТ и считать их из этой витрины нельзя: расход на 100 км — инструментом fuel_trends. " +
      "Закрыт ли месяц аудита — инструментом list_fuel_audit_months.",
    columns:
      "vehicle_id uuid (null — заправки, не привязанные к машине фирмы: в сумму месяца они входят), " +
      "fleet_number text (служебный, людям не показывать — машину называй по plate_number), plate_number text, month date (первое число месяца; месяц — по местному времени заправки), " +
      "product text (diesel|petrol|electric|adblue|other), liters numeric (у electric это кВт·ч), " +
      "net_amount numeric (сумма нетто по договорной цене; только по заправкам с известной ценой, null — цены нет ни у одной), " +
      "fills int (число заправок). " +
      "Литры разных продуктов между собой не складывай",
  },
  {
    name: "ai.fuel",
    module: "fuel",
    purpose:
      "ИСТОРИЯ: старый ручной месячный учёт топлива до перехода на заправки из выписок. Новые месяцы сюда не пишутся — " +
      "они в ai.fuel_fills; сюда иди только за месяцами, которых в ai.fuel_fills нет. Расход по месяцам удобнее брать инструментом fuel_trends: он сам сводит заправки и этот учёт. " +
      "Литры и УЖЕ посчитанный расход — сам не дели. Расход старого месяца здесь может отличаться от fuel_trends " +
      "(там км месяца берутся только от показания предыдущего календарного месяца, после пропуска расхода нет): называть надо число из fuel_trends. " +
      "Пробег и километры — из журнала пробега; " +
      "аннулированные показания в счёт не идут. Архивные машины сюда не попадают.",
    columns:
      "plate_number text, make text, model text, month date, liters numeric (сколько заправили), " +
      "odometer int (последнее показание журнала за месяц; null — показания за месяц нет), " +
      "km int (до последнего показания прошлого месяца; null — показания нет или пробег не вырос), " +
      "l_per_100km numeric (НЕ округлён — округляй сам при ответе), " +
      "norm_l_per_100km numeric (норма машины). " +
      "У ЭЛЕКТРОМАШИНЫ единицы другие, чем говорят имена колонок: liters — это кВт·ч, " +
      "l_per_100km — кВт·ч/100 км, norm_l_per_100km — норма в кВт·ч. Литрами их не называй",
  },
  {
    name: "ai.fuel_cards",
    module: "fuel",
    purpose: "Топливные карты: держатель, лимит, срок. PIN здесь нет и не будет.",
    columns:
      "provider text, card_number text, status text (active|blocked|lost|archived), valid_until date, " +
      "days_left int, monthly_limit_liters numeric, norm_l_per_100km numeric, holder text, holder_vehicle text, fuel_type text (diesel|petrol|electric|adblue), unit text (l|kWh — единица лимита и нормы)",
  },
  // ── Осмотры и повреждения ─────────────────────────────────────────────
  {
    name: "ai.inspections",
    module: "inspection",
    purpose: "Обходы машин: когда, кем и насколько машина чистая. По ней отвечают на «самая грязная машина» и «список грязных».",
    columns:
      "plate_number text, inspected_on date, odometer int, condition int (1–10 — ЧИСТОТА машины, 10 чисто, 1 грязно), inspected_by text, " +
      "fire_extinguisher_due date (срок проверки огнетушителя по этому обходу; актуален последний обход машины), " +
      "origin text (inspection — обход; transfer — НЕ обход, а строка, перенёсшая срок огнетушителя при передаче " +
      "машины из связанной фирмы: для срока огнетушителя учитывай, в обходах, датах обходов и чистоте — нет)",
  },
  {
    name: "ai.damages",
    module: "inspection",
    purpose: "Повреждения машин: где, какое, насколько тяжёлое, кто виноват, оценка ремонта.",
    columns:
      "plate_number text, side text (front|rear|left|right|top), element text, " +
      "damage_type text (scratch|dent|chip|glass_crack|rust|other), severity text (light|medium|severe), " +
      "comment text, status text (draft|submitted), recorded_on date, culprit text, repair_cost_estimate numeric",
  },
  // ── Мастерская ────────────────────────────────────────────────────────
  {
    name: "ai.repairs",
    module: "maintenance",
    purpose: "Ремонты машин всей фирмы (все локации): этап, что делали и полная стоимость (работа плюс детали).",
    columns:
      "plate_number text, make text, model text, location text (локация машины), " +
      "vehicle_archived bool (машина в архиве или передана в связанную фирму), " +
      "kind text (repair — ремонт по этапам; recorded — записанная уже выполненная работа), " +
      "cause text (breakdown — ремонт; maintenance — обслуживание; wear — износ; accident — авария; " +
      "у ремонтов до 16.10 breakdown означал «поломку»), " +
      "stage text (new — новый, машина сломана; in_progress — в работе; done — завершён; " +
      "cancelled — отменён: в суммы и в счёт ремонтов НЕ включай), " +
      "description text, occurred_on date (дата работы — как введена), started_on date (взят в работу), " +
      "finished_on date (завершён), cancelled_on date (отменён; started_on, finished_on и cancelled_on — " +
      "по часам организации запроса), cancel_reason text, " +
      "odometer int (пробег при заведении), finished_odometer int (пробег на завершении), " +
      "is_external bool (делал сторонний сервис), service_name text, under_warranty bool, " +
      "work_warranty_until date (гарантия на работу действует ТОЛЬКО у завершённого ремонта, stage = done; " +
      "у ремонта, возвращённого в работу, дата осталась, но гарантии нет — отбирай с условием на stage), " +
      "labor_cost numeric, parts_cost numeric (детали: количество × цена, только не убранные из ремонта), " +
      "parts_without_price int (сколько деталей без известной цены — в parts_cost они нулём, сумма занижена), " +
      "total_cost numeric (работа + детали). Расходы на ремонт машины = сумма total_cost по всем ремонтам, " +
      "кроме cancelled: завершённые и открытые (new, in_progress) вместе — так же считают список ремонтов и " +
      "досье машины; долю открытых называй отдельно, сумму parts_without_price — тоже",
  },
  {
    name: "ai.stock",
    module: "maintenance",
    purpose: "Склад запчастей — один на фирму: остаток, минимум, последняя цена и стоимость остатка.",
    columns:
      "name text, category text (tires — шины|brakes — колодки и тормоза|fluids — масла и жидкости|filters — фильтры|chassis — ходовая часть|engine — двигатель|electrical — электрика|other — прочее; consumables — снятая категория, позиции перенесены в other), unit text (pcs|set|liter), " +
      "part_number text, min_quantity numeric (0 — минимум не задан), stock numeric (приходы минус расходы), " +
      "below_minimum bool (остаток ниже заданного минимума), " +
      "negative_stock bool (остаток в минусе: расход записан, а прихода ещё нет), " +
      "last_price numeric (цена последнего прихода — справка; списание по ней не идёт), " +
      "stock_value numeric (Σ остаток партии × её цена, 279; партии без цены и минус не входят), " +
      "unpriced_stock numeric (остаток в партиях без цены — в stock_value его нет)",
  },
  {
    name: "ai.stock_lots",
    module: "maintenance",
    purpose:
      "Партии склада с остатком (279): что лежит, с какой закупки и почём; списание в ремонт идёт «сначала старые» " +
      "(по lot_date). Стоимость склада = сумма remaining_value.",
    columns:
      "name text, part_number text, unit text (pcs|set|liter), lot_date date (дата прихода), supplier text, " +
      "is_adjustment bool (начальный остаток / корректировка, не закупка), quantity numeric (пришло), " +
      "remaining numeric (осталось в партии), unit_price numeric (null — цены нет), " +
      "remaining_value numeric (remaining × unit_price; 0 без цены)",
  },
  {
    name: "ai.equipment",
    module: "maintenance",
    purpose:
      "Оборудование мастерской — одно на фирму: покупка, гарантия и сроки UVV-проверок. " +
      "Проверки, отменённые как ошибка, в колонки проверок и срок не входят.",
    columns:
      "name text, description text, purchased_on date, purchase_cost numeric, supplier text, " +
      "serial_number text, status text (active|retired), warranty_until date, uvv_interval_months int, " +
      "last_check date (последняя проверка с любым итогом), last_check_result text (passed — пройдена; issues — с замечаниями), " +
      "last_passed_check date (последняя ПРОЙДЕННАЯ проверка), " +
      "defect_open bool (последняя проверка с замечаниями и пройденной после неё нет), " +
      "next_uvv date (срок следующей — от последней пройденной; пройденной нет — от первой записи или дня заведения), " +
      "days_to_uvv int (от сегодняшнего дня по часам организации запроса; минус — просрочена)",
  },
  // ── Жалобы ────────────────────────────────────────────────────────────
  {
    name: "ai.complaints",
    module: "claims",
    purpose: "Жалобы и рекламации: тип, статусы, сумма ущерба, водитель и машина.",
    columns:
      "parcel_number text, driver text, occurred_on date, value numeric, plate_number text, " +
      "kind text (information|not_received|wrong_delivery|ase_place|parcelshop|not_delivered|redirect_ignored|pickup|damage|other — тип KEPwise), " +
      "status text (open — в работе|waiting_client — ответ дан, ждём Auftraggeber|resolved — закрыта, подпись получена|lost — закрыта, посылка потеряна|no_consequence|archived; закрыты: resolved, lost, no_consequence, archived), " +
      "type text, client_status text, internal_status text (устаревшие образы kind/status — не использовать, фильтруй по kind и status), " +
      "due_at timestamptz (срок ответа Auftraggeber), client_task_no text (номер задачи Auftraggeber), client_tour_no text (номер тура Auftraggeber по бумаге)",
  },
  {
    name: "ai.warenschaden",
    module: "claims",
    purpose:
      "Warenschaden / UHB (Haftungsanerkenntnis) — требования Auftraggeber оплатить потерянную или повреждённую посылку: " +
      "статус поиска, сумма, срок, итог, кто погасил. Итог месяца считается по received_on (дата поступления бумаги); " +
      "expected без бумаги в месяц не входят. Сколько фирма реально заплатила за месяц, здесь нет — это вкладка «Итог месяца».",
    columns:
      "parcel_number text (основная посылка; дополнительных посылок здесь нет), " +
      "status text (expected — жалоба закрыта «потеряна», бумаги Auftraggeber ещё нет|open — бумага пришла, идёт поиск 3 р.д.|found — найдено, подпись клиента|lost — потеряно, погашено|rejected — отклонено|no_consequence — бумага не пришла за срок, без последствий; закрыты: found, lost, rejected, no_consequence), " +
      "kind text (lost — крестик «in Verlust geraten»|damaged — «beschädigt worden»), amount_eur numeric (Forderung Auftraggeber, нетто; у expected пусто), " +
      "received_on date (дата поступления бумаги; у expected пусто), search_due_at timestamptz (конец срока поиска; только у open и пришедших), " +
      "closed_at timestamptz (дата итога), " +
      "client_claim_no text (Schaden-Nr. / Erfassungsnummer), client_tour_no text (номер тура Auftraggeber), " +
      "no_prior_complaint bool (жалобы по посылке не было — красная метка «без жалобы»), " +
      "prior_signature bool (жалоба была закрыта «подпись получена» — жёлтое «оспорить»), " +
      "company_eur numeric (погасила фирма; только у lost), driver_eur numeric (доля водителя; только у lost), " +
      "fault_level text (light|medium|gross|intent — степень вины при доле водителя), " +
      "driver text (имя водителя; null — не указан). Людей между собой не сравнивай и не ранжируй (AI Act)",
  },
  // ── Сотрудники ────────────────────────────────────────────────────────
  {
    name: "ai.employees",
    module: "hr",
    purpose: "Сотрудники: должность, занятость, права, машина. Кадровых номеров и реквизитов здесь нет.",
    columns:
      "id uuid, employee_code text, full_name text, job_role text, is_driver bool, is_flex bool, " +
      "employment_type text (full_time|part_time|mini_job|temporary|lent_out|borrowed|managing_director|unknown), " +
      "employed_since date, employed_until date, birth_date date, licence_categories text[] (классы прав: B, C, CE…), " +
      "licence_country text (ISO-2 страны выдачи прав: PL, DE, RO…), phone text, is_active bool, is_archived bool, assigned_vehicle text, " +
      "internship_started_on date, is_intern bool, nationality text (ISO-2 гражданства: DE, PL, RO…; null — не указано)",
  },
  {
    name: "ai.employee_documents",
    module: "hr",
    purpose:
      "Документы сотрудников и сроки: договор, удостоверение личности, права, страховка. Номеров и файлов здесь нет. " +
      "Вопросы «у кого истекают права / Ausweis» — сюда.",
    columns:
      "employee text, job_role text, doc_type text (contract|ausweis|drivers_license|insurance|other), " +
      "issued_on date, expires_on date (null — бессрочно или не указано). Тип other без названия: что именно " +
      "это за документ (Aufenthaltstitel, Gesundheitszeugnis…), здесь не видно — не угадывай, отправь в карточку",
  },
  // ── Отпуска ───────────────────────────────────────────────────────────
  {
    name: "ai.absences",
    module: "scheduling",
    purpose:
      "Отсутствия с числом дней; сотрудники БЕЗ отсутствий тоже в выборке (kind = null) — так решается «кто не был в отпуске». " +
      "Больничные (sick): идущие и будущие — всегда; прошлые (текущий и прошлый календарный год) — ТОЛЬКО если в правилах " +
      "«БОЛЕЗНИ» выше сказано, что они тебе открыты. Иначе прошлых строк здесь нет (ст. 9 DSGVO), и их отсутствие не значит " +
      "«никто не болел». У sick дни — календарные (у остальных видов — будни), причины и скана нет. year — год НАЧАЛА: " +
      "больничный на стыке лет в вопросе «за этот год» отбирай по датам starts_on / ends_on, а не по year.",
    columns:
      "employee text, job_role text, kind text (vacation|unpaid|parental|other|sick; parental — Elternzeit; null — отсутствий не было), " +
      "starts_on date, ends_on date, days int, status text (planned|approved), year int",
  },
  {
    name: "ai.vacation_balance",
    module: "scheduling",
    purpose:
      "Отпуск за текущий год (по часовому поясу фирмы): полная годовая норма, поправка, ручной перенос и сколько дней взято. ОСТАТОК И «ПОЛОЖЕНО» ЗДЕСЬ " +
      "НЕ СЧИТАЮТСЯ (всегда null): правила отпуска — год ухода по BUrlG, праздники земли, рабочая суббота — " +
      "живут в приложении. Рассчитанного переноса с прошлого года (Resturlaub) здесь тоже нет: он переходит сам и не сгорает, " +
      "а разницу между нормой и остатком в карточке объясняет её строка «… за год + N с <год> − взято». " +
      "Об остатке не называй число: отправь в карточку сотрудника, там точное.",
    columns:
      "employee text, year int, entitlement_full int (годовая норма из карточки), entitlement int (всегда null), " +
      "adjustment int, used int (будни пн–пт, без праздников и рабочей субботы — приблизительно), remaining int (всегда null), " +
      "carryover_override numeric (ручной перенос из прошлого года; null — считается в приложении, а НЕ ноль)",
  },
  {
    name: "ai.tours",
    module: "scheduling",
    purpose: "Туры: номер, зона, закреплённый водитель и его машина.",
    columns: "tour_number text, zone text, is_active bool, driver text, vehicle text",
  },
  {
    name: "ai.tour_plan",
    module: "scheduling",
    purpose:
      "Tourenplanung по дням, только ±7 дней от сегодня: строка ЗАМЕНЯЕТ закреплённого водителя тура (ai.tours) " +
      "на этот день; нет строки — едет закреплённый. «Кто завтра на туре N» = строка здесь, иначе driver из ai.tours.",
    columns: "plan_date date, tour_number text (у стажёра null), employee text, kind text (replacement|flex|intern), with_employee text",
  },
  // ── Инструктажи ───────────────────────────────────────────────────────
  {
    name: "ai.briefings",
    module: "compliance",
    purpose:
      "Инструктажи (Unterweisungen): строка = участник. Кто подписал, кто ещё нет, когда следующий срок.",
    columns:
      "category text (gesamtunterweisung|datenschutz|gleichbehandlung|ausweispflicht|fahrer_jahresunterweisung|" +
      "arbeitsschutz|fahrer_uvv|ladungssicherung|brandschutz|gefahrstoffe), title text, briefing_date date, " +
      "briefing_status text (draft|closed), employee text, job_role text, " +
      "participant_status text (pending|signed|paper|absent), signed_on date, cycle_months int (6|12), " +
      "counted bool (засчитан: подписан на закрытом инструктаже), " +
      "next_due date (дата инструктажа + цикл; null — не засчитан или тема «при приёме» без повтора), " +
      "is_latest bool (последнее засчитанное участие человека по теме). ПРОСРОЧКУ И СРОКИ СЧИТАЙ ТОЛЬКО ПО is_latest: " +
      "старые участия тех, кто уже прошёл повтор, — не долг. Кто темы не проходил вовсе, здесь строки не имеет — " +
      "такой список отправь смотреть на экран «Инструктажи» (статус «нет»)",
  },
  // ── ДТП и штрафы ──────────────────────────────────────────────────────
  {
    name: "ai.fines",
    module: "incidents",
    purpose: "Штрафы (Bußgeld): вид, сумма, машина, водитель, сроки ответа и оплаты, удержано ли с водителя.",
    columns:
      "kind text (speed|parking|phone|distance|red_light|other), amount numeric, occurred_at timestamptz, " +
      "plate_number text (из парка, а у перенесённых штрафов без машины в парке — из письма), " +
      "driver text (сотрудник или имя из письма; null — водитель не назван либо не установлен и платит фирма), " +
      "driver_confirmed bool (false — водитель подставлен по плану/закреплению ИЛИ это имя из письма, не привязанное " +
      "к сотруднику: называй его «по плану был …» / «в письме значился …», а не виновником), " +
      "location text (место нарушения; может быть пусто), speed_excess_kmh int (превышение скорости в км/ч, только для " +
      "speed; null иначе), secondary_kind text (второе нарушение в том же письме, те же значения, что у kind; null — одно), " +
      "received_on date, hearing_due_on date, payment_due_on date, " +
      "forwarded_on date, paid_on date (null — не оплачен), appealed_on date, charged_to_driver bool, charged_amount numeric, " +
      "is_history bool (true — дело перенесено из старой таблицы как история: не долг и не очередь, в рабочем списке его нет; " +
      "вопросы «что к оплате / что открыто» — только по is_history = false)",
  },
  {
    name: "ai.accidents",
    module: "incidents",
    purpose:
      "ДТП: когда, машина, водитель, чья вина, суммы и урегулирование. Данных второй стороны и места здесь нет — " +
      "за ними в карточку ДТП.",
    columns:
      "occurred_at timestamptz, plate_number text, driver text, fault text (ours|third_party|unknown), " +
      "police_called bool, deductible numeric, insurer_amount numeric, company_amount numeric, " +
      "insurer_reported_on date, settled_on date (null — не урегулировано)",
  },
  // ── Страховки ─────────────────────────────────────────────────────────
  {
    name: "ai.policies",
    module: "insurance",
    purpose: "Полисы: страховщик, покрытие, сроки и дата, после которой договор продлевается сам.",
    columns:
      "scope text (company|fleet|vehicle), kind text (kfz_haftpflicht|kfz_teilkasko|kfz_vollkasko|" +
      "verkehrshaftung|betriebshaftpflicht|rechtsschutz|inhalt|elektronik|vertrauensschaden|" +
      "betriebsunterbrechung|cyber|do_versicherung|gebaeude|bg_verkehr|other), insurer text, " +
      "policy_number text, broker text, plate_number text, starts_on date, expires_on date, days_left int, " +
      "main_due_on date, notice_months int, notice_deadline date (последний день отказа), " +
      "coverage_amount numeric, required_coverage numeric, deductible numeric, status text (active|cancelled|expired)",
  },
  {
    name: "ai.premiums",
    module: "insurance",
    purpose: "Взносы по полисам, включая пересчёт в сумму за год — сравнивать месячный с квартальным можно только так.",
    columns:
      "policy_number text, kind text, insurer text, valid_from date, amount numeric, " +
      "period text (month|quarter|half_year|year), amount_per_year numeric",
  },
  // ── Marktzugang ───────────────────────────────────────────────────────
  {
    name: "ai.marktzugang",
    module: "marktzugang",
    purpose:
      "Реестр документов Marktzugang КОМПАНИИ (209) и регистрация в Anbieterverzeichnis BNetzA. Документы высокой " +
      "чувствительности (Führungszeugnis, данные GF) сюда не попадают. Статус пункта трекера здесь НЕ хранится — он " +
      "считается по спискам; для вопросов «что готово / что истекает» зови marktzugang_summary.",
    columns:
      "bnetza_status text (unknown|not_submitted|submitted|provisional|registered|rejected), bnetza_stammnummer text, " +
      "bnetza_applied_on date, bnetza_registered_on date, bnetza_provisional_until date, " +
      "doc_type text (код справочника: BNETZA_AV|BNETZA_36_OLD|PQ_CERT|HRA|GEWERBE|IHK|EIGENERKL_PQ|STEUER_FA|STEUER_GEMEINDE|" +
      "UBB_BG_QUAL|UBB_BG_SIMPLE|UB_KK|GZR|SCHULDNER|GUEKG|EU_LIZENZ|BRIEFBOGEN|BONITAET|VORSTEUER|BETRIEBSHAFTPFLICHT|" +
      "VERKEHRSHAFTPFLICHT|KFZ_HAFTPFLICHT|OTHER), instance_key text (код кассы у UB_KK, община у STEUER_GEMEINDE), " +
      "status text (ok|needs_confirmation|processing|rejected_quality — в сроки идёт только ok), issued_on date, " +
      "valid_until date, days_left int (только по явной дате «до»)",
  },
];

/**
 * Названия разделов так, как они подписаны в самом приложении. Ассистент
 * произносит их человеку («нет доступа к разделу „Страховки“»), поэтому здесь
 * не ключи и не свои синонимы: человек должен узнать раздел, который видит на
 * экране. Меняется подпись в интерфейсе — меняется и здесь.
 */
const SECTION_LABEL: Record<string, string> = {
  fleet: "Автопарк",
  fuel: "Топливо",
  inspection: "Осмотр авто",
  maintenance: "Мастерская",
  claims: "Жалобы",
  hr: "Сотрудники",
  scheduling: "Отпуска",
  insurance: "Страховки",
  compliance: "Compliance",
  incidents: "ДТП и штрафы",
  marktzugang: "Marktzugang",
};

/** Порядок разделов в перечислении закрытых — как в каталоге витрин. */
const MODULE_ORDER: ModuleKey[] = DATASETS.reduce<ModuleKey[]>((acc, d) => {
  if (!acc.includes(d.module)) acc.push(d.module);
  return acc;
}, []);

/**
 * Витрины, доступные пользователю. Правило то же, что у `filterTools`: чтение
 * при `view` или `edit`, админ-байпас отдаёт всё. Запись через витрины
 * невозможна в принципе, поэтому режима «edit» здесь нет.
 */
export function datasetsFor(access: ModuleAccess, adminBypass: boolean): Dataset[] {
  if (adminBypass) return DATASETS;
  return DATASETS.filter((d) => access[d.module] === "view" || access[d.module] === "edit");
}

/**
 * Разделы, которые пользователю закрыты. Отдаются ключами модулей — человеческое
 * название подставит `catalogText`, а вызывающему коду удобнее ключ.
 */
export function closedModulesFor(access: ModuleAccess, adminBypass: boolean): ModuleKey[] {
  if (adminBypass) return [];
  const open = new Set(datasetsFor(access, adminBypass).map((d) => d.module));
  return MODULE_ORDER.filter((m) => !open.has(m));
}

/**
 * Текст каталога для системной подсказки.
 *
 * Открытые витрины идут со структурой, закрытые разделы — только названием.
 * Имён закрытых витрин в тексте нет намеренно: то, о чём модель не знает, она
 * не попробует прочитать, и один оборот на отказ шлюза не потратится.
 */
export function catalogText(available: Dataset[], closedModules: string[]): string {
  const lines: string[] = [];

  lines.push(
    "ДАННЫЕ ДЛЯ run_query. Схема ai, только select. Считать в SQL, а не в уме:",
    "суммы, средние и разницы дат — запросом. Витрины уже фильтруют твою организацию.",
    "",
  );

  if (available.length === 0) {
    // Пустых прав почти не бывает, но ответ «у меня нет данных» в этом случае —
    // враньё: данные есть, доступа нет. Разница для человека принципиальная.
    lines.push("Открытых тебе витрин нет — считать не по чему.");
  } else {
    for (const d of available) {
      lines.push(`${d.name} — ${d.purpose}`);
      lines.push(`  ${d.columns}`);
    }
  }

  if (closedModules.length > 0) {
    const labels = closedModules.map((m) => SECTION_LABEL[m] ?? m).map((l) => `«${l}»`);
    lines.push(
      "",
      `ЗАКРЫТЫЕ РАЗДЕЛЫ (данные есть, доступа у пользователя нет): ${labels.join(", ")}.`,
      "Спросили про такой раздел — скажи прямо, что доступа к нему нет, и назови раздел.",
      "Не отвечай «не знаю» и «данных нет»: это разные вещи, и человек примет решение по неверной картине.",
    );
  }

  return lines.join("\n");
}
