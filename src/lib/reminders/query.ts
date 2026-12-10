// src/lib/reminders/query.ts
// Unified "what needs attention" feed, aggregated live over fleet/personnel/
// complaints/fuel. Each underlying query is RLS-scoped, so users only see
// signals from modules they can access.
import { fxTone } from "@/lib/inspection/extinguisher";
import { EQUIPMENT_LABEL_KEY, missingKey } from "@/lib/fleet/attention";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { applicableItems, requiredItems } from "@/lib/personnel/onboarding-config";
import { hasServiceBase } from "@/lib/maintenance/calc";
import { SERVICE_DOC_TYPES } from "@/lib/fleet/service-doc-types";
import { currentVehicleDocs } from "@/lib/fleet/current-docs";
import { isJobRole } from "@/lib/personnel/job-roles";
import type { OnboardingGroup, OnboardingGroupRoles } from "@/lib/personnel/onboarding-items";
import { readAll } from "@/lib/supabase/paged";
import { dueFor, itemAppliesTo } from "@/lib/workshop/service-plan";
import type { ServicePlanItem, VehicleDfz, VehicleDfzEvent, VehicleServicePoint } from "@/types/database";
import { deadlineState, endOfDayIn } from "@/lib/complaints/deadline";
import { getComplaintPeopleNames } from "@/lib/complaints/people-server";
import { mayBeLastWorkingDay, previousMonth, warenschadenReminderItems, type WarenschadenDueRow } from "@/lib/warenschaden/reminders";
import { holidaysBetween, resolveFederalState } from "@/lib/scheduling/holidays";
import type { ComplaintKind, ComplaintStatus } from "@/types/database";
import { maReminders } from "@/lib/reminders/marktzugang-block";
import { getOpenVehicleTasks } from "@/lib/vehicle-tasks/query";
import { getInspectionOverview } from "@/lib/inspection/query";
import { damageNeedsCompletion } from "@/lib/fleet/damage-origin";
import { isBirthdaySoon } from "@/lib/reminders/birthday";
import { briefingReminders } from "@/lib/reminders/briefing-block";
import { fineReminders } from "@/lib/reminders/fines-block";
import { dfzReminders, type DfzReminderInput } from "@/lib/reminders/dfz-block";
import { accidentReminders } from "@/lib/reminders/accidents-block";
import { countIsStale, inventoryReminders } from "@/lib/reminders/inventory-block";
import { worktimeReminders } from "@/lib/reminders/worktime-block";
import { fuelMonthReminders, loadFuelBellInputCached } from "@/lib/reminders/fuel-month-block";
import { retentionStatus } from "@/lib/worktime/retention";
import { quantityHiddenFor } from "@/lib/inventory/register";
import { belowMinimum } from "@/lib/inventory/logic";
import { locationLabelsForHead } from "@/lib/inventory/locations-server";
import { placeFullLabel, type PlaceRow } from "@/lib/inventory/place-tree";
import {
  vacationBalanceReminders,
  vacationMissingPeople,
  vacationReminderYear,
  type VacationMissingPerson,
} from "@/lib/reminders/vacation-block";
import { loadVacationLedgers } from "@/lib/scheduling/vacation-ledger-server";
import { DEFAULT_TIMEZONE, todayIn, dateIn } from "@/lib/i18n/datetime";
import { COVERAGE_SELECT, toCoverageCandidate } from "@/lib/briefings/query";
import type { BriefingCategory, BriefingStatus, FederalState, JobRole, VacationWeek } from "@/types/database";
import { newcomerSince } from "@/lib/personnel/internship";
import { SICK_CERT_RULE_SINCE, sickCertState } from "@/lib/personnel/sick-certificate";
import { policyDeadlines } from "@/lib/insurance/deadlines";
import { insuranceKindInfo } from "@/lib/insurance/kinds";
import { resolveResponsibles } from "@/lib/responsibilities/resolve";
import { daysUntil as wsDaysUntil, liveChecks as wsLiveChecks, uvvState as wsUvvState } from "@/lib/workshop/logic";
import type { OrgResponsibility, ResponsibilityCategory } from "@/types/database";

export type ReminderSeverity = "red" | "yellow";
export type ReminderCategory =
  | "service"
  | "complaint"
  // Требования Auftraggeber по посылкам (267): срок поиска и «подвести итог месяца».
  | "warenschaden"
  | "task"
  | "document"
  | "birthday"
  | "inspection"
  | "security"
  | "compliance"
  | "marktzugang"
  | "damage"
  | "stock"
  | "warranty"
  | "uvv"
  | "card"
  | "insurance"
  | "incident"
  | "onboarding"
  | "briefing"
  | "sick_note"
  | "vacation"
  | "inventory"
  | "worktime"
  | "fuel_audit"
  | "company_link"
  // Увольнение, которое ждёт акта возврата машины (17.10) — только админу.
  | "dismissal"
  // Digitaler Fahrzeugschein (283): копии и оригинал в i-Kfz-App — стыки парка.
  | "dfz";
/**
 * Подстановка в подпись напоминания: готовое значение или ключ словаря,
 * который переводится уже при рендере (`{ key: "..." }`, со своими
 * подстановками в `params` — «… und {count} weitere»).
 */
export type ReminderParam =
  | string
  | number
  | { key: string; params?: Record<string, string | number> }
  // Список ключей словаря через запятую («огнетушитель, сетка» — 10.12).
  | { keys: string[] }
  // Месяц «YYYY-MM» — название месяца на языке зрителя (reminderTitle/reminderDetail).
  | { month: string }
  // Слово, согласованное с числом, на языке зрителя: формы «one:Tag;other:Tage» в `formsKey`.
  | { plural: number; formsKey: string };

export type Reminder = {
  key: string;
  category: ReminderCategory;
  /**
   * Готовый заголовок: госномер, имя сотрудника, название позиции — то, что не
   * переводится. Если заголовок берётся из словаря, здесь пусто, а перевод
   * собирает `reminderTitle(r, locale)` из `titleKey`.
   */
  title: string;
  /** Ключ словаря для заголовка (переводится при рендере). */
  titleKey?: string;
  /** Подстановки к `titleKey`; значение `{ key }` — тоже из словаря. */
  titleParams?: Record<string, ReminderParam>;
  /** День (YYYY-MM-DD) в заголовке — форматируется по локали зрителя. */
  titleDate?: string;
  /**
   * Языконезависимый хвост подписи: «12 km», название задачи, остаток склада.
   * Всё, что нужно переводить или форматировать, кладётся в поля ниже —
   * `getReminders(orgId)` не знает локали зрителя (маршрутизация по
   * ответственным происходит до рендера), и собрать строку он может только
   * фиксированной локалью. Поэтому он даёт части, а строку из них собирает
   * `reminderDetail(r, locale)` уже у зрителя.
   */
  detail: string;
  /** Ключ словаря для подписи (переводится при рендере). */
  detailKey?: string;
  /** Подстановки к `detailKey`; значение `{ key }` — тоже из словаря. */
  detailParams?: Record<string, ReminderParam>;
  /** День (YYYY-MM-DD) в подписи — форматируется по локали зрителя. */
  detailDate?: string;
  /**
   * Число в подписи — форматируется по локали зрителя («12,5» по-русски,
   * «12.5» по-английски). Строкой в `detail` оно ушло бы с точкой всем.
   */
  detailNumber?: number;
  detailDigits?: number;
  /** Единица измерения к числу («л/100 км») — ключ словаря. */
  detailUnitKey?: string;
  href: string;
  severity: ReminderSeverity;
  /** Требует решения (vs. информационное — ДР, аномалии топлива). */
  actionRequired: boolean;
  /** Для обхода: дней до срока (≤0 — просрочен); рендерится локализованно. */
  daysUntil?: number | null;
  /**
   * Поимённый адресат (`organization_members.id`) — перебивает маршрутизацию по
   * категории. Нужен приёму на работу: одежду выдаёт кладовщик, сканер — мастер,
   * и слать оба кадровику значит слать их в никуда.
   */
  memberId?: string | null;
  /**
   * Дополнительные адресаты по учётной записи (auth user id) — ВДОБАВОК к
   * маршруту категории, а не вместо него. Нужен больничному без скана (186):
   * напоминание получают и тот, кто завёл больничный, и ответственный за кадры;
   * одна строка на двоих, поэтому один и тот же человек не увидит её дважды, а
   * скрытие у одного (reminder_dismissals — по участнику) не прячет у другого.
   */
  alsoUserIds?: string[];
  /**
   * Движок уже решил, что строка — зрителю: он спросил базу именно о нём
   * («пересчёт открыт дольше 7 дней» рождается только у руководителя пересчёта,
   * `inventory_count_leader`). Маршрут по ответственному такую строку не трогает:
   * поверх отбора по руководителю он оставлял её лишь руководителю-ответственному,
   * и чаще всего она не доходила ни до кого.
   */
  viewerAddressed?: boolean;
};

/**
 * Статусы машины, при которых срок обслуживания молчит: пока ремонт открыт (новый или в
 * работе), триггер базы держит статус машины «Сломана» / «В ремонте», а «выполненная
 * работа» статуса не трогает. Суждение — по самому статусу машины, а не по таблице
 * ремонтов: напоминание о сроке идёт ответственному за ПАРК, у которого права на
 * мастерскую (а значит и строк `repairs` под RLS) обычно нет. Принятая цена: машина,
 * переведённая вручную в «Сломана» без ремонта, тоже не получает напоминания о сроке,
 * пока остаётся в этом статусе.
 */
const SERVICE_QUIET_STATUSES = new Set(["out_of_service", "in_maintenance"]);

/** Остаток склада — до сотых: хвост плавающей запятой не должен давать ни «−0,00», ни ложный минус. */
function roundStock(n: number): number {
  const r = Math.round(n * 100) / 100;
  return r === 0 ? 0 : r;
}

/**
 * Знаков после запятой у остатка: ровно столько, сколько есть (0, 1 или 2) — «-2», «-0,5»,
 * «-1,25», без хвостовых нулей. Само число форматирует локаль зрителя (`detailNumber`).
 */
function stockDigits(n: number): number {
  if (Number.isInteger(n)) return 0;
  return Number.isInteger(Math.round(n * 100) / 10) ? 1 : 2;
}

/**
 * Вложенная связь PostgREST «многие к одному» (`vehicle:vehicles(...)` у строки с
 * `vehicle_id`) приходит ОДНИМ объектом, а типы supabase-js без схемы обещают массив.
 * Читаем обе формы: объект — как есть, массив — первый элемент, пусто — null.
 */
function embeddedOne<T>(v: T | T[] | null | undefined): T | null {
  if (Array.isArray(v)) return v[0] ?? null;
  return v ?? null;
}

const SERVICE_SOON = 2000; // km
const SERVICE_URGENT = 500; // km

// Заголовок строки про авто: госномер + модель («B-DT 2002 · Ford Transit»).
// Голый номер парка («2», авто-нумерация БД) в ленте уведомлений не говорит ничего.
function vehicleTitle(
  plate: string | null | undefined,
  make?: string | null,
  model?: string | null,
): string {
  const name = [make, model].filter(Boolean).join(" ");
  if (!plate) return name;
  return name ? `${plate} · ${name}` : plate;
}
const DOC_SOON_DAYS = 60;
const BIRTHDAY_WINDOW_DAYS = 7;
/**
 * Сколько дней человек считается новичком для напоминаний о приёме.
 *
 * Три месяца — с запасом на испытательный срок. Дальше оформление либо
 * закончено, либо о нём напоминает не лента, а отдел кадров.
 */
const ONBOARDING_WINDOW_DAYS = 90;

function addDays(iso: string, days: number): string {
  const d = new Date(iso);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

// Категория уведомления → категория ответственности (кому слать).
// «security» здесь нет: такие уведомления персональные, добавляются адресно.
const REMINDER_RESPONSIBILITY: Partial<Record<ReminderCategory, ResponsibilityCategory>> = {
  service: "fleet",
  complaint: "claims",
  // Warenschaden открывает то же право, что жалобы, и ответственный тот же (267).
  warenschaden: "claims",
  task: "fleet",
  document: "fleet",
  birthday: "hr",
  inspection: "fleet",
  compliance: "compliance",
  // Marktzugang (207): своё право и свой ответственный. Под «compliance» строки
  // уходили бы бригадиру с правом на инструктажи, которому реестр не открыт.
  marktzugang: "marktzugang",
  // Осмотр повреждений — ответственному за повреждения, а срок проверки машины
  // — за парк. До 14.09 было наоборот: категория подписана «Повреждения», а
  // получала напоминания о Fahrzeugkontrolle (решение владельца — чинить маршрут).
  damage: "inspection",
  card: "fuel",
  // Склад, гарантия и UVV читаются правом «мастерская» — им и адресуем.
  // Пока они уходили «Автопарку», их не видел никто: у ответственного за парк
  // нет доступа к таблицам мастерской, а у мастера напоминание отфильтровывалось.
  stock: "maintenance",
  warranty: "maintenance",
  uvv: "maintenance",
  // Полисы открывает отдельное право «Страховки» — и ответственный за них
  // теперь отдельный (миграция 139). Раньше они уходили ответственному за парк,
  // который этих строк не видит, то есть не приходили никому.
  insurance: "insurance",
  // Штрафы открывает отдельное право `incidents`, и ответственный за них
  // отдельный (163). Без этой записи напоминание не адресуется НИКОМУ: у
  // ответственного за парк строк нет, и движок отбрасывает их молча.
  incident: "incidents",
  // Приём на работу — кадровое дело; поимённые пункты уходят своим адресатам
  // через `Reminder.memberId`, а всё остальное (конец стажировки, решение по
  // человеку) — кадровику.
  onboarding: "hr",
  // Годовой инструктаж — раздел Compliance: у просроченного инструктажа один
  // хозяин, в отличие от дня рождения, который идёт всем.
  briefing: "compliance",
  // Больничный без скана Krankenschein (186) — кадровое дело; заведший его
  // получает строку дополнительно, через `alsoUserIds`.
  sick_note: "hr",
  // Невписанный остаток отпуска (спек 01.10) — кадровое дело. Вписать его может
  // только тот, у кого право на запись (EDIT_GATED_REMINDERS ниже).
  vacation: "hr",
  // «Инвентарь» (223): своё право и свой ответственный. Обе строки обращены к
  // тому, кто закроет пересчёт или оприходует вещь, — см. EDIT_GATED_REMINDERS.
  inventory: "inventory",
  // Срок хранения учёта рабочего времени (§ 7.5) — кадровое дело; читает строку
  // только тот, у кого есть право `worktime` (READ_GATED_REMINDERS ниже).
  worktime: "hr",
  // Незакрытый месяц аудита топлива (250). Строка обращена ко всем, у кого «Топливо: запись»
  // (`viewerAddressed` в fuel-month-block.ts); категория здесь — запасной маршрут.
  fuel_audit: "fuel",
  // Digitaler Fahrzeugschein (283): копии и оригинал — дело автопарка, не того,
  // кто провёл акт передачи (спек § 7).
  dfz: "fleet",
};

/**
 * Категории с данными о здоровье: зритель обязан сам иметь право на больничные
 * (hr|scheduling), иначе строку не видит — даже как владелец маршрута. Автопарк
 * читает sick_leaves (кто болен), но не сканы: движок под его правами посчитал
 * бы «скана нет» у всех, и такая строка — и утечка, и враньё.
 */
const HEALTH_REMINDER_CATEGORIES = new Set<ReminderCategory>(["sick_note"]);

export function isHealthReminder(category: ReminderCategory): boolean {
  return HEALTH_REMINDER_CATEGORIES.has(category);
}

// Категории, которые идут ВСЕМ, а не одному адресату. Это не задача, а новость
// о коллеге: маршрутизация по ответственным оставляла день рождения одному
// кадровику, и остальные о нём не узнавали вовсе. Кому именно видно — решает
// база: строку отдаёт RLS тем, кому вообще открыты сотрудники (автопарк, кадры,
// планирование, топливо, мастерская), так что новых данных никому не открывается.
// Сроки ТО, полисы и ремонты сюда не попадают: у задачи должен быть один хозяин.
const BROADCAST_REMINDER_CATEGORIES = new Set<ReminderCategory>(["birthday"]);

export function isBroadcastReminder(category: ReminderCategory): boolean {
  return BROADCAST_REMINDER_CATEGORIES.has(category);
}

/**
 * Число на колокольчике. Дни рождения приходят всем и ничего не требуют: в
 * красной цифре им не место, иначе у каждого постоянно висит «3», как будто
 * горит; на странице они остаются в разделе «Для информации». Второй фактор —
 * рекомендация (решение 20.09), в цифру тоже не идёт. Одно правило для значка и
 * для страницы `/reminders`, которая отдаёт значку свежее число: иначе значок и
 * лента могли бы назвать разное.
 */
export function badgeCount(reminders: readonly { category: ReminderCategory }[]): number {
  return reminders.filter((r) => !isBroadcastReminder(r.category)).length;
}


/** Участник для маршрутизации: нужен только флаг владельца и права по модулям. */
export interface RoutingMember {
  id: string;
  is_owner: boolean;
  is_active: boolean;
  module_access: Record<string, string> | null;
}

/**
 * Может ли этот человек вообще увидеть строки своей области.
 *
 * Категория ответственности называется так же, как ключ модуля («fleet»,
 * «maintenance», «insurance»…), поэтому правило простое: ответственный за
 * область X обязан иметь модуль X. Проверка повторяет hasModuleAccess из
 * session.ts — владелец и админ компании видят всё.
 */
export function responsibleCanRead(
  member: RoutingMember | undefined,
  category: ResponsibilityCategory,
): boolean {
  if (!member) return false;
  // Отключённый участник: права в строке остались, но RLS ему ничего не отдаёт
  // (member_org_ids требует is_active), а ответственность за ним числится —
  // напоминания категории пропадали у всех. Отключён — значит читать не может.
  if (!member.is_active) return false;
  if (member.is_owner || member.module_access?.admin === "edit") return true;
  const level = member.module_access?.[category];
  return level === "view" || level === "edit";
}

/**
 * Категории, которые ответственному мало ЧИТАТЬ — он должен мочь исправить:
 * строка «неизвестен перенос отпуска» обращена к тому, кто впишет: остаток
 * пишет `hr` или `fleet` на запись (RLS 214, requireEmployeeAccess). Ответственный только с просмотром её не
 * закроет, поэтому она уходит владельцу, как у ответственного без права.
 */
const EDIT_GATED_REMINDERS: Partial<Record<ReminderCategory, readonly string[]>> = {
  vacation: ["hr", "fleet"],
  // Оприходовать вещь может только тот, у кого «Инвентарь» на запись: ответственный
  // с просмотром строку не закроет — она уходит владельцу. «Пересчёт открыт дольше
  // 7 дней» сюда не попадает: её движок уже отдал руководителю (`viewerAddressed`).
  inventory: ["inventory"],
  // Месяц аудита закрывает только «Топливо: запись». Строку движок считает лишь для таких
  // зрителей и отдаёт её им напрямую (`viewerAddressed`); правило здесь — запасное.
  fuel_audit: ["fuel"],
};

/**
 * Может ли зритель хоть при каком маршруте получить строку «перенос отпуска
 * неизвестен». Строка уходит ответственному за кадры с правом записи hr|fleet,
 * иначе владельцу (visibleReminders выше) — значит, кроме владельца, админа и
 * hr|fleet на запись, её не увидит никто; платформа видит всю ленту. Нужна
 * движку, чтобы не считать гроссбух (все отпуска и строки годов) для водителя,
 * у которого колокольчик опрашивается раз в минуту.
 */
export function mayReceiveVacationReminder(viewer: {
  isPlatformAdmin: boolean;
  membership?: { is_owner?: boolean; module_access?: Partial<Record<string, string>> | null } | null;
}): boolean {
  if (viewer.isPlatformAdmin) return true;
  const m = viewer.membership;
  if (!m) return false;
  if (m.is_owner || m.module_access?.admin === "edit") return true;
  return (EDIT_GATED_REMINDERS.vacation ?? []).some((k) => m.module_access?.[k] === "edit");
}

/**
 * Может ли зритель получить строки «Инвентаря» хоть при каком маршруте: они
 * уходят ответственному с правом на раздел либо владельцу (EDIT_GATED_REMINDERS),
 * платформа видит всю ленту. Остальным (водитель, диспетчер) два чтения
 * «Инвентаря» на каждый опрос колокольчика — чистая трата: RLS вернул бы пусто.
 */
export function mayReceiveInventoryReminder(viewer: {
  isPlatformAdmin: boolean;
  membership?: { is_owner?: boolean; module_access?: Partial<Record<string, string>> | null } | null;
}): boolean {
  if (viewer.isPlatformAdmin) return true;
  const m = viewer.membership;
  if (!m) return false;
  if (m.is_owner || m.module_access?.admin === "edit") return true;
  const level = m.module_access?.inventory;
  return level === "view" || level === "edit";
}

/**
 * Категории, у которых читать строку может лишь обладатель ДРУГОГО права, чем у
 * категории ответственности: «Рабочее время» адресуется кадровому ответственному
 * (`hr`), но данные учёта открывает право `worktime` (RLS 232, без обхода
 * платформы). Ответственный без этого права строку не породит — движок читает
 * под его клиентом, — и она уходит владельцу, как у ответственного без права.
 */
const READ_GATED_REMINDERS: Partial<Record<ReminderCategory, readonly string[]>> = {
  worktime: ["worktime"],
};

function responsibleCanReadAny(member: RoutingMember | undefined, modules: readonly string[]): boolean {
  if (!member || !member.is_active) return false;
  if (member.is_owner || member.module_access?.admin === "edit") return true;
  return modules.some((k) => {
    const level = member.module_access?.[k];
    return level === "view" || level === "edit";
  });
}

/**
 * Получит ли зритель строку про срок хранения учёта рабочего времени: ему нужно
 * право `worktime` (владелец и админ фирмы — как везде). Платформа — нет: политики
 * учёта нарочно без обхода провайдера (232), её чтение вернуло бы пусто. Остальным
 * (водитель, диспетчер) чтение «Рабочего времени» на каждый опрос колокольчика —
 * потеря: RLS вернул бы пусто.
 */
export function mayReceiveWorktimeReminder(viewer: {
  isPlatformAdmin: boolean;
  membership?: { is_owner?: boolean; module_access?: Partial<Record<string, string>> | null } | null;
}): boolean {
  if (viewer.isPlatformAdmin) return false;
  const m = viewer.membership;
  if (!m) return false;
  if (m.is_owner || m.module_access?.admin === "edit") return true;
  const level = m.module_access?.worktime;
  return level === "view" || level === "edit";
}

function responsibleCanEdit(member: RoutingMember | undefined, modules: readonly string[]): boolean {
  if (!member || !member.is_active) return false;
  if (member.is_owner || member.module_access?.admin === "edit") return true;
  return modules.some((k) => member.module_access?.[k] === "edit");
}

/**
 * Оставить уведомления, адресованные конкретному человеку: ответственные за категорию
 * (из настроек, до двух равных — 271; строку видит каждый из них), а если ни одного
 * не осталось — владелец компании. Чистая логика (`resolveResponsibles`).
 *
 * Если у назначенного ответственного НЕТ права на модуль этой области, строки он
 * не видит вовсе (их не отдаёт база) — и напоминание не рождается ни у кого, а
 * владельцу оно уже не адресовано, потому что ответственный назначен. Такое
 * напоминание возвращаем владельцу: именно это и обещал комментарий у маршрута
 * полисов, но код этого не делал. Прогон QA 14.09.
 */
export function visibleReminders(
  reminders: Reminder[],
  opts: {
    responsibilities: Pick<OrgResponsibility, "category" | "member_id" | "slot">[];
    viewerMemberId: string | null;
    ownerMemberId: string | null;
    /** Участники организации; пусто — проверка прав пропускается (как было). */
    members?: RoutingMember[];
    /** Учётная запись зрителя — для адресатов `alsoUserIds`. */
    viewerUserId?: string | null;
    /** Есть ли у зрителя право на больничные (hr|scheduling, не провайдер). */
    viewerCanSeeHealth?: boolean;
  },
): Reminder[] {
  if (!opts.viewerMemberId) return [];
  // Без списка участников права не проверяются (как было): каждый ответственный
  // считается активным участником с правом.
  const checkRights = (opts.members ?? []).length > 0;
  const routeMembers: RoutingMember[] = checkRights
    ? opts.members!
    : opts.responsibilities.map((x) => ({ id: x.member_id, is_owner: false, is_active: true, module_access: null }));
  const owners = opts.ownerMemberId ? [opts.ownerMemberId] : [];
  return reminders.filter((r) => {
    if (isHealthReminder(r.category) && !opts.viewerCanSeeHealth) return false;
    if (opts.viewerUserId && r.alsoUserIds?.includes(opts.viewerUserId)) return true;
    if (r.viewerAddressed) return true;
    // Поимённый адресат сильнее категории: если напоминание завели на кладовщика,
    // кадровику оно не нужно, даже если категория его.
    if (r.memberId != null) return r.memberId === opts.viewerMemberId;
    // Новость о коллеге — всем, кому её отдала база; скрыть у себя можно крестиком.
    if (isBroadcastReminder(r.category)) return true;
    const category = REMINDER_RESPONSIBILITY[r.category];
    if (!category) return false;
    const editGate = EDIT_GATED_REMINDERS[r.category];
    const readGate = READ_GATED_REMINDERS[r.category];
    const canRoute = (m: RoutingMember) =>
      !checkRights ||
      m.id === opts.ownerMemberId ||
      (editGate
        ? responsibleCanEdit(m, editGate)
        : readGate
          ? responsibleCanReadAny(m, readGate)
          : responsibleCanRead(m, category));
    const responsibles = resolveResponsibles(category, opts.responsibilities, routeMembers, canRoute, owners);
    return responsibles.includes(opts.viewerMemberId!);
  });
}

/**
 * Помечает промис обработанным, не меняя его: запрос стартует в первой волне,
 * а ждут его ниже, в своём блоке. Без пометки отказ, случившийся раньше, чем до
 * блока дошла очередь, Node счёл бы «необработанным» — хотя блок его поймает.
 */
function early<T>(p: PromiseLike<T>): Promise<T> {
  const q = Promise.resolve(p);
  q.catch(() => {});
  return q;
}

// React cache(): страница /reminders и колокольчик в оболочке — один рендер,
// один прогон движка, а не два.
//
// Пояс и компания приходят из сессии (там уже прочитана строка организации):
// колокольчик спрашивает ленту раз в минуту у каждого, кто работает, и два
// лишних чтения organizations на каждый опрос — чистые потери. Без них (старые
// вызовы) движок дочитывает сам, одним запросом.
//
// Запросы идут ВОЛНАМИ, а не ступенями (ночной прогон 27.09, M4): до этого
// ~25 ожиданий подряд, и лента стоила 25 сетевых оборотов к базе. Теперь всё
// независимое стартует разом, а ниже каждый блок ждёт только свой запрос —
// порядок строк в ленте прежний. Держит `query.engine.test.ts`.
//
// `includeVacation` — получит ли зритель строку про перенос отпуска
// (mayReceiveVacationReminder). false — гроссбух отпуска не читается вовсе.
// `canWrite` — не в режиме ли «только чтение» подписка (canWrite сессии): строки
// «Инвентаря» тогда объясняют «после оплаты», а не зовут к действию.
// `includeInventory` — получит ли зритель строки «Инвентаря»
// (mayReceiveInventoryReminder). false — их два чтения не делаются вовсе.
// `includeWorktime` — получит ли зритель строку про срок хранения учёта рабочего
// времени (mayReceiveWorktimeReminder). false — одно чтение `worktime_days` не делается.
// `includeFuelAudit` — получит ли зритель строку про незакрытые месяцы аудита топлива
// (mayReceiveFuelAuditReminder). false (по умолчанию) — её чтения не делаются.
// Все флаги зрителя собирает `viewerEngineFlags` (personal.ts): оба места
// вызова (колокольчик и «Внимание») берут их оттуда, иначе cache() не склеит.
// Примитивы, а не объекты: cache() сравнивает аргументы по ссылке.
export const getReminders = cache(
  async (
    orgId: string,
    timezone?: string | null,
    companyIdIn?: string | null,
    includeVacation: boolean = true,
    canWrite: boolean = true,
    includeInventory: boolean = true,
    includeWorktime: boolean = true,
    includeFuelAudit: boolean = false,
  ): Promise<Reminder[]> => {
  const supabase = await createClient();
  // «Сегодня» — в поясе фирмы, не UTC: с полуночи до двух ночи по Берлину
  // UTC-дата — вчера, и сроки, истекающие сегодня, выглядели бы вчерашними (186:
  // долг из `qa/utc-date-debt.txt` закрыт для всего движка, а не для одного блока).
  let orgTimezone: string | null = timezone ?? null;
  let companyId: string = companyIdIn ?? orgId;
  if (timezone === undefined || companyIdIn === undefined) {
    const { data: orgRow } = await supabase
      .from("organizations")
      .select("timezone, parent_id")
      .eq("id", orgId)
      .maybeSingle();
    const row = orgRow as { timezone?: string | null; parent_id?: string | null } | null;
    if (timezone === undefined) orgTimezone = row?.timezone ?? null;
    // Регламент живёт на компании: у локации своего нет (миграция 143).
    if (companyIdIn === undefined) companyId = row?.parent_id ?? orgId;
  }
  const todayLocal = todayIn(orgTimezone);
  const today = todayLocal;
  const ONBOARDING_WINDOW = addDays(today, -ONBOARDING_WINDOW_DAYS);
  const out: Reminder[] = [];

  // ── Первая волна: всё, что не зависит от других ответов. ──
  //
  // Сотрудники организации — ОДИН запрос на весь движок. До 12.09 их было три
  // с разными колонками (удостоверения, дни рождения, приём на работу), и
  // вместе с оболочкой employees читались четыре раза на каждую страницу.
  const staffP = early(
    supabase
      .from("employees")
      .select("id, full_name, is_driver, archived_at, birth_date, job_role, onboarding, onboarding_first_marks, employed_since, internship_started_on, employed_until, job_role_since, created_at, vacation_days_per_year, vacation_prorated")
      .eq("organization_id", orgId)
      .is("archived_at", null),
  );
  // Живые машины — тоже один запрос: раньше их читали трижды (ТО, документы,
  // класс для Marktzugang) с одним и тем же фильтром.
  const vehiclesP = early(
    supabase
      .from("vehicles")
      .select(
        "id, plate_number, make, model, year, current_odometer, last_service_odometer, service_interval_km, vehicle_class, status",
      )
      .eq("organization_id", orgId)
      .eq("is_archived", false),
  );
  const servicePlanP = early(
    Promise.all([
      supabase.from("service_plan_items").select("*").eq("company_id", companyId).is("archived_at", null),
      // Страницами: строка на пару «машина × пункт регламента», сто машин на десять пунктов —
      // уже тысяча, и PostgREST молча отдал бы только её. Машины за порогом получали «точка не
      // задана», и их просроченные пункты из ленты пропадали, хотя экран мастерской (там readAll)
      // показывал их красными (прогон QA 17.11.2026).
      readAll<VehicleServicePoint>((from, to) =>
        supabase
          .from("vehicle_service_points")
          .select("*")
          .eq("company_id", companyId)
          .order("vehicle_id")
          .order("item_id")
          .range(from, to),
      ),
    ]),
  );
  // Рекламации (срок ответа Auftraggeber): в ленту идут открытые, у которых срок уже
  // наступил — до конца сегодняшнего дня организации. «Сегодня» — жёлтая, раньше —
  // красная. Ждущие Auftraggeber, закрытые, информационные, без срока и старые с пометкой
  // due_legacy молчат (последние отсекает deadlineState ниже).
  const complaintsP = early(
    readAll<{
      id: string;
      parcel_number: string | null;
      client_task_no: string | null;
      client_tour_no: string | null;
      driver_id: string | null;
      occurred_on: string;
      status: ComplaintStatus;
      kind: ComplaintKind;
      due_at: string | null;
      due_legacy: boolean;
    }>((from, to) =>
      supabase
        .from("complaints")
        .select("id, parcel_number, client_task_no, client_tour_no, driver_id, occurred_on, status, kind, due_at, due_legacy")
        .eq("organization_id", orgId)
        .eq("status", "open")
        .not("due_at", "is", null)
        .lte("due_at", endOfDayIn(today, orgTimezone ?? DEFAULT_TIMEZONE).toISOString())
        .order("due_at", { ascending: true })
        .order("id")
        .range(from, to),
    ),
  );
  // Warenschaden (267): открытые требования со сроком поиска до конца сегодня — как
  // рекламации выше; и месяцы с требованиями (по `received_on`) плюс строки «оплачено
  // фирмой» за прошлый и текущий месяц — для строки «подвести итог». Без права claims
  // RLS отдаёт пусто, и строк нет.
  const uhbPrevMonth = previousMonth(today);
  const uhbCurMonth = today.slice(0, 7);
  const uhbDueP = early(
    readAll<WarenschadenDueRow>((from, to) =>
      supabase
        .from("warenschaden_claims")
        .select("id, parcel_number, driver_id, status, search_due_at")
        .eq("organization_id", orgId)
        .eq("status", "open")
        .not("search_due_at", "is", null)
        .lte("search_due_at", endOfDayIn(today, orgTimezone ?? DEFAULT_TIMEZONE).toISOString())
        .order("search_due_at", { ascending: true })
        .order("id")
        .range(from, to),
    ),
  );
  const uhbMonthClaimsP = early(
    readAll<{ received_on: string | null }>((from, to) =>
      supabase
        .from("warenschaden_claims")
        .select("received_on")
        .eq("organization_id", orgId)
        .gte("received_on", `${uhbPrevMonth}-01`)
        .lte("received_on", today)
        .order("received_on")
        .order("id")
        .range(from, to),
    ),
  );
  const uhbPaidP = early(
    supabase
      .from("warenschaden_months")
      .select("month")
      .eq("organization_id", orgId)
      .in("month", [`${uhbPrevMonth}-01`, `${uhbCurMonth}-01`]),
  );
  const tasksP = early(getOpenVehicleTasks(orgId));
  const vDocsP = early(
    readAll((from, to) =>
      supabase
        .from("vehicle_documents")
        .select("id, vehicle_id, doc_type, expires_on")
        .eq("organization_id", orgId)
        .order("id")
        .range(from, to),
    ),
  );
  const policiesP = early(
    supabase
      .from("insurance_policies")
      .select("id, scope, vehicle_id, kind, kind_note, insurer, expires_on, main_due_on, notice_months, status")
      .eq("organization_id", orgId),
  );
  const finesP = early(
    readAll<{
      id: string;
      /** null — машины нет в парке (импорт истории): тогда номер в plate_text. */
      vehicle_id: string | null;
      plate_text: string;
      hearing_due_on: string | null;
      payment_due_on: string | null;
      forwarded_on: string | null;
      paid_on: string | null;
      appealed_on: string | null;
      voided_at: string | null;
    }>((from, to) =>
      supabase
        .from("fines")
        .select(
          "id, vehicle_id, plate_text, hearing_due_on, payment_due_on, forwarded_on, paid_on, appealed_on, voided_at",
        )
        .eq("organization_id", orgId)
        .is("voided_at", null)
        .is("paid_on", null)
        // История (276) не напоминает: перенесённые дела — не работа.
        .eq("is_history", false)
        .order("id")
        .range(from, to),
    ),
  );
  const accidentsP = early(
    readAll<{
      id: string;
      vehicle_id: string;
      occurred_at: string;
      insurer_reported_on: string | null;
      voided_at: string | null;
    }>((from, to) =>
      supabase
        .from("accidents")
        .select("id, vehicle_id, occurred_at, insurer_reported_on, voided_at")
        .eq("organization_id", orgId)
        .is("voided_at", null)
        .is("insurer_reported_on", null)
        .order("id")
        .range(from, to),
    ),
  );
  // Пояс фирмы и сюда: без него «сегодня» обхода считалось по UTC, и с полуночи
  // до двух ночи по Берлину лента расходилась со списком обходов на день.
  const inspectionsP = early(getInspectionOverview(orgId, orgTimezone));
  // Marktzugang — реестр КОМПАНИИ (209) и своё право (207); блок сам проверяет
  // право зрителя: без него трекер под RLS увидел бы пустой реестр и насчитал
  // «всё не загружено».
  const maP = early(maReminders(companyId, today));
  // Осмотры повреждений: окно 90 дней — см. блок 10.
  const inspectionCutoff = new Date(Date.now() - 90 * 86_400_000).toISOString();
  const damageP = early(
    supabase
      .from("vehicle_damage_inspections")
      .select(
        "id, vehicle_id, origin, vehicle:vehicles(plate_number, make, model, is_archived), " +
          "signatures:vehicle_damage_signatures(role)",
      )
      .eq("organization_id", orgId)
      .eq("status", "submitted")
      // Снимок повреждений, перенесённый передачей из связанной фирмы (237), подписей не
      // имеет по замыслу — это не осмотр, ждущий дозаполнения.
      .eq("origin", "inspection")
      .gte("submitted_at", inspectionCutoff),
  );
  // Мастерская — одна на фирму (246): склад и оборудование лежат на головной организации
  // (`companyId`), строки видит любой, у кого «Мастерская» есть хотя бы в одной локации
  // фирмы. Позиции читаются все (не только с минимумом): отрицательный остаток — своя строка.
  const wsItemsP = early(
    readAll<{ id: string; name: string; unit: string; min_quantity: number | string | null }>((from, to) =>
      supabase
        .from("workshop_items")
        .select("id, name, unit, min_quantity")
        .eq("company_id", companyId)
        .is("archived_at", null)
        .order("id")
        .range(from, to),
    ),
  );
  // «Инвентарь» (223; общий на фирму — 240): открытый пересчёт фирмы и вещи по
  // количеству с минимумом. Строки — на головной организации (`companyId`), видимое
  // решает RLS по местам: у кого нет права на раздел или на место, строк не будет.
  // Выборки идут той же волной, что остальные; остаток считаем в памяти, потому что
  // «количество < минимума» PostgREST между двумя колонками не фильтрует.
  const none = <T,>() => Promise.resolve({ data: [] as T[], error: null as { message: string } | null });
  type InvCountRow = { id: string; title: string; started_at: string; blind_stock: boolean };
  type InvStockRow = {
    id: string;
    name: string;
    quantity: number | string;
    min_quantity: number | string | null;
    place_id: string;
  };
  const invCountsP = early(
    !includeInventory
      ? none<InvCountRow>()
      : readAll<InvCountRow>((from, to) =>
          supabase
            .from("inventory_counts")
            .select("id, title, started_at, blind_stock")
            .eq("organization_id", companyId)
            .in("status", ["counting", "review"])
            .order("id")
            .range(from, to),
        ),
  );
  const invStockP = early(
    !includeInventory
      ? none<InvStockRow>()
      : readAll<InvStockRow>((from, to) =>
          supabase
            .from("inventory_items")
            .select("id, name, quantity, min_quantity, place_id")
            .eq("organization_id", companyId)
            .eq("kind", "stock")
            .eq("status", "active")
            .not("min_quantity", "is", null)
            .order("id")
            .range(from, to),
        ),
  );
  const invP = early(
    (async () => {
      const [counts, stock] = await Promise.all([invCountsP, invStockP]);
      if (counts.error) console.error("[reminders] пересчёты не прочитаны", counts.error.message);
      if (stock.error) console.error("[reminders] вещи по количеству не прочитаны", stock.error.message);
      const openRows = counts.error ? [] : counts.data;
      // «Открыт дольше недели» — только руководителю пересчёта: закрыть или
      // аннулировать может лишь он (решение 6). Функция базы спрашивается только у
      // забытого пересчёта — колокольчик не платит её на каждом опросе. Не ответила —
      // молчим: строка человеку, который пересчёт не закроет, только шумит.
      const leaderIds = new Set<string>();
      for (const c of openRows.filter((r) => countIsStale(r.started_at, todayLocal, orgTimezone))) {
        const { data: isLeader, error: leaderErr } = await supabase.rpc("inventory_count_leader", { p_count: c.id });
        if (leaderErr) console.error("[reminders] руководитель пересчёта не определён", leaderErr.message);
        else if (isLeader === true) leaderIds.add(c.id);
      }
      const openCounts = openRows.map((c) => ({ ...c, leader: leaderIds.has(c.id) }));
      const low = stock.error
        ? []
        : stock.data
            .map((i) => ({
              id: i.id,
              name: i.name,
              place_id: i.place_id,
              quantity: Number(i.quantity),
              min_quantity: i.min_quantity == null ? null : Number(i.min_quantity),
            }))
            .filter((i) =>
              belowMinimum({ kind: "stock", status: "active", quantity: i.quantity, min_quantity: i.min_quantity }),
            );
      // Какие из них держит открытый пересчёт (Inventursperre). Не прочитали строки
      // пересчёта — молчим про «меньше минимума»: «приход свободен» было бы враньём.
      const heldBy = new Map<string, boolean>(); // id вещи → слепой ли пересчёт
      let belowMin: Parameters<typeof inventoryReminders>[0]["belowMin"] = null;
      if (low.length > 0 && !counts.error) {
        let linesOk = true;
        if (openCounts.length > 0) {
          const blindOf = new Map(openCounts.map((c) => [c.id, Boolean(c.blind_stock)]));
          const lines = await readAll<{ item_id: string; count_id: string }>((from, to) =>
            supabase
              .from("inventory_count_lines")
              .select("item_id, count_id")
              .eq("organization_id", companyId)
              .in(
                "count_id",
                openCounts.map((c) => c.id),
              )
              .is("withdrawn_at", null)
              .not("item_id", "is", null)
              .order("id")
              .range(from, to),
          );
          if (lines.error) {
            console.error("[reminders] строки пересчёта не прочитаны", lines.error.message);
            linesOk = false;
          }
          for (const l of lines.data) {
            heldBy.set(l.item_id, (heldBy.get(l.item_id) ?? false) || (blindOf.get(l.count_id) ?? false));
          }
        }
        if (linesOk) {
          // Как в реестре: пока слепой счёт скрывает остаток вещи, «меньше минимума»
          // про неё не говорим — иначе строка выдала бы скрытое.
          const visible = low.filter(
            (i) => !(heldBy.has(i.id) && quantityHiddenFor({ kind: "stock" }, true, heldBy.get(i.id) ?? false)),
          );
          if (visible.length > 0) {
            // Перечень — по местам с полной подписью («Potsdam · Склад»): места видимые
            // (RLS), подписи локаций фирмы — служебным ключом по фирме из сессии.
            const [placesRes, locations] = await Promise.all([
              readAll<PlaceRow>((from, to) =>
                supabase
                  .from("inventory_places")
                  .select("id, kind, name, note, archived_at, location_org_id, parent_place_id")
                  .eq("organization_id", companyId)
                  .order("id")
                  .range(from, to)
                  .overrideTypes<PlaceRow[], { merge: false }>(),
              ),
              locationLabelsForHead(companyId),
            ]);
            if (placesRes.error) throw new Error(`inventory places: ${placesRes.error.message}`);
            const byId = new Map(placesRes.data.map((p) => [p.id, p] as const));
            const multi = locations.length > 1;
            const byPlace = new Map<string, string[]>();
            for (const i of visible) {
              const place = byId.get(i.place_id);
              const label = place ? placeFullLabel(place, byId, locations, multi) : "";
              byPlace.set(label, [...(byPlace.get(label) ?? []), i.name]);
            }
            belowMin = {
              groups: [...byPlace.entries()]
                .sort(([a], [b]) => a.localeCompare(b, "de"))
                .map(([placeLabel, items]) => ({ placeLabel, items: items.sort((a, b) => a.localeCompare(b, "de")) })),
              locked: visible.some((i) => heldBy.has(i.id)),
            };
          }
        }
      }
      return { openCounts, belowMin };
    })().catch((err) => {
      // Лента не падает из-за «Инвентаря»: молчание честнее строки по половине данных.
      console.error("[reminders] инвентарь не посчитан", err);
      return { openCounts: [], belowMin: null as Parameters<typeof inventoryReminders>[0]["belowMin"] };
    }),
  );
  // «Рабочее время» (спек § 7.5): самый ранний месяц учёта — двумя дешёвыми чтениями
  // разом: журнал (событие есть у каждой записи, в том числе у месяца без дней —
  // дата выплаты, брутто) и, на случай записей без журнала, дни. Сброс по сроку
  // удаляет и то и другое по месяцу, поэтому берём меньший. Под RLS человека: члены
  // фирмы с правом `worktime` видят строки своей организации; у платформы политика
  // пуста, поэтому ей флаг выключен (mayReceiveWorktimeReminder). Админ-клиент не
  // нужен: строку читает тот, кому она адресована, а чужой фирме её не показать.
  const worktimeP = early(
    !includeWorktime
      ? Promise.resolve({ month: null as string | null, error: null as string | null })
      : Promise.all([
          supabase
            .from("worktime_events")
            .select("month")
            .eq("organization_id", orgId)
            .order("month", { ascending: true })
            .limit(1),
          supabase
            .from("worktime_days")
            .select("work_date")
            .eq("organization_id", orgId)
            .order("work_date", { ascending: true })
            .limit(1),
        ]).then(([ev, days]) => {
          const months = [
            ((ev.data ?? []) as { month: string }[])[0]?.month?.slice(0, 7),
            ((days.data ?? []) as { work_date: string }[])[0]?.work_date?.slice(0, 7),
          ].filter((m): m is string => Boolean(m));
          return {
            month: months.length ? months.sort()[0] : null,
            error: (ev.error ?? days.error)?.message ?? null,
          };
        }),
  );
  // ── Топливо: незакрытые месяцы аудита (250, спек § 6). Одна строка на компанию. ──
  // Данные топлива лежат в голове компании (`companyId`), в «Все локациях» тоже: активная
  // локация только выбирает, чьим клиентом читаем. Не прочиталось — молчим (null).
  const fuelMonthsP = early(
    includeFuelAudit ? loadFuelBellInputCached(companyId, todayLocal) : Promise.resolve(null),
  );
  const warrantyCutoff = addDays(today, 30);
  type WarrantyVehicle = { plate_number: string; make: string; model: string };
  const warrantyP = early(
    Promise.all([
      // Гарантия работ — только у завершённых ремонтов: отменённый и незавершённый
      // гарантии не дают. Ремонты ФИРМЫ (`company_id`), а не активной локации — как склад и UVV:
      // под головной организацией иначе не было бы видно гарантий по машинам депо. Машину
      // чужой локации RLS может не отдать — строка тогда идёт с общим заголовком (titleKey).
      readAll<{
        id: string;
        vehicle_id: string;
        work_warranty_until: string;
        // Рантайм — объект (связь «многие к одному»), типы клиента — массив: см. `embeddedOne`.
        vehicle: WarrantyVehicle | WarrantyVehicle[] | null;
      }>((from, to) =>
        supabase
          .from("repairs")
          .select("id, vehicle_id, work_warranty_until, vehicle:vehicles(plate_number, make, model)")
          .eq("company_id", companyId)
          .eq("status", "done")
          .gte("work_warranty_until", today)
          .lte("work_warranty_until", warrantyCutoff)
          .order("id")
          .range(from, to),
      ),
      readAll<{
        id: string;
        name: string;
        warranty_until: string | null;
        uvv_interval_months: number | null;
        status: string;
        created_at: string;
      }>((from, to) =>
        supabase
          .from("workshop_equipment")
          .select("id, name, warranty_until, uvv_interval_months, status, created_at")
          .eq("company_id", companyId)
          .eq("status", "active")
          .order("id")
          .range(from, to),
      ),
    ]),
  );
  const wsChecksP = early(
    readAll((from, to) =>
      supabase
        .from("workshop_equipment_checks")
        .select("id, voids_id, equipment_id, checked_on, result")
        .eq("company_id", companyId)
        .order("checked_on", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, to),
    ),
  );
  const cardsP = early(
    supabase
      .from("fuel_cards")
      .select("id, card_number, valid_until, status")
      .eq("organization_id", orgId)
      .in("status", ["active", "lost", "blocked"]),
  );
  // Digitaler Fahrzeugschein (283). Свои запросы, а не общие staff/vehicles:
  // те отбрасывают архивных, а здесь архив — сам повод для строки (списанная
  // машина с живым оригиналом, ушедший человек с копиями). Машина и держатель —
  // вложенной связью: один сетевой оборот на таблицу, без второй волны.
  // `readAll` у обоих: журнал растёт, а PostgREST молча режет на тысяче строк.
  type DfzEmployee = DfzReminderInput["employees"][number];
  type DfzVehicle = DfzReminderInput["vehicles"][number] & { driver: DfzEmployee | DfzEmployee[] | null };
  type DfzRow = Pick<VehicleDfz, "vehicle_id" | "state" | "qr_issued_on"> & {
    vehicle: DfzVehicle | DfzVehicle[] | null;
  };
  type DfzEventRow = VehicleDfzEvent & {
    employee: DfzReminderInput["employees"][number] | DfzReminderInput["employees"][number][] | null;
  };
  const dfzP = early(
    readAll<DfzRow>((from, to) =>
      supabase
        .from("vehicle_dfz")
        .select(
          "vehicle_id, state, qr_issued_on, vehicle:vehicles(id, plate_number, assigned_employee_id, is_archived, " +
            "driver:employees!vehicles_assigned_employee_id_fkey(id, full_name, termination_type, employed_until, archived_at))",
        )
        .eq("organization_id", orgId)
        // Все состояния: правила (dfz-block) смотрят `state` сами — копии на руках при
        // none/invalid (отменённый отзыв, переезд) тоже повод для строки.
        .order("vehicle_id")
        .range(from, to)
        .overrideTypes<DfzRow[], { merge: false }>(),
    ),
  );
  const dfzEventsP = early(
    readAll<DfzEventRow>((from, to) =>
      supabase
        .from("vehicle_dfz_events")
        .select(
          "id, organization_id, vehicle_id, kind, employee_id, occurred_on, link_sent, relief_until, created_at, voided_at, " +
            "employee:employees(id, full_name, termination_type, employed_until, archived_at)",
        )
        .eq("organization_id", orgId)
        .is("voided_at", null)
        .in("kind", ["copy_issued", "copy_confirmed", "copy_revoked", "copy_waived"])
        .order("occurred_on")
        .order("id")
        .range(from, to)
        .overrideTypes<DfzEventRow[], { merge: false }>(),
    ),
  );
  const onboardingP = early(
    Promise.all([
      supabase
        .from("onboarding_items")
        .select("key, item_group, introduced_at")
        .eq("organization_id", orgId)
        .eq("is_active", true),
      supabase.from("onboarding_group_roles").select("item_group, roles").eq("organization_id", orgId),
    ]),
  );
  // Инструктажи: движку нужны только ЗАКРЫТЫЕ ролевые ведомости и засчитанные
  // подписи в закрытых (isCountedCoverage) — остальное briefing-block всё равно
  // отбрасывает. Обе таблицы растут из года в год, поэтому фильтр в запросе, а
  // не в памяти.
  const briefingsP = early(
    Promise.all([
      readAll<{
        category: BriefingCategory;
        job_roles: JobRole[];
        status: BriefingStatus;
        hire_employee_id: string | null;
      }>((a, b) =>
        supabase
          .from("staff_briefings")
          // Без `hire_employee_id` приёмная ведомость считалась бы ролевой, и её
          // тема начала бы спрашиваться со всех сотрудников этой должности.
          // Поимённая (200) — так же: людей выбрали по имени, а не по должности.
          .select("category, job_roles, status, hire_employee_id")
          .eq("organization_id", orgId)
          .eq("status", "closed")
          .is("hire_employee_id", null)
          .eq("participant_mode", "roles")
          .order("id")
          .range(a, b),
      ),
      readAll<Parameters<typeof toCoverageCandidate>[0]>((a, b) =>
        supabase
          .from("staff_briefing_participants")
          // Одна строка select'а с экранами (COVERAGE_SELECT): бланк ведомости
          // (200) решает, засчитана ли подпись после смены должности.
          .select(COVERAGE_SELECT)
          .eq("organization_id", orgId)
          .in("status", ["signed", "paper"])
          .eq("staff_briefings.status", "closed")
          .order("id")
          .range(a, b),
      ),
    ]),
  );
  const sickP = early(
    readAll<{
      id: string;
      employee_id: string;
      starts_on: string;
      ends_on: string | null;
      created_at: string;
      created_by: string | null;
      no_certificate_at: string | null;
    }>((from, to) =>
      supabase
        .from("sick_leaves")
        .select("id, employee_id, starts_on, ends_on, created_at, created_by, no_certificate_at, sick_leave_certificates!left(id)")
        .eq("organization_id", orgId)
        .gte("created_at", SICK_CERT_RULE_SINCE)
        .is("no_certificate_at", null)
        .is("sick_leave_certificates", null)
        .order("id")
        .range(from, to),
    ),
  );

  // Невписанный остаток отпуска (спек 01.10): только с 1 декабря по 31 марта —
  // остальные восемь месяцев движок за ним в базу не ходит. Неделя отпуска и
  // земля — как у карточки: неделя компании, земля локации, иначе компании.
  const vacationYear = includeVacation ? vacationReminderYear(today) : null;
  type VacationOrg = { id: string; vacation_week: VacationWeek | null; federal_state: FederalState | null };
  const vacationOrgsP = early<{ data: VacationOrg[] | null; error: { message: string } | null }>(
    vacationYear == null
      ? Promise.resolve({ data: [], error: null })
      : supabase
          .from("organizations")
          .select("id, vacation_week, federal_state")
          .in("id", [...new Set([orgId, companyId])]),
  );

  const [{ data: staffRows }, { data: vehicles }] = await Promise.all([staffP, vehiclesP]);
  const staff = staffRows ?? [];

  // Гроссбух отпуска стартует сразу за сотрудниками — в одной волне с
  // остальными запросами второй волны, а ждут его только в блоке 18.
  const vacationMissingP = early<VacationMissingPerson[]>(
    vacationYear == null
      ? Promise.resolve([])
      : vacationOrgsP
          .then(async ({ data: orgRows, error }) => {
            if (error) throw new Error(`organizations: ${error.message}`);
            const location = orgRows?.find((o) => o.id === orgId);
            const company = orgRows?.find((o) => o.id === companyId) ?? location;
            // Уходит до начала года, за который спрашиваем, — переносить ему нечего.
            const yearStart = `${vacationYear}-01-01`;
            const cutoff = today > yearStart ? today : yearStart;
            const working = staff.filter((e) => {
              const until = e.employed_until as string | null;
              return !until || until >= cutoff;
            });
            const ledgers = await loadVacationLedgers(
              supabase,
              {
                id: orgId,
                timezone: orgTimezone ?? DEFAULT_TIMEZONE,
                vacation_week: company?.vacation_week ?? location?.vacation_week ?? "mon_fri",
                federal_state: location?.federal_state ?? company?.federal_state ?? null,
              },
              working.map((e) => ({
                id: e.id as string,
                created_at: e.created_at as string,
                vacation_days_per_year: (e.vacation_days_per_year as number | null) ?? null,
                vacation_prorated: Boolean(e.vacation_prorated),
                employed_since: e.employed_since as string | null,
                internship_started_on: e.internship_started_on as string | null,
                employed_until: e.employed_until as string | null,
              })),
            );
            const names = new Map(working.map((e) => [e.id as string, e.full_name as string]));
            return vacationMissingPeople(ledgers, names, vacationYear);
          })
          .catch((err) => {
            // Молчание честнее строки с неверным числом: колокольчик не падает
            // из-за отпуска, а карточки по-прежнему говорят «unbekannt».
            console.error("[reminders] остаток отпуска не посчитан", err);
            return [];
          }),
  );

  // ── Вторая волна: запросы по id из первой. ──
  //
  // Госномера АРХИВНЫХ машин для штрафов и ДТП — одним точечным запросом по
  // конкретным id (см. блок 6b). Имена водителей просроченных рекламаций — тоже
  // точечно: водитель мог уйти в архив, а staff выше только действующие.
  // Остаток склада — движения только по позициям с минимумом.
  const liveIds = new Set((vehicles ?? []).map((v) => v.id as string));
  const [fineRowsEarly, accidentRowsEarly, complaintRowsEarly, wsItemsEarly, uhbDueEarly] = await Promise.all([
    finesP,
    accidentsP,
    complaintsP,
    wsItemsP,
    uhbDueP.catch((e) => {
      console.error("[reminders] сроки Warenschaden не прочитаны", e);
      return { data: [] as WarenschadenDueRow[], error: null };
    }),
  ]);
  const archivedIds = [
    ...new Set([
      ...fineRowsEarly.data.map((f) => f.vehicle_id).filter((id): id is string => id !== null),
      ...accidentRowsEarly.data.map((a) => a.vehicle_id),
    ]),
  ].filter((id) => !liveIds.has(id));
  // Срок-«сегодня»/просрочка — по одной и той же функции, что у списка рекламаций.
  const dueComplaints = complaintRowsEarly.data
    .map((c) => ({ c, tone: deadlineState(c, new Date(), today, new Map(), orgTimezone ?? DEFAULT_TIMEZONE).tone }))
    .filter((x) => x.tone === "today" || x.tone === "overdue");
  const overdueComplaints = dueComplaints.map((x) => x.c);
  // Водители рекламаций и требований Warenschaden — одним вызовом функции имён.
  const driverIds = [
    ...new Set(
      [...overdueComplaints.map((c) => c.driver_id), ...uhbDueEarly.data.map((w) => w.driver_id)].filter(
        Boolean,
      ) as string[],
    ),
  ];
  if (wsItemsEarly.error) console.error("[reminders] позиции склада не прочитаны", wsItemsEarly.error.message);
  if (uhbDueEarly.error) console.error("[reminders] сроки Warenschaden не прочитаны", uhbDueEarly.error.message);
  type Rows<T> = { data: T[] | null; error: { message: string } | null };
  const archivedPlatesP = early<Rows<{ id: string; plate_number: string }>>(
    archivedIds.length
      ? supabase.from("vehicles").select("id, plate_number").eq("organization_id", orgId).in("id", archivedIds)
      : Promise.resolve({ data: [], error: null }),
  );
  // Роль claims не читает employees: имена — функцией базы, она сама проверяет право.
  const driversP = early<Map<string, string>>(
    driverIds.length
      ? getComplaintPeopleNames(orgId, driverIds, supabase as never).catch((e) => {
          console.error("[reminders] имена водителей рекламаций не прочитаны", e);
          return new Map<string, string>();
        })
      : Promise.resolve(new Map<string, string>()),
  );
  // Журнал движений растёт бесконечно; остаток — сумма по нему. Без страниц
  // лента и карточка позиции считали три разных числа для одного остатка. Читается
  // весь журнал фирмы (а не по списку id позиций): отрицательный остаток бывает и у
  // позиции без минимума, а длинный `in (...)` упёрся бы в предел адреса запроса.
  const wsMovesP = early(
    wsItemsEarly.data.length
      ? readAll<{ item_id: string; kind: string; quantity: number }>((from, to) =>
          supabase
            .from("workshop_movements")
            .select("item_id, kind, quantity")
            .eq("company_id", companyId)
            .order("id")
            .range(from, to),
        )
      : Promise.resolve({ data: [] as { item_id: string; kind: string; quantity: number }[], error: null }),
  );

  // Регламент читается одной волной (servicePlanP); статус машины в ремонте гасит и «скоро ТО»
  // (блок 1), и пункты регламента (1б) — см. SERVICE_QUIET_STATUSES.
  let servicePlanRes: Awaited<typeof servicePlanP> | null = null;
  try {
    servicePlanRes = await servicePlanP;
  } catch (e) {
    // Пока миграция 143 не в облаке — лента не должна падать из-за регламента.
    console.error("[reminders] service plan skipped:", e);
  }
  const serviceQuiet = (v: { status?: string | null }) => SERVICE_QUIET_STATUSES.has(v.status ?? "");

  // 1. Service due (km until service <= threshold).
  for (const v of vehicles ?? []) {
    if (serviceQuiet(v)) continue;
    // Без первого ТО напоминания нет: счётчик считался бы от нулевого пробега последнего
    // ТО, и у каждой машины из импорта в ленте висело бы «скоро ТО» на пустом месте
    // (решение владельца 22.09).
    if (!hasServiceBase(v.last_service_odometer)) continue;
    const kmUntil = v.last_service_odometer + v.service_interval_km - v.current_odometer;
    if (kmUntil <= SERVICE_SOON) {
      out.push({
        key: `service-${v.id}`,
        category: "service",
        title: vehicleTitle(v.plate_number, v.make, v.model),
        detail: `${Math.max(kmUntil, 0)} km`,
        href: `/fleet/${v.id}`,
        severity: kmUntil <= SERVICE_URGENT ? "red" : "yellow",
        actionRequired: true,
      });
    }
  }

  // 1б. Регламент обслуживания (143): ремень, масло, фильтр — по модели.
  // Категория та же, что у ТО (`service`), и это не экономия, а решение: все
  // сроки одной машины должны приходить в ОДНУ голову, иначе тот, кто ставит
  // её в тур, не знает, что её ждут в сервисе (решение владельца 14.09).
  try {
    // Регламент живёт на компании (companyId выше): у локации своего нет (143).
    const [{ data: planItems }, { data: planPoints }] = servicePlanRes ?? [{ data: [] }, { data: [] }];
    const items = (planItems ?? []) as ServicePlanItem[];
    if (items.length) {
      const pointOf = new Map(
        ((planPoints ?? []) as VehicleServicePoint[]).map((p) => [`${p.vehicle_id}:${p.item_id}`, p]),
      );
      for (const v of vehicles ?? []) {
        // Машина в ремонте — работа уже ведётся, напоминать не о чем.
        if (serviceQuiet(v)) continue;
        const lite = { id: v.id, make: v.make, model: v.model, year: v.year, current_odometer: v.current_odometer };
        for (const item of items) {
          if (!itemAppliesTo(item, lite)) continue;
          const key = `${v.id}:${item.id}`;
          const due = dueFor(item, pointOf.get(key) ?? null, v.current_odometer, today);
          if (due.state !== "due" || due.severity === "green") continue;
          out.push({
            key: `plan-${key}`,
            category: "service",
            title: vehicleTitle(v.plate_number, v.make, v.model),
            detail: `${item.title} · ${due.kmLeft! >= 0 ? `${due.kmLeft} km` : `−${Math.abs(due.kmLeft!)} km`}`,
            href: `/fleet/${v.id}`,
            severity: due.severity,
            actionRequired: true,
          });
        }
      }
    }
  } catch (e) {
    // Пока миграция 143 не в облаке — лента не должна падать из-за регламента.
    console.error("[reminders] service plan skipped:", e);
  }

  // 2. (KEP-Ausweis как документ убран 12.09, миграция 126.)

  // 3. Рекламации по сроку ответа Auftraggeber: сегодня — жёлтые, просроченные — красные.
  const driverName = await driversP;
  for (const { c, tone } of dueComplaints) {
    out.push({
      key: `complaint-${c.id}`,
      category: "complaint",
      title: c.client_task_no || c.parcel_number || "",
      detail: "",
      detailKey: tone === "today" ? "complaintDueTodayDetail" : "complaintOverdueDetail",
      detailParams: {
        tour: c.client_tour_no || "—",
        driver: (c.driver_id && driverName.get(c.driver_id)) || "—",
      },
      href: `/complaints/${c.id}`,
      severity: tone === "today" ? "yellow" : "red",
      actionRequired: true,
    });
  }

  // 3б. Warenschaden: срок поиска посылки и «подвести итог месяца» (267).
  try {
    const [monthClaims, paid] = await Promise.all([uhbMonthClaimsP, uhbPaidP]);
    if (monthClaims.error) throw new Error(monthClaims.error.message);
    if (paid.error) throw new Error(paid.error.message);
    const claimMonths = new Set(
      monthClaims.data.map((r) => r.received_on?.slice(0, 7)).filter(Boolean) as string[],
    );
    const paidMonths = new Set(((paid.data ?? []) as { month: string }[]).map((r) => r.month.slice(0, 7)));
    // Праздники нужны только «последнему рабочему дню»: землю фирмы читаем лишь в
    // последнюю неделю месяца и когда в нём есть требования — остальным опросам это лишнее.
    let holidays: ReadonlyMap<string, unknown> = new Map();
    if (claimMonths.has(uhbCurMonth) && !paidMonths.has(uhbCurMonth) && mayBeLastWorkingDay(today)) {
      const { data: states, error } = await supabase
        .from("organizations")
        .select("id, federal_state")
        .in("id", [...new Set([orgId, companyId])]);
      if (error) throw new Error(error.message);
      const rows = (states ?? []) as { id: string; federal_state: string | null }[];
      const state = resolveFederalState(
        rows.find((o) => o.id === orgId),
        rows.find((o) => o.id === companyId),
      );
      const year = Number(today.slice(0, 4));
      holidays = holidaysBetween(year, year, state);
    }
    out.push(
      ...warenschadenReminderItems({
        due: uhbDueEarly.data,
        today,
        holidays,
        timeZone: orgTimezone ?? DEFAULT_TIMEZONE,
        names: driverName,
        claimMonths,
        paidMonths,
      }),
    );
  } catch (e) {
    // Лента не падает из-за одного раздела: строк Warenschaden в этот раз просто нет.
    console.error("[reminders] Warenschaden skipped:", e instanceof Error ? e.message : e);
  }

  // 4. Перерасход по месячным записям топлива убран вместе со старым учётом по машинам
  // (спек 2026-10-11, решение 8); про топливо теперь одна строка — блок 21 ниже.

  // 5. Открытые задачи на авто (просроченные — красные).
  const tasks = await tasksP;
  for (const tk of tasks) {
    const overdue = tk.due_date != null && tk.due_date < today;
    out.push({
      key: `task-${tk.id}`,
      category: "task",
      title: vehicleTitle(tk.plate_number, tk.make, tk.model) || tk.title,
      detail: tk.title,
      href: `/fleet/${tk.vehicle_id}`,
      severity: overdue ? "red" : "yellow",
      actionRequired: true,
    });
  }

  // 6. Документы авто: истекают/истекли + отсутствует прописка (Zulassung).
  // Подписи те же, что в карточке машины.
  const VDOC_NAME_KEY: Record<string, string> = {
    registration: "vdocRegistration",
    accounting_control: "vdocAccounting",
    insurance: "vdocInsurance",
    tuv_hu: "vdocTuvHu",
    leasing: "vdocLeasing",
    warranty: "vdocWarranty",
    maintenance_package: "vdocMaintenancePackage",
    other: "otherDoc",
  };
  // Гарантия и пакет: за месяц, чтобы успеть загнать на ремонт; истёкшие — не
  // в ленте (как гарантии работ), иначе после переноса 123 сотня машин 2019
  // года засыпала бы колокольчик красным без действия. Набор типов общий с
  // плитками карточки (`SERVICE_DOC_TYPES`).
  const serviceSoonCutoff = addDays(today, 30);

  const { data: vDocs } = await vDocsP;
  const docSoonCutoff = addDays(today, DOC_SOON_DAYS);
  const fleetById = new Map(
    (vehicles ?? []).map((v) => [v.id, vehicleTitle(v.plate_number, v.make, v.model)]),
  );
  const hasRegistration = new Set<string>();
  // Продление документа — новая строка; старая остаётся историей и не тревожит
  // (правило общее с карточкой и шкалой ПК, `currentVehicleDocs`).
  const currentDocs = new Set(currentVehicleDocs(vDocs ?? []));
  for (const d of vDocs ?? []) {
    if (d.doc_type === "registration") hasRegistration.add(d.vehicle_id);
    if (!fleetById.has(d.vehicle_id)) continue; // только активные авто
    if (!currentDocs.has(d)) continue; // без срока или вытеснен новым сроком того же типа
    if (SERVICE_DOC_TYPES.has(d.doc_type)) {
      if (!d.expires_on || d.expires_on < today || d.expires_on > serviceSoonCutoff) continue;
      out.push({
        key: `vdoc-${d.id}`,
        category: "document",
        title: fleetById.get(d.vehicle_id) ?? "",
        detail: "",
        detailKey: VDOC_NAME_KEY[d.doc_type],
        detailDate: d.expires_on,
        href: `/fleet/${d.vehicle_id}`,
        severity: "yellow",
        actionRequired: true,
      });
      continue;
    }
    // Техосмотр (10.12) — как огнетушитель: за месяц жёлтым, за неделю и после
    // истечения красным (`fxTone`). Прочие документы — прежнее окно 60 дней.
    if (d.doc_type === "tuv_hu" && d.expires_on) {
      const tone = fxTone(d.expires_on, today);
      if (tone === "ok") continue;
      out.push({
        key: `vdoc-${d.id}`,
        category: "document",
        title: fleetById.get(d.vehicle_id) ?? "",
        detail: "",
        detailKey: VDOC_NAME_KEY[d.doc_type] ?? "otherDoc",
        detailDate: d.expires_on,
        href: `/fleet/${d.vehicle_id}`,
        severity: tone === "red" ? "red" : "yellow",
        actionRequired: true,
      });
      continue;
    }
    if (d.expires_on && d.expires_on <= docSoonCutoff) {
      const expired = d.expires_on < today;
      out.push({
        key: `vdoc-${d.id}`,
        category: "document",
        title: fleetById.get(d.vehicle_id) ?? "",
        // Без названия документа строка читалась как «что-то истекло»: у машины
        // их несколько, а просроченная страховка и просроченный ТÜV — разные
        // по тяжести вещи.
        detail: "",
        detailKey: VDOC_NAME_KEY[d.doc_type] ?? "otherDoc",
        detailDate: d.expires_on,
        href: `/fleet/${d.vehicle_id}`,
        severity: expired ? "red" : "yellow",
        actionRequired: true,
      });
    }
  }
  // 6a. Полисы из реестра страховок. Два срока: полис истекает — и отдельно
  // Kündigungsfrist, после которого договор молча продлевается на год. Второй
  // для немецкого рынка важнее: пропустил — платишь ещё год.
  //
  // Запрос RLS-scoped: у кого нет модуля «Страховки», тот и строк не увидит.
  const { data: policies } = await policiesP;

  for (const p of policies ?? []) {
    // Полис на архивную машину не тревожит: сама машина уже вне работы.
    if (p.scope === "vehicle" && p.vehicle_id && !fleetById.has(p.vehicle_id)) continue;
    // Вид полиса: своя пометка («прочее») — готовый текст, остальные — ключ
    // словаря, который переводится у зрителя.
    const kindKey =
      p.kind === "other" && p.kind_note
        ? null
        : (insuranceKindInfo(p.kind)?.labelKey ?? "optionOther");
    // Что именно застраховано: машина по госномеру, иначе — сам вид полиса.
    const plate = p.scope === "vehicle" && p.vehicle_id ? fleetById.get(p.vehicle_id) : undefined;
    const subject = plate ?? (kindKey ? "" : (p.kind_note as string));
    const subjectKey = plate ? undefined : (kindKey ?? undefined);
    // Уточнение вида (29.10): «Betriebshaftpflicht – Büro» — иначе три полиса одного вида
    // в ленте неотличимы. Вид переводится у зрителя, приписка — как написали.
    const note = !plate && kindKey && p.kind_note ? String(p.kind_note).trim() : "";

    for (const d of policyDeadlines(p, today)) {
      out.push({
        key: `policy-${d.kind}-${p.id}`,
        category: "insurance",
        title: subject,
        titleKey: note ? "insTitleWithNote" : subjectKey,
        ...(note && kindKey ? { titleParams: { kind: { key: kindKey }, note } } : {}),
        detail: "",
        detailKey: d.kind === "notice" ? "insNoticeDue" : "insPolicyExpires",
        detailDate: d.date,
        href: `/insurance/${p.id}`,
        severity: d.severity,
        actionRequired: true,
      });
    }
  }

  // 6b. Штрафы: срок ответа органу и срок оплаты (162). Запрос RLS-scoped —
  // у кого нет модуля «ДТП и штрафы», тот и строк не увидит.
  //
  // Срок Anhörungsbogen календарный — «сегодня» в поясе фирмы (todayLocal выше).
  // `fines` — растущая таблица (письма приходят месяцами), поэтому только
  // `readAll`: PostgREST режет выборку на тысяче строк со статусом 200.
  // Заведомо закрытые (ошибочные и оплаченные) отсекаем уже в запросе — их
  // `fineDeadlines` всё равно гасит, но возить их через сеть незачем.
  const fineRows = fineRowsEarly;
  if (fineRows.error) console.error("[reminders] штрафы не прочитаны", fineRows.error.message);
  // Номера АРХИВНЫХ машин — отдельным точечным запросом по конкретным id (вторая
  // волна выше, общий для штрафов и ДТП). `fleetById` собран только из живых:
  // остальным блокам архивные не нужны, и снимать там фильтр значило бы тащить
  // проданный парк во все напоминания. А у штрафа машина бывает уже продана —
  // письмо приходит месяцами позже, срок ответа органу при этом живой. Строка
  // «ответь до пятницы» без госномера бесполезна: по какой машине отвечать,
  // человек не узнает.
  const archivedPlates = new Map<string, string>();
  {
    const { data: archived, error: archivedError } = await archivedPlatesP;
    if (archivedError) console.error("[reminders] номера архивных машин не прочитаны", archivedError.message);
    for (const v of archived ?? []) archivedPlates.set(v.id as string, v.plate_number as string);
  }
  out.push(
    ...fineReminders({
      fines: fineRows.data.map((f) => ({
        ...f,
        plate:
          (f.vehicle_id ? (fleetById.get(f.vehicle_id) ?? archivedPlates.get(f.vehicle_id)) : undefined) ??
          f.plate_text ??
          "",
      })),
      today: todayLocal,
    }),
  );

  // 6c. ДТП: срок сообщения страховой (164). Запрос RLS-scoped — у кого нет
  // модуля «ДТП и штрафы», тот и строк не увидит.
  //
  // Пояс фирмы, не UTC: день ДТП считается тем же todayLocal/dateIn, что и
  // сроки штрафов выше. Машина после ДТП часто уже в архиве (списали), поэтому
  // госномер добирается тем же точечным запросом, что у штрафов.
  const accidentRows = accidentRowsEarly;
  if (accidentRows.error) console.error("[reminders] ДТП не прочитаны", accidentRows.error.message);
  out.push(
    ...accidentReminders({
      accidents: accidentRows.data.map((a) => ({
        id: a.id,
        plate: fleetById.get(a.vehicle_id) ?? archivedPlates.get(a.vehicle_id) ?? "",
        // День ДТП — dateIn момента в поясе фирмы, не UTC-срез: столкновение
        // в 23:50 по Берлину иначе получило бы срок на сутки раньше.
        occurredDay: dateIn(a.occurred_at, orgTimezone),
        insurer_reported_on: a.insurer_reported_on,
        voided_at: a.voided_at,
      })),
      today: todayLocal,
    }),
  );

  // Отсутствует прописка (Zulassung, обязательна в Германии) — одна агрегированная
  // строка, чтобы не превращать ленту во флуд при пустых документах.
  const missingReg = [...fleetById.keys()].filter((id) => !hasRegistration.has(id));
  if (missingReg.length > 0) {
    out.push({
      key: "vdoc-missing-reg",
      category: "document",
      title: "Zulassung",
      detail: String(missingReg.length),
      href: "/fleet",
      severity: "red",
      actionRequired: true,
    });
  }

  // 7. Дни рождения сотрудников (информационное).
  const birthdayEmps = staff.filter((e) => e.birth_date != null);
  for (const e of birthdayEmps ?? []) {
    if (isBirthdaySoon(e.birth_date, today, BIRTHDAY_WINDOW_DAYS)) {
      out.push({
        key: `birthday-${e.id}`,
        category: "birthday",
        title: e.full_name,
        detail: "",
        detailDate: e.birth_date ?? undefined,
        href: `/employees/${e.id}`,
        severity: "yellow",
        actionRequired: false,
      });
    }
  }

  // 8. Обход авто: просрочен или подходит срок — напоминания за 10/5/1 день.
  const inspections = await inspectionsP;
  for (const r of inspections) {
    // Срок календарный (№365): при интервале 1 мес. машина, проверенная 30.11, ждёт
    // обхода уже 01.12. Проверенную в ЭТОМ месяце «скоро» не пугаем — за месяц она
    // закрыта, а 1 числа станет «нужен обход» сама.
    const doneThisMonth = r.lastInspectedOn != null && r.lastInspectedOn.slice(0, 7) === todayLocal.slice(0, 7);
    const upcoming = !doneThisMonth && r.daysUntil != null && r.daysUntil > 0 && r.daysUntil <= 10;
    if (!r.due && !upcoming) continue;
    const overdue = r.due; // просрочен или ещё не осматривался
    const severity: ReminderSeverity =
      overdue || (r.daysUntil != null && r.daysUntil <= 1) ? "red" : "yellow";
    out.push({
      key: `inspection-${r.vehicleId}`,
      category: "inspection",
      title: vehicleTitle(r.plateNumber, r.make, r.model),
      detail: "",
      detailDate: r.nextDue ?? r.lastInspectedOn ?? undefined,
      href: `/inspection/${r.vehicleId}`,
      severity,
      actionRequired: overdue || (r.daysUntil != null && r.daysUntil <= 1),
      daysUntil: r.due ? (r.daysUntil ?? null) : r.daysUntil,
    });
  }
  // 8a. Огнетушитель (211): срок проверки с наклейки — за месяц жёлтым, за неделю и
  // после истечения красным. Ключ со сроком: скрытое напоминание о старой наклейке
  // не прячет следующую. Адресат — ответственный за парк (категория «inspection»).
  for (const r of inspections) {
    if (!r.fxDue) continue;
    const tone = fxTone(r.fxDue, today);
    if (tone === "ok") continue;
    out.push({
      key: `fx-${r.vehicleId}-${r.fxDue}`,
      category: "inspection",
      title: vehicleTitle(r.plateNumber, r.make, r.model),
      detail: "",
      detailKey: "fxReminder",
      detailDate: r.fxDue,
      href: `/inspection/${r.vehicleId}`,
      severity: tone === "red" ? "red" : "yellow",
      actionRequired: tone === "red",
      // Без daysUntil: у категории «inspection» он переключает подпись на «Обход ·
      // через N дн.», и строка огнетушителя читалась бы вторым обходом той же машины.
    });
  }
  // 8b. Нет в машине (10.12): огнетушитель, сетка, папка водителя не отмечены в
  // последнем обходе. Ключ — машина + набор + начало серии: скрытая строка не
  // всплывает на каждом новом обходе с той же нехваткой, а новая нехватка — всплывает.
  for (const r of inspections) {
    if (!r.missing) continue;
    out.push({
      key: missingKey(r.vehicleId, r.missing),
      category: "inspection",
      title: vehicleTitle(r.plateNumber, r.make, r.model),
      detail: "",
      detailKey: "attnMissing",
      detailParams: { items: { keys: r.missing.items.map((k) => EQUIPMENT_LABEL_KEY[k]) } },
      href: `/inspection/${r.vehicleId}`,
      severity: "red",
      actionRequired: true,
    });
  }

  // 9. Marktzugang: три трекера (BNetzA / PQ-KEP / договор) и регистрация.
  out.push(...(await maP));

  // 10. Осмотры повреждений без подписи проверяющего — зафиксированы мастером
  // замены авто (одна подпись водителя, без виновника/оценки, см. 077) и
  // ждут дозаполнения на /fleet/[id]/damage. getReminders вызывается из
  // layout.tsx на КАЖДОЙ странице — без окна по дате запрос тянул бы все
  // submitted-осмотры вложенными подписями за всю историю парка (078-ревью).
  // Окно 90 дней заодно убирает вечно висящие напоминания по старым осмотрам.
  // Окно считается в первой волне (inspectionCutoff).
  const { data: incompleteInspRaw } = await damageP;
  for (const insp of (incompleteInspRaw ?? []) as unknown as {
    id: string;
    vehicle_id: string;
    origin?: "inspection" | "transfer";
    vehicle: { plate_number: string; make: string; model: string; is_archived: boolean } | null;
    signatures: { role: string }[];
  }[]) {
    if (!insp.vehicle || insp.vehicle.is_archived) continue;
    if (!damageNeedsCompletion(insp)) continue;
    out.push({
      key: `damage-${insp.id}`,
      category: "damage",
      title: vehicleTitle(insp.vehicle.plate_number, insp.vehicle.make, insp.vehicle.model),
      detail: "",
      href: `/fleet/${insp.vehicle_id}/damage`,
      severity: "yellow",
      actionRequired: true,
    });
  }

  // Red first.
  // 11. Мастерская: остаток ниже минимума и отрицательный остаток. Подпись здесь
  // языконезависимая — «3 / min 5», — поэтому ключей словаря ей не нужно.
  // Склад один на фирму (246): строка одна на позицию, а не по строке на локацию.
  // Движения — весь журнал фирмы (вторая волна, wsMovesP).
  const wsMovesRes = await wsMovesP;
  if (wsMovesRes.error) console.error("[reminders] движения склада не прочитаны", wsMovesRes.error.message);
  const wsItems = wsItemsEarly.error ? [] : wsItemsEarly.data;
  // Журнал не прочитан — остаток неизвестен: молчим, а не насчитываем «ниже минимума» от нуля.
  if (wsItems.length && !wsMovesRes.error) {
    const byItem = new Map<string, number>();
    for (const m of wsMovesRes.data) {
      const delta = m.kind === "in" ? Number(m.quantity) : -Number(m.quantity);
      byItem.set(m.item_id, (byItem.get(m.item_id) ?? 0) + delta);
    }
    for (const it of wsItems) {
      // Сумма дробных количеств в JS копит хвост (0,3 − 0,1 − 0,2 = −2,8e-17): без округления
      // позиция ровно в нуле получала бы жёлтую строку. Округляем до сотых ДО любого сравнения;
      // `stockBalance` (workshop/logic.ts) сам не округляет — ему стоило бы.
      const balance = roundStock(byItem.get(it.id) ?? 0);
      if (balance < 0) {
        // Расхода больше, чем прихода: закупку не внесли. Это важнее «ниже минимума».
        out.push({
          key: `stock-negative-${it.id}`,
          category: "stock",
          title: it.name,
          // Остаток числом — запятую или точку ставит локаль зрителя (`reminderDetail`):
          // до двух знаков без хвостовых нулей.
          detail: "",
          detailNumber: balance,
          detailDigits: stockDigits(balance),
          detailKey: "wsStockNegative",
          href: `/workshop/stock/${it.id}`,
          severity: "yellow",
          actionRequired: true,
        });
        continue;
      }
      const min = Number(it.min_quantity ?? 0);
      if (!(min > 0) || balance >= min) continue;
      out.push({
        key: `stock-${it.id}`,
        category: "stock",
        title: it.name,
        detail: `${balance} / min ${min}`,
        href: `/workshop/stock/${it.id}`,
        severity: "yellow",
        actionRequired: true,
      });
    }
  }

  // 12. Гарантии: истекают в ближайшие 30 дней (работы из ремонтов + активное
  // оборудование). Уже истёкшие в колокольчик не сыпем: истёкшая гарантия на работу видна в
  // карточке ремонта и в списке ремонтов, гарантия оборудования — в самом предмете.
  const [warrRepairsRes, wsEquipRes] = await warrantyP;
  if (warrRepairsRes.error) console.error("[reminders] гарантии работ не прочитаны", warrRepairsRes.error.message);
  const warrRepairs = warrRepairsRes.error ? [] : warrRepairsRes.data;
  if (wsEquipRes.error) console.error("[reminders] оборудование не прочитано", wsEquipRes.error.message);
  const wsEquip = wsEquipRes.error ? [] : wsEquipRes.data;
  // Машину чужой локации RLS не отдаёт, и строка шла без номера («Гарантия на работу»).
  // Номер и модель такой машины даёт функция мастерской — получатель с правом «Мастерская»
  // видит её и в самом ремонте. Запрос — только когда такая строка есть.
  const foreignVehicles = new Map<string, WarrantyVehicle>();
  if (warrRepairs.some((r) => !embeddedOne(r.vehicle))) {
    const { data: fleet, error: fleetError } = await supabase.rpc("workshop_repair_vehicles", { p_company: companyId });
    if (fleetError) console.error("[reminders] машины мастерской не прочитаны", fleetError.message);
    for (const v of (fleet ?? []) as { vehicle_id: string; plate: string; make: string; model: string }[]) {
      foreignVehicles.set(v.vehicle_id, { plate_number: v.plate, make: v.make, model: v.model });
    }
  }
  for (const r of warrRepairs) {
    const vehicle = embeddedOne(r.vehicle) ?? foreignVehicles.get(r.vehicle_id) ?? null;
    out.push({
      key: `warranty-repair-${r.id}`,
      category: "warranty",
      title: vehicle ? vehicleTitle(vehicle.plate_number, vehicle.make, vehicle.model) : "",
      titleKey: vehicle ? undefined : "wsWarrantyWorks",
      detail: "",
      detailKey: "wsWarrantyUntil",
      detailDate: r.work_warranty_until,
      href: `/workshop/repairs/${r.id}`,
      severity: "yellow",
      actionRequired: false,
      daysUntil: wsDaysUntil(r.work_warranty_until, today),
    });
  }

  // 13. UVV-проверки оборудования: первая не проведена / скоро / просрочена.
  const wsChecksRes = await wsChecksP;
  if (wsChecksRes.error) console.error("[reminders] проверки оборудования не прочитаны", wsChecksRes.error.message);
  const wsChecks = wsChecksRes.data;
  // Журнал одной единицы, новые сверху: срок — от последней ПРОЙДЕННОЙ проверки,
  // последняя с замечаниями — открытый дефект (M4, 27.09; правило `uvvState`).
  const checksByEq = new Map<string, { checked_on: string; result: string }[]>();
  // Отменённые проверки и сами отмены в срок не идут (255, `liveChecks`).
  for (const c of wsLiveChecks(
    (wsChecks ?? []) as { id: string; voids_id: string | null; equipment_id: string; checked_on: string; result: string }[],
  )) {
    const list = checksByEq.get(c.equipment_id) ?? [];
    list.push(c);
    checksByEq.set(c.equipment_id, list);
  }
  for (const eq of (wsEquip ?? []) as {
    id: string;
    name: string;
    warranty_until: string | null;
    uvv_interval_months: number | null;
    status: string;
    created_at: string;
  }[]) {
    if (eq.warranty_until && eq.warranty_until >= today && eq.warranty_until <= warrantyCutoff) {
      out.push({
        key: `warranty-equipment-${eq.id}`,
        category: "warranty",
        title: eq.name,
        detail: "",
        detailKey: "wsWarrantyUntil",
        detailDate: eq.warranty_until,
        href: "/workshop/equipment",
        severity: "yellow",
        actionRequired: false,
        daysUntil: wsDaysUntil(eq.warranty_until, today),
      });
    }
    if (!eq.uvv_interval_months) continue;
    // Журнал проверок не прочитан — «первая проверка не проведена» было бы враньём.
    if (wsChecksRes.error) continue;
    const uvv = wsUvvState(
      checksByEq.get(eq.id) ?? [],
      eq.uvv_interval_months,
      today,
      eq.created_at ? dateIn(eq.created_at, orgTimezone) : null,
    );
    const next = uvv.nextCheckOn;
    // По виду состояния, а не по наличию срока (T4, 27.09): у единицы без пройденной
    // проверки срок теперь есть (от первой записи или дня заведения), и проверка
    // `!next` перестала бы звать на первую проверку. Просрочка — красным и важнее
    // дефекта; дефект держит напоминание до пройденной проверки.
    if (uvv.kind === "overdue" && next) {
      out.push({
        key: `uvv-${eq.id}`,
        category: "uvv",
        title: eq.name,
        detail: "",
        detailKey: "wsCheckOverdue",
        detailDate: next,
        href: "/workshop/equipment",
        severity: "red",
        actionRequired: true,
        daysUntil: wsDaysUntil(next, today),
      });
    } else if (uvv.kind === "defect_open" && uvv.defectOn) {
      out.push({
        key: `uvv-${eq.id}`,
        category: "uvv",
        title: eq.name,
        detail: "",
        detailKey: "wsUvvDefectReminder",
        detailDate: uvv.defectOn,
        href: "/workshop/equipment",
        severity: "yellow",
        actionRequired: true,
      });
    } else if (uvv.kind === "first_due") {
      out.push({
        key: `uvv-${eq.id}`,
        category: "uvv",
        title: eq.name,
        detail: "",
        detailKey: "wsCheckFirstDue",
        href: "/workshop/equipment",
        severity: "yellow",
        actionRequired: true,
      });
    } else if (uvv.kind === "due_soon" && next) {
      out.push({
        key: `uvv-${eq.id}`,
        category: "uvv",
        title: eq.name,
        detail: "",
        detailKey: "wsNextCheck",
        detailDate: next,
        href: "/workshop/equipment",
        severity: "yellow",
        actionRequired: true,
        daysUntil: wsDaysUntil(next, today),
      });
    }
  }

  // 14. Топливные карты: срок истекает в ближайшие 30 дней или уже вышел, а
  // также утерянные/заблокированные — их надо перевыпустить.
  const { data: cards } = await cardsP;
  for (const c of (cards ?? []) as {
    id: string; card_number: string; valid_until: string | null; status: string;
  }[]) {
    if (c.status === "lost" || c.status === "blocked") {
      out.push({
        key: `card-${c.id}`,
        category: "card",
        title: c.card_number,
        detail: "",
        detailKey: c.status === "lost" ? "fcStLost" : "fcStBlocked",
        href: `/cards/registry/${c.id}`,
        severity: "yellow",
        actionRequired: true,
      });
      continue;
    }
    if (!c.valid_until) continue;
    const days = wsDaysUntil(c.valid_until, today);
    if (days < 0) {
      out.push({
        key: `card-${c.id}`,
        category: "card",
        title: c.card_number,
        detail: "",
        detailKey: "fcRemExpired",
        detailParams: { number: c.card_number },
        href: `/cards/registry/${c.id}`,
        severity: "red",
        actionRequired: true,
        daysUntil: days,
      });
    } else if (days <= 30) {
      out.push({
        key: `card-${c.id}`,
        category: "card",
        title: c.card_number,
        detail: "",
        detailKey: "fcRemExpiring",
        detailParams: { number: c.card_number, days: String(days) },
        href: `/cards/registry/${c.id}`,
        severity: "yellow",
        actionRequired: true,
        daysUntil: days,
      });
    }
  }

  // 14a. Digitaler Fahrzeugschein (283): копии без выдачи и без подтверждения,
  // копии у незакреплённых и ушедших, сгорающий QR-код, списанная машина.
  {
    const [dfzRows, dfzEvents] = await Promise.all([dfzP, dfzEventsP]);
    if (dfzRows.error) console.error("[reminders] DFZ не прочитан", dfzRows.error.message);
    if (dfzEvents.error) console.error("[reminders] журнал DFZ не прочитан", dfzEvents.error.message);
    const dfzVehicles = new Map<string, DfzReminderInput["vehicles"][number]>();
    // Люди — и держатели копий из журнала, и закреплённые водители (для «водитель ушёл —
    // dfz-missing молчит»). Связь читается под RLS по всем локациям, где человек читает
    // сотрудников; не отдала — строка скажет «Сотрудник другой локации», а не пусто.
    const dfzEmployees = new Map<string, DfzReminderInput["employees"][number]>();
    for (const r of dfzRows.data) {
      const v = embeddedOne(r.vehicle);
      if (!v) continue;
      const { driver, ...vehicle } = v;
      dfzVehicles.set(vehicle.id, vehicle);
      const d = embeddedOne(driver);
      if (d) dfzEmployees.set(d.id, d);
    }
    for (const e of dfzEvents.data) {
      const emp = embeddedOne(e.employee);
      if (emp) dfzEmployees.set(emp.id, emp);
    }
    out.push(
      ...dfzReminders({
        today,
        dfz: dfzRows.data,
        events: dfzEvents.data,
        vehicles: [...dfzVehicles.values()],
        employees: [...dfzEmployees.values()],
      }),
    );
  }

  // 15. Приём на работу: конец стажировки, решение по человеку и незакрытые
  // пункты чек-листа. Отдельной группой, а не вперемешку со сроками ТО:
  // «оформить человека» и «поменять масло» — разговоры к разным людям и с
  // разной ценой промедления.
  const newcomers = staff;
  // Ответственных и сроков нет (12.09): напоминание — одно на новичка,
  // «не закрыто N», уходит владельцу компании. Колонка, ограниченная
  // должностями (171), считается только людям этих должностей — как в карточке:
  // иначе бухгалтеру капало бы «не закрыто 7» по списку, которого он не видит.
  const [{ data: obItems, error: obItemsErr }, { data: obGroups, error: obGroupsErr }] = await onboardingP;
  // Отказ любой из двух выборок — молчим про приём целиком, а не считаем по половине
  // данных. Пустая настройка колонок значит «положено всем», и на сбое чтения лента
  // насчитала бы бухгалтеру «не закрыто 7» по списку, которого в его карточке нет:
  // карточка на том же сбое честно падает (`onboarding-query.ts`), а лента врала бы
  // уверенным числом. Разошедшиеся экраны на одних данных — отдельный урок 14.09.
  const obReadable = !obItemsErr && !obGroupsErr;
  if (!obReadable) {
    console.error("[reminders] onboarding read:", obItemsErr?.message ?? obGroupsErr?.message);
  }
  const obDefs = (obItems ?? []).map((i) => ({
    key: i.key as string,
    active: true,
    group: (i.item_group === "office" ? "office" : "field") as OnboardingGroup,
    introducedAt: (i.introduced_at as string | null) ?? null,
  }));
  const obGroupRoles: OnboardingGroupRoles = { field: [], office: [] };
  for (const row of obGroups ?? []) {
    const group = (row.item_group === "office" ? "office" : "field") as OnboardingGroup;
    obGroupRoles[group] = ((row.roles as string[] | null) ?? []).filter(isJobRole);
  }

  for (const e of obReadable ? (newcomers ?? []) : []) {
    const id = e.id as string;
    const name = e.full_name as string;
    // Незакрытые пункты — только по НОВИЧКАМ. У компании, которая завела
    // систему на действующем штате, чек-лист пуст у всех разом: без этого
    // окна лента получает по строке на каждого сотрудника и тонет, а вместе с
    // ней тонут сроки ТО и страховок. Задним числом эти галочки всё равно
    // никто не проставит.
    // Окно от ПОЗДНЕЙ из двух дат: контракт после долгой практики — снова новичок
    // для пунктов приёма (машина, карта, тур), а не человек «с апреля».
    const startedAt = newcomerSince(e);
    if (!startedAt || startedAt < ONBOARDING_WINDOW) continue;
    // Ушедший (employed_until в прошлом, не архивирован) и ещё не начавший —
    // не новички: как isIntern и headcount, не как раньше здесь.
    if (startedAt > today) continue;
    const until = e.employed_until as string | null;
    if (until && until < today) continue;

    const state = (e.onboarding as Record<string, unknown>) ?? {};
    // Пункт, появившийся после полного оформления человека (204), ему не положен —
    // иначе у оформленного на 100 % выросло бы «не закрыто 1» (решение владельца 28.09).
    const open = requiredItems(
      applicableItems(obDefs, (e.job_role as string | null) ?? null, obGroupRoles),
      state,
      // Время первой отметки (205): снятая и снова поставленная галочка не отнимает освобождение.
      (e.onboarding_first_marks as Record<string, unknown> | null) ?? {},
    ).filter(
      (d) => !state[d.key],
    ).length;
    if (!open) continue;
    out.push({
      key: `onboarding-open-${id}`,
      category: "onboarding",
      title: name,
      detail: "",
      detailKey: "remOnboardingOpen",
      detailParams: { name, count: String(open) },
      href: `/employees/${id}`,
      severity: "yellow",
      actionRequired: true,
    });
  }

  // 16. Годовой инструктаж: просрочен, не проведён ни разу, истекает. Строка —
  // ОДНА НА ГРУППУ (расчёт в briefing-block.ts): через год после первого
  // инструктажа краснеют разом все водители, и лента из пятидесяти одинаковых
  // строк утопила бы сроки ТО и страховок.
  //
  // Обе таблицы растут из года в год (ведомости — append-only улика), поэтому
  // readAll: голый select молча отдал бы первую тысячу строк, и охват части
  // людей выглядел бы отсутствующим.
  const [briefingRows, coverageRows] = await briefingsP;
  if (briefingRows.error) console.error("[reminders] инструктажи не прочитаны", briefingRows.error.message);
  if (coverageRows.error) console.error("[reminders] охват не прочитан", coverageRows.error.message);
  out.push(
    ...briefingReminders({
      staff: staff.map((e) => ({
        id: e.id as string,
        job_role: e.job_role as JobRole,
        is_active: true, // выборка сотрудников уже исключает архивных
        birth_date: e.birth_date as string | null,
        employed_since: e.employed_since as string | null,
        internship_started_on: e.internship_started_on as string | null,
        employed_until: e.employed_until as string | null,
        archived_at: e.archived_at as string | null,
        // С какого дня в должности (200): первый год темы 8 у переведённого в
        // водители считается от смены должности (DT5).
        job_role_since: (e.job_role_since as string | null | undefined) ?? null,
      })),
      briefings: briefingRows.data,
      coverage: coverageRows.data.map(toCoverageCandidate),
      today,
    }),
  );

  // 17. Больничный без скана Krankenschein (186). Только записи после выпуска
  // правила и не задним числом (sickCertState), только действующие сотрудники —
  // у архивного человека бумаги дособирать некому (qa/decisions.md). Сканы —
  // анти-соединением «строк сканов нет»: под правами автопарка RLS их не
  // отдаёт, и строка родилась бы у каждого больничного — такие строки режет
  // маршрутизация (isHealthReminder), до зрителя без права они не доходят.
  const staffName = new Map(staff.map((e) => [e.id as string, e.full_name as string]));
  const sickRows = await sickP;
  if (sickRows.error) console.error("[reminders] больничные без скана не прочитаны", sickRows.error.message);
  for (const s of sickRows.data) {
    const name = staffName.get(s.employee_id);
    if (!name) continue;
    const state = sickCertState(
      {
        starts_on: s.starts_on,
        // Закрытый за три дня — скан не нужен, напоминать не о чем (M2).
        ends_on: s.ends_on,
        created_at: s.created_at,
        createdDay: dateIn(s.created_at, orgTimezone),
        certificates: 0,
        no_certificate_at: s.no_certificate_at,
      },
      todayLocal,
    );
    if (state !== "overdue") continue;
    out.push({
      key: `sick-note-${s.id}`,
      category: "sick_note",
      title: "",
      titleKey: "remSickCertMissing",
      titleParams: { name },
      titleDate: s.starts_on,
      detail: "",
      href: `/employees/${s.employee_id}?leave=${s.id}#leave-${s.id}`,
      severity: "yellow",
      actionRequired: true,
      alsoUserIds: s.created_by ? [s.created_by] : undefined,
    });
  }

  // 18. Невписанный остаток отпуска (спек 01.10): одна строка на всех с
  // 1 декабря по 31 марта. Считаем активных (без архива, не ушедших до года
  // переноса), у кого перенос за год неизвестен — расчёт в vacation-ledger.ts.
  out.push(...vacationBalanceReminders({ today, missing: await vacationMissingP }));

  // 19. «Инвентарь» (спек § 10): пересчёт открыт дольше недели и вещи ниже минимума.
  const inv = await invP;
  out.push(
    ...inventoryReminders({
      openCounts: inv.openCounts,
      belowMin: inv.belowMin,
      today: todayLocal,
      canWrite,
      timezone: orgTimezone,
    }),
  );

  // 20. «Рабочее время» (спек § 7.5): за 30 дней до удаления самого раннего месяца.
  // Не прочитали — молчим: строка по неизвестной дате была бы враньём.
  const wt = await worktimeP;
  if (wt.error) console.error("[reminders] учёт времени не прочитан", wt.error);
  const wtOldest = wt.error ? null : wt.month;
  // Кому ещё: каждому активному участнику с правом `worktime` (просмотр или правка) —
  // выгрузить месяц перед удалением может любой из них, а не только кадровик.
  // Читаем только в окне предупреждения (раз в два года на месяц): колокольчик не
  // платит лишний запрос. Платформа сюда не попадает: у неё флаг выключен, а её
  // членства в чужой фирме нет.
  let wtAlso: string[] = [];
  if (wtOldest && retentionStatus(wtOldest, todayLocal) === "warn") {
    const { data: wtMembers, error: wtMembersError } = await supabase
      .from("organization_members")
      .select("user_id, is_active, module_access")
      .eq("organization_id", orgId);
    if (wtMembersError) console.error("[reminders] участники учёта времени не прочитаны", wtMembersError.message);
    wtAlso = ((wtMembers ?? []) as { user_id: string | null; is_active: boolean; module_access: Record<string, string> | null }[])
      .filter((m) => m.is_active && m.user_id && (m.module_access?.worktime === "view" || m.module_access?.worktime === "edit"))
      .map((m) => m.user_id as string);
  }
  out.push(
    ...worktimeReminders({
      oldestMonth: wtOldest,
      today: todayLocal,
      canWrite,
      alsoUserIds: wtAlso,
    }),
  );

  // 21. Топливо: одна строка про незакрытые месяцы аудита (fuel-month-block.ts).
  out.push(...fuelMonthReminders(await fuelMonthsP, todayLocal));

  return out.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "red" ? -1 : 1));
  },
);
